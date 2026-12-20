# 🚀 Autonomous Multi-Channel Go-Live Guide ($0/Month)

This guide walks you step-by-step through every platform to make your multi-channel autonomous video engine live at **$0/month** using:
- **Public GitHub Repo + GitHub Actions** (unlimited free CPU compute + free temporary MP4 staging via GitHub Releases)
- **Telegram Private Forum Group + Free Cloudflare Worker** (your mobile remote control & 1-tap approval studio)
- **Meta Graph API** (Facebook Pages & Instagram Reels — 100% free)
- **TikTok Content Posting API** (Creator Inbox Drafts — works immediately without public-posting app audit)
- **YouTube Data API v3** (optional free direct Shorts uploads)
- **Free LLM Fallback Cascade** (Gemini → Groq → OpenRouter)

---

## Step 1: Push Your Repo Safely to a Public GitHub Repository

A **public** GitHub repo unlocks **unlimited free GitHub Actions minutes** and free direct HTTPS `.mp4` URLs on GitHub Releases (required for Instagram Reels API).

1. Create a new **Public** repository on [github.com/new](https://github.com/new) (e.g., `whiteboard-engine`). Do **not** initialize with README/gitignore.
2. In your project folder, initialize git and **verify zero secrets are tracked**:
   ```bash
   cd /media/janak/Files/personal_project/tungdung
   git init
   git status
   ```
   > **Safety Check:** Make sure `.env`, `output/`, and `vendor/nepali-tts-venv/` do **NOT** appear in `git status`! They are already excluded by `.gitignore`.
3. Commit and push:
   ```bash
   git add .
   git commit -m "Initial commit: autonomous multi-channel whiteboard-engine"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
   git push -u origin main
   ```
4. Enable GitHub Actions write permissions (so workflows can commit `history.json` & upload temporary release MP4s):
   - Go to **GitHub Repo → Settings → Actions → General → Workflow permissions**
   - Select **Read and write permissions** → click **Save**.


5. Create a **GitHub Personal Access Token (Fine-Grained PAT)** for the Cloudflare Worker:
   - Go to **GitHub Profile → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**

   - Repository access: **Only select repositories** → pick your repo.

   - Permissions: **Contents: Read and write** (triggers `repository_dispatch`) and **Actions: Read and write**.
   - Copy and save this token as `GITHUB_PAT` (you'll paste it into Cloudflare Worker in Step 4).

---



## Step 2: Get Your Free LLM Fallback Keys (Gemini + Groq + OpenRouter)

Having all 3 ensures your cron jobs **never stop** if one provider hits a daily free-tier quota:

1. **Google Gemini (Primary):** [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → Create API Key → save as `GEMINI_API_KEY`.


2. **Groq (Fallback #1 — Very Fast & Generous Free Tier):** [console.groq.com/keys](https://console.groq.com/keys) → Create API Key → save as `GROQ_API_KEY` (uses `llama-3.3-70b-versatile`).

3. **OpenRouter (Fallback #2 — Free Models):** [openrouter.ai/keys](https://openrouter.ai/keys) → Create Key → save as `OPENROUTER_API_KEY` (uses `meta-llama/llama-3.3-70b-instruct:free`).

---

## Step 3: Set Up Your Telegram Bot & Private Forum Group (100% Free)

1. **Create the Bot:**
   - Open Telegram and message `@BotFather`.
   - Send `/newbot`, choose a name & username (ending in `bot`).
   - Copy the **Bot Token** → save as `TELEGRAM_BOT_TOKEN`.


2. **Create 1 Private Supergroup with Forum Topics (1 Topic = 1 Niche Channel!):**
   - In Telegram: **New Group** → add yourself (or a secondary contact temporarily if Telegram asks, then remove them) → name it e.g. `My Video Studio`.
   - Open **Group Info → Edit (pencil icon) → Topics → Turn ON**.


   - Go to **Administrators → Add Admin** → search your new bot username → grant **Manage Topics**, **Post Messages**, **Delete Messages**.
   - Create one **Topic** per niche page/channel:
     - `#nepal-news-pulse`
     - `#global-tech-shorts`
     - *(add more anytime!)*




3. *(You will get the exact `TELEGRAM_CHAT_ID` and each `telegramTopicId` right after deploying the Worker in Step 4 using `/topicid`!)*              NOT DONE YET

---

## Step 4: Deploy the Free Cloudflare Worker Bridge ($0 Forever)

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com) (no credit card required for Workers Free Tier — 100,000 requests/day).
2. Deploy the ready-made Worker from your terminal:
   ```bash
   cd /media/janak/Files/personal_project/tungdung/cloudflare-worker/telegram-bridge
   npx wrangler login
   ```
3. Set the Worker secrets (pick any random 24-char string for `TELEGRAM_WEBHOOK_SECRET`, e.g. `mySuperSecret987654`):
   ```bash
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
   npx wrangler secret put GITHUB_PAT
   npx wrangler secret put GITHUB_REPO
   # Format for GITHUB_REPO: your-username/your-repo-name
   ```
   *(Set `ALLOWED_CHAT_IDS` to `0` temporarily, deploy, run `/topicid` in your Telegram group, then update `ALLOWED_CHAT_IDS` with your real chat ID!)*
   ```bash
   npx wrangler secret put ALLOWED_CHAT_IDS
   npx wrangler deploy
   ```
   Copy your deployed Worker URL (e.g., `https://whiteboard-engine-telegram-bridge.<your-subdomain>.workers.dev`).
4. **Connect Telegram to Your Worker (Webhook):**
   ```bash
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://whiteboard-engine-telegram-bridge.<your-subdomain>.workers.dev","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
   ```
5. **Discover Your Group ID & Topic IDs:**
   - Open your Telegram group → enter `#nepal-news-pulse` → send `/topicid`.
   - The bot replies immediately with:
     - `TELEGRAM_CHAT_ID` (e.g., `-1002345678901`)
     - `telegramTopicId` (e.g., `2`)
   - Repeat `/topicid` inside `#global-tech-shorts` (e.g., `telegramTopicId = 5`).
6. **Lock Down the Worker to ONLY Your Group/DM:**
   ```bash
   npx wrangler secret put ALLOWED_CHAT_IDS
   # Paste your TELEGRAM_CHAT_ID (e.g., -1002345678901)
   ```

---

## Step 5: Facebook Pages & Instagram Reels (Meta Graph API — Free)

Repeat for each niche Facebook Page + linked Instagram account you manage:

### 5A. Account Prerequisites
1. On Instagram mobile app: **Settings → Account type and tools → Switch to Professional Account (Creator or Business)**.
2. In **Meta Business Suite** ([business.facebook.com](https://business.facebook.com)): link your Instagram Professional Account to its matching **Facebook Page**.

### 5B. Create a Meta Developer App (Once for ALL your pages!)
1. Go to [developers.facebook.com/apps](https://developers.facebook.com/apps) → **Create App** → choose **Other → Business** → give it a name (e.g., `My Media Studio`).
2. Add products: **Facebook Login for Business** (or standard Graph API access).

### 5C. Get a Never-Expiring System User Access Token + Page & IG IDs
> Using a **System User Token** avoids having to refresh tokens every 60 days!
1. Open **Meta Business Settings** ([business.facebook.com/settings](https://business.facebook.com/settings)):
   - Go to **Users → System Users → Add** → create an **Admin** system user (e.g., `StudioBot`).
   - Click **Assign Assets** → select all your **Facebook Pages** (full control / Create Content) AND your **Meta App** (Manage App).
   - Click **Generate New Token** → select your App → select **Never** expiration → check these permissions:
     - `pages_show_list`
     - `pages_read_engagement`
     - `pages_manage_posts`
     - `instagram_basic`
     - `instagram_content_publish`
   - Copy the generated token → this is your `META_ACCESS_TOKEN`.
2. **Find each Page's `META_FB_PAGE_ID` and linked `META_IG_USER_ID`** (run once in your terminal):
   ```bash
   curl -s "https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account&access_token=<YOUR_SYSTEM_USER_TOKEN>" | jq
   ```
   - For each page in `data[]`:
     - `id` → **`META_FB_PAGE_ID`**
     - `access_token` → **`META_ACCESS_TOKEN`** (Page-specific never-expiring token!)
     - `instagram_business_account.id` → **`META_IG_USER_ID`**

---

## Step 6: TikTok Creator Inbox Drafts (Works Without Public Audit!)

TikTok's `inbox/video/init` API sends rendered MP4s straight into your **TikTok App Creator Inbox Drafts** so you can tap once to pick a trending sound and post — with **zero app audit delay**!

1. Go to [developers.tiktok.com](https://developers.tiktok.com) → **Manage Apps → Create App** (name e.g., `My Video Studio`).
2. Add product: **Content Posting API** (includes `video.upload` scope for Inbox Drafts).
3. Under **Login Kit / OAuth**, add a Redirect URI (e.g., `https://localhost:3456/callback`).
4. Copy your **Client Key** (`TIKTOK_CLIENT_KEY`) and **Client Secret** (`TIKTOK_CLIENT_SECRET`).
5. **Authorize Each TikTok Account Once** (open this URL in your browser while logged into that TikTok account):
   ```text
   https://www.tiktok.com/v2/auth/authorize/?client_key=<TIKTOK_CLIENT_KEY>&scope=user.info.basic,video.upload&response_type=code&redirect_uri=https%3A%2F%2Flocalhost%3A3456%2Fcallback&state=studio123
   ```
   - Approve access → browser redirects to `https://localhost:3456/callback?code=XXXX...` (page won't load, just copy the `code=` value from the address bar!).
6. **Exchange `code` for a 365-Day `TIKTOK_REFRESH_TOKEN`:**
   ```bash
   curl -X POST "https://open.tiktokapis.com/v2/oauth/token/" \
     -H "Content-Type: application/x-www-form-urlencoded" \
     -d "client_key=<TIKTOK_CLIENT_KEY>&client_secret=<TIKTOK_CLIENT_SECRET>&code=<COPIED_CODE>&grant_type=authorization_code&redirect_uri=https://localhost:3456/callback"
   ```
   - Copy `refresh_token` → save as `TIKTOK_REFRESH_TOKEN`. (Our engine automatically exchanges it for a fresh 24h `access_token` before every upload!)

---

## Step 7: YouTube Shorts (Optional — Free Direct Upload)

1. Go to [console.cloud.google.com](https://console.cloud.google.com) → Create Project → **APIs & Services → Library** → enable **YouTube Data API v3**.
2. Go to **OAuth consent screen** → External → add your Gmail(s) under **Test Users**.
3. Go to **Credentials → Create Credentials → OAuth Client ID → Web application**:
   - Authorized redirect URI: `http://127.0.0.1:3456/api/publish/youtube/callback`
   - Copy `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`.
4. **Easiest Way to Grab Each Channel's `YOUTUBE_REFRESH_TOKEN`:**
   - Start local Studio UI (`npm run ui`), go to **🚀 Publish & Schedule → ⚙ Connect Social Accounts**, paste Client ID & Secret, click **Authorize YouTube** (picking the specific YouTube Brand Channel!).
   - Studio UI writes `YOUTUBE_REFRESH_TOKEN` into your local `.env` — copy that token into `CHANNELS_SECRETS_JSON` for that channel!

---

## Step 8: Add Secrets to Your Public GitHub Repository

Go to **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret Name | Value |
| :--- | :--- |
| `GEMINI_API_KEY` | Your Gemini key |
| `GROQ_API_KEY` | Your Groq fallback key |
| `OPENROUTER_API_KEY` | Your OpenRouter fallback key |
| `TELEGRAM_BOT_TOKEN` | Token from `@BotFather` |
| `TELEGRAM_CHAT_ID` | Your private Telegram Supergroup ID (e.g., `-1002345678901`) |
| `HF_NEWS_API_TOKEN` | *(Optional)* Bearer token if your Hugging Face news API is private |
| `CHANNELS_SECRETS_JSON` | Single JSON map containing every channel's isolated social tokens (below) |

### Example `CHANNELS_SECRETS_JSON` (Multi-Channel Template)
```json
{
  "nepal-news-pulse": {
    "META_ACCESS_TOKEN": "EAAG_PAGE_1_TOKEN...",
    "META_FB_PAGE_ID": "111111111111111",
    "META_IG_USER_ID": "178414000000001",
    "TIKTOK_CLIENT_KEY": "aw...",
    "TIKTOK_CLIENT_SECRET": "...",
    "TIKTOK_REFRESH_TOKEN": "rft.nepal_channel...",
    "YOUTUBE_CLIENT_ID": "...apps.googleusercontent.com",
    "YOUTUBE_CLIENT_SECRET": "GOCSPX-...",
    "YOUTUBE_REFRESH_TOKEN": "1//0g_nepal_channel..."
  },
  "global-tech-shorts": {
    "META_ACCESS_TOKEN": "EAAG_PAGE_2_TOKEN...",
    "META_FB_PAGE_ID": "222222222222222",
    "META_IG_USER_ID": "178414000000002",
    "TIKTOK_CLIENT_KEY": "aw...",
    "TIKTOK_CLIENT_SECRET": "...",
    "TIKTOK_REFRESH_TOKEN": "rft.tech_channel..."
  }
}
```
> **Adding a 3rd, 4th, or 10th channel later:** Just add a new key inside `CHANNELS_SECRETS_JSON` + create the channel in Studio UI (`📡 Channels`) and push — **zero workflow YAML changes needed!**

---

## Step 9: Configure Your Channels & Run Your First Live Test!

1. Open local Studio UI (`npm run ui`) → click **📡 Channels** tab:
   - Edit **`nepal-news-pulse`**:
     - Paste your **Hugging Face GET News API URL** (and JSON array path if needed)
     - Paste its `telegramTopicId` (from `/topicid`)
     - Check **Enabled** and keep **✋ 1-Tap Telegram Approval** for your first test!
     - Click **Save Niche Channel Config**, then click **🔍 Feeds** to verify live news items load cleanly!
   - Edit **`global-tech-shorts`** (paste its `telegramTopicId`, adjust RSS/schedule, save).
2. Commit and push the updated `channels/*/channel.json` files:
   ```bash
   git add channels/
   git commit -m "Configure live channels and Telegram Forum Topic IDs"
   git push
   ```
3. **Test Live from Your Phone on Telegram!**
   - Open your Telegram group → enter `#nepal-news-pulse`:
     - Send `/make नेपालमा जलविद्युतको भविष्य` *(or `/run` to pull live from your Hugging Face News API, or `/yt <youtube-url>`, or `/script <your exact script>`)*!
   - Wait ~2–4 minutes (watch progress under **GitHub Repo → Actions**):
     - Your rendered `final_video.mp4` + caption lands directly in `#nepal-news-pulse` with **`[✅ Publish All]` `[📘 FB + IG]` `[🎵 TikTok Draft]` `[🗑️ Discard]`**!
   - Tap **`✅ Publish All`** → within ~30 seconds you'll receive the live publish receipt with links (and your TikTok video appears in TikTok Creator Inbox Drafts!).
4. Whenever you trust a channel's output and want hands-free scheduled posting, simply send **`/auto on`** inside that channel's Telegram Forum Topic (or click **→ Autopilot** in Studio UI)!
