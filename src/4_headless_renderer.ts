import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import type { ProjectDocument } from '@excalimate/project-schema';
import { getVideoFormatSpec, type VideoFormat } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const VENDOR_EXCALIMATE_DIR = path.join(PROJECT_ROOT, 'vendor', 'excalimate');

export interface RenderResult {
  framesDir: string;
  frameCount: number;
  fps: number;
  width: number;
  height: number;
  renderElapsedMs: number;
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate a free local TCP port')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

async function waitForHttpReady(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Excalimate dev server at ${url}: ${String(lastErr)}`);
}

async function startExcalimateServer(port: number): Promise<ChildProcess> {
  const viteBin = path.join(
    VENDOR_EXCALIMATE_DIR,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vite.cmd' : 'vite',
  );

  const server = spawn(viteBin, ['--port', String(port), '--host', '127.0.0.1', '--strictPort'], {
    cwd: VENDOR_EXCALIMATE_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'development',
    },
  });

  const stderrLines: string[] = [];
  server.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8').trim();
    if (text) stderrLines.push(text);
  });

  const earlyExit = new Promise<never>((_, reject) => {
    server.once('exit', (code) => {
      reject(
        new Error(
          `Excalimate Vite server exited prematurely with code ${code}.\n${stderrLines.slice(-10).join('\n')}`,
        ),
      );
    });
  });

  await Promise.race([
    waitForHttpReady(`http://127.0.0.1:${port}/player.html`, 30_000),
    earlyExit,
  ]);

  return server;
}

async function stopServer(server: ChildProcess | null): Promise<void> {
  if (!server || server.killed) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        server.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 3000);

    server.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });

    try {
      server.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

export interface RenderProgress {
  currentFrame: number;
  totalFrames: number;
  percent: number;
  renderFps: number;
  etaSec: number;
}

export interface RenderHooks {
  onProgress?: (progress: RenderProgress) => void;
  signal?: AbortSignal;
  videoFormat?: VideoFormat;
}

function detectFormatFromOutputDir(outputDir: string): VideoFormat | undefined {
  const sbPath = path.join(outputDir, 'storyboard.json');
  if (!existsSync(sbPath)) return undefined;
  try {
    const sb = JSON.parse(readFileSync(sbPath, 'utf8')) as { videoFormat?: VideoFormat };
    return sb.videoFormat;
  } catch {
    return undefined;
  }
}

export async function renderProjectFrames(
  project: ProjectDocument,
  outputDir: string,
  fps = 30,
  hooks?: RenderHooks,
): Promise<RenderResult> {
  const formatSpec = getVideoFormatSpec(hooks?.videoFormat ?? detectFormatFromOutputDir(outputDir));
  const width = formatSpec.width;
  const height = formatSpec.height;
  const framesDir = path.join(outputDir, 'frames');

  // Start with a fresh frames directory
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[Module 4] Starting local Excalimate server on ${baseUrl}...`);

  let server: ChildProcess | null = null;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

  try {
    server = await startExcalimateServer(port);
    console.log(
      `[Module 4] Launching headless Chromium (${width}x${height} • ${formatSpec.format}, deviceScaleFactor: 1)...`,
    );

    browser = await chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--font-render-hinting=none',
      ],
    });

    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        pageErrors.push(msg.text());
      }
    });

    await page.goto(`${baseUrl}/player.html`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    console.log('[Module 4] Loading Excalimate V2 project into deterministic SVG player runtime...');

    await page.evaluate(
      (payload) => {
        (window as unknown as Record<string, unknown>).__WHITEBOARD_BOOT__ = payload;
      },
      {
        projectJson: project,
        targetFps: fps,
        viewportW: width,
        viewportH: height,
        cameraW: formatSpec.cameraWidth,
        cameraH: formatSpec.cameraHeight,
      },
    );

    const browserModuleSource = `
      import { parseProjectDocument } from '/packages/project-schema/src/index.ts';
      import { generatePlayerPackage } from '/src/services/playerPackage.ts';
      import { extractTargets } from '/src/components/Canvas/extractTargets.ts';
      import { useProjectStore } from '/src/stores/projectStore.ts';
      import { SvgSceneAdapter } from '/packages/player-runtime/src/index.ts';
      import { createFrameSampler } from '/packages/export-runtime/src/index.ts';

      (async () => {
        try {
          const { projectJson, targetFps, viewportW, viewportH, cameraW, cameraH } = window.__WHITEBOARD_BOOT__;
          const validated = parseProjectDocument(projectJson);
          useProjectStore.getState().setCameraFrame(validated.playback.cameraFrame);
          const targets = extractTargets(validated.scene.elements);
          const playerPackage = await generatePlayerPackage(validated, targets, {
            theme: 'light',
          });

          // Apply exact target aspect ratio camera bounds (supports 9:16, 4:5, 1:1, 4:3, 16:9!)
          playerPackage.playback.camera.width = cameraW;
          playerPackage.playback.camera.height = cameraH;

          const bgColor = validated.scene.appState?.viewBackgroundColor || '#ffffff';

          document.documentElement.style.cssText =
            'margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:' + bgColor + ';';
          document.body.style.cssText =
            'margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:' + bgColor + ';';
          document.body.innerHTML = '';

          const stage = document.createElement('div');
          stage.id = 'whiteboard-render-stage';
          stage.style.cssText =
            'position:fixed;inset:0;width:' + viewportW + 'px;height:' + viewportH + 'px;background:' + bgColor + ';overflow:hidden;';
          document.body.appendChild(stage);

          const adapter = new SvgSceneAdapter(stage, playerPackage);
          adapter.svg.style.display = 'block';
          adapter.svg.style.width = viewportW + 'px';
          adapter.svg.style.height = viewportH + 'px';

          // Ensure Nepali Devanagari (and other Unicode scripts) always render cleanly alongside Virgil
          adapter.svg.querySelectorAll('text').forEach((t) => {
            const existing = t.getAttribute('font-family') || 'Virgil';
            if (!existing.includes('Devanagari')) {
              t.setAttribute('font-family', existing + ', "Noto Sans Devanagari", "Noto Sans", sans-serif');
            }
          });

          await Promise.allSettled([
            document.fonts.load('20px Virgil'),
            document.fonts.load('36px Virgil'),
            document.fonts.load('20px Excalifont'),
            document.fonts.load('20px "Noto Sans Devanagari"'),
            document.fonts.load('36px "Noto Sans Devanagari"'),
            document.fonts.ready,
          ]);

          const sampler = createFrameSampler({
            timeline: playerPackage.animation.timeline,
            hierarchy: playerPackage.animation.hierarchy,
            clipStart: playerPackage.playback.clipStart,
            clipEnd: playerPackage.playback.clipEnd,
            fps: targetFps,
          });

          window.__renderExcalimateFrame = (index) => {
            const frameState = sampler.sampleFrame(index);
            adapter.applyFrame(frameState);
            void stage.offsetHeight;
          };

          window.__renderExcalimateFrame(0);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

          window.__WHITEBOARD_READY__ = {
            ok: true,
            frameCount: sampler.frameCount,
            durationMs: sampler.durationMs,
          };
        } catch (err) {
          window.__WHITEBOARD_READY__ = {
            ok: false,
            error: err instanceof Error ? (err.stack || err.message) : String(err),
          };
        }
      })();
    `;

    await page.addScriptTag({ type: 'module', content: browserModuleSource });

    await page.waitForFunction(
      () => Boolean((window as unknown as Record<string, unknown>).__WHITEBOARD_READY__),
      null,
      { timeout: 60_000 },
    );

    const initResult = await page.evaluate(() => {
      return (window as unknown as Record<string, unknown>).__WHITEBOARD_READY__ as
        | { ok: true; frameCount: number; durationMs: number }
        | { ok: false; error: string };
    });

    if (!initResult.ok) {
      throw new Error(`Excalimate runtime initialization failed:\n${initResult.error}`);
    }

    const totalFrames = initResult.frameCount;
    console.log(
      `[Module 4] Rendering ${totalFrames} deterministic frames at ${fps} fps (${(initResult.durationMs / 1000).toFixed(2)}s)...`,
    );

    const cdp = await context.newCDPSession(page);
    const startWall = Date.now();
    const pendingWrites = new Set<Promise<void>>();
    const maxConcurrentWrites = 8;
    const logEvery = Math.max(1, Math.floor(totalFrames / 10));

    const reportEvery = Math.max(1, Math.min(15, Math.floor(totalFrames / 40)));

    for (let i = 0; i < totalFrames; i += 1) {
      if (hooks?.signal?.aborted) {
        throw new Error('Render cancelled by user');
      }

      await page.evaluate((idx: number) => {
        const win = window as unknown as {
          __renderExcalimateFrame: (index: number) => void;
        };
        win.__renderExcalimateFrame(idx);
      }, i);

      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
      });

      const framePath = path.join(framesDir, `frame_${String(i + 1).padStart(5, '0')}.png`);
      const writePromise = writeFile(framePath, Buffer.from(data, 'base64')).finally(() => {
        pendingWrites.delete(writePromise);
      });
      pendingWrites.add(writePromise);

      if (pendingWrites.size >= maxConcurrentWrites) {
        await Promise.race(pendingWrites);
      }

      const done = i + 1;
      if (hooks?.onProgress && (done % reportEvery === 0 || done === totalFrames)) {
        const elapsedSec = Math.max(0.01, (Date.now() - startWall) / 1000);
        const renderFpsNum = done / elapsedSec;
        const remainingFrames = totalFrames - done;
        hooks.onProgress({
          currentFrame: done,
          totalFrames,
          percent: Math.round((done / totalFrames) * 100),
          renderFps: Number(renderFpsNum.toFixed(1)),
          etaSec: renderFpsNum > 0 ? Math.round(remainingFrames / renderFpsNum) : 0,
        });
      }

      if (done % logEvery === 0 || done === totalFrames) {
        const elapsedSec = Math.max(0.01, (Date.now() - startWall) / 1000);
        const renderFps = (done / elapsedSec).toFixed(1);
        const pct = Math.round((done / totalFrames) * 100);
        console.log(
          `[Module 4] Captured ${done}/${totalFrames} frames (${pct}%, ${renderFps} frames/sec)`,
        );
      }
    }

    await Promise.all(pendingWrites);

    if (pageErrors.length > 0) {
      console.warn(`[Module 4] Page console/runtime notices: ${pageErrors.slice(0, 3).join(' | ')}`);
    }

    const renderElapsedMs = Date.now() - startWall;
    console.log(
      `[Module 4] Rendered ${totalFrames} lossless PNG frames in ${(renderElapsedMs / 1000).toFixed(1)}s -> ${framesDir}`,
    );

    return {
      framesDir,
      frameCount: totalFrames,
      fps,
      width,
      height,
      renderElapsedMs,
    };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    await stopServer(server);
  }
}
