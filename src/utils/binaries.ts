import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export interface MediaBinaries {
  ffmpeg: string;
  ffprobe: string;
}

function findOnPath(binName: string): string | null {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const resolved = execFileSync(cmd, [binName], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .split(/\r?\n/)[0];
    if (resolved && existsSync(resolved)) {
      return resolved;
    }
  } catch {
    // Not found on PATH
  }
  return null;
}

let cachedBinaries: MediaBinaries | null = null;

export function resolveMediaBinaries(): MediaBinaries {
  if (cachedBinaries) return cachedBinaries;

  let ffmpeg = findOnPath('ffmpeg');
  if (!ffmpeg) {
    try {
      const staticPath = require('ffmpeg-static') as string | null;
      if (staticPath && existsSync(staticPath)) {
        ffmpeg = staticPath;
      }
    } catch {
      // ignore
    }
  }

  let ffprobe = findOnPath('ffprobe');
  if (!ffprobe) {
    try {
      const staticMod = require('ffprobe-static') as { path?: string };
      if (staticMod?.path && existsSync(staticMod.path)) {
        ffprobe = staticMod.path;
      }
    } catch {
      // ignore
    }
  }

  if (!ffmpeg) {
    throw new Error(
      'ffmpeg binary not found. Install system ffmpeg or reinstall ffmpeg-static via npm install.',
    );
  }
  if (!ffprobe) {
    throw new Error(
      'ffprobe binary not found. Install system ffprobe or reinstall ffprobe-static via npm install.',
    );
  }

  cachedBinaries = { ffmpeg, ffprobe };
  return cachedBinaries;
}
