#!/usr/bin/env node
/**
 * Interactive TikTok OAuth Code -> Refresh Token Exchanger.
 * Avoids Bash quoting/line-wrapping issues completely!
 * Usage: node scripts/tiktok_exchange.mjs
 */
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const DEFAULT_CLIENT_KEY = 'sbaw199pqbmqdvxvh2';
const DEFAULT_REDIRECT =
  'https://whiteboard-engine-telegram-bridge.tungdung-studio.workers.dev/tiktok-callback';

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    const clientKey = ((await rl.question(`Client Key [${DEFAULT_CLIENT_KEY}]: `)).trim()) || DEFAULT_CLIENT_KEY;
    const clientSecret = (await rl.question('Client Secret: ')).trim();
    const code = (await rl.question('Authorization Code (from /tiktok-callback): ')).trim();
    const redirectUri = ((await rl.question(`Redirect URI [${DEFAULT_REDIRECT}]: `)).trim()) || DEFAULT_REDIRECT;

    if (!clientSecret || !code) {
      console.error('❌ Client Secret and Authorization Code are required.');
      process.exit(1);
    }

    const body = new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });

    const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = await res.json();
    console.log('\nTikTok Response:');
    console.log(JSON.stringify(data, null, 2));
    if (data.refresh_token) {
      console.log('\n✅ SUCCESS! Copy your TIKTOK_REFRESH_TOKEN above into GitHub Secret CHANNELS_SECRETS_JSON!');
    } else {
      console.log('\n⚠️ If code expired, open /tiktok-start?client_key=' + clientKey + ' to get a fresh code and re-run this script.');
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
