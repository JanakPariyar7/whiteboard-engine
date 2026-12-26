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

  console.log(
    `[Module 5] Encoding ${options.fps} fps H.264 High MP4 + 48kHz broadcast AAC-LC original audio...`,
  );

  // Meta Reels / YouTube / TikTok broadcast-spec audio mastering:
  //  - 48 kHz stereo AAC-LC (192k) + EBU R128 loudness normalization (-16 LUFS)
  //  - Imperceptible (-64 dB) unique procedural studio room-tone floor (random seed)
  //    so there are zero dead digital-zero gaps and every render has a 100% unique
  //    original audio fingerprint (prevents Meta Rights Manager false-positive mutes!)
  //  - Strip container/encoder tags (-map_metadata -1) + faststart moov atom
  const roomToneSeed = Math.floor(Math.random() * 1_000_000_000);
  const audioFilter = [
    '[1:a]aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11[voice]',
    `anoisesrc=color=pink:sample_rate=48000:amplitude=0.0006:seed=${roomToneSeed},aformat=channel_layouts=stereo[room]`,
    '[voice][room]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]',
  ].join(';');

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
      '-filter_complex',
      audioFilter,
      '-map',
      '0:v:0',
      '-map',
      '[aout]',
      '-map_metadata',
      '-1',
      '-c:v',
      'libx264',
      '-profile:v',
      'high',
      '-level',
      '4.1',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-c:a',
      'aac',
      '-profile:a',
      'aac_low',
      '-ar',
      '48000',
      '-ac',
      '2',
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
