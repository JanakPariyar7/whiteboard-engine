#!/usr/bin/env tsx
/**
 * Play Store App Marketing CLI
 *
 * 1. Import any Google Play Store app into a dedicated autonomous channel:
 *      npm run app:import -- "https://play.google.com/store/apps/details?id=com.your.app" --lang ne --topic 120
 *
 * 2. Attach an imported app as a sleek 3.6s Cross-Promo Outro Card on existing channels:
 *      npm run app:promo -- --app my-app-channel --targets nepal-news-pulse,nepal-ipo-news,book-shorts-nepali
 */
import 'dotenv/config';
import { attachCrossPromoToChannels, onboardPlayStoreAppChannel } from '../src/app_ingestor.js';
import type { VideoFormat, VideoLanguage } from '../src/types.js';

function parseArgs(argv: string[]) {
  const flags: Record<string, string | boolean> = {};
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    } else {
      pos.push(a);
    }
  }
  return { flags, pos };
}

async function main() {
  const { flags, pos } = parseArgs(process.argv.slice(2));
  const mode = pos[0] === 'promo' || Boolean(flags.app && flags.targets) ? 'promo' : 'import';

  if (mode === 'promo') {
    const appId = String(flags.app || pos[1] || '').trim();
    const targetsRaw = String(flags.targets || pos[2] || '').trim();
    if (!appId || !targetsRaw) {
      console.error(
        'Usage: npm run app:promo -- --app <app-channel-id> --targets nepal-news-pulse,nepal-ipo-news',
      );
      process.exit(1);
    }
    const targets = targetsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const updated = attachCrossPromoToChannels(appId, targets, {
      ctaText: typeof flags.cta === 'string' ? flags.cta : undefined,
    });
    console.log(
      `\n✅ Attached Play Store Cross-Promo Outro from "@${appId}" onto ${updated.length} channel(s):`,
    );
    for (const ch of updated) {
      console.log(`   • @${ch.id} (${ch.name}) -> 3.6s outro for "${ch.appMarketing?.appName}"`);
    }
    return;
  }

  const urlOrId = String(flags.url || (pos[0] === 'import' ? pos[1] : pos[0]) || '').trim();
  if (!urlOrId) {
    console.error(
      'Usage: npm run app:import -- "<play-store-url-or-package-id>" [--id my-app] [--lang ne|en] [--topic 120] [--duration 45] [--count 30]',
    );
    process.exit(1);
  }

  const lang = (String(flags.lang || 'en').toLowerCase() === 'ne' ? 'ne' : 'en') as VideoLanguage;
  const topicNum = typeof flags.topic === 'string' ? Number.parseInt(flags.topic, 10) : undefined;
  const durNum = typeof flags.duration === 'string' ? Number.parseInt(flags.duration, 10) : 45;
  const countNum = typeof flags.count === 'string' ? Number.parseInt(flags.count, 10) : 30;
  const format = (typeof flags.format === 'string' ? flags.format : '9:16') as VideoFormat;
  const utcHours =
    typeof flags.hours === 'string'
      ? flags.hours
          .split(',')
          .map((x) => Number.parseInt(x.trim(), 10))
          .filter((n) => Number.isFinite(n) && n >= 0 && n <= 23)
      : undefined;

  const res = await onboardPlayStoreAppChannel({
    playStoreUrlOrId: urlOrId,
    channelId: typeof flags.id === 'string' ? flags.id : undefined,
    language: lang,
    telegramTopicId: Number.isFinite(topicNum) ? topicNum : undefined,
    videoFormat: format,
    durationSec: Number.isFinite(durNum) ? durNum : 45,
    generateQueueCount: Number.isFinite(countNum) ? countNum : 30,
    utcHours,
  });

  console.log('\n🎉 Play Store App Marketing Channel Ready!');
  console.log(`   Channel ID:   @${res.channel.id}`);
  console.log(`   App Name:     ${res.profile.appName} (${res.profile.ratingText})`);
  console.log(`   Screenshots:  ${res.profile.screenshotPaths.length} HD screens downloaded`);
  console.log(`   Queue Ready:  ${res.queueCount} unique 5-pillar videos in channels/${res.channel.id}/queue.csv`);
  console.log(`   Optional:     Drop 5-10s phone screen recordings in channels/${res.channel.id}/demos/*.mp4`);
  console.log(
    `   Cross-Promo:  npm run app:promo -- --app ${res.channel.id} --targets nepal-news-pulse,nepal-ipo-news`,
  );
}

main().catch((err) => {
  console.error('[app-marketing-cli] ERROR:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
