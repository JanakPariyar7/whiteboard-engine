import { callLlmJsonWithFallback, resolveLlmFallbackChain } from './llm_client.js';
import type { YouTubeVideoContext } from './0_youtube_ingestor.js';
import {
  ViralContentBriefSchema,
  type VideoLanguage,
  type VideoType,
  type ViralContentBrief,
} from './types.js';

interface AnalyzerLlm {
  configured: boolean;
  kind: 'gemini' | 'openai' | 'none';
  label: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

function resolveAnalyzerLlm(): AnalyzerLlm {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const openaiBase = process.env.OPENAI_BASE_URL?.trim();

  if (openaiKey || openaiBase) {
    const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
    return {
      configured: true,
      kind: 'openai',
      label: openaiBase ? `OpenAI-Compat (${model})` : `OpenAI (${model})`,
      apiKey: openaiKey || 'ollama',
      baseUrl: openaiBase || undefined,
      model,
    };
  }
  if (geminiKey) {
    const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
    return {
      configured: true,
      kind: 'gemini',
      label: `Gemini (${model})`,
      apiKey: geminiKey,
      model,
    };
  }
  return { configured: false, kind: 'none', label: 'deterministic-fallback' };
}

export interface AnalyzeViralInput {
  topic: string;
  userScript?: string;
  youtubeContext?: YouTubeVideoContext;
  youtubeFocus?: string;
  language: VideoLanguage;
  targetDurationSec: number;
  videoType: VideoType;
}

function buildFallbackBrief(input: AnalyzeViralInput): ViralContentBrief {
  const sourceText = input.userScript || input.youtubeContext?.transcript || input.topic;
  const sentences = sourceText
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 8);

  const takeaways = (sentences.length > 0 ? sentences.slice(0, 4) : [input.topic]).map((s, idx) => ({
    claim: s.slice(0, 120),
    punchWords: s.split(/\s+/).slice(0, 3).join(' '),
    emotionalTrigger: (['curiosity', 'clarity', 'contrast', 'triumph'] as const)[idx % 4],
    visualMetaphor: s.split(/\s+/).slice(0, 5).join(' '),
  }));

  return ViralContentBriefSchema.parse({
    coreThesis: input.topic,
    hookFormula: 'curiosity-gap',
    openingHook: sentences[0]?.slice(0, 110) || `What most people miss about ${input.topic}.`,
    majorTakeaways: takeaways,
    retentionPacingNotes:
      'Open with an immediate tension hook in 0-3s, reset visuals every 4-6s, and land a concrete shareable closing takeaway.',
    shareableTakeaway: sentences[sentences.length - 1]?.slice(0, 110) || input.topic,
    provider: 'deterministic-fallback',
  });
}

/**
 * Pass 0: Thoughtful Viral Content & Major-Takeaway Analyzer.
 * Deeply analyzes the topic, user-written script, or YouTube transcript BEFORE beat planning
 * so zero major takeaways are missed and retention/virality structure is baked in from the start.
 */
export async function analyzeViralContentBrief(
  input: AnalyzeViralInput,
): Promise<ViralContentBrief> {
  if (resolveLlmFallbackChain().length === 0) {
    return buildFallbackBrief(input);
  }

  const isNepali = input.language === 'ne';
  const hasScript = Boolean(input.userScript?.trim());
  const hasYt = Boolean(input.youtubeContext);

  const systemPrompt = `You are a viral short-form & explainer content strategist and editorial analyst (trained on high-retention YouTube, Reels, Vox, and Johnny Harris storytelling).

Your job is to deeply analyze the user's topic, supplied script, or YouTube source transcript BEFORE visual planning so that:
1. ZERO major takeaways, facts, mechanisms, or turning points are ever missed or glossed over.
2. The opening 0-3 seconds has a genuine scroll-stopping hook (curiosity gap, myth-buster, high-stakes tension, or sharp contrast — NEVER generic clichés like "In today's world" or "Let's dive in").
3. Every major takeaway has a concrete, filmable visual metaphor and clear emotional trigger so the downstream Visual & Animation Chooser Engine can pair the perfect GitHub visual or custom animated SVG to each beat.
4. Factual integrity is sacred: NEVER invent numbers, quotes, or claims not supported by the source.
${hasScript ? '5. A USER-WRITTEN SCRIPT is supplied: extract the real hook, major takeaways, punch words, and visual metaphors directly FROM the user script WITHOUT changing or replacing their message.' : ''}
${isNepali ? '6. Write coreThesis, openingHook, majorTakeaways[].claim, punchWords, and shareableTakeaway in natural fluent Nepali (देवनागरी / नेपाली). Keep JSON keys, hookFormula, emotionalTrigger, and visualMetaphor in English.' : ''}

Return ONLY valid JSON matching:
{
  "coreThesis": "1 crisp sentence stating the central insight",
  "hookFormula": "pattern-interrupt" | "curiosity-gap" | "myth-buster" | "high-stakes-stat" | "relatable-pain",
  "openingHook": "Specific, scroll-stopping opening angle (1 short sentence)",
  "majorTakeaways": [
    {
      "claim": "Non-negotiable core takeaway that MUST be visually featured",
      "punchWords": "1-3 bold highlight words from this takeaway",
      "emotionalTrigger": "curiosity" | "shock" | "clarity" | "contrast" | "proof" | "urgency" | "triumph",
      "visualMetaphor": "Concrete drawable object/symbol/comparison in English (e.g. 'stopwatch vs smartphone notifications', 'Nvidia GPU chip powering data rack')"
    }
  ],
  "retentionPacingNotes": "Concise 1-2 sentence retention & pattern-interrupt pacing plan",
  "shareableTakeaway": "Memorable closing insight viewers will want to save or share"
}`;

  const sourceBlock = hasScript
    ? `<SUPPLIED_SCRIPT>\n${input.userScript!.trim().slice(0, 6000)}\n</SUPPLIED_SCRIPT>`
    : hasYt
      ? `<YOUTUBE_SOURCE title="${input.youtubeContext!.title}" channel="${input.youtubeContext!.channel}">\n${input.youtubeFocus ? `Focus Angle: ${input.youtubeFocus}\n` : ''}${input.youtubeContext!.transcript.slice(0, 7500)}\n</YOUTUBE_SOURCE>`
      : `<TOPIC>\n${input.topic}\n</TOPIC>`;

  const userPrompt = `Analyze this content thoughtfully for a ${input.targetDurationSec}-second ${input.videoType === 'kinetic-info' ? 'Big-Text Information & Highlighted Subtitle' : 'Whiteboard Explainer'} video (${isNepali ? 'Nepali' : 'English'}):
${sourceBlock}

Extract 3 to 5 non-negotiable major takeaways (including any key numbers/contrasts/steps) so not a single crucial insight is missed.`;

  try {
    const res = await callLlmJsonWithFallback({
      systemPrompt,
      userPrompt,
      temperature: 0.45,
      timeoutMs: 35_000,
    });
    const parsed = JSON.parse(res.jsonText);
    const validated = ViralContentBriefSchema.safeParse({
      ...parsed,
      provider: res.providerLabel,
    });
    if (validated.success) {
      return validated.data;
    }
    return buildFallbackBrief(input);
  } catch (err) {
    console.warn(
      `[Viral Analyzer] Pass-0 analysis skipped (${err instanceof Error ? err.message : String(err)}); using deterministic brief.`,
    );
    return buildFallbackBrief(input);
  }
}

/**
 * Renders the Pass-0 ViralContentBrief into an actionable prompt section for Module 1
 * so every major takeaway is guaranteed to appear in the storyboard beats!
 */
export function formatViralBriefForPrompt(brief: ViralContentBrief): string {
  const takeawayLines = brief.majorTakeaways
    .map(
      (t, i) =>
        `  ${i + 1}. [MUST COVER | trigger=${t.emotionalTrigger}] ${t.claim} | Highlight: "${t.punchWords}" | Visual metaphor: ${t.visualMetaphor}`,
    )
    .join('\n');

  return [
    '<VIRAL_EDITORIAL_BRIEF>',
    `Core Thesis: ${brief.coreThesis}`,
    `Hook Formula (${brief.hookFormula}): ${brief.openingHook}`,
    `Non-Negotiable Major Takeaways (EVERY single one MUST be covered clearly in the beats — do NOT skip any):`,
    takeawayLines,
    `Retention & Pattern-Interrupt Pacing: ${brief.retentionPacingNotes}`,
    `Shareable Closing Payoff: ${brief.shareableTakeaway}`,
    '</VIRAL_EDITORIAL_BRIEF>',
  ].join('\n');
}
