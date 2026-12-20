import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  generateDynamicAsset,
  loadAssetLibrary,
  synthesizeAssetsForScript,
} from './asset_engine.js';
import type { Storyboard } from './types.js';

const OUTPUT_ROOT = path.resolve(process.cwd(), 'output');

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    console.log(`
whiteboard-engine — Standalone Dynamic SVG Asset Sub-Engine
Usage:
  npm run assets -- --list                          List all stored reusable SVG/animated assets
  npm run assets -- "Steaming Nepali Chiya Cup"     Generate a custom hand-drawn SVG asset
  npm run assets -- --animated "Spinning Gear"      Generate a 3-frame animated flipbook SVG (GIF-style)
  npm run assets -- --project <slug>                Analyze an existing project's script & generate/reuse assets
  npm run assets -- --script "Your narration..."    Extract key visuals from any script & build reusable assets
`);
    process.exit(0);
  }

  if (args.includes('--list')) {
    const lib = loadAssetLibrary(OUTPUT_ROOT);
    console.log(`Asset Library (${lib.length} assets in output/_asset_library/):`);
    for (const a of lib) {
      console.log(
        `  • [${a.kind}] ${a.slug} — "${a.name}" (${a.frameFiles.length}f, motion=${a.motionPreset}, used=${a.usageCount}x, tags=${a.tags.slice(0, 4).join(', ')})`,
      );
    }
    return;
  }

  const projectIdx = args.indexOf('--project');
  if (projectIdx >= 0 && args[projectIdx + 1]) {
    const slug = args[projectIdx + 1];
    const sbPath = path.join(OUTPUT_ROOT, slug, 'storyboard.json');
    if (!existsSync(sbPath)) {
      console.error(`Storyboard not found: ${sbPath}`);
      process.exit(1);
    }
    const sb = JSON.parse(readFileSync(sbPath, 'utf8')) as Storyboard;
    console.log(`[Asset Lab] Analyzing script for project "${sb.title}" (${sb.beats.length} beats)...`);
    const res = await synthesizeAssetsForScript(OUTPUT_ROOT, {
      topic: sb.title || sb.topic,
      beats: sb.beats.map((b) => ({
        beatId: b.beatId,
        title: b.title,
        narration: b.narration,
        sceneType: b.sceneType,
        primaryIcon: b.primaryIcon,
        secondaryIcon: b.secondaryIcon,
      })),
      maxAssets: 5,
    });
    console.log(
      `[Asset Lab] Done via ${res.provider}: created ${res.created.length} new, reused ${res.reused.length} existing.`,
    );
    for (const a of res.created) {
      console.log(`  + NEW   [${a.kind}] ${a.slug} (${a.frameFiles.length}f, ${a.motionPreset}) -> ${a.name}`);
    }
    for (const a of res.reused) {
      console.log(`  ↺ REUSE [${a.kind}] ${a.slug} (used ${a.usageCount}x) -> ${a.name}`);
    }
    return;
  }

  const scriptIdx = args.indexOf('--script');
  if (scriptIdx >= 0 && args[scriptIdx + 1]) {
    const rawScript = args.slice(scriptIdx + 1).join(' ');
    console.log('[Asset Lab] Extracting visual assets from custom script...');
    const res = await synthesizeAssetsForScript(OUTPUT_ROOT, {
      topic: rawScript.slice(0, 80),
      rawScript,
      maxAssets: 4,
    });
    console.log(
      `[Asset Lab] Done via ${res.provider}: created ${res.created.length} new, reused ${res.reused.length} existing.`,
    );
    for (const a of [...res.created, ...res.reused]) {
      console.log(`  • [${a.kind}] ${a.slug} (${a.frameFiles.length}f, ${a.motionPreset}) -> ${a.name}`);
    }
    return;
  }

  const animated = args.includes('--animated');
  const forceNew = args.includes('--force');
  const concept = args.filter((a) => !a.startsWith('--')).join(' ').trim();
  if (!concept) {
    console.error('Provide a concept to draw, e.g. npm run assets -- "Steaming Momo"');
    process.exit(1);
  }
  console.log(`[Asset Lab] Generating ${animated ? '3-frame animated flipbook' : 'hand-drawn'} SVG for "${concept}"...`);
  const { asset, reused } = await generateDynamicAsset(OUTPUT_ROOT, {
    concept,
    animated,
    forceNew,
    sourceTopic: concept,
  });
  console.log(
    `[Asset Lab] ${reused ? 'Reused existing' : 'Created new'} asset: ${asset.slug} (${asset.kind}, ${asset.frameFiles.length} frames, motion=${asset.motionPreset})`,
  );
}

main().catch((err) => {
  console.error('[Asset Lab] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
