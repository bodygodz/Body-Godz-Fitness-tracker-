# Curly Gurl Fitness audit

Reviewed the static app, the modules it loads, `supabase/*.sql`, the beta and wearable edge functions, and the live project `igqxmqirscpurssbuacu` (function bodies, grants, policies, advisor). No production accounts were created. The SQL in `supabase/migrations/20261205183000_security_audit.sql` has not been applied.

Headless Chrome against a local static server (no signup submitted): the home screen, an invite link, and the beta page loaded with no JavaScript exceptions. The beta page called the public `beta_spots` read and showed 10 spots left. `prefers-reduced-motion` paused the welcome reel. `node --test *.test.js`: 48 passed. `node --check` on the main page script passed.

## 1. Critical Bugs

### 1.1 Meals and workouts were one blob for every account on the phone

**Why.** `nicFitnessTracker.v1` held every sign-in's meals, workouts, and check-ins. `curlyGirlFitness.lastSave.v1` was one clock for the whole browser. Signing in as someone else kept the previous person's `S` in memory. If the new account had no `private_logs` row, `pullPrivateLog` uploaded that memory. If the shared clock was newer than the server, the new account's server log was left behind and the next save overwrote it.

**Where.** `index.html` `KEY` at line 3669, `save` at line 4297, `pullPrivateLog` at line 16870.

**Corrected code.** `account-sync.js` picks a key per account id and decides push, pull, or skip. `adoptTracker` (line 4306) saves the account that is leaving, loads the account that is entering, and lets only the first account claim the old shared blob. A later account with no server row and no scoped copy skips the upload. `enterAccount` and `restoreRememberedSession` call `adoptTracker` before any cloud write. `pushPrivateLog` returns when the in-memory account id is not the session user, and while a trainer is viewing the client screens.

**Status.** Fixed. Verified with `account-sync.test.js` (claim rules and the skip/push/pull choice) and a syntax check of `index.html`. Two real accounts were not signed in against production, so the browser was not used to watch a live overwrite.

### 1.2 The role lock on main is the one to keep

**Why.** The commits that landed during this review (`role-guard.js`, view-as banner, `supabase/lock-profile-role.sql`) already stop the menu from rewriting `AUTH_KEY`. `switchSignedInSide` asks `RoleGuard.sideAllowed(serverRole, role)`. A client cannot open the trainer side. A trainer can open client screens only through view-as, which stores `viewAs` and restores the trainer tracker on exit. `save()` returns immediately while that view is on, so the client's meals are not written onto the trainer. Login uses `resolveProfileRole` and stores that role, not the toggle.

**Where.** `role-guard.js`. `index.html` `switchSignedInSide`, `enterViewAs`, `exitViewAs`, `persistIdentity`. `supabase/lock-profile-role.sql`.

**Corrected code.** None beyond keeping that code through the merge. Sign-out now clears `viewAs` and restores the trainer snapshot before `adoptTracker` parks the local tracker, so a sign-out during view-as does not save the client's in-memory meals under the trainer's key.

**Status.** Reviewed on the current main. The view-as sign-out path is fixed in `stopLiveListeners`. Not clicked in a signed-in browser. The database half (`lock-profile-role.sql`) is not applied. See 1.6.

### 1.3 `cgf_notify_new_account` is callable without a login

**Why.** It is an `AFTER INSERT` trigger on `auth.users`. The body is `SECURITY DEFINER`, `search_path` is pinned to `public, vault, net`, and it reads `vault.decrypted_secrets` for `resend_api_key`, then posts to Resend. Postgres grants `EXECUTE` to `PUBLIC` by default, so `anon` and `authenticated` can call it at `/rest/v1/rpc/cgf_notify_new_account`. A direct call has no `NEW` row and the inner handler swallows the error, so it is a poor mail bomb, and it still exposes a vault-reading definer function on the public API.

**Where.** Live function `public.cgf_notify_new_account()`. It is not in an older repo SQL file. Trigger: `cgf_notify_new_account` on `auth.users`.

**Corrected code.** `supabase/migrations/20261205183000_security_audit.sql` lines 16–17:

```sql
revoke all on function public.cgf_notify_new_account() from public, anon, authenticated;
grant execute on function public.cgf_notify_new_account() to supabase_auth_admin;
```

`supabase_auth_admin` keeps `EXECUTE` so the signup trigger still runs.

**Status.** Needs SQL. Not applied.

### 1.4 Any signed-in client can attach themselves to any trainer

**Why.** `trainer_clients` allows `INSERT` for `authenticated`, and policy `cgf links insert` only checks that `client_id` is the caller and the target profile's role is `trainer`. The invite code is not required. `cgf_join_trainer` checks the code, and the table policy bypasses it.

**Where.** Live policy `cgf links insert` on `public.trainer_clients`. The same policy was in the unused setup script in `index.html` (now removed from that script around line 9320).

**Corrected code.** Migration lines 89–91 drop the policy and revoke `INSERT` from `anon` and `authenticated`. Joins stay on `cgf_join_trainer`, which is `SECURITY DEFINER` and still inserts. The page only selects `trainer_clients`; it does not insert the link itself.

**Status.** Needs SQL. Not applied.

### 1.5 Every signed-in account can read every session file

**Why.** Policy `cgf sessions read` is `using (true)`. Storage policy `cgf session media read` is `bucket_id = 'session-media'`, so any signed-in account can list and download every object in that bucket, including training videos. The upload toast says the file is shared with signed-in clients. The policies share it with every account in the project.

**Where.** Live policies on `public.session_uploads` and `storage.objects`. The page reads them in `loadSharedSessions` (`index.html` around line 16652).

**Corrected code.** Migration lines 341–376. The trainer who uploaded the file can read it. A client linked to that trainer can read it. Other accounts cannot.

**Status.** Needs SQL. Not applied. This narrows who sees group and training sessions to the uploader and their linked clients.

### 1.6 A brand-new trainer signup is still stored as a client until the role-lock SQL runs

**Why.** Live `cgf_ensure_profile` stamps an empty `cgf_role` to `client` and does not install `cgf_handle_new_user`. Signup sends the chosen side only in `user_metadata`. The unapplied file `supabase/lock-profile-role.sql` creates the profile once from that signup metadata, then ignores later edits to `user_metadata`, and a trigger rejects a signed-in `profiles.role` change. On 5 Dec 2026 the live data had 20 trainer profiles, 17 client profiles, and 0 profiles whose signup choice disagreed with the stored role.

**Where.** Live `public.cgf_ensure_profile()`. Fix file `supabase/lock-profile-role.sql`.

**Corrected code.** That SQL file. The audit migration does not copy it, so the two cannot drift. Apply the lock file as well as the migration.

**Status.** Needs SQL. Not applied. No mass role update.

### 1.7 `pullPrivateLog` wrote the shared blob back to the global key

**Why.** Even after a newer server row was copied into memory, the page saved it with `localStorage.setItem(KEY, ...)`, which is the shared key, and stamped the shared clock. The next account then treated that write as its own recent edit.

**Where.** `index.html` `pullPrivateLog` at line 16870.

**Corrected code.** The pull writes `AccountSync.storageKey(KEY, session.user.id)` and `AccountSync.stampKey(session.user.id)`.

**Status.** Fixed. Covered by the same account-sync tests as 1.1. Not exercised against a live `private_logs` row.

## 2. Logic & Edge Cases

### 2.1 Invite: self, second trainer, used code, trainer joining, expired code

**Why.** Live `cgf_join_trainer` requires a signed-in client and a code that exists. It does not reject the trainer's own id, a trainer profile on the invite, or a client who already has a different trainer. A second `trainer_clients` row is allowed because the primary key is `(trainer_id, client_id)`. Two clients claiming one code is safe: the `claimed_by is null` update locks the row. Codes do not expire on the server. The phone forgets a pending code after 14 days (`invite-link.js` `PENDING_MS`). That does not invalidate the code.

**Where.** Live function, also `supabase/invite-claim.sql`. Client helper `InviteLink.joinDecision`.

**Corrected code.** Migration `cgf_join_trainer` (about line 93) raises for a short code, a missing trainer role, `tid = auth.uid()`, and an existing link to a different trainer. The same trainer is idempotent. `inviteProblemText` maps those errors. `joinDecision` is what the page checks before the RPC when it already knows the role and code.

**Status.** Client checks fixed and verified in `invite-link.test.js`. Server checks need SQL, not applied. Expiry of issued codes needs an owner decision. The current design keeps every code reserved.

### 2.2 Remove client leaves the chat open

**Why.** `cgf_remove_client` deletes the `trainer_clients` row and clears `private_logs.trainer_id` and `invites.claimed_by`. Message and video inserts only check that the caller is on the conversation. The conversation row remains, so both people can keep sending.

**Where.** Live `cgf_remove_client` and policies `cgf messages insert`, `cgf videos insert`.

**Corrected code.** Migration recreates those insert policies with a join to `trainer_clients`, deletes the matching `client_assignments` row inside `cgf_remove_client`, and leaves old messages readable. `supabase/remove-client.sql` and `supabase/direct-chat.sql` match that.

**Status.** Needs SQL. Not applied.

### 2.3 A file labeled `application/octet-stream` passed the video check

**Why.** `DirectChat.videoProblem` treated `application/octet-stream` as a video and did not look at the extension. The coach-videos bucket allows that MIME. `uploadCoachVideo` forwarded the type. A non-video could be stored and later opened from a signed URL.

**Where.** `direct-chat.js` `videoProblem` and `uploadContentType`. `index.html` `videoUploadType` around line 9827, used at the upload around line 10038.

**Corrected code.** Empty or `application/octet-stream` is accepted only with a known video extension. The upload `Content-Type` is a real `video/*` type. The migration removes `application/octet-stream` from the bucket allow list.

**Status.** Client rule fixed and verified in `direct-chat.test.js`. Bucket change needs SQL, not applied.

### 2.4 View-as-client keeps the trainer role and blocks the client's own logs

**Why.** `RoleGuard.viewAsAllowed` requires a trainer and a linked client. `writeMode` leaves assignment and message editable and makes weight, meals, check-ins, workout logs, photos, and profile read-only. `exitViewAs` restores the trainer snapshot. The banner is `viewAsBanner` with `viewAsExit`. A refresh reads `VIEW_AS_KEY` only when `serverRole` is trainer.

**Where.** `role-guard.js`. `index.html` `enterViewAs`, `exitViewAs`, `blockOwnedWrite`.

**Corrected code.** None in the guard. Sign-out restores the snapshot first (1.2).

**Status.** Reviewed. Unit tests in `role-guard.test.js`. The banner was not clicked while signed in.

### 2.5 A dead session stayed on screen until some later request failed

**Why.** `sbAuth` turned a 401 into a generic error and left `AUTH_KEY` in place. `getSession` can return a token the server has already rejected.

**Where.** `index.html` line 16819.

**Corrected code.** The first 401 signs out, clears the local auth keys, drops realtime channels, and toasts "Your session expired. Sign in again." A flag stops a burst of 401s from repeating that.

**Status.** Fixed, not verified. No expired production session was created.

### 2.6 Realtime channels and timers stayed after sign-out

**Why.** `endSession` called `auth.signOut` and did not `removeChannel` on the note, chat, video, or pair channels. `ensureNoteChannel` returned immediately when any channel object existed, so a second account kept the first account's filter. `notePoll` was reset only inside that function.

**Where.** `stopLiveListeners`, `index.html` line 16199. `ensureNoteChannel` now compares `noteChannelUser` to the session id and removes the previous channel.

**Status.** Fixed, not verified against a live Realtime socket. Sign-out was not clicked in the browser.

### 2.7 Double submit on chat, invites, signup, and login

**Why.** `run()` started the promise and left the button enabled. A second tap sent another message, minted another invite, or started a second signup.

**Where.** `runBusy`, `index.html` line 9800. Wired to add-client, join, send message, video send, signup, and login. Chat file upload uses `chatVideoBusy`.

**Status.** Fixed, not verified with a double click in the browser. The beta page already disables its button for the request.

### 2.8 Beta signup can be filled by a script

**Why.** `beta_signup` and `beta_waitlist` are public on purpose. Name and email are checked, duplicates hit a unique index, and the last beta spot is serialized with `pg_advisory_xact_lock(872341001)` inside `beta_signups_before_write`. Nothing limits how many different emails one address can submit. Ten calls take every spot. Waitlist rows are uncapped.

**Where.** Live `beta_add`. Page `beta/index.html` `applyStatus`.

**Corrected code.** The migration adds `beta_signup_attempts` (RLS on, no grants) and stops an IP after 5 attempts an hour. Missing request headers fail open so a header outage does not close signup. The page shows the `rate_limited` message on the email field.

**Status.** Page text fixed, not verified against a live rate-limit response (production was not spammed). The cap lock and the table grants need SQL, not applied. The 10-spot race is already correct in the live trigger.

### 2.9 `beta_settings` and `beta_signups` have RLS and no policies

**Why.** That is deny-all for `anon` and `authenticated`. The advisor reports it as info. `beta_add` is revoked from `anon`, `authenticated`, and `service_role`. The public page calls `beta_spots`, `beta_signup`, and `beta_waitlist` only. Those return a count or a status, never the roster. Confirmed live: `anon` cannot execute `beta_add`.

**Where.** `supabase/beta-signups.sql` lines 93–101 and the revoke on `beta_add`.

**Corrected code.** None. Adding a policy would open the roster.

**Status.** Reviewed. Leave the tables with RLS and no policies.

### 2.10 Signed-in security-definer functions that should stay callable

Each one is flagged because signed-in users can execute a `SECURITY DEFINER` function. The bodies were read on the live database. `search_path` is pinned to `public` on all of them.

| Function | Check in the body | Change |
| --- | --- | --- |
| `cgf_mark_notifications_read` | `auth.uid()` required. Update is `recipient_id = auth.uid()`. Other people's ids are a no-op. Null ids marks the caller's unread rows. | Keep `EXECUTE` for `authenticated`. |
| `cgf_own_role` | `select role from profiles where id = auth.uid()`. | Keep. |
| `cgf_remove_client` | Caller must be a trainer linked to that client. Cannot target self. | Keep, plus the assignment delete in the migration. |
| `cgf_save_assignment` | Caller must be the linked trainer. Client role is checked. Null workouts keep meals and the reverse. | Keep, and reject a payload over 200000 bytes. Needs SQL. |
| `cgf_join_trainer` | Caller must be a client. | Keep, with the extra checks in 2.1. Needs SQL. |
| `cgf_ensure_profile` | `auth.uid()` required. Live body still defaults an empty `cgf_role` to client. | Replace by applying `lock-profile-role.sql`. Needs SQL. |
| `beta_spots`, `beta_signup`, `beta_waitlist` | Public by design. `beta_add` stays revoked. | Keep `EXECUTE` for `anon` and `authenticated`. |

`cgf_push_notification` and the notify triggers are already revoked from `anon` and `authenticated`.

**Status.** Reviewed. The grants that change are only in the migration.

### 2.11 Leaked-password protection is off

**Why.** The security advisor reports Auth is not checking passwords against Have I Been Pwned.

**Where.** Dashboard only. Authentication → Providers → Email → Password security.

**Corrected code.** No SQL. Turn on "Prevent use of leaked passwords".

**Status.** Needs an owner toggle. Listed in the migration header.

### 2.12 `pg_net` is in the public schema and cannot be moved

**Why.** The advisor wants the extension out of `public`. On this project `pg_net` 0.20.4 has `extrelocatable = false`. `ALTER EXTENSION pg_net SET SCHEMA extensions` fails. The HTTP functions already live in schema `net`, which is what `cgf_notify_new_account` calls. Dropping and recreating the extension would break that trigger.

**Where.** `pg_extension` row for `pg_net`.

**Corrected code.** The migration explains this and does not move the extension.

**Status.** Needs an owner decision only if Supabase later ships a relocatable build. Do not drop it.

### 2.13 Quick invite reused the oldest code, including one a client had already claimed

**Why.** `ensureQuickInviteCode` loaded invites oldest-first and showed the first code again. After a code is claimed, the next person who scans that QR is rejected. The text share still sends one link (`sharePayload` has no separate `url`). The QR is drawn on a canvas (`InviteQr.draw` at error correction H) and the trainer photo or initials sit in `drawCenterMark`. The name is `textContent` and an `aria-label`, not HTML.

**Where.** `index.html` `ensureQuickInviteCode` and `paintQuickInviteQr`. `invite-qr.js`.

**Corrected code.** The query now selects `claimed_by` and keeps only unclaimed codes, newest first. A remembered code is reused only if it is still unclaimed. If every code is claimed, it mints a new one. If the column is missing, it falls back to the previous remembered-or-mint path.

**Status.** Fixed in the page. Not verified by scanning a code. The canvas path was not opened in the browser because that requires a trainer session.

### 2.14 Chat and names are escaped. No service key is in the repo

**Why.** `esc` encodes `& < > " '`. Message bubbles use `esc(m.body)`. Notification rows use `esc` on title and body. The beta done-state uses `textContent`. Video notes are `textContent`. A search of the repo found no `service_role` JWT and no `sb_secret_` value. The browser key is the publishable key `sb_publishable_BF_Sqfkxz78CNzAZCHOQcw_jPp5tb5z`, which is the intended public key. `index.html` refuses a key that starts with `sb_secret_`.

**Where.** `esc` near `index.html` line 4243. `paintMessages` builds bubbles with `esc(m.body)`. Beta page `beta/index.html`.

**Corrected code.** None for XSS or the key.

**Status.** Reviewed. Chat HTML injection of a message body did not reproduce from the source. Not verified by posting a message to production.

### 2.15 The service worker never dropped an old worker

**Why.** `sw.js` registered a fetch handler and did not cache, so it was not serving stale HTML. It also did not call `skipWaiting`, so a previous worker could stay in control until every tab closed.

**Where.** `sw.js`.

**Corrected code.** `install` calls `skipWaiting`. `activate` calls `clients.claim`. Fetch still does not cache.

**Status.** Fixed. The local page loaded the new worker script. A previously controlling production worker was not updated from this environment.

## 3. Code Quality & Performance

### 3.1 A full SQL setup script ships inside every page

**Why.** `SETUP_SQL` in `index.html` (starts at line 9216) is never read by the page. It is still parsed on every visit. The old draft granted `anon` full access, including `accounts.pass_hash`, with `using (true)`. Those policies are not on the live database. The same string also contained an open `trainer_clients` insert and a session read of `using (true)`.

**Corrected code.** The unused string no longer grants that insert, no longer uses `using (true)`, no longer replaces `cgf_join_trainer`, and no longer promotes an existing profile. The live fixes are only in the migration. Do not paste `SETUP_SQL` over the migration. Its storage read rule is the uploader's folder only, which is stricter than the migration and would hide a trainer's session file from a client.

**Status.** Fixed in the unused string. Verified by `node --check` on the page script. The string is still large. Removing it entirely needs an owner decision because someone may be copying it from view-source.

### 3.2 Notifications poll every 30 seconds on top of Realtime

**Why.** `ensureNoteChannel` subscribes to `notifications` and also runs `setInterval` every 30 seconds. The coach and video tabs poll every 3 seconds as well. That is extra work when Realtime is connected, and it is the fallback when Realtime is down.

**Where.** `ensureNoteChannel` just after line 15638. `syncCoachTab` and `syncVideosTab`.

**Corrected code.** None beyond clearing those timers in `stopLiveListeners`. The polls stay so a dropped socket still updates.

**Status.** Reviewed. Left in place.

### 3.3 Client lists rebuild their HTML on each paint

**Why.** `paintClientGroups` and the overview list set `innerHTML` for the whole list whenever the screen renders. Names go through `esc`. The queries for conversations and videos are batched (`in.(...)`), so they are not one query per row. `loadMyTrainer` does a link read and a profile read, which is two calls, not a loop.

**Where.** `clientGroupHtml` / `paintClientGroups` in `index.html`.

**Corrected code.** None. The lists are small. Rewriting them as DOM nodes would change a lot of markup for a small gain.

**Status.** Reviewed. Not changed.

### 3.4 Backdrop motion

**Why.** `live-backdrop.css` runs three glow animations and two marquees on a layer that does not receive clicks. `prefers-reduced-motion: reduce` sets those animations to none. The welcome reel script pauses when that media query matches.

**Where.** `live-backdrop.css`. The reel script near the top of `index.html`.

**Corrected code.** None.

**Status.** Reviewed. Headless Chrome with reduced motion reported the reel paused and the page threw no errors.

### 3.5 Workout and fasting timers

**Why.** `startWoTimer` clears the previous interval. `armFastTimer` stops when the fasting screen is not showing. They were not cleared on sign-out, so a timer could toast after the welcome screen returned.

**Where.** `stopWoTimer` and `stopFastTimer`. `stopLiveListeners` calls both.

**Status.** Fixed as part of sign-out cleanup. Not verified by starting a timer and signing out in the browser.

## Counts

| Section | Items |
| --- | --- |
| 1. Critical Bugs | 7 |
| 2. Logic & Edge Cases | 15 |
| 3. Code Quality & Performance | 5 |

## SQL to apply

Run these two files once in the SQL editor for project `igqxmqirscpurssbuacu`. Neither was applied from this audit.

1. `supabase/migrations/20261205183000_security_audit.sql`
2. `supabase/lock-profile-role.sql`

Then, in the dashboard, turn on leaked-password protection.

Do not run `ALTER EXTENSION pg_net SET SCHEMA extensions`. The extension is not relocatable.
