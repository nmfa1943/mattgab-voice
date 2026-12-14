# D-20261214-05: NMF office open Saturdays 9 AM to 12 PM (STAGED, not deployed)

Source: Jenea Sanchez, Mon Dec 14, 2026, relaying Viola's confirmation: the North Mountain Foothills office is now open Saturdays 9 AM to 12 PM (Arizona time). Before this, Saturday was by appointment only. Effective Saturday Dec 19, 2026.
All other hours are unchanged: NMF Mon-Fri 9 to 5, 5 to 6 PM by appointment, Sunday closed. WindSong is unchanged: Mon-Fri 9 to 5, Sat 10 to 3, Sunday closed.

## What changes in Leo
- One setting drives every NMF Saturday line. Railway variable `LEO_NMF_SATURDAY_HOURS`:
  - unset or `9-12` (default): open Saturday 9 AM to 12 PM. Format is open-close, whole hours, 24 hour clock, Arizona time (6 to 20).
  - `appt`: Saturday by appointment only (the Nov 12 hours). This is the instant rollback and needs no redeploy.
  - anything else is ignored, the default is used and one warning line is logged.
- `OFFICE_HOURS.nmf` (spoken EN and ES, written EN and ES, and the weekly schedule used for "is the office open right now") is built from that one setting by `buildNmfHours_()`.
- The hour words table now covers 6 AM to 8 PM (12 = "noon" / "el mediodía"), so any window reads correctly.
- Effects Leo callers will notice (Saturday, Arizona time): at 9:00 AM to 11:59 AM NMF is "open right now, until noon"; at 12:00 PM the next opening is Monday at nine; before 9 AM Saturday it says "It opens today at nine A M". The after-hours lockout rule (lockouts go to maintenance when the office is closed) therefore treats Saturday 9 to noon as office open at NMF.
- WindSong is not touched.

New spoken sentence, English: "Our office is open Monday through Friday, nine A M to five P M, with appointments available from five to six P M. On Saturdays we're open from nine A M to noon, and we're closed on Sundays."
Spanish: "Nuestra oficina está abierta de lunes a viernes, de nueve de la mañana a cinco de la tarde, con citas disponibles de cinco a seis de la tarde. Los sábados abrimos de nueve de la mañana al mediodía, y los domingos está cerrada."

## NMF Saturdays Dec 26, 2026 and Jan 2, 2027: closed until Viola confirms (review item S1)
- Leo reads its own hours (not the website's), so it has its own list: `NMF_SATURDAY_CLOSED_DEFAULT_ = ['2026-12-26', '2027-01-02']` in server.js. These two dates are treated like an office holiday for NMF only: closed all day, "It opens Monday at nine A M.", and the lockout rule sends the call to maintenance as after hours. WindSong is not affected.
- To reopen a date without a deploy: set the Railway variable `LEO_NMF_SATURDAY_CLOSED` to a comma list of the dates that should stay closed (for example `2027-01-02` reopens Dec 26), or `none` to reopen both. Blank or unset uses the default list. Any malformed value (space or semicolon separators, banana, null, false, 0, an impossible date, an empty item, none mixed with dates) fails closed: the full default list stays closed and one warning line is logged. Only the word none or a comma list of real YYYY-MM-DD dates changes the list. This list is not linked to the website's (office-holidays.php MG_NMF_SATURDAY_CLOSED); change both together.
- Closed in both modes (also with `LEO_NMF_SATURDAY_HOURS=appt`).
- Tour times Leo offers come from the website booking calendar, which has the same two dates blocked (website package D-20261214-05: office-holidays.php, MG_NMF_SATURDAY_CLOSED). Keep the two lists the same: website file and this variable.
- Christmas Day (Fri Dec 25) now says "It opens Monday at nine A M." for NMF, because Saturday Dec 26 is closed. With the list cleared it says "tomorrow" again.

## Tests
`npm test` (593 existing + 14 in check-d20261214-05.js (10 for the hours, 4 for the S1 closed Saturdays)). Nine older check files assert the by-appointment Saturday wording; they now pin `LEO_NMF_SATURDAY_HOURS=appt` at the top, which proves the rollback mode is word for word the previous behavior. The new file tests the default, the `appt` mode, bad values, other windows, Christmas Day and the 12:00 edge.

## Deploy (after the website step, before the greeting upload)
1. Merge this PR into main (Railway deploys main). No variable is needed: the default is 9-12.
2. Optional belt and braces: set `LEO_NMF_SATURDAY_HOURS=9-12` on Railway so the setting is visible in the dashboard.
3. Check: /health/ai is 200, and the Railway deployment shows the merge commit. Ask Leo test line "what are your hours" only with Jenea's yes (no test calls were made for this PR).

## Rollback
- Instant: set Railway variable `LEO_NMF_SATURDAY_HOURS=appt` (the service restarts with the Nov 12 wording).
- Full: redeploy the previous Railway deployment (the commit before this merge, 6351306 at the time of writing: PR #39 merge).

## Not in this PR
- The Twilio failover TwiML bin and the NDT phone greeting say hours too. They are separate steps in the go-live order (see /workspace/nmf-saturday-hours-2026-12-14/README.md).
