# Telegram Bot -> GitHub Actions Bridge (100% Free Cloudflare Worker)

This tiny worker receives commands & 1-tap approval button clicks from your Telegram Bot and immediately triggers GitHub Actions (`repository_dispatch`) at **$0/month** (100,000 requests/day free).

## 5-Minute Setup
1. **Create Bot:** Message `@BotFather` on Telegram -> `/newbot` -> copy `TELEGRAM_BOT_TOKEN`.
2. **Create Private Forum Group (100% Free):**
   - Create a new private Telegram Group -> Group Settings -> enable **Topics**.
   - Add your bot as an Admin (with Manage Topics & Post Messages enabled).
   - Create one topic thread per niche channel (e.g., `#nepal-news-pulse`, `#global-tech-shorts`).
3. **Create Free KV Namespace & Deploy Worker (Free Cloudflare Account):**
   ```bash
   cd cloudflare-worker/telegram-bridge
   npx wrangler login
   npx wrangler kv namespace create WIZARD_KV
   # Paste the returned `id` into `wrangler.toml` under [[kv_namespaces]] (binding = "WIZARD_KV")
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
   npx wrangler secret put ALLOWED_CHAT_IDS
   npx wrangler secret put GITHUB_PAT
   npx wrangler secret put GITHUB_REPO
   npx wrangler deploy
   ```
4. **Register Webhook:**
   ```bash
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://<your-worker>.workers.dev","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
   ```
5. **Map Each Forum Topic to a Channel:**
   - Send `/topicid` inside each Telegram Forum Topic -> copy `TELEGRAM_CHAT_ID` into GitHub Secrets & paste `telegramTopicId` into `channels/<id>/channel.json` (or in Studio UI -> **📡 Channels** tab!).
