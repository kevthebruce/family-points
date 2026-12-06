# Family Points

A home-screen web app for family behaviour points, chore photos, Sunday room checks, pocket money and "choices".

- Front end: plain HTML/CSS/JS, hosted on GitHub Pages
- Back end: Supabase (logins, database, private photo storage)

## Files

- `index.html`, `style.css`, `app.js` – the app
- `config.js` – your Supabase project URL and publishable key
- `manifest.webmanifest`, `sw.js`, `icon-*.png` – make it installable on iPhone
- `supabase/schema.sql` – run once in Supabase SQL Editor (tables, rules, photo bucket)
- `supabase/link-logins.sql` – run after creating the family logins

## Rules built in

- Parents give points with a free-text reason and optional photo
- 3 points in a week (Sunday to Sunday) starts a 5-day phone lockdown (set manually in Screen Time)
- A completed week with zero points earns one banked "choice"
- Girls send chore photos; parents approve for £0, £1 or £2
- Girls send a room photo by Sunday 3:30pm; parents pass or fail (fail = point)
- Parents can add or take off pocket money, and record "Paid in Rooster"

## Phase 2

Push notifications (new point, Sunday 11am room reminder, lockdown on/off reminders) via a Supabase Edge Function and scheduled job.
