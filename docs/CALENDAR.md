# Calendar (server/calendar.js, public/calendar.js, public/caltime.js)

Calls > Calendar shows the team's week from Google Calendar; clicking a free space books a candidate's call.

## Set up once, in the Google Cloud project Radar's sign-in uses
1. Enable the **Google Calendar API**.
2. Credentials > the Radar web client > Authorised redirect URIs: add `<PUBLIC_URL>/auth/calendar/callback`.
3. Data access: add the scope `https://www.googleapis.com/auth/calendar.events`.
4. Audience: **Internal** is simplest. An External app left in "Testing" loses access every 7 days.

Then each person presses **Connect Google Calendar** in Radar. They see and book only what Google already lets them.
`CALENDAR_PEOPLE="Name <email>, Name <email>"` changes whose calendars appear. Changing SESSION_SECRET means connecting again.

## Rules it keeps
- An invitation goes out only when someone presses send, and the same request can't book twice.
- Other people's events are "Busy" unless they are candidate calls ("Name & Kai (J)", or a LinkedIn profile in the notes).
- A title or description naming the client is refused. Calls moved or cancelled in Google update their call sheet when that calendar is opened.
- Deleting a candidate from Radar doesn't delete their events in Google Calendar.
- Tests use `tests/fake-google.js` through RADAR_FAKE_GOOGLE, which production ignores.
