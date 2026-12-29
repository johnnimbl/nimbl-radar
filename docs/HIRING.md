# People on jobs

One record per person per job: a `talent_matches` row with `status = 'added'`. The profile, the company page, Hiring and the extension all show that row.

- Steps (public/jobstages.js): Shortlisted, Contacted, Screening call, Approved, Sent to client, Client interview, Offer, Placed, Not going ahead.
- `status`: `suggested` (an idea or saved for later), `added` (on the job), `dismissed` (not a match). A trigger keeps `stage` empty unless `added`, and starts at Shortlisted.
- `match_log` holds moves and notes for that job. Writes go through server/hiring.js, which also writes the company's history.
- Moves by itself, forwards only and only when it's clear which job: outbound message or call logged -> Contacted; call booked -> Screening call; call signed off "Put forward" -> Approved; a "Put forward" touch logged -> Sent to client. John moves the rest.
- `talent.stage`: `base_stage` is what John chose (stored Sourced, Vetted, Hotlist, Parked; shown as New, Vetted, Hotlist, Not available). A trigger turns it into In process (Contacted or later on any job) or Placed. Setting Placed on the person directly does nothing: place them on a job.
- Placed people get no suggestions. Don't add suggestions for them.
- The `candidates` tables are kept for history only. No contracts or payment details here.
