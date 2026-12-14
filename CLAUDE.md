# Family Points: notes for Claude

Family Points is a plain HTML/CSS/JS PWA on GitHub Pages with a Supabase backend, currently used by one family as a trial. If the trial works, the plan is to open it to other families and later sell it as a paid iPhone app. The full plan is in [docs/roadmap-app-store.md](docs/roadmap-app-store.md).

## Future-proofing: follow on every change

The trial comes first. Don't build the multi-family app early, but make each change move towards it, not away from it (details in section 1 of the roadmap):

1. **Family-scoped data.** New tables and columns should carry a `family_id`; storage paths should include the family.
2. **Tight RLS.** Write new policies so people only see their own family's rows, and children only what the family shares. Never add "any authenticated user can read" policies. Photos stay private with signed links.
3. **Rules are settings.** Don't add new hard-coded rule constants (limits, days, deadlines, categories, reward amounts, time zone). Keep existing ones in one place that both `app.js` and the notify function read, heading towards per-family settings.
4. **Configurable wording.** Keep user-facing labels (e.g. "points", "lockdown") in one place so families can rename them; outsiders find "points are bad" confusing.
5. **Portable logic.** Keep the weekly rules maths in plain functions with no DOM code, so it can run in a native wrapper, the push function and tests.
6. **Privacy by default.** First names only, strip photo location data, no third-party analytics or trackers, think about retention and deletion for anything new that stores children's data.
7. **Reproducible database.** Every database change goes in a numbered SQL file in `supabase/`, including grants.

Don't change the live app or run anything against Supabase unless Kev asks.
