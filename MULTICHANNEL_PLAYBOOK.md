# 📡 Multi-Channel Autonomous Network Playbook (1 Telegram Group → Many Pages)

Your system is already architected as a **true multi-channel media network**. You do **NOT** need to deploy another Cloudflare Worker, another GitHub repo, another Meta App, another TikTok App, or another Google Cloud Project!

Every niche page/channel is isolated by its **`channelId`** (e.g., `nepal-news-pulse`, `global-tech-shorts`, `finance-nepal`, `python-shorts`) across 3 places:
1. **1 Telegram Forum Topic** inside your single Private Telegram Supergroup (`telegramTopicId`)
2. **1 Channel Folder** in your repo (`channels/<channelId>/channel.json` + optional `logo.png` + `history.json`)
3. **1 JSON Entry** inside your single GitHub Secret (`CHANNELS_SECRETS_JSON["<channelId>"]`)

---

## Step 1: Create a New Forum Topic Inside Your Single Private Telegram Group (30 Seconds)

Keep **ALL** channels inside the **same** Private Telegram Group you already connected!

1. Open your Private Telegram Group → tap **New Topic** (top-right menu).
2. Name it clearly after the niche channel, e.g.:
   - `#nepal-news-pulse` *(already Topic #4)*
   - `#global-tech-shorts`
   - `#finance-nepal`
   - `#coding-shorts`
3. Open the new Topic and send:
   ```text
   /topicid
   ```
4. Note the **`telegramTopicId`** number the bot replies with (e.g., `7`).
   - Anything you send inside Topic `#7` (`/start`, `/make`, `/run`, `/fast`, `/auto on`) automatically controls **ONLY** that channel — zero `@channel` typing needed!
   - You can also send **`/channels`** in any topic to see a live overview of all your connected channels!

---

## Step 2: Create the Niche Channel’s Dedicated Settings in Studio UI (2 Minutes)

1. Run local Studio UI (`npm run ui`) → open `http://127.0.0.1:3456` → click **`📡 Channels`** tab → click **`＋ New Channel`**.
2. Fill in that niche page’s **dedicated settings** (so every page has its own distinct look, voice, tone, brand & schedule):
   - **Channel ID:** lowercase kebab-case, e.g. `finance-nepal` (this exact ID links Telegram, `channels/`, and `CHANNELS_SECRETS_JSON`!).
   - **Telegram Forum Topic ID:** paste the number from `/topicid` (e.g., `7`).
   - **Dedicated Video & Voice Defaults:** e.g., `Whiteboard` + `16:9` + `English` + `en-US-AndrewNeural` for a YouTube Long channel, OR `Kinetic Info` + `9:16` + `Nepali` + `piper-kala` for a Nepali Reels/TikTok page.
   - **Dedicated Prompt Tuning:** give each channel its own tone & custom writing instructions so Channel A and Channel B sound like completely different creators.
   - **Dedicated Brand Kit & Logo:** pick distinct colors + upload that page’s `logo.png` (saved to `channels/<id>/logo.png`).
   - **Content Feeds & Staggered Schedule:**
     - Add its Hugging Face GET News API URL, RSS/YouTube feeds, or leave blank for Telegram-only creation.
     - **Important — Stagger UTC Hours Across Channels!** Don’t schedule 5 channels at the exact same UTC hour:
       - `nepal-news-pulse`: `utcHours: [3, 12]` (08:45 & 17:45 NPT)
       - `global-tech-shorts`: `utcHours: [5, 14]` (10:45 & 19:45 NPT)
       - `finance-nepal`: `utcHours: [8, 16]` (13:45 & 21:45 NPT)
   - **Target Platforms:** check `Facebook`, `TikTok Drafts`, and/or `YouTube Shorts`.
3. Click **`💾 Save Dedicated Channel Settings`**.
4. Push `channels/` to GitHub:
   ```bash
   git pull --rebase --autostash origin main
   git add channels/
   git commit -m "feat(channels): add finance-nepal niche channel"
   git push origin main
   ```

---

## Step 3: Connect the New Page’s Social Accounts (Reuse Your Existing 3 Apps!)

### A. Add New Facebook Page (20 Seconds — Same `VideoBot` System User!)
1. Create your new Facebook Page normally on Facebook.
2. Open **[business.facebook.com/settings](https://business.facebook.com/settings)**:
   - **Accounts → Pages → Add → Add a Page** → add the new Page to your Business Portfolio.
   - **Users → System Users → VideoBot → Assign Assets → Pages** → check the new Page → turn ON **Full control / Content** → **Save Changes**.
3. Run your 1-line command to print **all** your Pages and grab the new Page’s `id` (`META_FB_PAGE_ID`) and `access_token` (`META_ACCESS_TOKEN`):
   ```bash
   curl -s "https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token&access_token=YOUR_SYSTEM_USER_TOKEN" | python3 -m json.tool
   ```

### B. Add New TikTok Account (30 Seconds — Same `tungdung-sandbox` App!)
1. Create your new TikTok account (up to 10 accounts per Sandbox!).
2. Go to **[developers.tiktok.com](https://developers.tiktok.com) → `tungdung-sandbox` → Target Users → Add account** → add the new TikTok username → click **Apply changes**.
3. Log into the **new TikTok account** in your browser and open:
   ```text
   https://whiteboard-engine-telegram-bridge.tungdung-studio.workers.dev/tiktok-start?client_key=sbaw199pqbmqdvxvh2
   ```
4. Click **Authorize** → copy the code → run:
   ```bash
   node scripts/tiktok_exchange.mjs
   ```
   Copy the new account’s **`refresh_token`** (`TIKTOK_REFRESH_TOKEN`)! *(Client Key & Client Secret stay identical!)*

### C. Add New YouTube Channel (30 Seconds — Same Google Cloud App!)
1. Create a new **YouTube Brand Channel** under your Google account (or another Gmail).
2. Run `npm run ui` → **🚀 Publish & Schedule → ⚙ Connect Social Accounts → Authorize YouTube**.
3. In Google’s popup, pick the **NEW YouTube Channel** → Allow → confirm **`✓ YouTube Connected! Channel: <New Channel Name>`**.
4. Grab its refresh token:
   ```bash
   grep YOUTUBE_REFRESH_TOKEN .env
   ```
   Copy that `1//...` token! *(Client ID & Client Secret stay identical!)*

---

## Step 4: Add the New Channel Block into `CHANNELS_SECRETS_JSON`

Keep your master local backup in `.env.channels_secrets.json` (gitignored!) and add a new top-level block whose key **matches the folder name in `channels/`**:

```json
{
  "nepal-news-pulse": {
    "META_FB_PAGE_ID": "PAGE_1_ID",
    "META_ACCESS_TOKEN": "PAGE_1_TOKEN",
    "TIKTOK_CLIENT_KEY": "sbaw199pqbmqdvxvh2",
    "TIKTOK_CLIENT_SECRET": "SANDBOX_SECRET",
    "TIKTOK_REFRESH_TOKEN": "TIKTOK_ACCOUNT_1_REFRESH",
    "YOUTUBE_CLIENT_ID": "GOOGLE_CLIENT_ID.apps.googleusercontent.com",
    "YOUTUBE_CLIENT_SECRET": "GOCSPX-GOOGLE_SECRET",
    "YOUTUBE_REFRESH_TOKEN": "1//YOUTUBE_CHANNEL_1_REFRESH"
  },
  "global-tech-shorts": {
    "META_FB_PAGE_ID": "PAGE_2_ID",
    "META_ACCESS_TOKEN": "PAGE_2_TOKEN",
    "TIKTOK_CLIENT_KEY": "sbaw199pqbmqdvxvh2",
    "TIKTOK_CLIENT_SECRET": "SANDBOX_SECRET",
    "TIKTOK_REFRESH_TOKEN": "TIKTOK_ACCOUNT_2_REFRESH",
    "YOUTUBE_CLIENT_ID": "GOOGLE_CLIENT_ID.apps.googleusercontent.com",
    "YOUTUBE_CLIENT_SECRET": "GOCSPX-GOOGLE_SECRET",
    "YOUTUBE_REFRESH_TOKEN": "1//YOUTUBE_CHANNEL_2_REFRESH"
  },
  "finance-nepal": {
    "META_FB_PAGE_ID": "PAGE_3_ID",
    "META_ACCESS_TOKEN": "PAGE_3_TOKEN",
    "YOUTUBE_CLIENT_ID": "GOOGLE_CLIENT_ID.apps.googleusercontent.com",
    "YOUTUBE_CLIENT_SECRET": "GOCSPX-GOOGLE_SECRET",
    "YOUTUBE_REFRESH_TOKEN": "1//YOUTUBE_CHANNEL_3_REFRESH"
  }
}
```

1. Validate JSON before pasting:
   ```bash
   node -e "JSON.parse(require('fs').readFileSync('.env.channels_secrets.json','utf8')); console.log('✓ Valid JSON!');"
   ```
2. Paste the whole file into **GitHub Repo → Settings → Secrets → Actions → `CHANNELS_SECRETS_JSON` → Update secret**.

---

## Step 5: Daily Multi-Channel Management from Your Phone (1 Private Group!)

| What You Want to Do | Where & What to Send in Telegram |
| :--- | :--- |
| See all channels, topic IDs, schedules & modes | Send **`/channels`** in any topic |
| Create a custom video with 8 interactive pickers + per-topic prompt | Open that channel’s Topic → send **`/start`** → type topic/script/YT URL → tap options → send **`/make`** |
| Create an instant video with channel defaults (0 taps) | Open that channel’s Topic → send **`/fast <topic>`** |
| Pull next unseen news/RSS item right now | Open that channel’s Topic → send **`/run`** |
| Switch a channel between 1-Tap Approval & Full Autopilot | Open that channel’s Topic → send **`/auto on`** or **`/auto off`** |
| Publish an approved video to 1 or all platforms | Tap **`[✅ Publish All]`**, **`[📘 Facebook]`**, **`[🎵 TikTok Draft]`**, or **`[▶️ YouTube]`** right on the video message |
