# ⚔️ Life Quest

Gamify your life: daily, weekly, monthly and one-time tasks earn XP, help you level up and unlock achievements. Your progress shows in a GitHub-style year grid and in charts.

- **Today view:** only what's due today, plus a gentle backlog of missed tasks
- **Difficulty sets the XP:** Easy 10 · Medium 25 · Hard 50 · Impossible 100
- **Backlog:** missed tasks wait for you without penalty. Do them for full XP or let them go.
- **Achievements:** streaks of 50+ XP days, big days, Impossible tasks, levels and XP milestones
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
| `js/config.js` | Your Supabase URL and key |
| `supabase.sql` | Database table to create in Supabase |
