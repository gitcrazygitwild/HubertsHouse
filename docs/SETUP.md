# Activate household sign-in, iCloud, and Huckleberry

The repository is configured for the existing Firebase project **huberts-house**. The live app is **https://huberts-house.web.app**. Authentication, membership rules, and the private calendar functions are deployed as of November 15, 2026. Existing users can start at step 4 to connect their Apple account. Steps 1–3 document provisioning a new deployment. No data migration is required: household events keep using the original `events` collection.

## 1. Enable real household accounts

1. In Firebase Console → Authentication, enable **Email/Password** sign-in.
2. Create one user for hanry and one for Karena, with their own email addresses and passwords. Set passwords outside chat and source control.
3. Add `gitcrazygitwild.github.io` (and any other frontend hostname you use) to Authentication → Settings → Authorized domains.
4. In Firestore Console, create a document for each account at `households/home/members/USER_UID`, where `USER_UID` is the exact UID shown in Authentication. Give it the boolean field `active: true`. Membership can only be managed through trusted admin access; visitors cannot enroll themselves.
5. Deploy `firestore.rules` below before enabling the iCloud UI. They restrict the existing events and new household lists to those members and deny all direct client access to the private connection, assignment, and baby snapshot collections.

These rules are for this household app. If this Firebase project also hosts other applications with additional collections, incorporate their existing rules before deployment.

## 2. Deploy the private calendar service

Firebase Functions requires the project’s Blaze plan. Use an authenticated Firebase CLI session with access to `huberts-house` on your own computer, or an authorized deployment environment. Node 22 is the Functions runtime.

```sh
npm ci
npm --prefix functions ci
npm test
npm run check
firebase login
firebase deploy --only firestore:rules --project huberts-house
```

For a **new deployment only**, create a 32-byte encryption key directly in Secret Manager without placing it in Git or a file. The live project already has `CALENDAR_ENCRYPTION_KEY` version 1; do not run the key-generation command again there:

```sh
openssl rand -base64 32 | firebase functions:secrets:set CALENDAR_ENCRYPTION_KEY --data-file=- --project huberts-house
firebase deploy --only functions:household-calendar --project huberts-house
```

Keep the generated secret intact for existing connections. Rotating it requires reconnecting the Apple and Huckleberry accounts (or a separate credential migration). The Functions service account needs its normal Firestore access and permission to read this secret; Firebase’s deployment prompts establish the secret binding.

The deployed runtime must be able to reach `https://caldav.icloud.com` and Apple's `https://pNN-caldav.icloud.com` calendar shards. The application refuses credentials on other hosts and checks redirect destinations before following them.

The calendar service includes `calendarAssign` for household-only event owners, Frankie accents, and checklists. It requires the same membership and Apple access checks as reading an event, then writes to `privateCalendarAssignments` without modifying Apple. Existing household data needs no migration. Keep this collection when redeploying or reconnecting accounts; assignments use the connected calendar ID and Apple UID, with version checks for concurrent edits. Checklist metadata includes a saved title/date/resource reference so Chores & Lists can display lists outside the loaded calendar window. No checklist text is written into Apple notes or calendar properties. Selected-calendar access limits which saved lists are returned.

## 3. Activate and publish the frontend

Change `calendarServiceEnabled` and `huckleberryServiceEnabled` to `true` in `config.js` only after the service has deployed. There are no private values in that file.

```sh
npm run check
npm test
npm run build
```

Publish the frontend through the repository’s existing GitHub Pages flow, or use the included optional Firebase Hosting configuration:

```sh
firebase deploy --only hosting --project huberts-house
```

The build copies only frontend files into `dist/`. It excludes server code, tests, dependencies and secrets. GitHub Pages can also serve the source root as before.

### Automatic deploys from GitHub

`.github/workflows/deploy.yml` deploys Hosting, Functions and Firestore rules to `huberts-house` on every push to `main`, after `npm run check`, `npm test` and `npm run build` pass. It can also be started from **Actions → Deploy to Firebase → Run workflow** (on `main`).

It signs in with Workload Identity Federation, so no Google key is stored in GitHub. Only this repository's `main` branch can use the `github-deployer` service account. One-time setup, in Google Cloud Shell as the project owner, from a clone of this repository:

```sh
bash scripts/setup-github-deploy.sh
```

The script is safe to re-run. To turn automatic deploys off, disable the workflow in the Actions tab, or delete the `github` workload identity pool in Google Cloud (IAM → Workload Identity Federation).

Re-run the script whenever it gains a permission. The morning newsletter added Cloud Scheduler (`roles/cloudscheduler.admin` and the Cloud Scheduler API); without it, the deploy of the scheduled `morningNewsletter` function fails.

### Morning newsletter

`morningNewsletter` runs at 6:30am America/New_York and emails each active household member (to their Firebase login email) a digest of the home page: Richmond weather and rain warnings, today’s and tomorrow’s plans (household events plus that member’s selected iCloud calendars), Frankie’s current status, yesterday’s sleep and ounces, the nap predictions and scoreboard leader, Monday’s weekly awards, chores due, groceries, free date nights, and the daily quote, fact, word and dad joke. A log document per member per day (`newsletterLog`) prevents duplicates.

1. Pick one Gmail account to send from. Turn on 2-Step Verification for it and create an app password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
2. In **Settings → Morning newsletter**, enter that Gmail address and app password under the sending account. The server checks them with Gmail, then stores the password encrypted with the existing calendar encryption key (`privateNewsletterSender`, server-only). No Cloud Shell secret is needed.
3. Each person chooses whether to receive it, the name to be greeted by, and whether to include the after-dark joke (off by default) — stored server-side in `newsletterPrefs/{uid}`.
4. Use **Send me one now** to preview it in your inbox.

The digest is built from the same modules as the app: `scripts/share.mjs` copies them into `functions/shared/` before tests, builds and deploys (a Firebase `predeploy` step covers manual deploys too). `functions/shared/` is generated and not committed.

### Phone reminders

Settings → **Reminders on this phone** turns on notifications for bins out tonight (7 PM the evening before a pickup), bath night (5:30 PM), Frankie's next bottle (about 20 minutes ahead, while she's awake) and, if a phone turns it on, nap time soon (about 20 minutes before the cats' call for her next nap or bedtime: the average of Hubert's, Mia's and SweetSpot's picks, once per wake-up; it says when they all agree). Each phone chooses its own. Nap reminders start off because they come several times a day.

- On iPhone it works only in the home-screen app (iOS 16.4 or later): Share → Add to Home Screen, open it from there, then Settings → Reminders → Turn on reminders → Allow.
- Nothing to set up on the server: the `reminders` function and the `pushReminders` job (every 15 minutes) deploy with the rest. The signing keys are created on first use in server-only `privateSettings/push`; phones are saved in server-only `privatePushSubscriptions`.
- The bottle reminder uses the copy of Frankie's history the app saves while it's open, and makes one light Huckleberry read only when that copy is over 30 minutes old (and only if a phone wants bottle or nap reminders).

## 4. Connect Apple Calendar in the app

1. Sign in to Hubert’s House with a household account.
2. Open **Settings → Apple Calendar**.
3. At [account.apple.com](https://account.apple.com), create an app-specific password named “Hubert’s House” under Sign-In and Security. Apple requires two-factor authentication for app-specific passwords. Use an app-specific password, not the Apple Account password.
4. Enter the Apple Account email and app-specific password in the app. The password is cleared from the form after submission and is never retained in browser storage.
5. Select the calendars to show and save the selection. No calendars are selected automatically on a first connection.
6. Optionally choose the iCloud calendar under **Default for new events** (saved for this account on this device). When adding an event, choose a writable iCloud calendar in the **Calendar** field. “Hubert’s House” continues to mean an event stored only in the household database.
7. Optionally change **How far ahead to load** (2 months, 3 months, 6 months or 1 year; 6 months unless changed; saved on this device). That's how far ahead Today, search, Recently added and the other cards can see Apple events, starting a week back. The Calendar page loads any other dates when you go to them. The server takes at most about four months per request, so `cloud-calendar.js` asks in pieces of up to 120 days. The first piece refreshes every five minutes and the rest every 30 minutes, or straight away on **Refresh now**, after a change, or when the choice or the calendars change. A later piece that fails keeps its events and tries again on the next check.

Connect each household member’s Apple account under their own sign-in. An iCloud calendar already shared between members can be selected by either member. A tablet left signed in can access that member’s selected calendars; choose a shared household calendar if that is the intended display audience.

**Recently added** (Today, under the two columns, and the Calendar page's "Checklists & recent activity"): plans added in the last 7 days, newest first, with when they were added. `recent-events.js` reads household events' `createdAt` and Apple events' `CREATED` (set by Apple Calendar and by Hubert’s House when it adds one; `functions/ical.js` passes it on as `created`). Apple events are loaded from a week ago up to **How far ahead to load** (6 months unless changed), so one added for further out than that shows once the Calendar page has been browsed that far. A repeating event shows its next date once.

Disconnect removes the encrypted credential from the service without changing Apple events. To revoke the password at Apple as well, delete it at account.apple.com.

## Live acceptance checks

Use a disposable test calendar and event for the initial checks:

- Create an event in Apple Calendar; refresh the dashboard and see it appear.
- Add an event in Hubert’s House using that iCloud calendar; see it appear in Apple Calendar.
- Edit title, notes, date/time, and an all-day span in Hubert’s House; verify the Apple result.
- Change only the owner or Frankie assignment, refresh, and confirm it persists. Repeat on a read-only or recurring Apple event; its Apple details must remain unchanged. An assignment on a recurring event applies to the whole series.
- Open the same event in two sessions, change its assignment in one, and try a different assignment from the stale editor. Confirm the newer assignment survives and the stale session is asked to refresh.
- Open an event editor, edit that event in Apple Calendar, then save the older dashboard editor. Confirm the conflict message and verify the newer Apple version survives.
- Delete the disposable event from either app and confirm it disappears on refresh in the other.
- Verify a repeating event across a daylight-saving transition, including an excluded/moved occurrence. Confirm the app routes recurrence and invitation edits to Apple Calendar.
- Open phone and display sessions, add a grocery item, complete a recurring chore, and confirm the other session updates. Verify that completing the same item from stale sessions reports a conflict.
- Check signed-out reads are denied, a non-member Firebase account is denied, and members cannot directly read `privateCalendarConnections` or `privateCalendarAssignments`.

The deployed functions are ACTIVE with zero minimum instances and a maximum of one instance per function. Build-image cleanup is set to one day. The private Apple connection and the live Apple round trip still require the account owner to connect in the app. Automated tests use simulated provider responses and never contact or modify real calendars. The deployment environment allows Google APIs but blocks direct calls to the public `cloudfunctions.net` URLs, so the live callable response must also be confirmed from the app. These usage controls are not a spending cap.


## 5. Connect Huckleberry in the app

The `huckleberry` callable uses the same existing encryption secret and household membership check as the calendar service. It is deployed with zero minimum instances, at most one instance, and concurrency one. The runtime needs outbound HTTPS/gRPC access to Google Identity Toolkit, Secure Token, and Firestore for Huckleberry’s `simpleintervals` project. The public API configuration is not a credential; each request uses the connected user's Huckleberry ID token, never this project's service account.

1. Open **Settings → Huckleberry** while signed in to Hubert’s House. The connection is shared with every active household member: Karena automatically uses the same connection as hanry and can log entries or manage it.
2. If already connected, no second Huckleberry sign-in is needed. Otherwise, either adult can enter the Huckleberry email/password in that form, never in chat. Apple/Google-only sign-ins need an email/password login established with Huckleberry first. This is a community integration using an undocumented API, not an official Huckleberry partnership; provider changes may interrupt it.
3. Check the baby's IANA time zone (for example `America/New_York`). With multiple child profiles, choose one and save. A single profile is selected automatically.
4. On Home, use **Start sleep / Finish sleep**, **Bottle**, **Diaper**, or **Finished sleep**. Manual entries use the device's time zone, which the dialog displays. Writes go directly to the selected Huckleberry child. Edit/delete existing logs in Huckleberry.
5. Confirm a real intended entry appears in Huckleberry, then change a log there and refresh Home. No real baby logs are created by automated tests or deployment.

The password is cleared from the form immediately and is not stored. Only the ID/refresh session is encrypted, bound to `huckleberry:household:home`, in `privateHuckleberryConnections/household-home`. A normalized snapshot containing only the selected child's recent tracking data is cached in `privateBabySnapshots/household-home`. Both collections still deny all direct client reads/writes. The callable and internal handler check active household membership, and provider child access is rechecked before reads/writes. No credentials or baby logs are saved in browser storage.

The existing single connection is adopted automatically on the first member request, including its selected child, time zone, nap plan, retry receipts, and compatible cached history. Adoption considers only active household members and re-encrypts the session for the household without a new login. The original per-user records remain untouched as a recovery copy and are no longer used by the app. If several active members had different connections, the service asks for an explicit shared sign-in instead of guessing. Disconnect removes the shared credential and cache and keeps a disconnected marker, so the old connection cannot silently reconnect itself. Nothing is deleted from Huckleberry.

Either adult can change the child, time zone, and SweetSpot nap plan, or disconnect/reconnect for the household. These settings also apply to Siri and the newsletter. Visible pages pick up changes on refresh or the normal two-minute check. Settings and log forms carry the connection version they were opened with, so a stale form cannot overwrite another adult's changes or log through a replacement connection. Local Firestore transactions protect adoption, refreshed credentials, cache updates, and receipts; they use this project's service account, not Huckleberry's user token. A removed household member's Siri key no longer grants access.

Visible Home/Settings sessions check at most every two minutes, with history refreshed at most every 15 minutes during passive checks; explicit refreshes and completed writes load fresh history. Background/hidden pages do not poll. Sleep and bottle history reads are bounded to 60 days, with at most 1,000 regular entries and 80 archived batch documents per tracker; reaching a limit marks that history incomplete. Writes use stable request IDs and atomic batches with document-version checks to avoid duplicates and conflicting updates. Finishing sleep checks the timer's UUID/start to avoid stopping a different session. Backdated entries do not replace a newer last-entry summary.

Huckleberry rejects the server SDK's locking read/write transactions when authenticated with the customer's Firebase user token, even though ordinary reads succeed. Saves therefore use ordinary reads followed by an atomic write batch: interval documents are create-only, and tracker updates require the exact `lastUpdateTime` that was read. A conflicting write retries the reads and timer/newest-summary checks up to three times. This prevents partial logs, duplicate entries on retry, and overwriting a timer or summary changed in the Huckleberry app. Permission errors identify whether child lookup, tracking-data loading, or saving failed; only an unauthenticated session recommends reconnecting. Diagnostics contain only the operation, allowlisted reason, and numeric status, never raw errors or account data.

**SweetSpot:** displays the selected stored Huckleberry prediction, with expired/stale states. SweetSpot requires an eligible Huckleberry plan; this connection does not unlock it. Huckleberry can wait until its app opens to recalculate, so refreshing this dashboard is not a promise of a newly calculated time.

**SweetSpot for the scoreboard:** the app saves SweetSpot to `babyPredictions` while it's open and Frankie is awake. The `babyWatch` job (`functions/sweetspot-capture.js`) does the same from the server every 10 minutes from 6 AM to 9:50 PM, with the same rules (daytime wake-ups only, not while she sleeps, never the previous nap's unrecalculated SweetSpot, the latest one wins), so a nap still counts when nobody opened Hubert's House. It makes one light Huckleberry read and does nothing without a household connection.

**Hubert’s Purrfect Window:** a transparent personal-history daytime estimate, independent of Huckleberry's algorithm. It merges overlapping/duplicate sleeps, filters overnight and obvious missing-log gaps, then uses up to 20 recent daytime wake gaps from the last 14 days. It prefers gaps beginning within three local clock hours of the latest wake, falling back to other daytime gaps when needed. At least three gaps across two days are required. The center is the median and the range is the interquartile range extended to at least ±10 minutes. The UI shows sample counts, varied/early patterns, passed windows, missing history, and active sleep. No age-based prescription or population model is claimed; this is a convenience estimate, not medical advice.

If sign-in fails, the time zone does not alter the email/password request. Use `America/New_York` for Eastern time; daylight saving is automatic. Invalid zone names are checked before attempting login. Authentication errors distinguish rejected credentials, temporary throttling (including HTTP 400 rate-limit responses), API restrictions, additional sign-in challenges, and service/network failures. Only allowlisted reason codes and HTTP status are returned as diagnostics and logged; passwords, emails, tokens, and raw provider error payloads are excluded. Check the new error after a single retry before changing account credentials.

This adds no separately billed API or AI model. An existing eligible Huckleberry subscription is still needed for SweetSpot, and ordinary Firebase Blaze usage applies. Instance limits and caching reduce usage but do not impose a dollar cap.

## Family display acceptance checks

- Switch Home between day/week/month, navigate across a month boundary, reload, and confirm the selected view persists.
- Toggle dark mode, reload, and check the event editor, baby forms, and sidebar.
- Enter monitor mode and use every sidebar destination. Return Home and confirm the quote, fact, word, joke, weather, missions, and cat crew remain available.
- Save an event with hanry, Karena, or both plus Frankie. Confirm the adult color and pink stripe in both calendars and after reopening the editor. Other/custom assignments disable Frankie.
- For iCloud events, verify the owner/Frankie assignment survives a save/refresh. These fields are stored in Hubert’s House and do not add an owner or stripe in Apple Calendar.
- Click an empty day in both calendars to create an event; drag across days in either direction and verify the last selected day is included. On the full calendar, long-press then drag for touch selection; Home retains normal touch scrolling and its add buttons.
- Click an event and confirm the editor opens directly. Change its start date and verify duration is preserved; test a timed overnight plan, an all-day multi-day span, and the Today/Tomorrow and duration shortcuts.
- Confirm Frankie appears in the calendar legend and filters to events with Frankie alongside an adult.
- Toggle **U.S. holidays** in Calendar and confirm both calendars update. Check Christmas Eve, Thanksgiving, and an observed holiday; household counts and overlap warnings must remain unaffected.

## Checklist acceptance checks

- Open a household or Apple event, add two checklist steps, and save. In **Chores & Lists → Checklists**, confirm the same steps appear under **From your calendar**. Complete a step there, reopen the event, and verify its completion and calendar progress badge.
- Repeat on a read-only Apple event. Apple details must stay unchanged; the checklist belongs to Hubert’s House. Recurring events share one list for the series, rather than resetting tasks for every occurrence.
- Browse the calendar to a different month and confirm the Apple checklist remains in Chores & Lists. Saved event dates are labeled when the original event is outside the loaded range; a freshly loaded event provides its current title/date.
- Use **New checklist** to create “Clean shower” with several steps. Confirm it adds shared list items and no calendar event. **Add a checklist item** still supports single tasks or another item in a named list. Batch creation is atomic.
- Check source, person, search, timing, and completed filters. Edit an event checklist using **Edit checklist → Save checklist**; canceling leaves the saved list untouched.
- Open a checklist in two sessions, save one, then try a conflicting save from the old editor. Confirm it asks to reopen rather than overwriting the newer checklist.
- Disconnect or deselect an Apple calendar and confirm its saved lists disappear from this session while provider events and saved metadata remain intact.

### Hey Siri, Frankie log

The `siri` HTTPS function (`functions/siri.js`) accepts `POST {text, confirm}` with `Authorization: Bearer <key>` from an Apple Shortcut named **Frankie log**. It parses the text with the app’s own `parseBabyLog` (copied into `functions/shared/` by `scripts/share.mjs`). With `confirm:false` it returns `{speak}` for Siri to read back; with `confirm:true` it saves through the existing guarded Huckleberry write path and returns what was logged. Requests use the shared household Huckleberry connection as the key’s owner, whose active membership is checked on every request. A stable request ID per key, text and 10-minute slot keeps a double-run from saving twice.

1. In **Settings → “Hey Siri, Frankie log”**, press **Make my Siri key**. The key is shown once; only its SHA-256 is stored, in server-only `siriKeys`. **Make a new key** replaces it; **Turn off Siri** deletes it.
2. Follow the on-screen steps to build the shortcut (Ask for Input → Get Contents of URL → Get Dictionary Value `speak` → Choose from Menu Yes/No → confirm request → Show Result).
3. Say “Hey Siri, Frankie log”, then for example “5 ounces at 5:15”, then “Yes”.

Treat the key like a password: anyone who has it can log entries for Frankie. Revoke it from Settings if a phone is lost.

### Shared Apple Calendar

`functions/calendar-share.js` lets a member without their own Apple connection use the one connection another active member shares (`shareWithHousehold`, default on; reconnecting keeps the choice). Every calendar endpoint resolves the connection through it. A borrowing member sees only the owner's selected calendars (no Apple URLs or credentials) and can read, create, edit and delete events and household assignments on them; `calendarSelect`, `calendarDisconnect` and `calendarShare` are owner-only. The Apple credential stays encrypted to its owner. If two members share connections, nothing is guessed: the member is asked to connect their own account. Turn sharing off in **Settings → Apple Calendar**.

## 6. Devices page: Philips Hue and Sonos (optional)

The Devices page works right away as an app launcher: each tile opens that company's own app (Litter-Robot, PetLibro, Schlage, eufy, Dreo and the rest), where each of you is already signed in. Tap ⋯ on a tile to point it at a different link, such as a Shortcut (`shortcuts://run-shortcut?name=Open%20Whisker`). Those links are saved on each device.

Lights and music are controlled in the page itself through the official cloud APIs. Each company asks the household to register a free developer app once:

1. **Philips Hue:** at <https://developers.meethue.com/my-apps/>, choose **Add new Hue Remote API app**. Set the **Callback URL** to `https://us-central1-huberts-house.cloudfunctions.net/smartHomeAuth`. Copy the ClientId and ClientSecret into **Settings → Philips Hue and Sonos**, save, then tap **Connect Philips Hue**. The Hue bridge must be online.
2. **Sonos:** at <https://developer.sonos.com/>, create a **Control Integration** and add an API key whose **Redirect URI** is the same address. Copy the Key and Secret into Settings, save, then tap **Connect Sonos**.

How it works (`functions/smart-home.js`):
- App details and tokens are encrypted with `CALENDAR_ENCRYPTION_KEY` in `privateSmartHome/{hue|sonos}`.
- Sign-in state lives in `privateSmartHomeState/{nonce}`. It is single-use and expires after 10 minutes.
- Both collections are server-only under the catch-all rule.
- Tokens refresh automatically. Because Secret Manager isn't used, a deploy never fails while these are unset.

**Play music** (Devices → Sonos → Music): tiles for the household's **Sonos Favorites** and **Sonos playlists**, with artwork and the service (for example "Spotify"). Pick a room (remembered on this device; otherwise what's playing, otherwise the first) and tap a tile.
- Spotify music gets here through the Sonos app: open a playlist, album or station, tap ⋯ and choose **Add to Sonos Favorites**. Then tap ↻ on the card. No Spotify developer app or extra sign-in is needed.
- Server: `sonosDevices` lists `/favorites` (up to 48, https artwork only) and `/playlists` (up to 24). The `favorite` command loads a favorite; the new `playlist` command loads a playlist with `action:'REPLACE'`. It uses the first Sonos household that has speakers, because an account can list an old, empty one first.
- Searching all of Spotify isn't built. It would need a Spotify developer app and Spotify Connect, and Sonos speakers often don't show up there.

### Sleep sound on the Sonos

Once Sonos is connected, **Settings → Frankie → Sleep sound on the Sonos** plays "Hush" on the speakers while Frankie sleeps. Choose whether it plays automatically, the volume (default 20) and which speakers (default: every speaker). Today's baby card gets a 🔊 Hush button; while Hush plays, tapping it opens a small panel with Quieter, Louder (steps of 2, from 5 to 60) and Stop. A volume change is saved as the new setting and applied to the playing speakers. So is a volume changed on the Sonos itself (the Sonos app or a speaker's buttons) while Hush plays: the watch notices it within a couple of minutes, and stopping notices it too, as long as the speakers agree on one volume. (Before December 2026, every start reset the saved settings to volume 20, every speaker and automatic, because the start overwrote the whole settings document.)

- **The sound** is `functions/sounds/hush.aac` plus `hush.json`, made once by `python3 scripts/make-hush.py` (needs numpy and ffmpeg). It is steady noise between pink and brown, from 35 Hz to about 4.5 kHz, with no hiss, music or swells. A 5-minute cycle repeats seamlessly after a 30-second fade-in. The pieces are AAC-LC, 32 kHz mono, 15 seconds each.
- **The stream** is `sleepStream` (`functions/sleep-stream.js`), a public HTTP function that serves a live HLS stream: `/<start>/live.m3u8` and `/<start>/<n>.aac`. It keeps no state, holds nothing private and ends 16 hours after it starts. Sonos's Control API only plays live streams through `loadStreamUrl`, so it can't be a plain file.
- **The control** is `sleepSoundControl` (`functions/sleep-sound.js`), with settings and state in server-only `privateSleepSound/home`.
  - **Start:** it notes each chosen speaker's group and volume, groups the speakers, sets the volume, then creates a playback session and loads the stream.
  - **Stop:** it turns the volume down in two steps, pauses, and puts the groups and volumes back. If someone has started playing something else on those speakers, stop leaves it alone.
  - **Replaced or stopped:** music put on the speakers from the Sonos app, AirPlay or Spotify (playing or paused) replaces Hush without telling us, and so does pausing Hush in the Sonos app or on a speaker, or the speakers giving up on the stream. So while Hush is "playing", the speakers are checked at most every 100 seconds: by the watch job (even when Huckleberry doesn't answer), by Today while it's open, and always by **Play now**. A check is one groups read, then a `playbackMetadata` and a `playback` read per group with our speakers, plus each speaker's volume. When every such group shows something else, Hush counts as stopped (`stoppedBy:'replaced'`); when none of them is playing Hush (paused or idle), `stoppedBy:'paused'` or `'idle'`. The speakers are left alone. The card says music took over, **Play now** starts Hush again, and the next sleep starts it automatically. The same sleep doesn't take the speakers back from the music. Before this, the saved "playing" could last up to 16 hours, which kept the Today button on "Hush on" and blocked Play and the next sleep.
  - A Sonos refusal now shows Sonos's own reason (`Sonos said no (499, ERROR_…)`), so a failure on the card says why.
- **Automatic:** the Huckleberry handler reports Frankie's sleep timer (`onSleep`) when a sleep starts or stops in Hubert's House or by Siri, and on every snapshot. The `sleepSoundWatch` job also reads just her sleep timer every 2 minutes while the sleep sound is on automatic (or playing) and Sonos is connected (one Huckleberry document read; the sign-in is only saved again when it was refreshed). So a sleep started or stopped in the Huckleberry app turns Hush on or off within about 2 minutes, with nobody opening Hubert's House. It plays once per sleep. Stopping it by hand during a sleep keeps it off until the next one.

## 7. Birthdays from Apple Contacts (optional)

Apple's "Birthdays" calendar is generated on each device from Contacts, so it never appears in the iCloud calendar list.

To turn birthdays on:
- The member who connected Apple Calendar turns on **Settings → Birthdays from Apple Contacts**.
- The server then reads the `BDAY` field from iCloud Contacts over CardDAV (`functions/carddav.js`), using the same app-specific password.

How the data is handled:
- Only names and dates are kept, cached for 12 hours in the server-only `privateBirthdays/{uid}`.

Where birthdays show up:
- On the calendar, with a "Birthdays" switch per device.
- On Today's week strip.
- In the morning email: today's birthdays at the top, and the rest of the week under "Around the house".
- If that member's calendars are shared with the household, the birthdays are shared too.

## 8. Litter-Robot (optional)

To connect:
- In **Settings → Litter-Robot**, sign in with the Whisker app's email and password.
- The password is used once for Whisker's own (Amazon Cognito) sign-in. Only the encrypted session is stored, in the server-only `privateLitterRobot/household`.
- If Whisker ends the session, Settings asks for a new sign-in.

How it works:
- `functions/litter-robot.js` follows the community library Home Assistant uses (pylitterbot): the Litter-Robot 4 GraphQL API, the Litter-Robot 3 REST API, and pet profiles.
- This is unofficial, so a Whisker app update can interrupt it.
- Readings are cached for 2 minutes.

Where it shows up:
- **Devices page:**
  - waste drawer and litter level;
  - **Clean now**;
  - each cat's visits today and this week, latest weight and 30-day change, from SmartWeight pet profiles.
- **Now & Next:** a note when the drawer is 90% or more full.
- Litter-Robot 5 isn't supported yet.

## 9. PetLibro feeders (optional)

Before connecting:
- PetLibro allows one signed-in session per account. Make a second PetLibro account (for example `you+house@gmail.com`) and share the feeders with it from the main app.
- Then connect that second account in **Settings → PetLibro feeders**.

How the login is kept:
- PetLibro tokens expire with no refresh token, so the password's MD5 (what PetLibro's login takes) is stored encrypted to sign in again.
- The plain password is never stored.
- Everything lives in the server-only `privatePetLibro/household`.

How it works:
- `functions/petlibro.js` follows the community clients (Home Assistant's PETLIBRO integration, `petlibro-api`).
- Endpoints: `/member/auth/login`, `/device/device/list`, `/device/device/realInfo`, `/device/data/grainStatus` and `/device/device/manualFeeding`.
- This is unofficial and unverified from CI. Only field names (never values) are logged as "PetLibro fields", so the parser can be adjusted.

Where it shows up:
- **Devices page:** food low, outlet blocked, battery, today's portions and meals, and **Feed now** (1–4 portions).
- **Now & Next:** a note when food is low or the outlet is blocked.

## 10. Flights (optional)

What it does:
- **Today → Flights:** each tracked flight, with its status, gate, and when to leave for the airport. Also our own call on whether it'll be late, and why.
- **Now & Next:** a tile from a day and a half before takeoff until an hour after landing.
- **Calendar:** flight numbers in plans (for example "AA 1234" or "Delta 88") get a **Track** button, on Today and in the plan's details. Nothing is tracked until someone taps it.
- **Quick add and ⌘K:** "track AA 1234 Fri" also starts tracking.
- **Ask the house:** "when is our flight?" answers from what's tracked.
- **Phone reminders:** sent for flights you track (the ✈️ Flights choice under Reminders, on by default):
  - delays of 15 minutes or more, and back on time;
  - gate changes;
  - cancellations and diversions;
  - our call turning to high risk;
  - landings, with the bag carousel;
  - "leave for the airport" 15–30 minutes before the leave-by time.

Connect FlightAware:
1. Make a FlightAware account and open **AeroAPI**. Choose the **Personal** tier. It's for personal, non-commercial use and comes with a small free monthly credit.
2. Under **API Keys**, create a key.
3. In the app, open **Settings → Flights**, paste the key and save.
   - The key is checked with one test lookup.
   - It's stored encrypted (the `CREDENTIAL_ENCRYPTION_KEY` secret) in server-only `privateFlightSettings/home`, and is never logged.

Settings:
- **Home airport:** default RIC. The leave-by time only applies to flights from it.
- **Drive** (default 25 min) and **time at the airport** (default 90 min) set the leave-by time.
- **Monthly lookup cap** (default 400):
  - Every AeroAPI request counts against it, before it's made.
  - At the cap, flights stop updating until next month or until it's raised.
  - A flight typically uses about 30–45 lookups. Check FlightAware's pricing page for current per-lookup costs.

How it looks things up:
- `flightWatch` runs every 15 minutes (`functions/flights.js`). It looks again only at flights that are due (`nextCheck` in `flight-model.js`):

  | Before takeoff | Looks every |
  |---|---|
  | More than 2 days | Nothing yet (AeroAPI lists flights about two days ahead) |
  | 1–2 days | 12 hours |
  | 6–24 hours | 3 hours |
  | 2–6 hours | 30 minutes |
  | Last 2 hours | 15 minutes |
  | In the air | 45 minutes, then 15 near landing |

  It stops after the flight arrives or is cancelled.
- In the last 5 hours it also looks up the flight bringing your plane (`inbound_fa_flight_id`). That arrival plus a turnaround (30 min regional, 40 narrow-body, 60 wide-body) gives the earliest it can leave.
- The free sources need no key:
  - **FAA airport status** (`nasstatus.faa.gov/api/airport-events`) for ground stops, ground delays, departure/arrival delays and closures, within 8 hours of takeoff;
  - **airport forecasts** (TAFs from `aviationweather.gov`) at both ends, within about 30 hours.
- Each call is saved on the flight. Once it leaves, the last call made an hour or more before is scored: "within 15 minutes" counts as a hit. Today shows the running record.
- Finished flights are deleted after 120 days.

Data and permissions:
- `flights/{id}` (id like `aa1234-2026-12-11`): members can read; only the server writes.
- `privateFlightSettings/home`: server only.
- No new Cloud permission or secret is needed.
- The AeroAPI, FAA and forecast parsing was written defensively without live access from CI. If a field looks wrong, compare it with a real response before changing the model.

## 11. Honeywell thermostat (optional)

What it does:
- **Devices → Thermostat:** each thermostat on the account, with the temperature and humidity inside and what it's doing (heating, cooling, idle). You can:
  - change the heat and cool setpoints with − and ＋ (sent when the tapping stops);
  - switch the mode (heat, cool, auto, off) and the fan (auto, on, circulate), where the thermostat supports them;
  - resume the schedule after a change, or keep a temperature until you change it.
- **Now & Next:** a 🌡️ tile when a thermostat is offline, or the house is below 60°F or above 85°F.
- **Ask the house:** "how warm is it inside?" or "is the heat on?" answers from the last reading.
- **Schedule** (each thermostat's **Set a schedule** / **Edit schedule** button): warmer by day, cooler at night. Up to 6 times a day, each for every day, weekdays or weekends, with a heating and a cooling temperature.
  - At each time, the server sets the thermostat and holds it there until the next time (a permanent hold), so the thermostat's own program is paused while it's on. A change by hand lasts until the next time.
  - It uses whichever temperature fits the mode (heat, cool, or both in auto), and waits while the system is off.
  - Turning it off puts the thermostat back on its own program.
  - A heat-only house: untick **Downstairs has air conditioning** (one switch per thermostat) in **Settings → Pets & devices → Honeywell thermostat**. Cool and Auto then disappear from the card, and the schedule only asks for a heating temperature (the cooling one is kept but never sent while the system is in heat). The window's "No air conditioning?" link opens that switch. It's saved as `cooling` (thermostat id → false) in `privateThermostat/schedule`, and the server removes `cool`/`auto` from that thermostat's modes before sending them to either phone. Only thermostats TCC says can cool get a switch.
  - The `thermostatWatch` job runs every 5 minutes in Richmond time. It sends a time to TCC once, when it comes round, and reads one document otherwise. A change that fails (an offline thermostat, say) gets four tries, at least 10 minutes apart, and the card says what went wrong. It stops entirely while TCC needs reconnecting, and reconnecting sends the current time again.

Connect it:
1. Use the account from the **Total Connect Comfort** app (`mytotalconnectcomfort.com`). Newer thermostats set up in the **Honeywell Home** app (T5, T6, T9, Lyric) use a different system and won't show up.
2. In the app, open **Settings → Pets & devices → Honeywell thermostat**, enter the email and password, and tap **Connect thermostat**.
   - TCC has no tokens or app keys, so the email and password are stored encrypted (the `CREDENTIAL_ENCRYPTION_KEY` secret), with TCC's session cookies, in server-only `privateThermostat/home`. They're used only to sign back in when TCC signs the house out, and are never logged.

How it works (`functions/thermostat.js`, the `thermostat` callable):
- It's unofficial: the same Total Connect Comfort website calls Home Assistant uses (`/portal` sign-in, `GetLocationListData`, `CheckDataSession`, `SubmitControlScreenChanges`). A change on Honeywell's side can break it.
- Readings are cached for 2 minutes, so both phones share one lookup. Devices refreshes every 3 minutes while it's open.
- To avoid locking the TCC account, it signs in again at most once per request, never within 3 minutes of the last sign-in, and stops trying altogether when TCC rejects the password. Settings then asks you to connect again.
- Only the names of TCC's fields are logged (as "TCC fields"), never the values, the email or the password.
- `privateThermostat/home` and `privateThermostat/schedule` (the schedule and how each time went): server only. No new Cloud permission or secret is needed.
- It was written without live access to TCC from CI. If a reading looks wrong, compare it with a real `CheckDataSession` response before changing `readThermostat`.
