# Setup guide

Two parts. Do them in order. Each step is small.

---

## Part 1: Put the site on GitHub Pages (about 5 min)

1. Go to https://github.com/new
2. Repository name: `life-quest`, set to **Public**, and click **Create repository**.
3. Push this folder to it (Claude can do this for you, or run these in the `life-quest` folder):
   ```bash
   git remote add origin https://github.com/YOUR-USERNAME/life-quest.git
   git push -u origin main
   ```
4. On GitHub, open the repo → **Settings** → **Pages**.
5. Under **Branch**, choose `main` and `/ (root)`, then click **Save**.
6. Wait 1–2 minutes. Your site is at `https://YOUR-USERNAME.github.io/life-quest/`

✅ The site now works. Data is saved only in the browser you use until you do Part 2.

---

## Part 2: Sync between devices with Supabase (about 10 min)

### A. Create the project
1. Go to https://supabase.com and sign up (GitHub login works).
2. Click **New project**. Name: `life-quest`. Pick any database password (you won't need it again) and the region closest to you (e.g. *West EU*).
3. Wait about 2 minutes until it's ready.

### B. Create the table
1. In the left menu, open **SQL Editor** → **New query**.
2. Copy everything from `supabase.sql` (in this folder), paste it in, and click **Run**.
3. You should see "Success. No rows returned".

### C. Allow login links to your site
1. Left menu → **Authentication** → **URL Configuration**.
2. **Site URL**: `https://YOUR-USERNAME.github.io/life-quest/`
3. Under **Redirect URLs**, click **Add URL** and add the same address. Click **Save**.

### D. Connect the site
1. Left menu → **Project Settings** → **API** (or **Data API**).
2. Copy the **Project URL** and the **anon / public** key.
3. Paste them into `js/config.js`:
   ```js
   export const CONFIG = {
     supabaseUrl: 'https://abcdefgh.supabase.co',
     supabaseAnonKey: 'eyJhbGciOi...',
   };
   ```
   The anon key is safe to be public. Row-level security makes sure only you can see your data.
4. Commit and push the change. Wait 1–2 minutes for GitHub Pages to update.

### E. Log in
1. Open your site → **Settings** → enter your email → **Send login link**.
2. Open the email and tap the link. You're logged in and your data syncs.
3. Do the same on your phone and other devices.

### Optional: block other people from making accounts
After you've logged in once: **Authentication** → **Sign In / Providers** → **Email** → turn off **Allow new users to sign up**.
(Even without this, nobody can see your data. This just keeps your project tidy.)

---

## Good to know

- **Offline?** Everything still works. Changes sync the next time you open the app online.
- **Two devices at once?** Changes are merged per task and per check-off, so nothing gets lost.
- **Free plan pause:** Supabase pauses free projects after about a week of no use. If that happens, log in at supabase.com and click **Restore**. Your data is kept.
- **Backups:** Settings → *Download backup* saves everything as a file.
- **Phone tip:** in Safari / Chrome use *Share → Add to Home Screen* to get an app icon.
