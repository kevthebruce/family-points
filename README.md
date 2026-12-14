# Family Points

A home-screen web app for family behaviour points, chore photos, Sunday room checks, pocket money and "choices".

- Front end: plain HTML/CSS/JS, hosted on GitHub Pages
- Back end: Supabase (logins, database, private photo storage)

## Files

- `index.html`, `style.css`, `app.js` – the app; `personal.js` – colours, pictures, date stamp, streaks
- `config.js` – your Supabase project URL and publishable key
- `manifest.webmanifest`, `sw.js`, `icon-*.png` – make it installable on iPhone
- `supabase/schema.sql` – run once in Supabase SQL Editor (tables, rules, photo bucket)
- `supabase/link-logins.sql` – run after creating the family logins
- `supabase/update-2-…`, `update-3-…`, `update-4-requests-and-themes.sql`, `update-5-whats-new.sql` – later changes, run in number order
- `supabase/functions/notify/index.ts` – the push notification function

## Rules built in

- Parents give points with a free-text reason and optional photo
- 5 points in a week (trial; planned to drop to 3) (Sunday to Sunday) starts a 5-day phone lockdown (set manually in Screen Time)
- A completed week with zero points earns one banked "choice"
- Girls send chore photos; parents approve for £0, £1 or £2
- Girls send a room photo by Sunday 3:30pm; parents pass or fail (fail = point)
- Parents can add or take off pocket money, and record "Paid in Rooster"
- "Who did this?" photo cases, Records screen and CSV export
- Girls can send requests (sheets, washing, things to buy, a lift…); parents mark them "I'll do it", "Done" or "Not now" with a note. Finished requests are deleted after 90 days.
- "Tell everyone what's new": Mum or Dad write a short note about a new feature; everyone else gets a notification and sees it on their home screen until they tap "Got it". Past notes are listed under "How it works".
- "Make it yours": everyone picks a colour, an icon or profile photo, and the style of the date stamp on their photos (font, look, corner). Streaks for days without a point and room photos on time, each girl's room photos over time, and a short note from Mum or Dad when they check a photo.

## Notifications

Push notifications (points, photos, requests, Sunday 11am room reminder, lockdown reminders) via the `notify` Supabase Edge Function, database triggers and an hourly scheduled job.
