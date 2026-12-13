# Working on Hubert’s House (for AI assistants)

Two AI assistants work on this repository: **Codex** and **Claude**. They never run at the same time, so they talk through a shared log.

## Start and finish every task with the handoff log

1. **Before you start:** read the latest notes. They say what the other AI just changed, what's half-done, and anything it asked you to do.
   ```sh
   npm run note -- --read
   ```
2. **When you finish** (before committing): leave a note for the other AI. Cover what you changed and why, anything unfinished or risky, and any questions. Commit the log with your change.
   ```sh
   npm run note -- --from codex "Short summary… Claude: please check X."
   ```
   Use `--from claude` if you are Claude. Notes are appended to `docs/AI_HANDOFF.md`, newest at the bottom; never edit earlier entries.

## How changes ship

- `main` is the single source of truth and **deploys automatically** (Hosting, Functions, Firestore rules) through `.github/workflows/deploy.yml` when it changes. **Never deploy by hand.**
- Start every task from the latest `main`, work on your own branch, open a pull request into `main`, and let the household (hanry/Karena) decide when to merge.
- Before pushing: `npm ci && npm --prefix functions ci && npm run check && npm test && npm run build`.
- If a change needs a new Google Cloud permission for the deployer, add it to `scripts/setup-github-deploy.sh` and tell the household to re-run it in Cloud Shell **before** merging, or the deploy fails.

## Things that bite

- **Don't upgrade `google-auth-library` in `functions/` past 9.x.** Firestore’s gRPC layer (google-gax) needs v9. v10 silently dropped the Huckleberry token (`tests/huckleberry-provider.test.js` guards this).
- **New public files must be listed in `scripts/build.mjs`** (images and other binary files go in its `binary` list, which is copied byte for byte). `npm run check` syntax-checks every `.js`/`.mjs` file on its own, and the jsdom UI tests expose every export of the modules they load. A brand-new module still has to be added, in order, to the module lists in `tests/app.test.js` (and `tests/frankie-ui.test.js` / `tests/baby-ui.test.js` where relevant), but its export names don't.
- **`functions/shared/` is generated** by `scripts/share.mjs` (copies app modules the newsletter reuses). Don't edit or commit it; edit the root module instead.
- **The live calendar stays the first thing on Today** (a test enforces it; the household asked for it).
- **Never let a placeholder replace containers that later code fills.** The Frankie page once crashed that way. Toggle `hidden` instead. A global `[hidden] { display:none !important }` rule exists because components set `display:flex`.
- **The signed-in startup path is tested** with a Firebase stand-in as strict as the real SDK (`tests/strict-firebase.js`, used by `fixture({live:true, member:true})` in `tests/app.test.js`). Preview mode never runs that path, so check it when you move code around startup.
- **Preview mode:** `?demo=1` runs the whole app on sample data with no Firebase, iCloud or Huckleberry calls. Use it for screenshots and UI checks.
- **Firestore rules are tested in CI** (`npm run rules`: `scripts/rules-check.mjs` against the Firestore emulator; needs Java). Add cases there with every change to `firestore.rules`.
- **Refactors must not change the screen:** `npm run build && node scripts/visual.mjs capture <dir>` on main and on your branch, then `node scripts/visual.mjs compare <before> <after>` (preview mode, frozen clock, three widths, light and dark, every page). Same machine for both captures.
- Huckleberry is an unofficial, undocumented API (`functions/huckleberry-provider.js`). Keep requests minimal and never log tokens, emails or passwords.

## Map

| Area | Files |
|---|---|
| App shell, events, Firebase wiring | `app.js` (sign-in, Firestore events, startup), `event-window.js` (details, add/edit and checklist windows), `calendar-page.js` (FullCalendar views, search, filters, panels), `recent-events.js` (Recently added on Today and the Calendar page, from `createdAt`/iCloud `CREATED`), `trip-pack.js` (the packing-list offer on trips in the add/edit window; told about opens and date moves by `hh:event-form`), `cloud-calendar.js` (Apple Calendar connection and loading: a week back to the device's **How far ahead to load** choice, in pieces of up to 120 days because the server caps a request near four months; pieces after the first refresh every 30 minutes), `index.html` (Settings is six `.settings-group` sections with a section bar (chips on phones, a list down the side from 1000px) that marks the section you're reading, and a search box; a new card goes in the right group with an `id` and `data-keywords`, the other words people would search for it by), `settings-search.js` (filters the cards; `openSetting(id)` and any `data-open-setting="cardId"` link open Settings at a card; ⌘K lists matching cards), `household.js`, `monitor-mode.js`, `features.js` (starts every part after sign-in on its own; one that fails shows a banner and the rest keep going), `stores.js` |
| Baby tracking, Huckleberry UI | `baby.js` (Today's card, Huckleberry settings, refresh/write; shares a `ctx` with its parts:), `log-sheet.js` (the log window), `nap-bar.js` (its draggable finished-sleep timeline), `night-mode.js`, `recent-logs.js`, `nap-recovery.js`, `baby-model.js` (Purrfect Window, Mia’s Catnap Forecast), `frankie.js` (Frankie page), `frankie-charts.js` (its SVG charts and tables), `day-ring.js` (her last 24 hours as a clock; tap or arrow-key through its sleeps, awake stretches, bottles and the cats’ call, details in the middle), `night-insights.js` + `night-insights-view.js` (Last night tile, Days of the week patterns), `week-story.js` + `story-view.js` (Frankie’s week as story cards), `baby-history.js`, `awards.js`, `prediction-log.js` (scoreboard), `doctor-summary.js` + `doctor-view.js` (For the doctor: her last two weeks, from the Frankie page, ⌘K and a Frankie checkup's details) |
| Smart features | `radio.js` + `radio-view.js` (Hubert’s House Radio: Today's player, Settings card with Claude's writer key, ⌘K), `radio-script.js` (shared: the show's rules and the free line library), `functions/radio.js` (Google voices, shows in `privateRadio`, the `radio` callable, the `radioWriter` address Claude's morning scheduled tasks post to, the 6:40 `radioMorning` fallback) + `functions/radio-facts.js` (the morning email's digest as plain facts), `sleep-sound-settings.js` + `functions/sleep-sound.js` + `functions/sleep-stream.js` (Hush on the Sonos while Frankie sleeps; the sound is `functions/sounds/hush.*` from `scripts/make-hush.py`), `upgrades.js` (quick add, ⌘K, Now & Next tiles, sky, free nights), `reminders-settings.js` + `sw.js` (phone reminders; the service worker only shows notifications, no caching), `ask.js` (Ask the house: questions answered from local data), `quick-add.js`, `smart-home.js`, `free-nights.js`, `sky.js`, `flights.js` (Today's Flights card with each flight's “Leaving from” form, Settings → Flights with Other airports you fly from, the Track button in an event's details), `flight-model.js` (shared with the server: reading AeroAPI, our delay call, leave-by from home, a saved airport (`settings.places`) or the flight's own `leaveFrom`; a place with a Google `placeId` uses the flight's `route` (drive with traffic) and `routePlan` says when to ask again, `busyTravel` the holiday weeks; alerts, when to look again, scoring), `address-search.js` (the address box: saved places, then Google's via the `placeSearch` action), `flight-spot.js` (flight numbers in plans, “track AA 1234 Fri”), `thermostat.js` + `thermostat-view.js` (Devices → Thermostat card and its Schedule window, Settings → Honeywell thermostat, its Now & Next tile and Ask answers), `thermostat-schedule.js` (our day/night schedule's rules, shared with the server; a thermostat switched to heat only has `cool`/`auto` taken out of its modes by the server) |
| Life page (to-dos, groceries, meals) | `household.js` (tabs; `#tasks`/`#groceries`/`#meals` open the right tab), `meals.js`, `meals-view.js`, `meal-ideas.js` (ideas library, BOGO matching), `functions/publix.js` (unofficial Publix weekly ad, store 1588 Carytown by default) |
| Daily content | `daily-content.js`, `jokes.js` |
| Server (Firebase Functions) | `functions/index.js`, `functions/push.js` (phone reminders: subscriptions, what's due, the 15-minute job), `functions/huckleberry-*.js`, `functions/sweetspot-capture.js` (the `babyWatch` job saves SweetSpot for the scoreboard), `functions/caldav.js`, `functions/newsletter.js`, `functions/flights.js` (FlightAware AeroAPI with a monthly cap, FAA airport status, airport forecasts; the `flightWatch` job; drives with traffic) + `functions/maps.js` (Google Places autocomplete and Routes computeRoutes as the service account, `MAPS_CAP` a month), `functions/thermostat.js` (unofficial Honeywell Total Connect Comfort; signs in again at most once per request and never after TCC rejects the password, so the account isn't locked; the `thermostatWatch` job applies the schedule) |
| Setup and deploys | `docs/SETUP.md`, `scripts/setup-github-deploy.sh`, `.github/workflows/` |
