# Family Points: the long road to a paid app

*Written 8 December 2026. Rules were checked on the web on that date; sources are listed at the end. Re-check anything marked "unconfirmed" before acting on it, and re-check everything if this plan sits for more than six months.*

## The short version

- The family trial is the real test. Nothing here should change the live app or slow the trial down.
- You probably **don't** need to throw everything away and write a native Swift app. The cheaper route is to restructure the existing web app so it can serve many families, then wrap it with Capacitor and add the native pieces Apple cares about (push notifications and in-app purchase). A full native rebuild stays an option if the wrapped version feels poor.
- The real rebuild is in the **data model and the rules**, not the language. Today the app is built for one family: names, limits and deadlines are hard-coded, and any logged-in user can read everything, including the girls' photos. That has to change before any other family touches it.
- The money is modest. At £4.99 a year you'd keep about **£3.53 per family** after VAT and Apple's cut. Running costs come to roughly £390 a year once you're past free tiers, so you need around **110 paying families to break even**. It's a side project that can pay for itself, not an income, unless it spreads well beyond that.
- UK data protection law applies the moment another family's children are in the database, paid or free. The main jobs are a written risk assessment (DPIA), a privacy notice parents and children can understand, a £47-ish yearly ICO fee, and tighter security. None of it is hard, but it isn't optional.

## 1. What every build should do from now on

These are the future-proofing principles. They don't mean building the multi-family app now. They mean that each time the app changes for your own family, the change should move towards the shape below rather than away from it. CLAUDE.md points future Claude sessions at this section.

### 1.1 Everything belongs to a family

Every row of data (profiles, events, cases, answers, push subscriptions, photos) should carry a `family_id`. Today there is only one family, so this costs one extra column and one `families` row. Later it is the thing that keeps one family's data away from another's.

- Add a `families` table (id, name, settings, created_at).
- Profiles get `family_id`. Every other table gets `family_id`, filled automatically from the creator's profile.
- Photos go under `photos/<family_id>/<user_id>/...` in storage, so storage rules can check the family too.

### 1.2 Tight database rules (RLS)

The current rules say "anyone signed in can read everything". That's fine for one family with sign-ups switched off, and dangerous the day sign-ups open. The rule to aim for:

- You can only see rows from **your own family**.
- Children see their own records, plus whatever the family has chosen to share (for example, siblings' point totals but not the notes or photos). That choice should be a family setting, not a code change.
- Parents see everything in their own family.
- Photos follow the same rules. Use signed, expiring links, never public URLs.
- The service key (used by the push function) stays server-side only, and every query it makes filters by family.

A good habit now: whenever a table or policy is added, write it the family-scoped way, even though there is only one family.

### 1.3 Rules are settings, not constants

These are currently hard-coded in `app.js` and repeated in the notify function:

| Today (hard-coded) | Should become (per-family setting) |
|---|---|
| `POINT_LIMIT = 5` (planned 3) | weekly limit |
| `LOCKDOWN_DAYS = 5` | consequence length, and what the consequence is called |
| Sunday-to-Sunday week | week start day |
| Room photo due Sunday 3:30pm | which checks exist, their day and time, or none |
| Category list ("Stuff left on stairs"...) | editable list |
| £0/£1/£2 chore rewards, "Paid in Rooster" | reward amounts and payout wording |
| `Europe/London` | family time zone |
| `APP_URL`, `@example.com` login domain | app config, not family data |

Store these in a `settings` column on `families`, and read them in one place on the front end and in the push function. Having the same constant in two files is already a source of bugs: change the limit to 3 in one place and not the other and the app and the notifications disagree.

A cheap first step that doesn't need multi-family: move the rule constants into one `rules` object (or a single settings row in the database) that both the app and the notify function read.

### 1.4 Let families name things

Outsiders find "points are bad" counterintuitive. Most apps, and school, train people to think points are good. Your family has got used to it, which is fine for you, but a stranger opening the App Store listing will be confused.

- Make the word a setting: "points", "strikes", "marks", "warnings", or the family's own word. Default it to something unambiguous like **strikes** for new families.
- Keep the wording in one place (a small dictionary of labels) so it can change without hunting through the code. This also makes translation possible later.
- The positive side (shout-outs, banked choices, chore money) is probably the better story to lead with in any listing. "Clear rules, a fair limit, and rewards for clean weeks" sells better than "points for bad behaviour".

### 1.5 Keep the logic portable

The weekly maths (how many strikes this week, when lockdown starts and ends, whether a choice was earned, what money is owed) is the heart of the app. Keep it in plain functions that take data in and give an answer back, with no screen code mixed in. Then:

- the same code can run in the web app, a Capacitor app and the push function;
- it can be tested with a handful of simple tests, which matters more once other families depend on it;
- a native rebuild, if it ever happens, has a clear spec to copy.

Related habits: no browser-only tricks in the core logic, no reliance on the app being open for anything important (the server should work out lockdowns and reminders), and keep the database changes as numbered SQL migration files in the repo, including the grants that were applied by hand on 6 December.

### 1.6 Privacy habits that cost nothing now

- Collect first names or nicknames only. No birthdays, surnames or school names unless a feature truly needs them.
- Strip location data (EXIF) from photos before upload.
- Give every record type a retention period, even if it's long. Old photos are the riskiest thing the app holds.
- Add a "delete this family" path when multi-family arrives. Apple requires in-app account deletion and UK law expects it anyway.
- No third-party analytics, ad or tracking scripts, ever, on any screen a child can see.
- Logins: name plus a 4-digit PIN mapped to a fake email is fine for one family. For other families it needs rate limiting, longer PINs or a parent-approved device, and a real email for the parent account.

## 2. Getting into the App Store

### 2.1 Wrap or rebuild?

| | Capacitor wrap of the web app | Native rebuild (Swift/SwiftUI) |
|---|---|---|
| What it is | The same HTML/JS inside an iPhone app shell, with plugins for native features | A new app written from scratch for iPhone |
| Effort | Weeks, once the app is multi-family | Months |
| Android and web | Same code covers both | Separate work |
| Feel | Good if designed like an app; can feel "webby" | Best |
| Apple review risk | Some (see 4.2 below) | Low |
| Who can maintain it | Same skills as today | Needs Swift |

**Recommendation:** Capacitor first. The work you'd have to do for a native rebuild (multi-family data, settings, privacy, payments) is the same work either way, and doing it in the existing code is far cheaper. If the wrapped app gets rejected under 4.2 or feels second-rate, the portable logic from 1.5 makes a native rebuild much easier.

### 2.2 Guideline 4.2: "this is just a website"

Apple rejects apps that are basically a repackaged website (guideline 4.2 and 4.2.2). It doesn't ban web-based apps outright, but reviewers look for things a website can't do. What would help Family Points pass:

- **Native push notifications** through Apple's push service (APNs), not web push.
- **In-app purchase** for the subscription.
- Possibly a home-screen widget (this week's strikes, room check due), haptics, camera integration.
- App-style navigation, no visible browser menus, no links out to web pages.
- Working sensibly when offline (show the last known state).

Apple also tightened guideline 4.3 (copycat and low-quality apps) in June 2026. Chore and reward apps are a crowded category, so the listing needs to show what's different: the consequence-led rules, banked choices, photo checks, the "Who did this?" feature.

### 2.3 Push notifications

The current web push only works on iPhone when the app has been added to the home screen, and only after the user taps to allow it. That's fine for your family because you set it up. Many other families won't. Native push through Capacitor works straight after install and is more reliable. Keep the server-side logic (the notify function and the hourly tick) and add an APNs sender next to the existing web-push sender.

### 2.4 Charging: Apple's rules

- **Subscriptions must use Apple's in-app purchase** (guideline 3.1.1). You can't unlock the app with a code bought elsewhere.
- **Web subscriptions:** if families can also pay on a website, that subscription can work inside the iPhone app, but only if the app also sells it through in-app purchase, and the app can't point people to the cheaper web option (3.1.3(b)). The UK competition regulator (CMA) has consulted on letting apps link to web payments, but as of December 2026 there's no final decision, so plan on Apple's rules as they stand.
- **Family Sharing:** you can let one parent's subscription cover the whole Apple family. It suits this app well, but once switched on it can't be switched off, so decide deliberately.
- **Commission:** join the **App Store Small Business Program** before launch. It cuts Apple's share from 30% to 15% for developers earning under US$1 million a year. The reduced rate only starts about two weeks after the end of the month you're approved, so enrol early.
- **VAT:** for UK buyers, Apple's Irish company sells the app on your behalf, collects the 20% VAT and pays it. Prices shown include VAT.

**What £4.99 a year actually earns:**

| | Per family per year |
|---|---|
| Price paid | £4.99 |
| Less VAT (÷ 1.2) | £4.16 |
| Less Apple 15% | **≈ £3.53** |
| (if not on Small Business, 30%) | ≈ £2.91 |

Income tax is due on what's left. That Apple charges its cut on the price after VAT is standard practice, but I couldn't find Apple's own wording to confirm it.

**Rough yearly running costs (unconfirmed in places):**

| Item | Approx. per year |
|---|---|
| Apple Developer Program (US$99) | ~£79 (GBP price unconfirmed) |
| ICO data protection fee, tier 1 | £47 by direct debit |
| Supabase Pro (from US$25/month); the free tier pauses after a week of inactivity, which a paid app can't risk | ~£240 |
| Domain, email | ~£20 |
| **Total** | **~£390** |

So roughly 110 paying families to break even, and every family after that is about £3.50 a year. Worth knowing before putting serious hours in.

### 2.5 Seller account

- As an **individual**, your legal name appears as the seller. No trading names.
- As a **limited company**, the company name appears, and you need a free D-U-N-S number.
- **EU rules (Digital Services Act):** a developer selling in-app purchases counts as a "trader", and must show an address, phone and email on EU App Store pages. If you don't want your home address shown, use a PO box, a company, or leave the app off EU storefronts at first. UK-only is a perfectly good start.

### 2.6 Kids category and age ratings

- **Don't list it in the Kids category.** The buyer and main user is the parent. The Kids category puts purchases and links behind parental gates and bans third-party analytics; it suits apps made mainly for children. Family Points is a parenting tool that children also use.
- Still follow the spirit: no ads, no third-party analytics, no purchase prompts on children's screens.
- Apple now uses age ratings of 4+, 9+, 13+, 16+ and 18+, set by a questionnaire. This app should rate low, but the photo feature and free-text notes need honest answers.
- Apple's Declared Age Range feature is legally required only in some US states and elsewhere. There's no UK requirement, but it could later help tell a parent's phone from a child's.

### 2.7 Logins and account deletion

- If families can create an account in the app, they must be able to **delete it in the app** (5.1.1(v)).
- If you add "Sign in with Google", Apple requires an equally private option, which in practice means **Sign in with Apple** (4.8). Plain email and password for parents doesn't trigger this.
- Children's name-plus-PIN logins can stay, but they should hang off a parent account, not exist on their own.

## 3. UK data protection and the Children's Code

From 30 September 2026 the ICO's work passed to a new body, the Information Commission. Its guidance and website carry over, so "ICO" below means either.

### 3.1 Who is responsible

Once other families use the app, **you are the data controller** for their data, even if it's free. Supabase processes it for you. Your own family's private use doesn't trigger any of this; opening it to others does.

### 3.2 Lawful basis

- Parent accounts: **contract** (they've signed up for a service).
- Children's data is less clear-cut, because the child isn't the one signing up. The likely answer is **legitimate interests** (a parent running their household), backed by a written balancing test, with the parent clearly authorising each child's profile. For children under 13, consent would have to come from a parent anyway.
- Write the choice and the reasoning into the DPIA (below).

### 3.3 The Children's Code applies

The Age Appropriate Design Code covers online services likely to be used by under-18s. Children log in to this app, so it applies. What it means here:

- **A DPIA is mandatory.** The ICO has a template for children's services. It's a structured document, not a legal opinion; a few pages is fine for an app this size.
- **The child must know they're monitored.** A short, plain explanation on the child's screens: "Mum and Dad can see your strikes, notes and photos." The Code expects an obvious sign of parental monitoring.
- **High privacy by default.** Siblings' details hidden unless the family turns sharing on. No location. No profiling.
- **No nudges or dark patterns** aimed at children, such as streak pressure or guilt messages to keep them opening the app. This needs care in a behaviour app; the notifications about lockdowns should be factual.
- **Data minimisation and retention.** Collect only what each feature needs, and delete old records and photos automatically.
- **Children can exercise their rights.** A simple route for a child (or a parent for them) to ask what's held, and to have things removed.

The Data (Use and Access) Act 2025 added to this. Since February 2026, services likely to be used by children must actively account for how children are best protected. Since 19 June 2026 you must have a proper **complaints process**: a clear way to complain, acknowledgement within 30 days, an outcome, and records.

### 3.4 The riskiest bits of this app

- **Photos of children's bedrooms.** Not legally "special category", but intimate. Private storage, signed links, EXIF stripped, auto-deleted after a set time (for example 3 months after review).
- **Free-text notes.** A parent could easily type something about health, medication or a safeguarding worry, which *is* special category data. Add a gentle warning in the note box and treat notes as high-risk in the DPIA. Consider a character limit.
- **Behaviour records.** Not special category, but they're a log of a child's misbehaviour. Make it easy for families to clear old records and default to deleting them after a year or so.

### 3.5 Where the data lives

- Use a **UK (London) or EU region** in Supabase for the multi-family project.
- Supabase's data processing agreement is part of its terms, including the international transfer clauses. Save a copy; it's your processor contract.
- I couldn't confirm whether Supabase is certified under the UK-US data bridge. The transfer clauses in its agreement cover you either way.

### 3.6 Online Safety Act

This is the least certain area. The Act covers services where one user's content can be seen by another user, of any size. A parent posting photos or notes a child sees, or a child sending a photo to a parent, arguably counts, and there's no clear exemption for family-only apps. If in scope, the duties for a small, closed, low-risk service are light: documented risk assessments and a reporting route. Before opening to other families, run Ofcom's online regulation checker and keep the result. A design with no free text and no photo sharing would reduce exposure, but it would also lose features that make the app work, so it's a trade-off to make with eyes open.

### 3.7 Minimum checklist before another family joins

1. Pay the ICO data protection fee (tier 1, about £47 a year).
2. Write the DPIA, using the ICO's Children's Code template.
3. Privacy notice for parents, plus a short child-friendly notice in the app.
4. Retention periods set and automated; full family deletion, including photos.
5. Contact route for rights requests and complaints, with a simple log.
6. Breach plan: assess, tell the ICO within 72 hours if there's risk, tell families if the risk is high.
7. Supabase DPA saved; UK or EU region chosen.
8. Tight RLS, family-scoped storage, rate-limited logins, EXIF stripping.
9. No ads, no third-party trackers, no location, no nudges.
10. Online Safety Act checker result saved.

## 4. The staged plan

### Stage 1: Family trial (now, open-ended)

The only question is: **does it keep working for your family after the novelty wears off?** Suggested signal of success: still used most days after three months, with the limit at 3, and fewer arguments about chores than before. Write down what changed and why; that becomes the pitch.

During this stage:
- Keep improving the app for your family, following section 1 as you go. In particular, move rule constants into one place and add `family_id` early, while there's only one family to migrate.
- Commit the hand-applied database grants to the repo so the setup can be reproduced.
- Note what you'd want to configure differently for another family. That's the settings list.

### Stage 2: A few other families, free, on the web (after the trial proves out)

Aim for three to five families you know, ideally with different set-ups (one child, teenagers, separated parents, a family that hates the word "points").

Before the first one joins:
- Multi-family data model and tight RLS (1.1, 1.2) done and tested with two dummy families who can't see each other.
- Rules and naming as per-family settings (1.3, 1.4), plus a simple onboarding screen.
- A new Supabase project in a UK/EU region, kept separate from your family's live one until it's proven.
- Everything in the 3.7 checklist.

What to learn: do other families stick with it? Which settings do they change? Would they pay £5? Would they pay more? Ask them directly.

### Stage 3: Paid iPhone app

Only once Stage 2 families are still using it after a couple of months.

- Wrap with Capacitor; add native push and in-app purchase; add a widget if it's cheap.
- Enrol in the Small Business Program; decide individual vs company; decide UK-only or wider.
- In-app account deletion; App Store privacy labels that match the DPIA.
- Consider a free trial period (Apple supports introductory offers) rather than a free tier, so the app doesn't have to support unpaid families indefinitely.
- Keep the web version for existing families, or move them across with a grace period.

### What could kill it

- The trial stops working once the novelty fades. Then nothing else matters, and that's a useful answer.
- Other families don't want a consequence-led system. Framing and naming help, but it may simply suit some families and not others.
- Apple rejects the wrap under 4.2. Fix by adding native features, or rebuild natively.
- The economics: About 110 families to break even is achievable through word of mouth, 1,000 needs real marketing.

## Sources (checked 8 December 2026)

Apple
- App Review Guidelines: https://developer.apple.com/app-store/review/guidelines/
- Small Business Program: https://developer.apple.com/app-store/small-business-program/
- Enrolment and account types: https://developer.apple.com/support/enrollment/
- EU Digital Services Act trader status: https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-compliance-information
- Family Sharing for in-app purchases: https://developer.apple.com/help/app-store-connect/configure-in-app-purchase-settings/turn-on-family-sharing-for-in-app-purchases
- Kids apps: https://developer.apple.com/kids/
- New age ratings: https://developer.apple.com/news/?id=ks775ehf
- Declared Age Range: https://developer.apple.com/documentation/declaredagerange/
- Web push on iOS: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- June 2026 guideline changes (MacRumors): https://macrumors.com/2026/06/09/app-store-guidelines-low-quality-apps/
- CMA investigation into Apple: https://www.gov.uk/cma-cases/sms-investigation-into-apples-mobile-platform

UK data protection
- Children and lawful bases: https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/children-and-the-uk-gdpr/how-do-the-lawful-bases-apply-to-children-s-personal-information
- Children's Code standards: https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/childrens-code-guidance-and-resources/age-appropriate-design-a-code-of-practice-for-online-services/standards-of-age-appropriate-design/
- DPIA for children's services: https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/childrens-code-guidance-and-resources/age-appropriate-design-a-code-of-practice-for-online-services/2-data-protection-impact-assessments/
- DPIA template: https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/childrens-code-guidance-and-resources/age-appropriate-design-a-code-of-practice-for-online-services/annex-d-dpia-template/
- Data protection fee: https://ico.org.uk/for-organisations/data-protection-fee/data-protection-fee
- Complaints law in force: https://ico.org.uk/about-the-ico/media-centre/news-and-blogs/2026/06/new-data-protection-complaints-law-now-in-force/
- Data (Use and Access) Act s.81: https://www.legislation.gov.uk/ukpga/2025/18/section/81/data.html
- DUAA commencement: https://www.gov.uk/guidance/data-use-and-access-act-2025-plans-for-commencement
- Ofcom: who the Online Safety Act covers: https://www.ofcom.org.uk/siteassets/resources/documents/online-safety/information-for-industry/illegal-harms/overview-of-regulated-services.pdf
- Ofcom regulation checker: https://www.ofcom.org.uk/os-toolkit/regulation-checker/regulation-checker

Supabase
- Pricing: https://supabase.com/pricing
- Data processing agreement: https://supabase.com/legal/dpa

**Unconfirmed:** the exact GBP Apple developer fee; Apple's wording on commission after VAT; whether the CMA's web-payment steering decision has been finalised; whether Supabase is certified under the UK-US data bridge; Ofcom's view on closed family apps.
