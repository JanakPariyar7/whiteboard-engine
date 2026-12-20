import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface YouTubeVideoContext {
  videoId: string;
  url: string;
  title: string;
  channel: string;
  thumbnailUrl: string;
  durationSec?: number;
  description: string;
  transcript: string;
  transcriptSource: 'manual' | 'innertube-captions' | 'watch-page-captions' | 'yt-dlp' | 'metadata-only';
  transcriptLanguage?: string;
  wordCount: number;
}

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Raw 11-character YouTube ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'youtu.be') {
      const seg = u.pathname.split('/').filter(Boolean)[0];
      if (seg && /^[a-zA-Z0-9_-]{11}$/.test(seg)) return seg;
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;

      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(parts[0])) {
        if (/^[a-zA-Z0-9_-]{11}$/.test(parts[1])) return parts[1];
      }
    }
  } catch {
    // Fallback regex search
  }

  const regex = /(?:v=|youtu\.be\/|shorts\/|embed\/)([a-zA-Z0-9_-]{11})/;
  const match = regex.exec(trimmed);
  return match ? match[1] : null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function cleanCaptionText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[(?:Music|Applause|Laughter)\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseJson3Transcript(rawJson: string): string {
  try {
    const parsed = JSON.parse(rawJson) as {
      events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
    };
    const parts: string[] = [];
    for (const ev of parsed.events ?? []) {
      if (!ev.segs) continue;
      const line = ev.segs
        .map((s) => s.utf8 ?? '')
        .join('')
        .replace(/\n+/g, ' ')
        .trim();
      const cleaned = cleanCaptionText(line);
      if (cleaned && cleaned !== parts[parts.length - 1]) {
        parts.push(cleaned);
      }
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

function parseXmlTranscript(xml: string): string {
  const parts: string[] = [];
  const textRegex = /<(?:text|p)\b[^>]*>([\s\S]*?)<\/(?:text|p)>/gi;
  let match: RegExpExecArray | null;
  while ((match = textRegex.exec(xml)) !== null) {
    const cleaned = cleanCaptionText(match[1]);
    if (cleaned && cleaned !== parts[parts.length - 1]) {
      parts.push(cleaned);
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function parseVttTranscript(vtt: string): string {
  const lines = vtt.split(/\r?\n/);
  const parts: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      !trimmed ||
      trimmed === 'WEBVTT' ||
      /^Kind:/i.test(trimmed) ||
      /^Language:/i.test(trimmed) ||
      /^\d{2}:\d{2}/.test(trimmed) ||
      trimmed.includes('-->')
    ) {
      continue;
    }
    const cleaned = cleanCaptionText(trimmed);
    if (cleaned && cleaned !== parts[parts.length - 1]) {
      parts.push(cleaned);
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

interface CaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
}

function pickBestCaptionTrack(tracks: readonly CaptionTrack[]): CaptionTrack | null {
  if (!tracks || tracks.length === 0) return null;
  const manualEn = tracks.find((t) => t.languageCode?.startsWith('en') && t.kind !== 'asr');
  if (manualEn) return manualEn;
  const autoEn = tracks.find((t) => t.languageCode?.startsWith('en'));
  if (autoEn) return autoEn;
  const anyManual = tracks.find((t) => t.kind !== 'asr');
  return anyManual || tracks[0];
}

async function fetchTrackText(baseUrl: string): Promise<string> {
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  // Try JSON3 first (cleanest structured captions)
  try {
    const jsonUrl = baseUrl.includes('fmt=') ? baseUrl : `${baseUrl}&fmt=json3`;
    const res = await fetch(jsonUrl, { headers, signal: AbortSignal.timeout(12_000) });
    if (res.ok) {
      const body = await res.text();
      const parsed = body.trim().startsWith('{') ? parseJson3Transcript(body) : parseXmlTranscript(body);
      if (parsed.length > 40) return parsed;
    }
  } catch {
    // fallback to XML
  }

  try {
    const res = await fetch(baseUrl, { headers, signal: AbortSignal.timeout(12_000) });
    if (res.ok) {
      const body = await res.text();
      const parsed = body.trim().startsWith('{') ? parseJson3Transcript(body) : parseXmlTranscript(body);
      if (parsed.length > 40) return parsed;
    }
  } catch {
    // ignore
  }

  return '';
}

interface PlayerResponseInfo {
  title?: string;
  channel?: string;
  durationSec?: number;
  description?: string;
  captionTracks: CaptionTrack[];
}

async function fetchInnertubePlayer(videoId: string): Promise<PlayerResponseInfo | null> {
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.10.38',
            androidSdkVersion: 34,
            hl: 'en',
            gl: 'US',
          },
        },
        videoId,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      videoDetails?: {
        title?: string;
        author?: string;
        lengthSeconds?: string;
        shortDescription?: string;
      };
      captions?: {
        playerCaptionsTracklistRenderer?: {
          captionTracks?: CaptionTrack[];
        };
      };
    };

    const details = data.videoDetails;
    const tracks = data.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
    const dur = details?.lengthSeconds ? Number.parseInt(details.lengthSeconds, 10) : undefined;
    return {
      title: details?.title,
      channel: details?.author,
      durationSec: dur && Number.isFinite(dur) ? dur : undefined,
      description: details?.shortDescription,
      captionTracks: tracks,
    };
  } catch {
    return null;
  }
}

async function fetchWatchPageInfo(videoId: string): Promise<PlayerResponseInfo | null> {
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const marker = 'var ytInitialPlayerResponse = ';
    const start = html.indexOf(marker);
    if (start < 0) return null;

    // Extract balanced JSON object starting after marker
    const jsonStart = html.indexOf('{', start + marker.length);
    if (jsonStart < 0) return null;
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let jsonEnd = -1;
    for (let i = jsonStart; i < html.length; i += 1) {
      const ch = html[i];
      if (inStr) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inStr = false;
        }
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            jsonEnd = i + 1;
            break;
          }
        }
      }
    }
    if (jsonEnd < 0) return null;

    const data = JSON.parse(html.slice(jsonStart, jsonEnd)) as {
      videoDetails?: {
        title?: string;
        author?: string;
        lengthSeconds?: string;
        shortDescription?: string;
      };
      captions?: {
        playerCaptionsTracklistRenderer?: {
          captionTracks?: CaptionTrack[];
        };
      };
    };
    const details = data.videoDetails;
    const dur = details?.lengthSeconds ? Number.parseInt(details.lengthSeconds, 10) : undefined;
    return {
      title: details?.title,
      channel: details?.author,
      durationSec: dur && Number.isFinite(dur) ? dur : undefined,
      description: details?.shortDescription,
      captionTracks: data.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [],
    };
  } catch {
    return null;
  }
}

function tryYtDlpTranscript(videoUrl: string): string {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'wb-yt-'));
  try {
    execFileSync(
      'yt-dlp',
      [
        '--skip-download',
        '--write-sub',
        '--write-auto-sub',
        '--sub-lang',
        'en.*',
        '--sub-format',
        'vtt',
        '--no-warnings',
        '-o',
        path.join(tmpDir, 'sub.%(ext)s'),
        videoUrl,
      ],
      { stdio: 'pipe', timeout: 20_000 },
    );
    const vttFile = readdirSync(tmpDir).find((f) => f.endsWith('.vtt'));
    if (!vttFile) return '';
    return parseVttTranscript(readFileSync(path.join(tmpDir, vttFile), 'utf8'));
  } catch {
    return '';
  } finally {
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

async function fetchOEmbedMetadata(
  videoUrl: string,
): Promise<{ title?: string; channel?: string; thumbnailUrl?: string } | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`,
      { signal: AbortSignal.timeout(8_000) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    return {
      title: data.title,
      channel: data.author_name,
      thumbnailUrl: data.thumbnail_url,
    };
  } catch {
    return null;
  }
}

/**
 * Condenses very long transcripts (e.g., 1-hour podcasts) into a balanced opening + middle + closing digest
 * so the LLM captures the full arc cleanly without blowing token limits.
 */
export function condenseTranscriptForPrompt(transcript: string, maxChars = 13_500): string {
  const clean = transcript.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const third = Math.floor(maxChars / 3);
  const start = clean.slice(0, third);
  const midStart = Math.floor(clean.length / 2 - third / 2);
  const mid = clean.slice(midStart, midStart + third);
  const end = clean.slice(-third);
  return `${start}\n\n[...middle section...]\n\n${mid}\n\n[...closing section...]\n\n${end}`;
}

export async function fetchYouTubeContext(
  urlOrId: string,
  options?: { manualTranscript?: string },
): Promise<YouTubeVideoContext> {
  const videoId = extractYouTubeVideoId(urlOrId);
  if (!videoId) {
    throw new Error(
      'Invalid YouTube URL or video ID. Please paste a valid link like https://www.youtube.com/watch?v=... or https://youtu.be/...',
    );
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const defaultThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  // Fetch oEmbed and Innertube player in parallel for speed
  const [oembed, innertube] = await Promise.all([
    fetchOEmbedMetadata(canonicalUrl),
    fetchInnertubePlayer(videoId),
  ]);

  let title = innertube?.title || oembed?.title || `YouTube Video (${videoId})`;
  let channel = innertube?.channel || oembed?.channel || 'YouTube Creator';
  let durationSec = innertube?.durationSec;
  let description = innertube?.description || '';
  const thumbnailUrl = oembed?.thumbnailUrl || defaultThumb;

  const manual = options?.manualTranscript?.trim();
  if (manual && manual.length > 20) {
    const words = manual.split(/\s+/).filter(Boolean).length;
    return {
      videoId,
      url: canonicalUrl,
      title,
      channel,
      thumbnailUrl,
      durationSec,
      description,
      transcript: manual,
      transcriptSource: 'manual',
      wordCount: words,
    };
  }

  // 1. Try Innertube caption tracks
  let transcript = '';
  let transcriptSource: YouTubeVideoContext['transcriptSource'] = 'metadata-only';
  let transcriptLanguage: string | undefined;

  const innertubeTrack = pickBestCaptionTrack(innertube?.captionTracks ?? []);
  if (innertubeTrack?.baseUrl) {
    transcript = await fetchTrackText(innertubeTrack.baseUrl);
    if (transcript.length > 40) {
      transcriptSource = 'innertube-captions';
      transcriptLanguage = innertubeTrack.languageCode;
    }
  }

  // 2. Fallback: Watch page HTML ytInitialPlayerResponse
  if (transcript.length <= 40) {
    const watchInfo = await fetchWatchPageInfo(videoId);
    if (watchInfo) {
      title = watchInfo.title || title;
      channel = watchInfo.channel || channel;
      durationSec = watchInfo.durationSec ?? durationSec;
      description = watchInfo.description || description;
      const watchTrack = pickBestCaptionTrack(watchInfo.captionTracks);
      if (watchTrack?.baseUrl) {
        transcript = await fetchTrackText(watchTrack.baseUrl);
        if (transcript.length > 40) {
          transcriptSource = 'watch-page-captions';
          transcriptLanguage = watchTrack.languageCode;
        }
      }
    }
  }

  // 3. Optional local yt-dlp fallback (if installed)
  if (transcript.length <= 40) {
    const ytDlpText = tryYtDlpTranscript(canonicalUrl);
    if (ytDlpText.length > 40) {
      transcript = ytDlpText;
      transcriptSource = 'yt-dlp';
      transcriptLanguage = 'en';
    }
  }

  const wordCount = transcript ? transcript.split(/\s+/).filter(Boolean).length : 0;

  return {
    videoId,
    url: canonicalUrl,
    title,
    channel,
    thumbnailUrl,
    durationSec,
    description,
    transcript,
    transcriptSource,
    transcriptLanguage,
    wordCount,
  };
}
