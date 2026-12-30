# Tags, summaries and Talent > Search
- `public/tags.js`: the tag list, the rules that assign them, and how certificates are recognised. Change a rule there and everybody is re-tagged on the next load.
- `server/tags.js`: hand-made changes (`tag_edits`, which always win) and the summary shown at the top of a profile. `talent.summary` is the written one; without it Radar puts a line together from the tags.
- `server/talentsearch.js`: turns a question into filters. No AI. Only saved messages count as contact, so somebody contacted outside Radar won't show.

## The Search page before you search
- **Your roles**: searches a person keeps (`talent_saved`, one row per person). Until they change anything they see the starting list in `public/find.js`.
- **Recent searches**: only their own (`talent_searches`, kept 180 days). The same search within 30 minutes counts once.
- **Trending**: skills in jobs posted in the last 30 days (worked out in the browser from the leads), and searches made at least twice by the team this month, as words and a count, never who.

## Written summaries (`talent.summary`, server/summary.js)
Write them like this, never as a paragraph. Up to 5 short points in each list, one fact per point:

    One line on who they are.
    Strengths:
    - short point
    To check:
    - short point

Radar still sorts older paragraphs into the same layout when it shows them.
