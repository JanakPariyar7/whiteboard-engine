import OpenAI from 'openai';
import { GoogleGenAI } from '@google/genai';
import { detectLlmProvider } from './1_script_planner.js';
import type { Storyboard } from './types.js';

export interface GeneratedSocialCopy {
  title: string;
  caption: string;
  description: string;
  hashtags: string[];
  provider: string;
}

function formatChapterTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function buildBeatChapters(storyboard: Storyboard): string {
  const lines: string[] = [];
  for (const beat of storyboard.beats) {
    if (typeof beat.startTimeMs === 'number') {
      lines.push(`${formatChapterTime(beat.startTimeMs)} ${beat.title}`);
    }
  }
  return lines.join('\n');
}

function buildFallbackSocialCopy(storyboard: Storyboard): GeneratedSocialCopy {
  const isNepali = storyboard.language === 'ne';
  const isVertical = storyboard.videoFormat === '9:16';
  const baseTitle = storyboard.title.slice(0, 88);
  const title = isVertical && !baseTitle.includes('#Shorts') ? `${baseTitle} #Shorts` : baseTitle;
  const chapters = buildBeatChapters(storyboard);
  const promoLine =
    storyboard.brandTheme?.brandName || storyboard.brandTheme?.tagline
      ? [storyboard.brandTheme.brandName, storyboard.brandTheme.tagline].filter(Boolean).join(' — ')
      : '';
  const sourceCredit = storyboard.sourceVideo
    ? isNepali
      ? `स्रोत भिडियो: ${storyboard.sourceVideo.title} (${storyboard.sourceVideo.channel})`
      : `Source breakdown: ${storyboard.sourceVideo.title} by ${storyboard.sourceVideo.channel}`
    : '';

  const caption = [
    storyboard.title,
    storyboard.summary,
    promoLine,
    isNepali ? 'तपाईंको विचार कमेन्टमा लेख्नुहोस्!' : 'What stood out most to you? Drop a comment below!',
  ]
    .filter(Boolean)
    .join('\n\n');

  const description = [
    storyboard.summary,
    promoLine,
    sourceCredit,
    chapters ? (isNepali ? `मुख्य भागहरू:\n${chapters}` : `Chapters:\n${chapters}`) : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const hashtags = isNepali
    ? ['#नेपाली', '#ह्वाइटबोर्ड', '#शिक्षा', '#जानकारी', ...(isVertical ? ['#Shorts', '#Reels'] : ['#Explainer'])]
    : ['#WhiteboardExplainer', '#VisualLearning', '#ExplainerVideo', ...(isVertical ? ['#Shorts', '#Reels'] : ['#YouTube'])];

  return {
    title,
    caption,
    description,
    hashtags,
    provider: 'deterministic-fallback',
  };
}

export async function generateSocialCaption(
  storyboard: Storyboard,
  platforms: readonly string[],
): Promise<GeneratedSocialCopy> {
  const fallback = buildFallbackSocialCopy(storyboard);
  const llm = await detectLlmProvider();
  if (!llm.configured) return fallback;

  const isNepali = storyboard.language === 'ne';
  const isVertical = storyboard.videoFormat === '9:16';
  const chapters = buildBeatChapters(storyboard);
  const scriptExcerpt = storyboard.beats
    .map((b, i) => `${i + 1}. ${b.title}: ${b.narration}`)
    .join('\n')
    .slice(0, 3500);

  const systemPrompt = `You are a social media editor creating accurate, scroll-stopping titles, captions, YouTube descriptions, and hashtags for an animated whiteboard explainer video.
Rules:
- Match the video's language (${isNepali ? 'Nepali / नेपाली in Devanagari script' : 'English'}).
- Stay 100% faithful to the actual video content (do NOT invent stats or clickbait claims).
- Keep "title" crisp (<= 90 chars${isVertical ? ', include #Shorts at the end' : ''}).
- Write "caption" for short-form social feeds (2–4 punchy lines + engaging closing question, no hashtag clutter inside caption).
- Write "description" for YouTube/LinkedIn (engaging 2-sentence summary + clear value).
- Provide 6–9 relevant "hashtags" (starting with #).
- Return ONLY valid JSON: { "title": "...", "caption": "...", "description": "...", "hashtags": ["#tag1", ...] }.`;

  const userPrompt = `Target platforms: ${platforms.join(', ') || 'youtube, instagram, tiktok'}
Video format: ${storyboard.videoFormat || '16:9'}
Video title: ${storyboard.title}
Summary: ${storyboard.summary}
${storyboard.brandTheme?.brandName ? `Brand: ${storyboard.brandTheme.brandName} (${storyboard.brandTheme.tagline || ''})` : ''}
${storyboard.sourceVideo ? `Source video: ${storyboard.sourceVideo.title} by ${storyboard.sourceVideo.channel}` : ''}
Beats:\n${scriptExcerpt}`;

  try {
    let rawText = '';
    if (llm.kind === 'gemini' && llm.apiKey) {
      const ai = new GoogleGenAI({ apiKey: llm.apiKey });
      const res = await ai.models.generateContent({
        model: llm.model || 'gemini-3.1-flash-lite',
        contents: userPrompt,
        config: {
          systemInstruction: systemPrompt,
          temperature: 0.7,
          responseMimeType: 'application/json',
          httpOptions: { timeout: 30_000 },
        },
      });
      rawText = res.text || '';
    } else if (llm.model) {
      const client = new OpenAI({
        apiKey: llm.apiKey || 'ollama',
        ...(llm.baseUrl ? { baseURL: llm.baseUrl } : {}),
      });
      const res = await client.chat.completions.create({
        model: llm.model,
        temperature: 0.7,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
      });
      rawText = res.choices[0]?.message?.content || '';
    }

    const start = rawText.indexOf('{');
    const end = rawText.lastIndexOf('}');
    if (start < 0 || end <= start) return fallback;
    const parsed = JSON.parse(rawText.slice(start, end + 1)) as Partial<GeneratedSocialCopy>;

    const fullDescription = [
      parsed.description?.trim() || fallback.description,
      chapters ? `\n${isNepali ? 'मुख्य भागहरू:' : 'Chapters:'}\n${chapters}` : '',
      storyboard.brandTheme?.tagline
        ? `\n${[storyboard.brandTheme.brandName, storyboard.brandTheme.tagline].filter(Boolean).join(' — ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n')
      .trim();

    const normalizedTags =
      Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0
        ? parsed.hashtags
            .map((h) => String(h).trim())
            .filter(Boolean)
            .map((h) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`))
            .slice(0, 11)
        : [...fallback.hashtags];
    if (isVertical && !normalizedTags.some((h) => h.toLowerCase() === '#shorts')) {
      normalizedTags.push('#Shorts');
    }

    return {
      title: parsed.title?.trim().slice(0, 100) || fallback.title,
      caption: parsed.caption?.trim() || fallback.caption,
      description: fullDescription,
      hashtags: normalizedTags.slice(0, 12),
      provider: llm.label,
    };
  } catch {
    return fallback;
  }
}
