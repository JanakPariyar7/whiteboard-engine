# 📱 Play Store App Marketing & Multi-Channel Automation Guide

This playbook explains how to onboard any Google Play Store app into your **$0/month autonomous video ecosystem** — both as a **dedicated animated-phone-mockup channel** and as a **3.6-second Play Store cross-promo outro** on your existing content channels.

---

## 1. Onboard Any New Play Store App (3 Steps • ~2 Minutes)

### Step 1 — Create a Telegram Forum Topic
1. Open your private Telegram Studio Supergroup → **Create Topic** (e.g. `#my-app-promo`).
2. Enter the new topic and send:
   ```text
   /topicid
   ```
3. Copy the returned **`telegramTopicId`** number (for reference, `#ek-patro-promo` is `203`).

### Step 2 — Run the 1-Command Play Store Importer
```bash
npm run app:import -- "https://play.google.com/store/apps/details?id=YOUR_PACKAGE_ID" \
  --id my-app-promo \
  --lang ne \
  --topic 210 \
  --duration 45 \
  --count 30 \
  --hours 12
```

**Options:**
- `--id` — Channel folder & ID (match your Telegram topic & GitHub Secret key, e.g. `ek-patro-promo`).
- `--lang` — Default language: `ne` (Nepali `piper-kala`) or `en` (English `Chatterbox-Turbo`). You can always switch `ne` ↔ `en` per video inside Telegram `/start` or `/setting`!
- `--topic` — Telegram Forum Topic ID from `/topicid`.
- `--duration` — Target length in seconds (`45` or `60` recommended for app Reels/Shorts).
- `--count` — Number of unique 5-pillar videos generated into `channels/<id>/queue.csv` (default `30`).
- `--hours` — Staggered UTC hour(s) for automated daily cron (see free slots table below).

**What `app:import` automatically creates inside `channels/<id>/`:**
- `logo.png` — High-res App Icon downloaded from Google Play.
- `screens/screen_01.png` … `screen_08.png` — Up to 8 crisp 1080p Play Store screenshots.
- `demos/` — Empty folder ready for optional **5–10s real phone screen recordings** (`*.mp4` / `*.mov`). Any video dropped here automatically plays inside the animated smartphone bezel!
- `app_profile.json` — Live snapshot of rating, tagline, screenshots, reviews, and "What’s New" notes.
- `queue.csv` — 30 unique 5-pillar organic UGC video briefs (`pain-point`, `before-after`, `feature-spotlight`, `social-proof`, `niche-value`).
- `channel.json` — Ready-to-run channel config with `appMarketing.mode = "dedicated-app"`.

### Step 3 — Connect Social Tokens & Push to GitHub
1. In **GitHub Repo → Settings → Secrets and variables → Actions → `CHANNELS_SECRETS_JSON`**, add a key matching your exact `--id` (e.g. `"my-app-promo"`):
   ```json
   "my-app-promo": {
     "META_ACCESS_TOKEN": "<FB_PAGE_TOKEN>",
     "META_FB_PAGE_ID": "<FB_PAGE_ID>",
     "YOUTUBE_CLIENT_ID": "<YT_CLIENT_ID>",
     "YOUTUBE_CLIENT_SECRET": "<YT_CLIENT_SECRET>",
     "YOUTUBE_REFRESH_TOKEN": "<YT_REFRESH_TOKEN>",
     "TIKTOK_CLIENT_KEY": "sbaw199pqbmqdvxvh2",
     "TIKTOK_CLIENT_SECRET": "<TIKTOK_CLIENT_SECRET>",
     "TIKTOK_REFRESH_TOKEN": "<TIKTOK_REFRESH_TOKEN>"
   }
   ```
   *(Omit the `TIKTOK_*` fields if you are only posting to Facebook & YouTube for now!)*
2. Commit & push the new channel folder:
   ```bash
   git pull --rebase --autostash origin main
   git add channels/my-app-promo/
   git commit -m "feat(apps): onboard my-app-promo"
   git push origin main
   ```

---

## 2. Attach a 3.6-Second Cross-Promo Outro to Existing Channels

Turn your high-traffic content channels into a **$0/month Play Store install funnel** without changing their core News / IPO / Book / LeetCode content:

```bash
# Nepali CTA on Nepali channels
npm run app:promo -- --app ek-patro-promo \
  --targets nepal-news-pulse,nepal-ipo-news,book-shorts-nepali \
  --cta 'Google Play मा "EK Patro" खोज्नुहोस्'

# English CTA on English channels
npm run app:promo -- --app my-english-app-promo \
  --targets leetcode-daily-explainer \
  --cta 'Free on Google Play • Search "My App"'
```

Then push the updated `channels/*/channel.json` files:
```bash
git pull --rebase --autostash origin main
git add channels/*/channel.json
git commit -m "chore(apps): attach 3.6s Play Store cross-promo outro"
git push origin main
```

**Tip — Match Apps to Audience for 3× Higher Installs:**
- **Nepali News & NEPSE/IPO channels** → Nepali utility/calendar/finance app (`ek-patro-promo`)
- **Book Shorts / Study / Habit channel** → Study, reading, or productivity app
- **LeetCode / Tech channel** → Developer or English learning app

You can toggle any channel’s cross-promo outro **ON or OFF** directly from Telegram anytime via **`/setting` → 🚦 Status & Platforms → 📱 App Promo**.

---

## 3. Automatic Live Google Play Sync (Zero Maintenance!)

Whenever a dedicated app channel runs (via scheduled cron or `/run`), `syncPlayStoreAppLive` automatically checks Google Play for changes:

| Change on Google Play Store | What Your Engine Does Automatically |
| :--- | :--- |
| **New App Version ("What’s New")** | Creates a high-priority **"New Update Released!"** video candidate ahead of `queue.csv` (deduped by release-note hash). |
| **New 4–5★ User Review** | Queues a **Social-Proof Review Spotlight** video quoting that real review (1–3★ bug reports are skipped automatically). |
| **Updated Screenshots or Icon** | Re-downloads fresh 1080p PNGs into `screens/` and `logo.png` and commits them back to GitHub. |
| **Rating or Tagline Changes** | Updates `ratingText` & `tagline` on the app channel **and** automatically propagates them to every cross-promo channel sharing the same `packageId`. |

---

## 4. Controlling Any App Channel From Telegram

Inside any channel’s Telegram Forum Topic (e.g. `#ek-patro-promo`, `topicId = 203`):

| Command | What It Does |
| :--- | :--- |
| **`/run`** | Pulls the next high-priority item (Play Store update / 5★ review / next `queue.csv` row) and renders an animated-phone-mockup video. |
| **`/start`** | Opens the interactive studio card so you can send a custom topic, script, or YouTube URL and pick **🇳🇵 Nepali** or **🇺🇸 English**, voice, length, and theme for that single video. |
| **`/setting`** | Opens the permanent channel configuration panel (Enabled/Paused, Approval/Autopilot, Platforms, Schedule & NPT times, Language & Voice, Tone & Permanent Prompt, **📱 App Promo ON/OFF**). |
| **`/showprompt`** | Displays the channel’s current permanent prompt instructions. |
| **`/setprompt <rules>`** | Permanently saves custom niche instructions for this channel into GitHub (stacked cleanly on top of the core design prompt). |
| **`/auto on` / `/auto off`** | Switches between full hands-free Autopilot and 1-tap Telegram Approval. |
| **`/channels`** | Lists all configured channels, topic IDs, modes, platforms, and schedules. |

---

## 5. Staggered Schedule Map (Prevent Cron Collisions)

Keep **at most 1 channel per UTC hour** so every hourly GitHub Actions job finishes in ~4–6 minutes:

| Channel | Topic ID | UTC Hours | Nepal Time (NPT) | Daily Cap |
| :--- | :---: | :---: | :--- | :---: |
| `book-shorts-nepali` | `103` | `[1, 10]` | 6:45 AM • 3:45 PM *(silent when queue empty)* | 2/day |
| `nepal-news-pulse` (`#nepal-highlight`) | `4` | `[2, 7, 13]` | 7:45 AM • 12:45 PM • 6:45 PM (~7 PM) | 3/day |
| `nepal-ipo-news` | `3` | `[3, 5, 8, 11, 14]` | 8:45a • 10:45a • 1:45p • 4:45p • 7:45p *(fires on new news)* | 4/day |
| `leetcode-daily-explainer` | *(set)* | `[6, 15]` | 11:45 AM • 8:45 PM | 2/day |
| `ek-patro-promo` | `203` | `[9]` | 2:45 PM | 1/day |
| **FREE SLOTS FOR APPS #2–#11** | — | **`0, 12, 16, 17, 18, 19, 20, 21, 22, 23`** | 5:45a • 5:45p • 9:45p+ | — |

---

## 6. Free-Tier Scaling Checklist (Up to 11+ Channels at $0/Month)

1. **YouTube Daily Upload Quota:** 1 free Google Cloud Project allows **max 6 uploads/day** (`10,000 units ÷ 1,600`). Once your combined daily uploads exceed 5–6/day, create a **2nd free Google Cloud Project** and put Channels 6–10’s `YOUTUBE_CLIENT_ID` & `YOUTUBE_CLIENT_SECRET` in `CHANNELS_SECRETS_JSON`.
2. **YouTube Token Expiry:** In **Google Cloud Console → Google Auth Platform → Audience**, set Publishing Status to **In Production** so YouTube refresh tokens stop expiring every 7 days.
3. **TikTok Sandbox Limit:** 1 Sandbox supports up to **10 Target Users**. For Channel #11+, create a 2nd free Sandbox in the same TikTok Developer portal.
4. **LLM Free Rate Limits:** Your engine cascades **Gemini → Groq → OpenRouter** automatically. On high-volume daily channels, you can turn off **Critic Pass** inside `/setting` → **📝 Prompt & Tone** to save ~35% LLM calls.
