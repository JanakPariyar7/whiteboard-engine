# 📋 Telegram Bot & Studio Command Reference

Send **`/commands`** in your **General** Telegram topic (or any channel topic / DM) anytime to pull up this cheat sheet straight on your phone!

---

## 1. Creating Videos (Inside Any Channel Topic)

| Command | What It Does | Example |
| :--- | :--- | :--- |
| **`/start`** | Starts the interactive video wizard. Reply with a **Topic**, **YouTube URL**, or **Full Script**, tweak any of the 8 controls with 1-tap menus, then tap **🚀 Generate** (or send `/make`). | `/start` *(or `/start @ek-patro-promo` in General/DM)* |
| **`/make`** | Launches video generation for your active `/start` draft (or send `/make Your topic` to open the control card directly with that topic). | `/make` or `/make Atomic Habits को ३ पाठ` |
| **`/run`** | **Auto-Feed Run!** Immediately pulls the next unseen item from that channel’s automated source (HF News Digest, NepaliPaisa IPO + NEPSE, LeetCode Daily/Blind 75, Play Store Updates/5★ Reviews, or `queue.csv`) and renders a video. | `/run` *(or `/run @nepal-ipo-news` in General/DM)* |
| **`/fast <topic>`** | Skips the control card and immediately generates a video using the channel’s saved defaults. | `/fast Nepal hydropower export record` |
| **`/prompt <rules>`** | Sets a **one-video-only** prompt tweak on your active `/start` draft (cleared automatically after `/make`; never changes your channel’s permanent prompt). | `/prompt Focus only on Chapter 4 and keep it funny` |
| **`/clearprompt`** | Clears the one-video-only prompt on your active `/start` draft. | `/clearprompt` |
| **`/cancel`** | Cancels and clears your active `/start` video draft. | `/cancel` |

---

## 2. Channel Configuration & Permanent Prompts

| Command | What It Does | Example |
| :--- | :--- | :--- |
| **`/setting`** *(or `/settings`)* | Opens the **full interactive Channel Settings Panel** for this topic — toggle **Enabled/Paused**, **Approval/Autopilot**, **Platforms (FB / TikTok / YouTube)**, **📱 App Promo Outro ON/OFF**, **Style & Theme**, **Language & Voice**, **Format/Length/FPS**, **Cron Schedule & Daily Cap**, and **Tone/Permanent Prompt**, then tap **💾 Save to GitHub**. | `/setting` *(or `/setting @nepal-news-pulse` in General/DM)* |
| **`/showprompt`** | Instantly displays this channel’s current permanent prompt & tone preset. | `/showprompt` |
| **`/setprompt <rules>`** | Permanently saves custom niche instructions for this channel into `channels/<id>/channel.json` (stacked on top of the core design prompt for all future `/start` and scheduled videos). | `/setprompt Open with a shocking question, name the author, end with 1 habit` |
| **`/setprompt clear`** | Clears the channel’s custom permanent prompt back to the default core prompt. | `/setprompt clear` |
| **`/auto on`** | Switches this channel to **Full Autopilot** (scheduled videos publish automatically without waiting for Telegram approval). | `/auto on` *(or `/auto @nepal-news-pulse on`)* |
| **`/auto off`** | Switches this channel back to **1-Tap Approval Mode** (MP4 + Publish buttons arrive in Telegram first). | `/auto off` |

---

## 3. Group Overview, Setup & General Topic Commands

| Command | What It Does | Where to Use |
| :--- | :--- | :--- |
| **`/commands`** | Shows this complete categorized Telegram command cheat sheet on your phone. | **General topic**, any channel topic, or DM |
| **`/help`** | Shows the quick 4-step `/start` → `/make` workflow + command list. | Anywhere |
| **`/channels`** | Lists **every configured channel**, its `telegramTopicId`, Enabled/Paused status, Approval/Autopilot mode, language/voice, platforms, and schedule. | **General topic** or DM |
| **`/topicid`** | Prints your group’s `TELEGRAM_CHAT_ID` and the current topic’s exact `telegramTopicId` (use when onboarding a brand-new channel topic!). | Inside any newly created Forum Topic |

> **Tip for the General Topic (or DM):**
> Any channel command works from the **General** topic too — just add `@channel-id` right after the command!
> Examples: `/setting @ek-patro-promo`, `/run @nepal-ipo-news`, `/start @book-shorts-nepali`, `/auto @nepal-news-pulse on`.

---

## 4. Approval Buttons (On Every Rendered Video)

When a channel is in **Approval Mode**, each finished video lands in its Telegram topic with 1-tap buttons:
- **`✅ Publish All`** — Publishes to all enabled platforms for that channel (e.g. Facebook + YouTube, or FB + TikTok + YouTube).
- **`📘 Facebook`** — Publishes ONLY to that channel’s Facebook Page.
- **`🎵 TikTok Draft`** — Uploads ONLY to that channel’s TikTok Creator Inbox Drafts.
- **`▶️ YouTube`** — Uploads ONLY to that channel’s YouTube Channel.
- **`🗑️ Discard`** — Deletes the staged MP4 and marks the job discarded.

---

## 5. Useful Local Laptop CLI Commands

```bash
# List all configured channels, topic IDs, modes & today's post counts
npm run auto -- --list

# Import a new Google Play Store app (scrapes icon, 8 HD screens + 30-video queue.csv)
npm run app:import -- "https://play.google.com/store/apps/details?id=YOUR_PKG" --id my-app-promo --lang ne --topic 210 --hours 12

# Attach an imported app as a 3.6s Play Store cross-promo outro on existing channels
npm run app:promo -- --app ek-patro-promo --targets nepal-news-pulse,nepal-ipo-news,book-shorts-nepali

# Open local Studio Web UI (for testing, Asset Lab, Brand Kit, or authorizing YouTube OAuth)
npm run ui

# Exchange a TikTok OAuth authorization code for a 365-day refresh token
node scripts/tiktok_exchange.mjs
```
