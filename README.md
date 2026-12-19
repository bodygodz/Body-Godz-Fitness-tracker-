# Curly Girl Fitness

A single-page fitness tracker and trainer-client app (plain HTML/CSS/JS, no build step).

Live: https://curlygurlfitness.app/

Workouts, meals, the cookbook, the exercise library, and weight stay in this browser under the existing `nicFitnessTracker.v1` save.

## Trainer and client

On first launch, choose Trainer, Client, or Just me. Change that any time in Settings.

Without keys, **Demo mode** syncs two tabs in the same browser (chat, weekly weigh-ins, progress photos, and a simulated call) through `localStorage` and `BroadcastChannel`.

With keys saved in Settings, phones connect through Supabase (invite codes, realtime chat, photo storage) and Daily.co (one video room per trainer-client pair).

## Plan chat

Workout and Meals include Plan chat for a signed-in person. Paste a week from any chat, including an assistant outside the app. The plan is stored for that account only. A new sign-up still sees the starter week in `index.html`.

Plain text can start each day with a weekday (`Monday`, `Tuesday`, …) and list meals as Breakfast, Lunch, Snack, and Dinner. `Day 1` by itself is not assigned to a weekday. An assistant can also send a fenced `cgf-plan` JSON block with `week` and `meals`.

Logged meals, logged workouts, and weight are left in place. JSON backup import in Settings is a different action and replaces the save on this phone.

The account copy lives in `public.personal_plans`. Run `supabase/personal-plans.sql` in the Supabase SQL editor before that copy can follow the account to another phone. Until then, Plan chat keeps it for that sign-in on the phone.

## Connect AI app

A signed-in client, personal account, or trainer can open **Connect AI app** and create a named connection for Grok Bot, Claude, ChatGPT, or another MCP app. The connector URL is `https://igqxmqirscpurssbuacu.supabase.co/functions/v1/cgf-mcp`. The personal token is shown once. Curly Gurl stores only a SHA-256 hash.

Run `supabase/ai-connector.sql` in the Supabase SQL editor, then deploy `supabase/functions/cgf-mcp` with JWT verification off. The function checks the personal token itself.

Personal tools read and merge that account's plan. Trainer tools appear only when `profiles.role` is trainer, and every trainer call re-checks that role and the trainer-client link.

Today has a Cut card: protein logged today against that person’s protein target, next to whether logged lift loads held. A checked box with no weight or reps is not counted. Workout has a Cardio card for moderate minutes and interval sessions, separate from the lifting list. Meals can build a grocery list from that person’s meal plan for the week. The list is not an order. None of these set a default calorie, protein, or cardio target.

Settings fields for two phones:

- Supabase project URL
- Supabase anon key
- Daily API key

Run the setup SQL from Settings once in the Supabase SQL editor. Keys stay in the browser and are not written into the page.

## Run locally

Open `index.html` in a browser, or serve this folder and open two tabs to try demo mode.

## Deploy

Served by GitHub Pages from the `main` branch root.

Each deploy must bump `version.json`, `CGF_VERSION` in `index.html`, the `sw.js?v=` query, and `CGF_SHELL` in `sw.js` together. That is what lets people already using the app see a "New version available, tap to refresh" prompt instead of needing a new link.
