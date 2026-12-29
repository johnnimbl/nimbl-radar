# Tags, summaries and Talent > Search
- `public/tags.js`: the tag list, the rules that assign them, and how certificates are recognised. Change a rule there and everybody is re-tagged on the next load.
- `server/tags.js`: hand-made changes (`tag_edits`, which always win) and the summary shown at the top of a profile. `talent.summary` is the written one; without it Radar puts a line together from the tags.
- `server/talentsearch.js`: turns a question into filters. No AI. Only saved messages count as contact, so somebody contacted outside Radar won't show.
