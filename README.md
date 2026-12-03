# ⚔️ Life Quest

Gamify your life: daily, weekly, monthly and one-time tasks earn XP, help you level up and unlock achievements. Your progress shows in a GitHub-style year grid and in charts.

- **Today view:** only what's due today, plus a gentle backlog of missed tasks. A new day starts at 6:00, so late nights still count as the same day
- **Difficulty sets the XP:** Easy 10 · Medium 25 · Hard 50 · Impossible 100 · Legendary 500
- **Backlog:** missed tasks wait for you without penalty. Do them for full XP or let them go.
- **Honest skips:** tap ⋯ → *couldn't do it* with a reason (+5 XP). Your first skip each day is a free pass that doesn't break streaks. Also *did part of it* (half XP), *move to tomorrow*, *low-energy day* and *time away / holiday*.
- **Easier / harder versions:** give a task a 🪶 easier and a 💪 harder version with their own XP, and upgrade later if you did more
- **Parts of the day & routines:** Morning / Afternoon / Evening sections, and routines that group separate tasks with a small bonus
- **Getting started:** "Just 2 minutes" start, focus timers (5–45 min) with minutes on Progress, and a "What now?" picker that suggests a task for your energy
- **Reward shop & dice:** spend coins (1 per XP, your XP never goes down) on rewards you choose, and roll a daily dice for one double-XP task
- **Grand rewards:** big XP targets (like a 3D printer at 20,000 XP) that fill with new XP, cost no coins and give a coin bonus when claimed
- **Exercise:** mark tasks as exercise and note type + minutes, log extra workouts for XP, and see it all on the Exercise tab
- **Progress by period:** Progress and Exercise show This week, 30 days, 90 days or This year, with line charts of XP or % of your tasks done
- **Weekly recap:** a calm summary of your week on Sunday evening and Monday, also on Progress
- **Goals:** count goals, streak goals and completion % goals, with 5× bonus XP when you reach them
- **Levels that matter:** a title per level, bonus coins (more on special levels), a level-up chest with coins, an XP boost or an unlock (accent colours, confetti), and perks from level 5 that nap after quiet weeks and wake up again when you're back
- **Achievements:** 59 in seven groups, including gentle/comeback ones and secret ones
- **Reminders:** push notifications per task, a daily check-in and a weekly recap note. Tap a reminder to mark it done, start it, or snooze it (snoozes are tracked) (Supabase Edge Function + cron)
- **Sync:** optional Supabase login so every device shares the same data
- **Dark mode,** works on phone and desktop, with no build step

## Run locally

```bash
python3 -m http.server 8000
```
Then open http://localhost:8000. (Opening `index.html` directly from disk doesn't work, because the browser blocks the JavaScript modules.)

## Deploy & sync

See [SETUP.md](SETUP.md).

## Files

| File | What it does |
|---|---|
| `index.html` | Page layout and the add/edit task dialog |
| `css/style.css` | All styling (dark theme) |
| `js/logic.js` | Schedules, XP, levels, backlog and achievements |
| `js/store.js` | Saving on the device and syncing with Supabase |
| `js/app.js` | Screens, buttons, charts and celebrations |
| `js/config.js` | Your Supabase URL, anon key and the public push key |
| `sw.js` | Service worker that shows notifications |
| `manifest.webmanifest`, `icons/` | Lets you install the app to your Home Screen |
| `supabase/setup.sql` | Main data table |
| `supabase/reminders.sql` | Reminder tables and the 5-minute timer |
| `supabase/functions/send-reminders/` | Server function that sends notifications |
