import { execFile } from 'node:child_process';
import { existsSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveMediaBinaries } from './utils/binaries.js';

const execFileAsync = promisify(execFile);

export interface MuxResult {
  videoPath: string;
  durationSeconds: number;
  sizeBytes: number;
}

export async function muxVideoAndAudio(
  framesDir: string,
  voiceoverPath: string,
  outputDir: string,
  options: { fps: number; keepFrames: boolean },
): Promise<MuxResult> {
  const { ffmpeg, ffprobe } = resolveMediaBinaries();
  const videoPath = path.join(outputDir, 'final_video.mp4');
  const framePattern = path.join(framesDir, 'frame_%05d.png');

  console.log(`[Module 5] Encoding ${options.fps} fps H.264 MP4 + muxing voiceover...`);

  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-framerate',
      String(options.fps),
      '-i',
      framePattern,
      '-i',
      voiceoverPath,
      '-c:v',
      'libx264',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      videoPath,
    ],
    { maxBuffer: 20 * 1024 * 1024 },
  );

  if (!existsSync(videoPath)) {
    throw new Error(`FFmpeg completed without producing ${videoPath}`);
  }

  const stat = statSync(videoPath);
  if (stat.size <= 0) {
    throw new Error(`Output video ${videoPath} has 0 bytes`);
  }

  const { stdout } = await execFileAsync(ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    videoPath,
  ]);
  const durationSeconds = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error(`Verified video ${videoPath} has invalid duration: "${stdout.trim()}"`);
  }

  if (!options.keepFrames && existsSync(framesDir)) {
    rmSync(framesDir, { recursive: true, force: true });
    console.log(`[Module 5] Cleaned up temporary PNG frames in ${framesDir}`);
  }

  const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(
    `[Module 5] Final video ready (${durationSeconds.toFixed(2)}s, ${sizeMb} MB) -> ${videoPath}`,
  );

  return {
    videoPath,
    durationSeconds,
    sizeBytes: stat.size,
  };
}
