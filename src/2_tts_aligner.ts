import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import OpenAI from 'openai';
import { GoogleGenAI } from '@google/genai';
import type {
  Storyboard,
  TimedStoryboard,
  TimedStoryboardBeat,
  TtsProviderChoice,
  VideoLanguage,
  WordTiming,
} from './types.js';
import { resolveMediaBinaries } from './utils/binaries.js';

const execFileAsync = promisify(execFile);

const LEAD_IN_MS = 350;
const PAUSE_BETWEEN_BEATS_MS = 280;
const OUTRO_HOLD_MS = 1800;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with',
  'by', 'is', 'are', 'be', 'from', 'at', 'as', 'it', 'its', 'that', 'this',
  'your', 'our', 'into', 'via', 'all',
]);

export const CHATTERBOX_TURBO_VOICES = [
  { id: 'turbo-male', label: 'Turbo Male (Expressive Local — [chuckle]/[laugh] • Zero-Cost CPU)' },
  { id: 'turbo-female', label: 'Turbo Female (Expressive Local — [chuckle]/[laugh] • Zero-Cost CPU)' },
  { id: 'turbo-clone', label: 'Turbo Cloned Voice (Uses CHATTERBOX_REF_WAV or channel voice_ref.wav)' },
] as const;

export const CHATTERBOX_TURBO_VOICE_IDS = new Set<string>(CHATTERBOX_TURBO_VOICES.map((v) => v.id));

const PARALINGUISTIC_TAG_RE =
  /\s*\[(?:laugh|chuckle|sigh|gasp|cough|clear\s+throat|shush|groan|snort|sniff)\]\s*/gi;

/**
 * Strips Chatterbox-Turbo paralinguistic cues like [chuckle] or [laugh] for displayed
 * subtitles, on-screen labels, and non-Chatterbox TTS providers.
 */
export function stripParalinguisticTags(text: string): string {
  return (text || '').replace(PARALINGUISTIC_TAG_RE, ' ').replace(/\s+/g, ' ').trim();
}

export const LOCAL_NEPALI_VOICES = [
  { id: 'piper-kala', label: 'Kala (Studio Kathmandu Nepali — 50× Real-Time CPU, No eSpeak)', engine: 'piper' },
  { id: 'piper-kala-barsha', label: 'Kala Barsha (Studio Human Kathmandu Nepali — 50× CPU)', engine: 'piper' },
  { id: 'piper-chitwan', label: 'Piper Chitwan (Male — Ultra-Fast ~60MB CPU)', engine: 'piper' },
  { id: 'piper-seto-bagh', label: 'Piper Seto Bagh (Nepali — ~76MB CPU)', engine: 'piper' },
  { id: 'piper-google-0', label: 'Piper Google Nepali (Speaker 0 — CPU)', engine: 'piper' },
  { id: 'piper-google-1', label: 'Piper Google Nepali (Speaker 1 — CPU)', engine: 'piper' },
  { id: 'eka-v9', label: 'Eka v9 (audio8-nepali ONNX + Cloning — Heavy on CPU)', engine: 'onnx' },
  { id: 'eka-v7', label: 'Eka v7 (audio8-nepali ONNX + Cloning — Heavy on CPU)', engine: 'onnx' },
  { id: 'ngo-male', label: 'ngo-nepali-tts-v1 Male (Studio 24kHz — Requires PyTorch)', engine: 'pytorch' },
  { id: 'ngo-female', label: 'ngo-nepali-tts-v1 Female (Studio 24kHz — Requires PyTorch)', engine: 'pytorch' },
  { id: 'mms-nep', label: 'Meta MMS-TTS Nepali (Requires PyTorch)', engine: 'pytorch' },
  { id: 'chatterbox', label: 'Chatterbox Nepali (Code-Switching + Cloning — Requires PyTorch)', engine: 'pytorch' },
] as const;

export const LOCAL_NEPALI_VOICE_IDS = new Set<string>(LOCAL_NEPALI_VOICES.map((v) => v.id));

export const GEMINI_TTS_VOICES = [
  { id: 'Puck', label: 'Puck (Male — Energetic Natural Storyteller)' },
  { id: 'Charon', label: 'Charon (Male — Deep Documentary)' },
  { id: 'Orus', label: 'Orus (Male — Warm Crisp Explainer)' },
  { id: 'Fenrir', label: 'Fenrir (Male — Bold Confident)' },
  { id: 'Kore', label: 'Kore (Female — Clear Studio Presenter)' },
  { id: 'Aoede', label: 'Aoede (Female — Warm Conversational)' },
  { id: 'Zephyr', label: 'Zephyr (Female — Bright Engaging)' },
  { id: 'Sulafat', label: 'Sulafat (Female — Calm Informative)' },
] as const;

export const GEMINI_TTS_VOICE_IDS = new Set<string>(GEMINI_TTS_VOICES.map((v) => v.id));

export const EDGE_NEURAL_VOICES = [
  { id: 'en-US-AndrewNeural', label: 'Andrew (US Male — Warm Explainer)', lang: 'en' },
  { id: 'en-US-AriaNeural', label: 'Aria (US Female — Clear & Expressive)', lang: 'en' },
  { id: 'en-US-BrianNeural', label: 'Brian (US Male — Conversational)', lang: 'en' },
  { id: 'en-US-EmmaNeural', label: 'Emma (US Female — Friendly Studio)', lang: 'en' },
  { id: 'en-US-GuyNeural', label: 'Guy (US Male — Documentary)', lang: 'en' },
  { id: 'en-US-JennyNeural', label: 'Jenny (US Female — Crisp Tutorial)', lang: 'en' },
  { id: 'en-GB-RyanNeural', label: 'Ryan (UK Male — Presenter)', lang: 'en' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia (UK Female — Polished)', lang: 'en' },
  { id: 'en-AU-NatashaNeural', label: 'Natasha (AU Female — Bright)', lang: 'en' },
  { id: 'ne-NP-SagarNeural', label: 'Sagar (नेपाली Male — Natural)', lang: 'ne' },
  { id: 'ne-NP-HemkalaNeural', label: 'Hemkala (नेपाली Female — Clear)', lang: 'ne' },
] as const;

export interface TtsAlignOptions {
  ttsProvider?: TtsProviderChoice;
  ttsVoice?: string;
  language?: VideoLanguage;
  /** Optional 5-10s WAV/MP3 reference voice clip for Chatterbox-Turbo zero-shot cloning */
  refWavPath?: string;
}

async function commandExists(bin: string): Promise<boolean> {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    await execFileAsync(cmd, [bin]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Cleans spoken narration before sending to Microsoft Edge Neural TTS (SSML XML).
 * Prevents broken XML (<, >, &) or markdown symbols from causing dropped/muted beats!
 */
function sanitizeTextForEdgeTts(raw: string): string {
  return stripParalinguisticTags(raw)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/&/g, ' and ')
    .replace(/<=/g, ' less than or equal to ')
    .replace(/>=/g, ' greater than or equal to ')
    .replace(/</g, ' less than ')
    .replace(/>/g, ' greater than ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[#*_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function synthesizeEdgeNeuralOnce(
  cleanText: string,
  outPath: string,
  voiceName: string,
): Promise<WordTiming[]> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3, {
      wordBoundaryEnabled: true,
    });
    const { audioStream, metadataStream } = tts.toStream(cleanText);
    const chunks: Buffer[] = [];
    const words: WordTiming[] = [];

    audioStream.on('data', (chunk: Buffer) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    if (metadataStream) {
      metadataStream.on('data', (raw: Buffer | string) => {
        try {
          const parsed = JSON.parse(raw.toString('utf8')) as {
            Metadata?: Array<{
              Type?: string;
              Data?: { Offset?: number; Duration?: number; text?: { Text?: string } };
            }>;
          };
          for (const item of parsed.Metadata ?? []) {
            if (item.Type === 'WordBoundary' && item.Data?.text?.Text) {
              words.push({
                text: item.Data.text.Text,
                offsetMs: Math.round((item.Data.Offset ?? 0) / 10_000),
                durationMs: Math.round((item.Data.Duration ?? 0) / 10_000),
              });
            }
          }
        } catch {
          // Ignore partial or non-JSON metadata frames
        }
      });
    }

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Edge Neural TTS stream timeout (25s)')), 25_000);
      audioStream.once('end', () => {
        clearTimeout(timer);
        resolve();
      });
      audioStream.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const audioBuf = Buffer.concat(chunks);
    if (audioBuf.length < 1200) {
      throw new Error(`Edge Neural TTS returned truncated audio (${audioBuf.length} bytes)`);
    }
    writeFileSync(outPath, audioBuf);
    return words;
  } finally {
    try {
      tts.close();
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Reliable Edge Neural TTS with SSML sanitization, 3x retry with backoff,
 * and automatic duration sanity checking so English beats NEVER break or mute mid-video!
 */
async function synthesizeEdgeNeural(
  text: string,
  outPath: string,
  voiceName: string,
): Promise<WordTiming[]> {
  const cleanText = sanitizeTextForEdgeTts(text) || 'Continuing to the next point.';
  const wordCount = cleanText.split(/\s+/).filter(Boolean).length;
  // Reasonable minimum duration: ~110ms per word (prevents truncated WebSocket audio!)
  const minReasonableMs = wordCount >= 5 ? Math.min(2400, wordCount * 110) : 300;

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const voiceToUse =
        attempt === 3 && voiceName.startsWith('en-') && voiceName !== 'en-US-AriaNeural'
          ? 'en-US-AriaNeural'
          : voiceName;
      const words = await synthesizeEdgeNeuralOnce(cleanText, outPath, voiceToUse);
      const durMs = await probeDurationMs(outPath).catch(() => 0);
      if (durMs < minReasonableMs) {
        throw new Error(
          `Edge TTS returned suspiciously short audio (${durMs}ms for ${wordCount} words)`,
        );
      }
      return words;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        const delayMs = attempt * 750;
        console.warn(
          `[Module 2] Edge TTS attempt ${attempt}/3 failed (${err instanceof Error ? err.message : String(err)}); retrying in ${delayMs}ms...`,
        );
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function synthesizeOpenAI(
  text: string,
  outPath: string,
  apiKey: string,
  voiceOverride?: string,
): Promise<void> {
  const client = new OpenAI({ apiKey });
  const voice = (voiceOverride || process.env.OPENAI_TTS_VOICE || 'onyx') as
    | 'alloy'
    | 'ash'
    | 'coral'
    | 'echo'
    | 'fable'
    | 'nova'
    | 'onyx'
    | 'sage'
    | 'shimmer';
  const model = process.env.OPENAI_TTS_MODEL || 'tts-1-hd';

  const response = await client.audio.speech.create({
    model,
    voice,
    input: stripParalinguisticTags(text),
    response_format: 'mp3',
  });
  const arrayBuffer = await response.arrayBuffer();
  writeFileSync(outPath, Buffer.from(arrayBuffer));
}

async function synthesizeElevenLabs(
  text: string,
  outPath: string,
  apiKey: string,
  voiceOverride?: string,
): Promise<void> {
  const voiceId = voiceOverride || process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
  const modelId = process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2';

  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      text: stripParalinguisticTags(text),
      model_id: modelId,
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.75,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ElevenLabs TTS failed (${res.status}): ${body.slice(0, 200)}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  writeFileSync(outPath, buffer);
}

function wrapPcm16AsWav(pcmBuffer: Buffer, sampleRate = 24000, numChannels = 1): Buffer {
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuffer]);
}

async function synthesizeGeminiNativeTts(
  text: string,
  outWavPath: string,
  apiKey: string,
  voiceName: string,
  language: VideoLanguage,
): Promise<string> {
  const ai = new GoogleGenAI({ apiKey });
  const preferredModel = process.env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.1-flash-tts-preview';
  const candidateModels = Array.from(
    new Set([preferredModel, 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts']),
  );

  const cleanText = stripParalinguisticTags(text).normalize('NFC').trim();
  const prompt =
    language === 'ne'
      ? `Read ONLY the following Nepali narration aloud in a warm, natural, expressive Kathmandu Nepali storyteller voice with clear pronunciation and smooth pacing. Do not speak any intro, label, or extra words:\n\n${cleanText}`
      : `Read ONLY the following explainer narration aloud in a warm, crisp, engaging modern storyteller voice with natural pacing. Do not add any intro or extra words:\n\n${cleanText}`;

  let lastErr: unknown = null;
  for (const model of candidateModels) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voiceName || 'Puck' },
              },
            },
            httpOptions: { timeout: 35_000 },
          },
        });
        const inline = res.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (!inline?.data) {
          throw new Error(`Gemini TTS (${model}) returned empty audio data`);
        }
        const rawBytes = Buffer.from(inline.data, 'base64');
        const mime = (inline.mimeType || '').toLowerCase();
        if (mime.includes('wav')) {
          writeFileSync(outWavPath, rawBytes);
        } else {
          const rateMatch = /rate=(\d+)/i.exec(mime);
          const chMatch = /channels=(\d+)/i.exec(mime);
          const sampleRate = rateMatch ? Number.parseInt(rateMatch[1], 10) || 24000 : 24000;
          const channels = chMatch ? Number.parseInt(chMatch[1], 10) || 1 : 1;
          writeFileSync(outWavPath, wrapPcm16AsWav(rawBytes, sampleRate, channels));
        }
        return model;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt === 0 && /429|rate|quota|temporarily|timeout/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        break;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export function resolveLocalNepaliPython(): string {
  const venvPy = path.resolve(
    process.cwd(),
    'vendor',
    'nepali-tts-venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
  );
  if (existsSync(venvPy)) return venvPy;
  return process.platform === 'win32' ? 'python' : 'python3';
}

export function isLocalNepaliVenvReady(): boolean {
  const venvPy = path.resolve(
    process.cwd(),
    'vendor',
    'nepali-tts-venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
  );
  return existsSync(venvPy);
}

export async function getLocalNepaliTtsStatus(): Promise<Record<string, unknown>> {
  const py = resolveLocalNepaliPython();
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'local_nepali_tts.py');
  const modelsDir = path.resolve(process.cwd(), 'output', '_nepali_tts_models');
  try {
    const { stdout } = await execFileAsync(py, [scriptPath, '--status', '--models-dir', modelsDir], {
      timeout: 15_000,
    });
    return { ready: isLocalNepaliVenvReady(), ...(JSON.parse(stdout) as Record<string, unknown>) };
  } catch (err) {
    return {
      ready: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function synthesizeChatterboxTurboSingle(
  text: string,
  outWavPath: string,
  voiceId: string,
  refWavOverride?: string,
): Promise<void> {
  const py = resolveLocalNepaliPython();
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'chatterbox_turbo_tts.py');
  const args = [
    scriptPath,
    '--voice',
    voiceId || 'turbo-male',
    '--text',
    text.normalize('NFC').trim(),
    '--out',
    outWavPath,
  ];
  const refWav = refWavOverride?.trim() || process.env.CHATTERBOX_REF_WAV?.trim();
  if (refWav && existsSync(refWav)) {
    args.push('--ref-wav', refWav);
  }
  const env = { ...process.env };
  try {
    env.FFMPEG_PATH = resolveMediaBinaries().ffmpeg;
  } catch {
    // system ffmpeg fallback
  }
  try {
    await execFileAsync(py, args, {
      timeout: 360_000,
      maxBuffer: 8 * 1024 * 1024,
      env,
    });
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = (e.stderr || e.stdout || e.message || String(err)).trim();
    throw new Error(`Chatterbox-Turbo TTS (${voiceId}) failed: ${detail.slice(-360)}`);
  }
}

/**
 * Batch-synthesizes all beats in a single Python process so the 4 ONNX (q4) sessions
 * and speaker reference voice are loaded ONLY ONCE (~8s) instead of per beat!
 */
async function synthesizeChatterboxTurboBatch(
  jobs: Array<{ text: string; out: string }>,
  tempDir: string,
  voiceId: string,
  refWavOverride?: string,
): Promise<void> {
  const py = resolveLocalNepaliPython();
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'chatterbox_turbo_tts.py');
  const batchFile = path.join(tempDir, 'chatterbox_batch.json');
  writeFileSync(batchFile, JSON.stringify(jobs, null, 2), 'utf8');

  const args = [scriptPath, '--voice', voiceId || 'turbo-male', '--batch-json', batchFile];
  const refWav = refWavOverride?.trim() || process.env.CHATTERBOX_REF_WAV?.trim();
  if (refWav && existsSync(refWav)) {
    args.push('--ref-wav', refWav);
  }
  const env = { ...process.env };
  try {
    env.FFMPEG_PATH = resolveMediaBinaries().ffmpeg;
  } catch {
    // system ffmpeg fallback
  }
  try {
    await execFileAsync(py, args, {
      timeout: 900_000, // 15 min ceiling for long multi-beat videos
      maxBuffer: 12 * 1024 * 1024,
      env,
    });
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = (e.stderr || e.stdout || e.message || String(err)).trim();
    throw new Error(`Chatterbox-Turbo batch TTS (${voiceId}) failed: ${detail.slice(-420)}`);
  }
}

async function synthesizeLocalNepaliTts(
  text: string,
  outWavPath: string,
  voiceId: string,
): Promise<void> {
  const py = resolveLocalNepaliPython();
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'local_nepali_tts.py');
  const modelsDir = path.resolve(process.cwd(), 'output', '_nepali_tts_models');
  const args = [
    scriptPath,
    '--voice',
    voiceId,
    '--text',
    text.normalize('NFC').trim(),
    '--out',
    outWavPath,
    '--models-dir',
    modelsDir,
  ];
  const refWav = process.env.NEPALI_CLONE_REF_WAV?.trim();
  const refText = process.env.NEPALI_CLONE_REF_TEXT?.trim();
  if (refWav) args.push('--ref-wav', refWav);
  if (refText) args.push('--ref-text', refText);

  try {
    await execFileAsync(py, args, {
      timeout: 300_000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = (e.stderr || e.stdout || e.message || String(err)).trim();
    throw new Error(`Local Nepali TTS (${voiceId}) failed: ${detail.slice(-360)}`);
  }
}

function buildProportionalWordTimings(narration: string, durationMs: number): WordTiming[] {
  const tokens = stripParalinguisticTags(narration).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const dur = Math.max(600, durationMs);
  const weights = tokens.map((tok) => {
    const baseLen = Math.max(2, tok.replace(/[^\p{L}\p{N}]/gu, '').length);
    const pauseBonus = /[.!?।]$/.test(tok) ? 5 : /[,;:—]$/.test(tok) ? 2.5 : 0;
    return baseLen + pauseBonus;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  return tokens.map((word, idx) => {
    const slice = Math.max(85, Math.round((weights[idx] / totalWeight) * dur));
    const offsetMs = Math.min(dur - 60, Math.round(cursor));
    cursor += slice;
    return {
      text: word,
      offsetMs,
      durationMs: Math.max(70, Math.min(dur - offsetMs, slice)),
    };
  });
}

/**
 * Last-resort offline audio generator if network Edge Neural TTS and OS TTS binaries are all unavailable.
 */
function synthesizeOfflineCadenceWav(text: string, outPath: string, beatIndex: number): void {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const sentenceBreaks = (text.match(/[.!?]/g) ?? []).length;
  const commaBreaks = (text.match(/[,;:]/g) ?? []).length;

  const rawMs = Math.round(words.length * 360 + sentenceBreaks * 240 + commaBreaks * 120);
  const durationMs = Math.max(4800, Math.min(9500, rawMs));

  const sampleRate = 44100;
  const numChannels = 1;
  const bitsPerSample = 16;
  const totalSamples = Math.round((durationMs / 1000) * sampleRate);
  const dataSize = totalSamples * numChannels * (bitsPerSample / 8);

  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  const scaleHz = [392.0, 440.0, 493.88, 523.25, 587.33, 659.25];
  const baseChimeHz = scaleHz[beatIndex % scaleHz.length];
  const harmonicHz = baseChimeHz * 1.5;

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / sampleRate;
    let sample = 0;
    if (t < 0.45) {
      const attack = Math.min(1, t / 0.015);
      const decay = Math.exp(-t * 7.5);
      sample +=
        0.16 *
        attack *
        decay *
        (Math.sin(2 * Math.PI * baseChimeHz * t) + 0.35 * Math.sin(2 * Math.PI * harmonicHz * t));
    }
    const clamped = Math.max(-0.95, Math.min(0.95, sample));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  writeFileSync(outPath, buffer);
}

type LocalTtsEngine = 'say' | 'espeak-ng' | 'espeak' | 'pico2wave' | 'flite' | 'cadence-synth';

async function detectLocalTtsEngine(): Promise<LocalTtsEngine> {
  if (process.platform === 'darwin' && (await commandExists('say'))) return 'say';
  if (await commandExists('espeak-ng')) return 'espeak-ng';
  if (await commandExists('espeak')) return 'espeak';
  if (await commandExists('pico2wave')) return 'pico2wave';
  if (await commandExists('flite')) return 'flite';
  return 'cadence-synth';
}

async function synthesizeLocalTts(
  engine: LocalTtsEngine,
  text: string,
  outWavPath: string,
  beatIndex: number,
): Promise<void> {
  switch (engine) {
    case 'say':
      await execFileAsync('say', ['-o', outWavPath, '--data-format=LEI16@44100', text]);
      return;
    case 'espeak-ng':
      await execFileAsync('espeak-ng', ['-s', '160', '-w', outWavPath, text]);
      return;
    case 'espeak':
      await execFileAsync('espeak', ['-s', '160', '-w', outWavPath, text]);
      return;
    case 'pico2wave':
      await execFileAsync('pico2wave', ['-w', outWavPath, text]);
      return;
    case 'flite':
      await execFileAsync('flite', ['-t', text, '-o', outWavPath]);
      return;
    case 'cadence-synth':
      synthesizeOfflineCadenceWav(text, outWavPath, beatIndex);
      return;
  }
}

function extractKeywords(phrase: string): string[] {
  return phrase
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function findPhraseOffsetMs(
  phrase: string | undefined,
  wordTimings: readonly WordTiming[],
  minOffsetMs: number,
  maxOffsetMs: number,
): number | null {
  if (!phrase || wordTimings.length === 0) return null;
  const keywords = extractKeywords(phrase);
  if (keywords.length === 0) return null;

  for (const wt of wordTimings) {
    if (wt.offsetMs < minOffsetMs || wt.offsetMs > maxOffsetMs) continue;
    const spoken = wt.text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
    if (!spoken || spoken.length < 2) continue;
    for (const kw of keywords) {
      if (spoken === kw || (kw.length >= 3 && (spoken.startsWith(kw.slice(0, 3)) || kw.startsWith(spoken.slice(0, 3))))) {
        // Lead slightly (120ms) so the pen begins sketching right as the word is spoken
        return Math.max(minOffsetMs, wt.offsetMs - 120);
      }
    }
  }
  return null;
}

/**
 * Computes 4 spoken-word-synced cue offsets (in ms relative to section start):
 *   cue[0] = opening (main shape & heading)
 *   cue[1] = exact spoken word match for keyPoints[0] (or 1st clause fallback)
 *   cue[2] = exact spoken word match for keyPoints[1] (or 2nd sentence fallback)
 *   cue[3] = exact spoken word match for calloutNote (or closing clause fallback)
 */
function computeSpokenCueCuesMs(
  narration: string,
  durationMs: number,
  wordTimings: readonly WordTiming[],
  keyPoints?: readonly string[],
  calloutNote?: string,
): number[] {
  const safeDur = Math.max(1800, durationMs);
  const defaultCues = [
    Math.round(safeDur * 0.03),
    Math.round(safeDur * 0.32),
    Math.round(safeDur * 0.58),
    Math.round(safeDur * 0.78),
  ];

  if (wordTimings.length < 4) {
    return defaultCues;
  }

  const rawTokens = stripParalinguisticTags(narration).split(/\s+/).filter(Boolean);
  const sentenceStartWordIndices: number[] = [0];
  for (let i = 0; i < rawTokens.length - 1; i += 1) {
    if (/[.!?।]["')]*$/.test(rawTokens[i])) {
      sentenceStartWordIndices.push(i + 1);
    }
  }

  const pickWordOffset = (targetFraction: number): number => {
    const idx = Math.min(
      wordTimings.length - 1,
      Math.max(0, Math.round((wordTimings.length - 1) * targetFraction)),
    );
    return Math.min(safeDur - 400, Math.max(0, wordTimings[idx].offsetMs));
  };

  // Cue 0: first spoken word
  const cue0 = Math.max(0, Math.min(250, wordTimings[0].offsetMs));

  // Cue 1: exact match for keyPoints[0] in spoken audio, else ~32% word mark
  const matched1 = findPhraseOffsetMs(
    keyPoints?.[0],
    wordTimings,
    Math.max(cue0 + 450, Math.round(safeDur * 0.14)),
    Math.round(safeDur * 0.65),
  );
  const cue1 = matched1 ?? Math.max(cue0 + 550, pickWordOffset(0.32));

  // Cue 2: exact match for keyPoints[1] in spoken audio, else 2nd sentence start, else ~60% word mark
  const matched2 = findPhraseOffsetMs(
    keyPoints?.[1],
    wordTimings,
    Math.max(cue1 + 450, Math.round(safeDur * 0.35)),
    Math.max(cue1 + 500, safeDur - 650),
  );
  let fallback2 = pickWordOffset(0.6);
  if (sentenceStartWordIndices.length >= 2) {
    const sent2WordIdx = Math.min(wordTimings.length - 1, sentenceStartWordIndices[1]);
    const candidateMs = wordTimings[sent2WordIdx].offsetMs;
    if (candidateMs >= Math.max(cue1 + 450, safeDur * 0.4) && candidateMs <= safeDur - 650) {
      fallback2 = candidateMs;
    }
  }
  const cue2 = matched2 ?? Math.max(cue1 + 550, Math.min(safeDur - 650, fallback2));

  // Cue 3: exact match for calloutNote in spoken audio, else ~78% word mark
  const matched3 = findPhraseOffsetMs(
    calloutNote,
    wordTimings,
    Math.max(cue2 + 350, Math.round(safeDur * 0.55)),
    Math.max(cue2 + 400, safeDur - 350),
  );
  const cue3 = matched3 ?? Math.max(cue2 + 450, Math.min(safeDur - 350, pickWordOffset(0.78)));

  return [cue0, cue1, cue2, cue3];
}

export async function probeDurationMs(filePath: string): Promise<number> {
  const { ffprobe } = resolveMediaBinaries();
  const { stdout } = await execFileAsync(ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  const seconds = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`Could not measure audio duration for ${filePath}: got "${stdout.trim()}"`);
  }
  return Math.round(seconds * 1000);
}

async function createSilenceWav(durationMs: number, outPath: string): Promise<void> {
  const { ffmpeg } = resolveMediaBinaries();
  const seconds = (durationMs / 1000).toFixed(3);
  await execFileAsync(ffmpeg, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=44100:cl=stereo',
    '-t',
    seconds,
    '-c:a',
    'pcm_s16le',
    outPath,
  ]);
}

async function normalizeToWav(inputPath: string, outPath: string): Promise<void> {
  const { ffmpeg } = resolveMediaBinaries();
  // Clean 44.1kHz stereo PCM + tiny 12ms anti-click fade-in so beat joins never pop or clip
  await execFileAsync(ffmpeg, [
    '-y',
    '-i',
    inputPath,
    '-af',
    'afade=t=in:st=0:d=0.012',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    outPath,
  ]);
}

async function normalizeToMp3(inputPath: string, outPath: string): Promise<void> {
  const { ffmpeg } = resolveMediaBinaries();
  await execFileAsync(ffmpeg, [
    '-y',
    '-i',
    inputPath,
    '-ar',
    '44100',
    '-ac',
    '2',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '192k',
    outPath,
  ]);
}

async function concatenateAudioSegments(
  segmentPaths: readonly string[],
  outputPath: string,
): Promise<void> {
  const { ffmpeg } = resolveMediaBinaries();
  const args: string[] = ['-y'];
  for (const seg of segmentPaths) {
    args.push('-i', seg);
  }
  const filterInputs = segmentPaths.map((_, idx) => `[${idx}:a]`).join('');
  args.push(
    '-filter_complex',
    `${filterInputs}concat=n=${segmentPaths.length}:v=0:a=1[aout]`,
    '-map',
    '[aout]',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '192k',
    outputPath,
  );
  await execFileAsync(ffmpeg, args);
}

export function resolveEffectiveTtsConfig(options?: TtsAlignOptions): {
  provider: 'chatterbox-turbo' | 'local-nepali' | 'gemini' | 'openai' | 'elevenlabs' | 'edge' | 'local';
  voice: string;
  label: string;
} {
  const requestedVoice = options?.ttsVoice?.trim() || '';
  const voiceImpliesTurbo =
    requestedVoice.startsWith('chatterbox-turbo:') ||
    requestedVoice.startsWith('turbo:') ||
    CHATTERBOX_TURBO_VOICE_IDS.has(requestedVoice);
  const cleanTurboVoice =
    requestedVoice.replace(/^(chatterbox-turbo:|turbo:)/i, '') ||
    process.env.CHATTERBOX_TURBO_VOICE?.trim() ||
    'turbo-male';

  const voiceImpliesLocalNe =
    requestedVoice.startsWith('local-ne:') || LOCAL_NEPALI_VOICE_IDS.has(requestedVoice);
  const cleanLocalNeVoice =
    requestedVoice.replace(/^local-ne:/i, '') ||
    process.env.LOCAL_NEPALI_VOICE?.trim() ||
    'piper-kala';

  const voiceImpliesGemini =
    requestedVoice.startsWith('gemini:') || GEMINI_TTS_VOICE_IDS.has(requestedVoice);
  const cleanGeminiVoice =
    requestedVoice.replace(/^gemini:/i, '') || process.env.GEMINI_TTS_VOICE?.trim() || 'Puck';

  const requested = (
    options?.ttsProvider ||
    (voiceImpliesTurbo ? 'chatterbox-turbo' : undefined) ||
    (voiceImpliesLocalNe ? 'local-nepali' : undefined) ||
    (voiceImpliesGemini ? 'gemini' : undefined) ||
    (process.env.TTS_PROVIDER as TtsProviderChoice | undefined) ||
    'auto'
  ).toLowerCase() as TtsProviderChoice;

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  const elevenLabsKey = process.env.ELEVENLABS_API_KEY?.trim();
  const lang = options?.language || 'en';
  const defaultEdgeVoice =
    lang === 'ne' ? 'ne-NP-SagarNeural' : process.env.EDGE_TTS_VOICE || 'en-US-AndrewNeural';
  const edgeVoice =
    lang === 'ne'
      ? requestedVoice && requestedVoice.startsWith('ne-')
        ? requestedVoice
        : 'ne-NP-SagarNeural'
      : requestedVoice && !voiceImpliesGemini && !voiceImpliesLocalNe && !voiceImpliesTurbo
        ? requestedVoice
        : defaultEdgeVoice;

  // Chatterbox-Turbo ONNX (q4) is English-only; if explicitly requested for Nepali, fall back cleanly to Local Nepali
  if (requested === 'chatterbox-turbo') {
    if (lang === 'ne') {
      const v = LOCAL_NEPALI_VOICE_IDS.has(cleanLocalNeVoice) ? cleanLocalNeVoice : 'piper-kala';
      return { provider: 'local-nepali', voice: v, label: `local-nepali:${v}` };
    }
    const v = CHATTERBOX_TURBO_VOICE_IDS.has(cleanTurboVoice) ? cleanTurboVoice : 'turbo-male';
    return { provider: 'chatterbox-turbo', voice: v, label: `chatterbox-turbo:${v}` };
  }

  if (requested === 'local-nepali') {
    const v = LOCAL_NEPALI_VOICE_IDS.has(cleanLocalNeVoice) ? cleanLocalNeVoice : 'piper-kala';
    return { provider: 'local-nepali', voice: v, label: `local-nepali:${v}` };
  }

  if (requested === 'gemini' && geminiKey) {
    const v = GEMINI_TTS_VOICE_IDS.has(cleanGeminiVoice) ? cleanGeminiVoice : 'Puck';
    return { provider: 'gemini', voice: v, label: `gemini-tts:${v}` };
  }

  // For Nepali scripts in auto mode: prefer 100% Free Unlimited Local Nepali Neural (zero Gemini token limits!) when installed
  if (lang === 'ne' && requested === 'auto') {
    if (isLocalNepaliVenvReady()) {
      const v = LOCAL_NEPALI_VOICE_IDS.has(cleanLocalNeVoice) ? cleanLocalNeVoice : 'piper-kala';
      return { provider: 'local-nepali', voice: v, label: `local-nepali:${v}` };
    }
    if (geminiKey) {
      const v = GEMINI_TTS_VOICE_IDS.has(cleanGeminiVoice) ? cleanGeminiVoice : 'Puck';
      return { provider: 'gemini', voice: v, label: `gemini-tts:${v}` };
    }
  }

  if (lang === 'ne' && (requested === 'auto' || requested === 'edge')) {
    return { provider: 'edge', voice: edgeVoice, label: `edge-neural:${edgeVoice}` };
  }

  if (requested === 'openai' && openAiKey) {
    const model = process.env.OPENAI_TTS_MODEL || 'tts-1-hd';
    const voice = options?.ttsVoice || process.env.OPENAI_TTS_VOICE || 'onyx';
    return { provider: 'openai', voice, label: `openai:${model}:${voice}` };
  }
  if (requested === 'elevenlabs' && elevenLabsKey) {
    const model = process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2';
    const voice = options?.ttsVoice || process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
    return { provider: 'elevenlabs', voice, label: `elevenlabs:${model}` };
  }
  if (requested === 'edge') {
    return { provider: 'edge', voice: edgeVoice, label: `edge-neural:${edgeVoice}` };
  }
  if (requested === 'local') {
    return { provider: 'local', voice: 'system', label: 'local:system' };
  }

  // Auto mode priority for English:
  // 1. OpenAI / ElevenLabs ONLY if user explicitly configured paid keys
  // 2. Chatterbox-Turbo ONNX (q4, 350M, Free Local Expressive + [chuckle]/[laugh] + Cloning) as PRIMARY!
  // 3. Edge Neural (Free Cloud fallback) -> Local OS
  if (openAiKey) {
    const model = process.env.OPENAI_TTS_MODEL || 'tts-1-hd';
    const voice = options?.ttsVoice || process.env.OPENAI_TTS_VOICE || 'onyx';
    return { provider: 'openai', voice, label: `openai:${model}:${voice}` };
  }
  if (elevenLabsKey) {
    const model = process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2';
    const voice = options?.ttsVoice || process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
    return { provider: 'elevenlabs', voice, label: `elevenlabs:${model}` };
  }
  if (lang === 'en' && isLocalNepaliVenvReady()) {
    const v = CHATTERBOX_TURBO_VOICE_IDS.has(cleanTurboVoice) ? cleanTurboVoice : 'turbo-male';
    return { provider: 'chatterbox-turbo', voice: v, label: `chatterbox-turbo:${v}` };
  }
  return { provider: 'edge', voice: edgeVoice, label: `edge-neural:${edgeVoice}` };
}

/**
 * Generates a short MP3 audio buffer for the Studio UI's "Preview Voice" button.
 */
export async function synthesizeVoicePreviewBuffer(
  sampleText: string,
  options?: TtsAlignOptions,
): Promise<{ buffer: Buffer; provider: string }> {
  const tmpDir = path.join(process.cwd(), 'output', '.voice_preview_tmp');
  mkdirSync(tmpDir, { recursive: true });
  const rawFile = path.join(tmpDir, `preview_${Date.now()}.mp3`);
  try {
    const cfg = resolveEffectiveTtsConfig(options);
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    const openAiKey = process.env.OPENAI_API_KEY?.trim();
    const elevenLabsKey = process.env.ELEVENLABS_API_KEY?.trim();
    const effectiveLang: VideoLanguage = options?.language || 'en';

    if (cfg.provider === 'chatterbox-turbo') {
      const wavFile = rawFile.replace(/\.mp3$/, '.wav');
      await synthesizeChatterboxTurboSingle(sampleText, wavFile, cfg.voice, options?.refWavPath);
      await normalizeToMp3(wavFile, rawFile);
    } else if (cfg.provider === 'local-nepali') {
      const wavFile = rawFile.replace(/\.mp3$/, '.wav');
      await synthesizeLocalNepaliTts(sampleText, wavFile, cfg.voice);
      await normalizeToMp3(wavFile, rawFile);
    } else if (cfg.provider === 'gemini' && geminiKey) {
      const wavFile = rawFile.replace(/\.mp3$/, '.wav');
      await synthesizeGeminiNativeTts(sampleText, wavFile, geminiKey, cfg.voice, effectiveLang);
      await normalizeToMp3(wavFile, rawFile);
    } else if (cfg.provider === 'openai' && openAiKey) {
      await synthesizeOpenAI(sampleText, rawFile, openAiKey, cfg.voice);
    } else if (cfg.provider === 'elevenlabs' && elevenLabsKey) {
      await synthesizeElevenLabs(sampleText, rawFile, elevenLabsKey, cfg.voice);
    } else if (cfg.provider === 'edge') {
      await synthesizeEdgeNeural(sampleText, rawFile, cfg.voice);
    } else {
      const wavFile = rawFile.replace(/\.mp3$/, '.wav');
      const localEngine = await detectLocalTtsEngine();
      await synthesizeLocalTts(localEngine, sampleText, wavFile, 0);
      await normalizeToMp3(wavFile, rawFile);
    }

    const { readFileSync } = await import('node:fs');
    return { buffer: readFileSync(rawFile), provider: cfg.label };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function alignVoiceover(
  storyboard: Storyboard,
  outputDir: string,
  options?: TtsAlignOptions,
): Promise<TimedStoryboard> {
  const tempDir = path.join(outputDir, '.tts_tmp');
  mkdirSync(tempDir, { recursive: true });

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  const elevenLabsKey = process.env.ELEVENLABS_API_KEY?.trim();
  const effectiveLang = options?.language || storyboard.language || 'en';
  const cfg = resolveEffectiveTtsConfig({ ...options, language: effectiveLang });
  let effectiveLabel = cfg.label;
  let localEngine: LocalTtsEngine = 'cadence-synth';

  if (cfg.provider === 'local') {
    localEngine = await detectLocalTtsEngine();
    effectiveLabel = `local:${localEngine}`;
  }

  console.log(
    `[Module 2] Synthesizing ${storyboard.beats.length} spoken narration clips via ${effectiveLabel}...`,
  );

  try {
    // Use uncompressed PCM WAV for exact zero-padding duration probing and stitching
    const leadInPath = path.join(tempDir, 'lead_in.wav');
    const pausePath = path.join(tempDir, 'pause.wav');
    const outroPath = path.join(tempDir, 'outro.wav');

    const outroTargetMs = storyboard.appPromo?.enabled
      ? Math.max(OUTRO_HOLD_MS, storyboard.appPromo.outroDurationMs || 3600)
      : OUTRO_HOLD_MS;
    await createSilenceWav(LEAD_IN_MS, leadInPath);
    await createSilenceWav(PAUSE_BETWEEN_BEATS_MS, pausePath);
    await createSilenceWav(outroTargetMs, outroPath);

    const exactLeadInMs = await probeDurationMs(leadInPath);
    const exactPauseMs = await probeDurationMs(pausePath);
    const exactOutroMs = await probeDurationMs(outroPath);

    const concatSegments: string[] = [leadInPath];
    const timedBeats: TimedStoryboardBeat[] = [];
    let cursorMs = exactLeadInMs;

    // Fast single-load batch synthesis for Chatterbox-Turbo ONNX (loads 4 ONNX models & speaker ONCE!)
    let turboBatchReady = false;
    if (cfg.provider === 'chatterbox-turbo') {
      const batchJobs = storyboard.beats.map((b, idx) => ({
        text: b.narration,
        out: path.join(tempDir, `raw_${String(idx + 1).padStart(2, '0')}.wav`),
      }));
      try {
        await synthesizeChatterboxTurboBatch(batchJobs, tempDir, cfg.voice, options?.refWavPath);
        turboBatchReady = true;
      } catch (turboErr) {
        console.warn(
          `[Module 2] Chatterbox-Turbo batch failed (${turboErr instanceof Error ? turboErr.message : String(turboErr)}); falling back seamlessly to Edge Neural...`,
        );
        effectiveLabel = `edge-neural:${process.env.EDGE_TTS_VOICE || 'en-US-AndrewNeural'} (turbo-fallback)`;
      }
    }

    for (let i = 0; i < storyboard.beats.length; i += 1) {
      const beat = storyboard.beats[i];
      const ext =
        cfg.provider === 'local' ||
        cfg.provider === 'gemini' ||
        cfg.provider === 'local-nepali' ||
        (cfg.provider === 'chatterbox-turbo' && turboBatchReady)
          ? 'wav'
          : 'mp3';
      const rawPath = path.join(tempDir, `raw_${String(i + 1).padStart(2, '0')}.${ext}`);
      const wavPath = path.join(tempDir, `beat_${String(i + 1).padStart(2, '0')}.wav`);
      let wordTimings: WordTiming[] = [];

      if (cfg.provider === 'chatterbox-turbo' && turboBatchReady) {
        if (!existsSync(rawPath)) {
          // Safety net if one beat missed output
          const fallbackEdgeVoice = process.env.EDGE_TTS_VOICE || 'en-US-AndrewNeural';
          const mp3Fallback = path.join(tempDir, `raw_${String(i + 1).padStart(2, '0')}.mp3`);
          wordTimings = await synthesizeEdgeNeural(beat.narration, mp3Fallback, fallbackEdgeVoice);
          await normalizeToWav(mp3Fallback, wavPath);
        }
      } else if (cfg.provider === 'chatterbox-turbo' && !turboBatchReady) {
        const fallbackEdgeVoice = process.env.EDGE_TTS_VOICE || 'en-US-AndrewNeural';
        wordTimings = await synthesizeEdgeNeural(beat.narration, rawPath, fallbackEdgeVoice);
      } else if (cfg.provider === 'local-nepali') {
        await synthesizeLocalNepaliTts(beat.narration, rawPath, cfg.voice);
      } else if (cfg.provider === 'gemini' && geminiKey) {
        try {
          await synthesizeGeminiNativeTts(
            beat.narration,
            rawPath,
            geminiKey,
            cfg.voice,
            effectiveLang,
          );
        } catch (gemErr) {
          console.warn(
            `[Module 2] Gemini TTS failed for beat ${i + 1} (${gemErr instanceof Error ? gemErr.message : String(gemErr)}); falling back automatically.`,
          );
          if (effectiveLang === 'ne' && isLocalNepaliVenvReady()) {
            const fallbackLocalVoice = process.env.LOCAL_NEPALI_VOICE?.trim() || 'piper-kala';
            console.log(`[Module 2] Switching beat ${i + 1} to unlimited Local Nepali TTS (${fallbackLocalVoice})...`);
            await synthesizeLocalNepaliTts(beat.narration, rawPath, fallbackLocalVoice);
          } else {
            const fallbackEdgeVoice = effectiveLang === 'ne' ? 'ne-NP-SagarNeural' : 'en-US-AndrewNeural';
            const mp3Fallback = path.join(tempDir, `raw_${String(i + 1).padStart(2, '0')}.mp3`);
            wordTimings = await synthesizeEdgeNeural(beat.narration, mp3Fallback, fallbackEdgeVoice);
            await normalizeToWav(mp3Fallback, wavPath);
          }
        }
      } else if (cfg.provider === 'openai' && openAiKey) {
        await synthesizeOpenAI(beat.narration, rawPath, openAiKey, cfg.voice);
      } else if (cfg.provider === 'elevenlabs' && elevenLabsKey) {
        await synthesizeElevenLabs(beat.narration, rawPath, elevenLabsKey, cfg.voice);
      } else if (cfg.provider === 'edge') {
        try {
          if (i > 0) {
            // Brief 180ms pacing between beats avoids Microsoft Edge WebSocket throttling on rapid bursts
            await new Promise((r) => setTimeout(r, 180));
          }
          wordTimings = await synthesizeEdgeNeural(beat.narration, rawPath, cfg.voice);
        } catch (edgeErr) {
          console.warn(
            `[Module 2] Edge Neural TTS failed after 3 attempts for beat ${i + 1} (${edgeErr instanceof Error ? edgeErr.message : String(edgeErr)}); trying spoken fallback...`,
          );
          let rescued = false;
          // 1. Try local Piper English/Nepali neural voice (real human speech, never muted!)
          if (isLocalNepaliVenvReady()) {
            try {
              const piperVoice = effectiveLang === 'ne' ? 'piper-kala' : 'piper-en-lessac';
              const wavFallback = path.join(tempDir, `raw_${String(i + 1).padStart(2, '0')}.wav`);
              await synthesizeLocalNepaliTts(beat.narration, wavFallback, piperVoice);
              await normalizeToWav(wavFallback, wavPath);
              rescued = true;
            } catch {
              // continue to next fallback
            }
          }
          // 2. Try Gemini Native TTS if key configured
          if (!rescued && geminiKey) {
            try {
              const wavFallback = path.join(tempDir, `raw_${String(i + 1).padStart(2, '0')}.wav`);
              await synthesizeGeminiNativeTts(
                beat.narration,
                wavFallback,
                geminiKey,
                process.env.GEMINI_TTS_VOICE?.trim() || 'Puck',
                effectiveLang,
              );
              await normalizeToWav(wavFallback, wavPath);
              rescued = true;
            } catch {
              // continue to local OS TTS
            }
          }
          // 3. Final fallback: OS TTS
          if (!rescued) {
            localEngine = await detectLocalTtsEngine();
            effectiveLabel = `local:${localEngine}`;
            const wavFallback = path.join(tempDir, `raw_${String(i + 1).padStart(2, '0')}.wav`);
            await synthesizeLocalTts(localEngine, beat.narration, wavFallback, i);
            await normalizeToWav(wavFallback, wavPath);
          }
        }
      } else {
        await synthesizeLocalTts(localEngine, beat.narration, rawPath, i);
      }

      if (!existsSync(wavPath)) {
        await normalizeToWav(rawPath, wavPath);
      }
      const durationMs = await probeDurationMs(wavPath);
      if (wordTimings.length === 0) {
        wordTimings = buildProportionalWordTimings(beat.narration, durationMs);
      }
      const clauseCuesMs = computeSpokenCueCuesMs(
        beat.narration,
        durationMs,
        wordTimings,
        beat.keyPoints,
        beat.calloutNote,
      );

      const startTimeMs = cursorMs;
      const endTimeMs = startTimeMs + durationMs;

      timedBeats.push({
        ...beat,
        startTimeMs,
        endTimeMs,
        audioDurationMs: durationMs,
        wordTimings,
        clauseCuesMs,
      });

      concatSegments.push(wavPath);
      cursorMs = endTimeMs;

      if (i < storyboard.beats.length - 1) {
        concatSegments.push(pausePath);
        cursorMs += exactPauseMs;
      }
    }

    concatSegments.push(outroPath);
    cursorMs += exactOutroMs;

    const voiceoverPath = path.join(outputDir, 'voiceover.mp3');
    await concatenateAudioSegments(concatSegments, voiceoverPath);

    const actualVoiceoverMs = await probeDurationMs(voiceoverPath);
    const totalDurationMs = Math.max(cursorMs, actualVoiceoverMs);

    const timedStoryboard: TimedStoryboard = {
      ...storyboard,
      beats: timedBeats,
      totalDurationMs,
      pauseBetweenBeatsMs: exactPauseMs,
      leadInMs: exactLeadInMs,
      outroMs: exactOutroMs,
      ttsProvider: effectiveLabel,
    };

    const storyboardPath = path.join(outputDir, 'storyboard.json');
    writeFileSync(storyboardPath, JSON.stringify(timedStoryboard, null, 2), 'utf8');

    console.log(
      `[Module 2] Spoken narration voiceover ready (${(totalDurationMs / 1000).toFixed(2)}s across ${timedBeats.length} beats via ${effectiveLabel}) -> ${voiceoverPath}`,
    );

    return timedStoryboard;
  } finally {
    if (existsSync(tempDir)) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }
}
