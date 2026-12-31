-- Who did what. Every write runs with the person's account in the setting radar.actor (the app
-- sets it per transaction; anything else, like Claude's direct database work or the morning scan,
-- shows as "Claude"). New activities, notes, contacts and job descriptions take it as their author,
-- and the triggers below write a readable line into audit_log for each meaningful change.
-- Browser saves rewrite a company's rows wholesale, so they set radar.rewrite and the app logs a
-- diff itself instead (server/state.js).
create table if not exists audit_log (
  id bigserial primary key,
  lead_id text,
  at timestamptz not null default now(),
  actor text not null default '',
  action text not null default '',
  detail text not null default ''
);
create index if not exists audit_log_lead_idx on audit_log(lead_id, at desc);
alter table audit_log enable row level security;

create or replace function radar_actor() returns text language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('radar.actor', true), ''), 'Claude')
$$;

alter table if exists activities add column if not exists author text not null default '';
alter table if exists lead_notes add column if not exists author text not null default '';
alter table if exists contacts add column if not exists added_by text not null default '';
alter table if exists job_descriptions add column if not exists created_by text not null default '';
alter table if exists activities alter column author set default radar_actor();
alter table if exists lead_notes alter column author set default radar_actor();
alter table if exists contacts alter column added_by set default radar_actor();
alter table if exists job_descriptions alter column created_by set default radar_actor();

-- Which role a job description was written for: a role found since (role_alerts), or null for the
-- role the company was saved with. If that alert is ever removed, the description falls back to the company.
-- Roles that have closed, and a role found since that became the company's main role.
alter table if exists leads add column if not exists job_closed_at date;
alter table if exists role_alerts add column if not exists closed_at date;
alter table if exists role_alerts add column if not exists promoted_at timestamptz;
alter table if exists job_descriptions add column if not exists role_alert_id text references role_alerts (id) on delete set null;

create or replace function radar_audit() returns trigger language plpgsql set search_path = public as $$
declare
  a text := radar_actor();
  lid text;
  msg text := '';
  kind text := '';
begin
  if current_setting('radar.rewrite', true) = 'on' then return null; end if;
  if tg_table_name = 'leads' then
    lid := coalesce(new.id, old.id);
    if tg_op = 'INSERT' then kind := 'company'; msg := 'Added ' || new.company || ' to Radar';
    elsif tg_op = 'UPDATE' then
      if new.status is distinct from old.status then kind := 'status'; msg := 'Status: ' || coalesce(old.status, '') || ' → ' || coalesce(new.status, ''); end if;
      if new.priority is distinct from old.priority then
        insert into audit_log (lead_id, actor, action, detail) values (lid, a, 'priority', 'Priority: ' || coalesce(old.priority, '') || ' → ' || coalesce(new.priority, ''));
      end if;
      if new.in_crm is distinct from old.in_crm then
        insert into audit_log (lead_id, actor, action, detail) values (lid, a, 'crm', case when new.in_crm then 'Saved to the CRM' else 'Removed from the CRM' end);
      end if;
    end if;
  elsif tg_table_name = 'contacts' then
    lid := coalesce(new.lead_id, old.lead_id);
    if tg_op = 'INSERT' then kind := 'contact'; msg := 'Added contact ' || coalesce(new.name, '') || case when new.title <> '' then ' (' || new.title || ')' else '' end;
    elsif tg_op = 'DELETE' then kind := 'contact'; msg := 'Removed contact ' || coalesce(old.name, '');
    elsif new.stage is distinct from old.stage then kind := 'stage'; msg := new.name || ': ' || old.stage || ' → ' || new.stage;
    elsif new.name is distinct from old.name or new.title is distinct from old.title then kind := 'contact'; msg := 'Edited contact ' || new.name;
    end if;
  elsif tg_table_name = 'activities' then
    lid := new.lead_id;
    kind := 'activity';
    msg := new.type || case when new.direction = 'Inbound' then ' from ' else ' to ' end ||
      coalesce((select name from contacts where id = new.contact_id), 'a contact') ||
      case when new.summary <> '' then ': ' || left(new.summary, 140) else '' end;
  elsif tg_table_name = 'lead_notes' then
    lid := new.lead_id; kind := 'note'; msg := 'Note: ' || left(new.text, 160);
  elsif tg_table_name = 'job_descriptions' then
    lid := coalesce(new.lead_id, old.lead_id);
    if tg_op = 'INSERT' then kind := 'jd'; msg := 'Started a job description';
    elsif tg_op = 'DELETE' then kind := 'jd'; msg := 'Deleted a job description' || coalesce(': ' || nullif(old.content->>'title', ''), '');
    elsif new.status = 'ready' and old.status is distinct from 'ready' then kind := 'jd'; msg := 'Job description ready: ' || coalesce(new.content->>'title', '');
    end if;
  elsif tg_table_name = 'role_alerts' then
    lid := new.lead_id; kind := 'role'; msg := 'New role found: ' || new.job_title;
  end if;
  if msg <> '' then
    insert into audit_log (lead_id, actor, action, detail) values (lid, a, kind, msg);
  end if;
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['leads','contacts','activities','lead_notes','job_descriptions','role_alerts'] loop
    if to_regclass('public.' || t) is not null and not exists (select 1 from pg_trigger where tgname = 'radar_audit_' || t) then
      execute format('create trigger %I after insert or update or delete on %I for each row execute function radar_audit()', 'radar_audit_' || t, t);
    end if;
  end loop;
end $$;

-- People who have signed in to Radar (name and photo from Google), so the extension can show who
-- it is connected as. Updated on sign-in; no tokens are stored here.
create table if not exists radar_users (
  email text primary key,
  name text not null default '',
  photo text not null default '',
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
alter table radar_users enable row level security;

-- "Find email" results for a contact: where the address came from and how sure it is.
alter table contacts add column if not exists email_info jsonb;

-- Where the person is based, and whose relationship it is when it isn't the team's to work
-- (e.g. "Brian" for a client contact Brian looks after): no outreach is suggested for them.
alter table contacts add column if not exists location text not null default '';
alter table contacts add column if not exists owner text not null default '';

-- "Request pending": the connection request wasn't accepted within a week, so touch 2 is an InMail or email.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'contacts_stage_check' and pg_get_constraintdef(oid) like '%Request pending%') then
    alter table contacts drop constraint if exists contacts_stage_check;
    alter table contacts add constraint contacts_stage_check check (stage in
      ('Not contacted','Connection sent','Request pending','Connected','Message sent','Replied','Meeting booked','Not interested','No response'));
  end if;
end $$;

-- Talent: candidates Nimbl knows (from a CV or LinkedIn PDF John drops into Claude), whether or not
-- they are attached to a client yet. `profile` is the anonymised version (no name or contact
-- details) used for the profile PDF and outreach. Matches link a person to roles at tracked
-- companies, found in Radar or on the market.
create table if not exists talent (
  id text primary key,
  name text not null default '',
  headline text not null default '',
  linkedin text not null default '',
  email text not null default '',
  phone text not null default '',
  location text not null default '',
  practice text not null default '',
  seniority text not null default '',
  years_experience numeric,
  skills text[] not null default '{}',
  certifications text[] not null default '{}',
  english text not null default '',
  rate text not null default '',
  availability text not null default '',
  vetted boolean not null default false,
  ok_to_share boolean not null default false,
  status text not null default 'Available',
  summary text not null default '',
  profile jsonb not null default '{}'::jsonb,
  notes text not null default '',
  source text not null default '',
  added_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table talent enable row level security;
alter table talent alter column added_by set default radar_actor();

create table if not exists talent_matches (
  id text primary key default gen_random_uuid()::text,
  talent_id text not null references talent(id) on delete cascade,
  lead_id text not null references leads(id) on delete cascade,
  job_title text not null default '',
  job_url text not null default '',
  score integer not null default 0,
  reasons text not null default '',
  gaps text not null default '',
  source text not null default 'radar',
  status text not null default 'suggested',
  candidate_id text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists talent_matches_uniq on talent_matches(talent_id, lead_id, job_url);
create index if not exists talent_matches_lead_idx on talent_matches(lead_id);
alter table talent_matches enable row level security;

-- Talent pipeline: where each person sits (Sourced → Vetted → Hotlist → Put forward → Interviewing →
-- Placed, or Parked), when John last spoke to them and when to check in next, and his screening notes.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_name = 'talent' and column_name = 'stage') then
    alter table talent add column stage text not null default 'Sourced';
    -- first run only: carry the old availability status over to the stage
    update talent set stage = case status when 'Placed' then 'Placed' when 'Interviewing' then 'Interviewing'
      when 'Not available' then 'Parked' else case when vetted then 'Vetted' else 'Sourced' end end;
  end if;
end $$;
alter table talent add column if not exists last_contacted date;
alter table talent add column if not exists next_check_in date;
alter table talent add column if not exists screening jsonb not null default '{}'::jsonb;

-- Every touch with a candidate (calls, messages, notes), newest first on their profile.
create table if not exists talent_activities (
  id text primary key default gen_random_uuid()::text,
  talent_id text not null references talent(id) on delete cascade,
  type text not null default 'Note',
  direction text not null default 'Outbound',
  summary text not null default '',
  activity_date date not null default current_date,
  lead_id text not null default '',
  author text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists talent_activities_talent_idx on talent_activities(talent_id, activity_date desc);
alter table talent_activities enable row level security;
alter table talent_activities alter column author set default radar_actor();

-- CVs and LinkedIn PDFs kept with the candidate (the bytes stay out of the talent list query).
create table if not exists talent_files (
  id text primary key,
  talent_id text not null references talent(id) on delete cascade,
  name text not null,
  kind text not null default 'Other',
  mime text not null default 'application/octet-stream',
  size integer not null default 0,
  data bytea not null,
  uploaded_by text not null default '',
  uploaded_at timestamptz not null default now()
);
create index if not exists talent_files_talent_idx on talent_files(talent_id);
alter table talent_files enable row level security;

-- Outreach drafts that put a Talent candidate forward to a contact (meta: talentId, matchId).
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'agent_drafts_kind_check' and pg_get_constraintdef(oid) like '%talent%') then
    alter table agent_drafts drop constraint if exists agent_drafts_kind_check;
    alter table agent_drafts add constraint agent_drafts_kind_check check (kind in ('message', 'reengage', 'contact', 'talent'));
  end if;
end $$;

-- LinkedIn posts: weekly drafts written by a scheduled Claude task (two a week, Tue and Thu), edited
-- and posted by John himself; the app only stores them and tracks what was posted and what it brought.
create table if not exists linkedin_posts (
  id text primary key default gen_random_uuid()::text,
  post_date date,
  pillar text not null default 'Other',
  format text not null default 'Text',
  hook text not null default '',
  body text not null default '',
  status text not null default 'Draft',
  posted_url text not null default '',
  posted_at timestamptz,
  outcome text not null default '',
  notes text not null default '',
  dedupe_key text unique,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table linkedin_posts enable row level security;
alter table linkedin_posts alter column created_by set default radar_actor();

-- Who won a client (set to whoever marks the company Won; editable on the card).
alter table leads add column if not exists won_by text not null default '';
alter table leads add column if not exists won_at date;
update leads l set won_by = coalesce(a.actor, ''), won_at = a.at::date
  from (select distinct on (lead_id) lead_id, actor, at from audit_log
         where action = 'status' and detail like '%→ Won' order by lead_id, at desc) a
 where a.lead_id = l.id and l.status = 'Won' and l.won_by = '' and coalesce(a.actor, '') <> '';

-- Pinned notes and sticky notes: shown at the top of company cards, contacts and Talent profiles.
alter table lead_notes add column if not exists pinned boolean not null default false;
alter table contacts add column if not exists sticky text not null default '';
alter table talent_activities add column if not exists pinned boolean not null default false;

-- The text of a candidate's CV or LinkedIn profile, kept so Claude can match them later.
alter table talent add column if not exists source_text text not null default '';

-- A copy of the job posting, saved when the link is added, so it survives the posting being taken down.
alter table job_descriptions add column if not exists source_saved_at timestamptz;

-- What kind of message an outbound touch was (e.g. 'Candidate pitch'), for the outreach results view.
-- Browser saves rewrite activities, so server/state.js keeps a stored value when an older tab leaves it out.
alter table activities add column if not exists msg_type text not null default '';

-- Warm route per company: mutual connections, who could introduce, and whether the intro was asked.
-- Written only by PUT /api/leads/:id/warm-route (server/warmroute.js), never by browser state saves.
alter table leads add column if not exists warm_route jsonb;

-- Reply tracking. An inbound touch can carry how the reply went: positive, neutral or negative.
alter table activities add column if not exists outcome text not null default '';
-- Replies found in Gmail (by the daily scan) that may answer Radar outreach. John confirms each one
-- (Positive / Neutral / Negative), which logs the reply on the contact, or dismisses it. external_id is
-- the Gmail message id, so the same email is never suggested twice.
create table if not exists reply_suggestions (
  id text primary key default gen_random_uuid()::text,
  lead_id text not null references leads(id) on delete cascade,
  contact_id text not null default '',
  source text not null default 'gmail',
  channel text not null default 'Email' check (channel in ('Email', 'LinkedIn message')),
  from_text text not null default '',
  subject text not null default '',
  snippet text not null default '',
  received_at date,
  external_id text not null unique,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'dismissed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text not null default ''
);
create index if not exists reply_suggestions_lead_idx on reply_suggestions(lead_id, status);
alter table reply_suggestions enable row level security;
-- Screening sheets (server/screening.js): one per candidate per role.
create table if not exists screenings (
  id text primary key,
  talent_id text not null references talent(id) on delete cascade,
  lead_id text not null default '',
  jd_id text not null default '',
  role_title text not null default '',
  interviewer text not null default '',
  call_date date,
  call_time text not null default '',
  status text not null default 'prep' check (status in ('prep','booked','done','reviewed')),
  brief jsonb not null default '{}'::jsonb,
  questions jsonb not null default '[]'::jsonb,
  answers jsonb not null default '{}'::jsonb,
  prep_notes text not null default '',
  transcript text not null default '',
  suggestions jsonb not null default '{}'::jsonb,
  outcome jsonb not null default '{}'::jsonb,
  reviewed_at timestamptz,
  reviewed_by text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- How long a call it is: a quick intro, a screening, or in depth. The sheet shows more questions for each.
alter table screenings add column if not exists depth text not null default 'quick';
-- Tags a person added (keep) or took off (not keep) by hand; the rest are worked out (server/tags.js).
create table if not exists tag_edits (
  kind text not null check (kind in ('talent','lead')),
  item_id text not null,
  tag text not null,
  keep boolean not null,
  author text not null default coalesce(current_setting('radar.actor', true), ''),
  at timestamptz not null default now(),
  primary key (kind, item_id, tag)
);
alter table tag_edits enable row level security;
-- The Google Calendar event a call was booked with (server/calendar.js). Empty when it was arranged another way.
alter table screenings add column if not exists event_id text not null default '';
alter table screenings add column if not exists event_calendar text not null default '';
alter table screenings add column if not exists meet_link text not null default '';
alter table screenings add column if not exists event_by text not null default '';
-- Did the invitation say there'd be a transcript, and what became of it: '' | 'fetched' | 'deleted' (never fetched again).
alter table screenings add column if not exists call_notes boolean not null default false;
alter table screenings add column if not exists transcript_state text not null default '';
alter table screenings add column if not exists call_minutes integer not null default 0;
create index if not exists screenings_talent_idx on screenings(talent_id);
alter table screenings enable row level security;
-- A private link to one call sheet (server/calllink.js). One per sheet; making a new one replaces it.
create table if not exists screening_links (
  screening_id text primary key references screenings(id) on delete cascade,
  nonce text not null,
  expires_at timestamptz not null,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  finished_at timestamptz
);
alter table screening_links add column if not exists code_mark text;
create unique index if not exists screening_links_code_idx on screening_links(code_mark);
alter table screening_links enable row level security;

-- Privacy: when the person was told Nimbl holds their details, how, and when to delete the record.
-- New candidates get 12 months; people added before this have no date until someone sets one.
alter table talent add column if not exists informed_on date;
alter table talent add column if not exists informed_how text not null default '';
alter table talent add column if not exists keep_until date;
alter table talent alter column keep_until set default ((current_date + interval '12 months')::date);

-- One record per person per job (server/hiring.js). talent_matches with status 'added' is that record: its
-- stage is where they are with that job, and the company page, the profile, Hiring and the extension all read it.
-- The older `candidates` table is only kept for history; nothing writes to it any more.
alter table talent_matches add column if not exists stage text not null default '';
alter table talent_matches add column if not exists stage_at timestamptz;
alter table talent_matches add column if not exists start_date date;
alter table talent_matches add column if not exists end_date date;
alter table talent_matches add column if not exists reason text not null default '';
create table if not exists match_log (
  id bigserial primary key,
  match_id text not null references talent_matches(id) on delete cascade,
  at timestamptz not null default now(),
  author text not null default '',
  from_stage text not null default '',
  to_stage text not null default '',
  auto boolean not null default false,
  text text not null default ''
);
create index if not exists match_log_match_idx on match_log(match_id, at desc);
-- The call sheet whose booking moved them, so deleting that sheet can move them back.
alter table match_log add column if not exists screening_id text not null default '';
alter table match_log enable row level security;
alter table match_log alter column author set default radar_actor();

-- Whoever writes a match (the app, the morning scan, Claude), its stage always agrees with its status.
create or replace function match_stage() returns trigger language plpgsql set search_path = public as $$
begin
  if new.status <> 'added' then new.stage := '';
  elsif new.stage = '' then new.stage := 'Identified'; end if;
  if tg_op = 'INSERT' then new.stage_at := coalesce(new.stage_at, now());
  elsif new.stage is distinct from old.stage and new.stage_at is not distinct from old.stage_at then new.stage_at := now(); end if;
  return new;
end $$;

-- People already in a company's pipeline move over once, with their stage and their own notes.
update talent_matches m set stage_at = m.updated_at, stage = case c.stage when 'Call booked' then 'Call Booked' when 'Pre-Approved' then 'Pre-approved'
    when 'Screen Approved' then c.stage when 'Screen Rejected' then c.stage when 'Presented' then c.stage when 'Interviewing' then c.stage
    when 'Placed' then c.stage when 'Not Placed' then c.stage else 'Identified' end,
    start_date = case when c.contractor->>'startDate' ~ '^\d{4}-\d{2}-\d{2}$' then (c.contractor->>'startDate')::date end,
    end_date = case when c.contractor->>'endDate' ~ '^\d{4}-\d{2}-\d{2}$' then (c.contractor->>'endDate')::date end
  from candidates c where c.id = m.candidate_id and m.status = 'added' and m.stage = '';
insert into match_log (match_id, at, author, text)
  select m.id, coalesce(n.note_date::timestamptz, now()), '', n.text from talent_matches m join candidate_notes n on n.candidate_id = m.candidate_id
   where m.status = 'added' and n.text <> '' and n.text not like 'From Talent (match %' and not exists (select 1 from match_log x where x.match_id = m.id);
update talent_matches set stage = 'Identified', stage_at = updated_at where status = 'added' and stage = '';
drop trigger if exists match_stage on talent_matches;
-- The steps took Nimbl's own names on 30 Dec 2026. How long someone has been in a step stays as it was.
drop trigger if exists match_person on talent_matches;
update talent_matches set stage = case stage when 'Shortlisted' then 'Identified' when 'Screening call' then 'Call Booked' when 'Approved' then 'Screen Approved' when 'Sent to client' then 'Presented' when 'Client interview' then 'Interviewing' when 'Offer' then 'Pre-approved' when 'Not going ahead' then 'Not Placed' else stage end where stage in ('Shortlisted','Screening call','Approved','Sent to client','Client interview','Offer','Not going ahead');
update match_log set from_stage = case from_stage when 'Shortlisted' then 'Identified' when 'Screening call' then 'Call Booked' when 'Approved' then 'Screen Approved' when 'Sent to client' then 'Presented' when 'Client interview' then 'Interviewing' when 'Offer' then 'Pre-approved' when 'Not going ahead' then 'Not Placed' else from_stage end, to_stage = case to_stage when 'Shortlisted' then 'Identified' when 'Screening call' then 'Call Booked' when 'Approved' then 'Screen Approved' when 'Sent to client' then 'Presented' when 'Client interview' then 'Interviewing' when 'Offer' then 'Pre-approved' when 'Not going ahead' then 'Not Placed' else to_stage end where from_stage in ('Shortlisted','Screening call','Approved','Sent to client','Client interview','Offer','Not going ahead') or to_stage in ('Shortlisted','Screening call','Approved','Sent to client','Client interview','Offer','Not going ahead');
create trigger match_stage before insert or update on talent_matches for each row execute function match_stage();

-- Where a person stands: what John chose (base_stage), unless a job says more. Stored names stay Sourced and
-- Parked; the app shows them as New and Not available (server/talent.js).
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'talent' and column_name = 'base_stage') then
    alter table talent add column base_stage text not null default 'Sourced';
    update talent set base_stage = case when stage in ('Sourced','Vetted','Hotlist','Parked') then stage else 'Vetted' end;
  end if;
end $$;
create or replace function talent_stage() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.base_stage := case when new.stage in ('Sourced','Vetted','Hotlist','Parked') then new.stage else 'Vetted' end;
  elsif new.stage is distinct from old.stage and new.stage in ('Sourced','Vetted','Hotlist','Parked') then new.base_stage := new.stage; end if;
  new.stage := case when exists (select 1 from talent_matches where talent_id = new.id and status = 'added' and stage = 'Placed') then 'Placed'
    when exists (select 1 from talent_matches where talent_id = new.id and status = 'added' and stage not in ('', 'Identified', 'Placed', 'Screen Rejected', 'Not Placed')) then 'In process'
    else new.base_stage end;
  return new;
end $$;
drop trigger if exists talent_stage on talent;
create trigger talent_stage before insert or update on talent for each row execute function talent_stage();
create or replace function match_person() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op <> 'INSERT' then update talent set base_stage = base_stage where id = old.talent_id; end if;
  if tg_op <> 'DELETE' then update talent set base_stage = base_stage where id = new.talent_id; end if;
  return null;
end $$;
drop trigger if exists match_person on talent_matches;
create trigger match_person after insert or update or delete on talent_matches for each row execute function match_person();
update talent set base_stage = base_stage where stage not in ('Sourced','Vetted','Hotlist','Parked','In process','Placed');

-- What people search Talent for (server/searches.js).
create table if not exists talent_searches (
  id bigserial primary key,
  author text not null,
  q text not null,
  key text not null,
  found integer not null default 0,
  at timestamptz not null default now()
);
create index if not exists talent_searches_author_idx on talent_searches(author, at desc);
alter table talent_searches enable row level security;
create table if not exists talent_saved (
  author text primary key,
  items jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table talent_saved enable row level security;
