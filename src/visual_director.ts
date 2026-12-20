import { callLlmJsonWithFallback, resolveLlmFallbackChain } from './llm_client.js';
import { findReusableAsset, generateDynamicAsset } from './asset_engine.js';
import {
  detectBrandSlugInText,
  normalizeGitHubIconSlug,
  resolveOpenMojiHex,
} from './github_icons.js';
import { inferChartSpecFromBeat } from './graph_engine.js';
import { resolveOpenMediaForBeat } from './open_media.js';
import {
  CHART_TYPES,
  ChartSpecSchema,
  VISUAL_ANIMATIONS,
  VISUAL_SOURCES,
  VisualDirectiveSchema,
  type ChartSpec,
  type OpenMediaAsset,
  type VideoLanguage,
  type VideoType,
  type ViralContentBrief,
  type VisualAnimation,
  type VisualDirective,
  type VisualSource,
} from './types.js';

export interface DirectorBeatInput {
  beatId: string;
  title: string;
  narration: string;
  sceneType?: string;
  primaryIcon?: string;
  secondaryIcon?: string;
  githubIcon?: string;
  secondaryGithubIcon?: string;
  highlightPhrase?: string;
  heroStat?: string;
  diagramItems?: Array<{ label: string; value?: number }>;
  keyPoints?: string[];
  calloutNote?: string;
}

interface DirectorLlm {
  configured: boolean;
  kind: 'gemini' | 'openai' | 'none';
  label: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

function resolveDirectorLlm(): DirectorLlm {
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
  return { configured: false, kind: 'none', label: 'heuristic-director' };
}

function animationForTrigger(
  trigger: VisualDirective['emotionalTrigger'],
  sceneType?: string,
  hasHeroStat?: boolean,
): VisualAnimation {
  if (hasHeroStat || sceneType === 'big-stat' || sceneType === 'bar-chart') return 'counter-surge';
  if (sceneType === 'vs-battle' || sceneType === 'before-after' || sceneType === 'comparison-table') {
    return 'split-slam';
  }
  switch (trigger) {
    case 'shock':
    case 'urgency':
      return 'shake-pop';
    case 'curiosity':
      return 'zoom-reveal';
    case 'triumph':
      return 'rise-bounce';
    case 'contrast':
      return 'split-slam';
    case 'proof':
      return 'counter-surge';
    default:
      return 'stroke-draw';
  }
}

function defaultViralTag(
  idx: number,
  total: number,
  trigger: VisualDirective['emotionalTrigger'],
  language: VideoLanguage,
): string | undefined {
  if (idx === 0) return language === 'ne' ? 'मुख्य प्रश्न' : 'HOOK';
  if (idx === total - 1) return language === 'ne' ? 'मुख्य निष्कर्ष' : 'TAKEAWAY';
  if (trigger === 'shock') return language === 'ne' ? 'अचम्मको तथ्य' : 'REALITY CHECK';
  if (trigger === 'contrast') return language === 'ne' ? 'भ्रम बनाम सत्य' : 'MYTH VS FACT';
  if (trigger === 'proof') return language === 'ne' ? 'प्रमाण' : 'PROOF';
  if (trigger === 'urgency') return language === 'ne' ? 'ध्यान दिनुहोस्' : 'KEY SHIFT';
  return undefined;
}

function buildHeuristicDirective(
  beat: DirectorBeatInput,
  idx: number,
  total: number,
  language: VideoLanguage,
  allowOpenMedia = true,
): VisualDirective {
  const combinedText = `${beat.title} ${beat.narration} ${(beat.keyPoints ?? []).join(' ')}`;
  const detectedBrand = detectBrandSlugInText(combinedText);
  const openMojiMatch = resolveOpenMojiHex(beat.githubIcon || beat.primaryIcon, combinedText);
  const inferredChart = inferChartSpecFromBeat(beat);
  const trigger: VisualDirective['emotionalTrigger'] =
    idx === 0
      ? 'curiosity'
      : idx === total - 1
        ? 'triumph'
        : beat.sceneType === 'vs-battle' || beat.sceneType === 'comparison-table'
          ? 'contrast'
          : beat.heroStat || beat.sceneType === 'big-stat' || inferredChart
            ? 'proof'
            : 'clarity';

  let source: VisualSource = 'github-icon';
  let slug = normalizeGitHubIconSlug(beat.githubIcon || beat.primaryIcon || 'sparkles');
  let mediaQuery: string | undefined;
  let chartSpec: ChartSpec | undefined;

  if (inferredChart) {
    source = 'echarts-graph';
    slug = inferredChart.chartType;
    chartSpec = inferredChart;
  } else if (detectedBrand) {
    source = 'github-brand';
    slug = detectedBrand;
  } else if (allowOpenMedia && idx === 0 && total >= 4) {
    source = 'open-image';
    slug = 'editorial-photo';
    mediaQuery = beat.title.slice(0, 48);
  } else if (allowOpenMedia && idx % 4 === 2) {
    source = 'github-undraw';
    slug = normalizeGitHubIconSlug(beat.githubIcon || beat.primaryIcon || 'analytics');
    mediaQuery = `${beat.title} ${beat.githubIcon || ''}`.trim().slice(0, 48);
  } else if (openMojiMatch && idx % 3 === 1) {
    source = 'github-illustration';
    slug = openMojiMatch.slug;
  } else if (idx % 3 === 2) {
    source = 'github-duotone';
  }

  return VisualDirectiveSchema.parse({
    source,
    slug,
    secondarySlug: beat.secondaryGithubIcon || beat.secondaryIcon,
    animation: animationForTrigger(trigger, beat.sceneType, Boolean(beat.heroStat || chartSpec)),
    emotionalTrigger: trigger,
    viralTag: defaultViralTag(idx, total, trigger, language),
    mediaQuery,
    chartSpec,
    reason: chartSpec
      ? `Animated Apache ECharts ${chartSpec.chartType} visualization for grounded data`
      : detectedBrand
        ? `Matched real brand logo "${detectedBrand}" from simple-icons GitHub`
        : `Context-matched ${source} with ${trigger} motion`,
  });
}

const VISUAL_CHOOSER_SYSTEM_PROMPT = `You are the Context-Aware Visual, Open Media, Graph & Animation Director for a viral explainer video engine backed by:
- Free open-source stock photos & short B-roll videos (Openverse CC, Wikimedia Commons, Pexels/Pixabay)
- GitHub open-source illustration & icon repositories (unDraw 1,000+ editorial SVGs, Simple Icons brands, OpenMoji color art, Phosphor Duotone, Lucide/Tabler)
- GitHub charting & sketchy visualization libraries (Apache ECharts + Rough.js)
- Local Custom Dynamic SVG / 3-Frame Animated Flipbook Creator

For EACH beat, choose the BEST visual source, query/slug, optional chart spec, context-matched animation, and optional viral tag so the video looks like a high-production studio explainer (Vox / Ali Abdaal / Kurzgesagt style) — NEVER repetitive!

AVAILABLE VISUAL SOURCES (MIX ACROSS THESE!):
1. "echarts-graph" (GitHub: apache/echarts + rough-stuff/rough): Use whenever a beat discusses numbers, percentages, comparisons, growth curves, rankings, funnels, or multi-factor breakdowns! NEVER invent fake statistics — use ONLY grounded values present in the beat/narration or clearly relative illustrative scores!
   Provide "chartSpec": { "chartType": "bar"|"horizontal-bar"|"line"|"area"|"donut"|"radar"|"gauge"|"funnel"|"rough-bar", "title": "short chart title", "unit": "%"|"x"|"$", "items": [{ "label": "...", "value": 85 }] }
2. "open-image" (Free CC0/CC-BY Photography via Openverse & Wikimedia Commons): Use on 2–3 beats per video for real-world places, food, people, science, history, nature, or concrete physical scenes! Provide concise 2–4 word English "mediaQuery" (e.g. "Himalayas Nepal sunrise", "espresso coffee machine", "microchip circuit close up").
3. "open-video" (Free Short Looping Video B-Roll via Wikimedia Commons / Pexels / Pixabay): Use on 1–2 high-impact cinematic beats per video (hooks, nature, space, cities, ocean, traffic, physics motion)! Provide concise 2–3 word English "mediaQuery" (e.g. "earth from space", "city timelapse night", "ocean waves").
4. "github-undraw" (GitHub: balazser/undraw-svg-collection — 1,000+ clean editorial scene illustrations, auto-recolored to the video's accent color!): Great for modern workflows, tech, finance, study, habits, teamwork, AI! Provide 2–3 word English "mediaQuery" (e.g. "data analytics", "coding developer", "meditation focus", "personal finance").
5. "github-brand" (GitHub: simple-icons/simple-icons): Use whenever a beat mentions a real brand/app/tech (e.g. "youtube", "openai", "instagram", "tiktok", "google", "apple", "bitcoin", "netflix", "nvidia", "python", "github", "tesla").
6. "github-illustration" (GitHub: hfg-gmuend/openmoji color SVGs): Expressive full-color objects/metaphors (e.g. "rocket", "brain", "fire", "money", "mountain", "trophy", "lightning", "heart", "clock", "shield").
7. "github-duotone" (GitHub: phosphor-icons/core duotone): Clean two-tone editorial icons.
8. "github-icon" (GitHub: lucide-icons/lucide & tabler/tabler-icons): Crisp animated stroke-draw outlines.
9. "custom-svg" (Local AI Dynamic SVG + 3-Frame Animated Flipbook Creator): Use sparingly (0–2 beats) for unique bespoke objects or cultural motifs not in standard libraries (provide "customConcept" in English).

CONTEXT-MATCHED ANIMATIONS:
- "stroke-draw", "shake-pop", "zoom-reveal", "rise-bounce", "split-slam", "counter-surge", "flipbook-loop", "orbit-float"

VARIETY RULE:
- A rich video should blend real photography ("open-image"), 1–2 short video B-roll clips ("open-video"), 1–2 animated data graphs ("echarts-graph" when supported by beat data), editorial unDraw scenes ("github-undraw"), and crisp icons/brands!
- NEVER use the same source + animation on 3 consecutive beats.

Return ONLY valid JSON:
{
  "directives": [
    {
      "beatId": "beat_01",
      "source": "open-video" | "open-image" | "echarts-graph" | "github-undraw" | "github-illustration" | "github-brand" | "github-duotone" | "github-icon" | "custom-svg",
      "slug": "kebab-case-slug",
      "mediaQuery": "2-4 word English search query when source is open-image, open-video, or github-undraw",
      "chartSpec": { "chartType": "bar", "title": "Optional", "unit": "%", "items": [{ "label": "A", "value": 80 }] },
      "secondarySource": "optional second source",
      "secondarySlug": "optional second slug",
      "animation": "stroke-draw" | "shake-pop" | "zoom-reveal" | "rise-bounce" | "split-slam" | "counter-surge" | "flipbook-loop" | "orbit-float",
      "emotionalTrigger": "curiosity" | "shock" | "clarity" | "contrast" | "proof" | "urgency" | "triumph",
      "viralTag": "Optional 1-2 word kicker ONLY on high-impact beats or empty string",
      "highlightPhrase": "1-3 punch words from this beat's title to highlight",
      "customConcept": "ONLY when source === 'custom-svg'",
      "animatedCustom": false,
      "reason": "Brief 6-10 word creative rationale"
    }
  ]
}`;

export interface VisualChooserResult {
  directives: Record<string, VisualDirective>;
  highlightPhrases: Record<string, string>;
  customCreatedCount: number;
  customReusedCount: number;
  openMediaFetchedCount: number;
  chartsPlannedCount: number;
  provider: string;
}

/**
 * Context-Aware Visual, Open Media, Graph & Animation Director.
 * Combines free open-source stock photos & short B-roll videos (Openverse / Wikimedia / Pexels / Pixabay),
 * GitHub illustration & icon repos (unDraw / Simple Icons / OpenMoji / Phosphor / Lucide),
 * Apache ECharts & Rough.js graphs, and our local Dynamic SVG Asset Creator.
 */
export async function chooseVisualsAndAnimations(
  outputRoot: string,
  input: {
    topic: string;
    beats: DirectorBeatInput[];
    viralBrief?: ViralContentBrief;
    language: VideoLanguage;
    videoType: VideoType;
    allowCustomCreator?: boolean;
    allowOpenMedia?: boolean;
  },
): Promise<VisualChooserResult> {
  const llm = resolveDirectorLlm();
  const allowOpenMedia = input.allowOpenMedia !== false;
  const directives: Record<string, VisualDirective> = {};
  const highlightPhrases: Record<string, string> = {};
  let customCreatedCount = 0;
  let customReusedCount = 0;
  let openMediaFetchedCount = 0;
  let chartsPlannedCount = 0;

  interface RawChoice {
    beatId?: string;
    source?: string;
    slug?: string;
    mediaQuery?: string;
    chartSpec?: unknown;
    secondarySource?: string;
    secondarySlug?: string;
    animation?: string;
    emotionalTrigger?: string;
    viralTag?: string;
    highlightPhrase?: string;
    customConcept?: string;
    animatedCustom?: boolean;
    reason?: string;
  }

  let llmChoices: RawChoice[] = [];

  const chain = resolveLlmFallbackChain();
  let directorProviderLabel = chain[0]?.label || 'heuristic-director';
  if (chain.length > 0) {
    const briefBlock = input.viralBrief
      ? `Core Thesis: ${input.viralBrief.coreThesis}\nMajor Takeaways:\n${input.viralBrief.majorTakeaways
          .map((t, i) => `  ${i + 1}. ${t.claim} (trigger=${t.emotionalTrigger}, metaphor="${t.visualMetaphor}")`)
          .join('\n')}`
      : '';

    const beatLines = input.beats
      .map(
        (b, i) =>
          `${i + 1}. ${b.beatId} | title="${b.title}" | scene=${b.sceneType || 'hero'} | stat="${b.heroStat || ''}" | narration="${b.narration.slice(0, 220)}"`,
      )
      .join('\n');

    const userPrompt = `Topic: "${input.topic}"
Video Type: ${input.videoType}
Language: ${input.language === 'ne' ? 'Nepali (write viralTag & highlightPhrase in Nepali Devanagari!)' : 'English'}
Allow custom-svg creator: ${input.allowCustomCreator !== false ? 'yes (max 2 unique bespoke beats)' : 'no (use GitHub repos only)'}
${briefBlock}

Beats to direct visually:
${beatLines}`;

    try {
      const res = await callLlmJsonWithFallback({
        systemPrompt: VISUAL_CHOOSER_SYSTEM_PROMPT,
        userPrompt,
        temperature: 0.55,
        timeoutMs: 35_000,
      });
      directorProviderLabel = res.providerLabel;
      const parsed = JSON.parse(res.jsonText) as { directives?: RawChoice[] };
      if (Array.isArray(parsed.directives)) {
        llmChoices = parsed.directives;
      }
    } catch (err) {
      console.warn(
        `[Visual Director] LLM chooser skipped (${err instanceof Error ? err.message : String(err)}); using heuristic visual matcher.`,
      );
    }
  }

  const choiceByBeat = new Map<string, RawChoice>();
  for (const c of llmChoices) {
    if (c?.beatId) choiceByBeat.set(c.beatId, c);
  }

  let customUsedInRun = 0;
  const maxCustomCreations = input.allowCustomCreator !== false ? 2 : 0;
  let openVideoUsedInRun = 0;
  const maxOpenVideos = allowOpenMedia ? 2 : 0;

  for (let i = 0; i < input.beats.length; i += 1) {
    const beat = input.beats[i];
    const fallback = buildHeuristicDirective(beat, i, input.beats.length, input.language, allowOpenMedia);
    const raw = choiceByBeat.get(beat.beatId);

    let source: VisualSource = raw && (VISUAL_SOURCES as readonly string[]).includes(raw.source || '')
      ? (raw.source as VisualSource)
      : fallback.source;
    let slug = (raw?.slug || '').trim() || fallback.slug;
    let animation: VisualAnimation =
      raw && (VISUAL_ANIMATIONS as readonly string[]).includes(raw.animation || '')
        ? (raw.animation as VisualAnimation)
        : fallback.animation;
    let mediaQuery = (raw?.mediaQuery || '').trim() || fallback.mediaQuery;
    let mediaAsset: OpenMediaAsset | undefined;
    let chartSpec: ChartSpec | undefined = fallback.chartSpec;

    if (!allowOpenMedia && (source === 'open-image' || source === 'open-video' || source === 'github-undraw')) {
      source = 'github-illustration';
    }

    // Parse & validate Apache ECharts / Rough.js chartSpec if requested
    if (source === 'echarts-graph') {
      if (raw?.chartSpec && typeof raw.chartSpec === 'object') {
        const parsed = ChartSpecSchema.safeParse(raw.chartSpec);
        if (parsed.success && parsed.data.items.length > 0) {
          chartSpec = parsed.data;
        }
      }
      if (!chartSpec) {
        chartSpec = inferChartSpecFromBeat(beat) ?? undefined;
      }
      if (chartSpec) {
        if (!(CHART_TYPES as readonly string[]).includes(chartSpec.chartType)) {
          chartSpec.chartType = 'bar';
        }
        if (input.videoType === 'whiteboard' && chartSpec.chartType === 'bar') {
          chartSpec.chartType = 'rough-bar';
        }
        slug = chartSpec.chartType;
        animation = 'counter-surge';
        chartsPlannedCount += 1;
      } else {
        source = 'github-duotone';
        slug = normalizeGitHubIconSlug(beat.githubIcon || beat.primaryIcon || 'bar-chart-3');
      }
    }

    // Auto-upgrade to real brand logo if narration mentions a major brand and LLM picked a generic icon
    const brandHit = detectBrandSlugInText(`${beat.title} ${beat.narration}`);
    if (brandHit && source === 'github-icon') {
      source = 'github-brand';
      slug = brandHit;
    }

    // Fetch & cache free open-source video B-roll, photo, or GitHub unDraw SVG illustration
    if (source === 'open-video') {
      if (openVideoUsedInRun < maxOpenVideos) {
        const q = mediaQuery || beat.title;
        const resolved = await resolveOpenMediaForBeat('video', q, outputRoot);
        if (resolved) {
          mediaAsset = resolved;
          slug = resolved.id;
          openVideoUsedInRun += 1;
          openMediaFetchedCount += 1;
          animation = 'zoom-reveal';
        } else {
          // Graceful fallback to photo if no suitable short video found for this niche query
          source = 'open-image';
        }
      } else {
        source = 'open-image';
      }
    }

    if (source === 'open-image') {
      const q = mediaQuery || beat.title;
      const resolved = await resolveOpenMediaForBeat('image', q, outputRoot);
      if (resolved) {
        mediaAsset = resolved;
        slug = resolved.id;
        openMediaFetchedCount += 1;
        if (animation === 'stroke-draw') animation = 'zoom-reveal';
      } else {
        source = 'github-undraw';
      }
    }

    if (source === 'github-undraw') {
      const q = mediaQuery || `${beat.title} ${beat.githubIcon || ''}`.trim();
      const resolved = await resolveOpenMediaForBeat('undraw', q, outputRoot);
      if (resolved) {
        mediaAsset = resolved;
        slug = resolved.title || resolved.id;
        openMediaFetchedCount += 1;
      } else {
        source = 'github-illustration';
        slug = resolveOpenMojiHex(beat.githubIcon || beat.primaryIcon, beat.narration)?.slug || 'sparkles';
      }
    }

    // Handle bespoke custom-svg requests through our persistent Asset Creator Sub-Engine!
    if (source === 'custom-svg') {
      const concept = raw?.customConcept?.trim() || beat.title;
      const existing = findReusableAsset(outputRoot, concept, {
        preferAnimated: Boolean(raw?.animatedCustom),
        minScore: 0.65,
      });
      if (existing) {
        slug = existing.asset.slug;
        customReusedCount += 1;
        if (existing.asset.frameFiles.length > 1) animation = 'flipbook-loop';
      } else if (customUsedInRun < maxCustomCreations) {
        try {
          const gen = await generateDynamicAsset(outputRoot, {
            concept,
            context: beat.narration,
            animated: Boolean(raw?.animatedCustom),
            sourceTopic: input.topic,
            forceNew: false,
          });
          slug = gen.asset.slug;
          customUsedInRun += 1;
          if (gen.reused) customReusedCount += 1;
          else customCreatedCount += 1;
          if (gen.asset.frameFiles.length > 1) animation = 'flipbook-loop';
        } catch {
          source = 'github-icon';
          slug = fallback.slug;
        }
      } else {
        source = 'github-illustration';
        slug = resolveOpenMojiHex(concept, beat.narration)?.slug || fallback.slug;
      }
    } else if (
      source !== 'github-brand' &&
      source !== 'open-image' &&
      source !== 'open-video' &&
      source !== 'github-undraw' &&
      source !== 'echarts-graph'
    ) {
      slug = normalizeGitHubIconSlug(slug);
    }

    const secSource = raw && (VISUAL_SOURCES as readonly string[]).includes(raw.secondarySource || '')
      ? (raw.secondarySource as VisualSource)
      : undefined;

    const trigger = (
      ['curiosity', 'shock', 'clarity', 'contrast', 'proof', 'urgency', 'triumph'] as const
    ).includes(raw?.emotionalTrigger as VisualDirective['emotionalTrigger'])
      ? (raw!.emotionalTrigger as VisualDirective['emotionalTrigger'])
      : fallback.emotionalTrigger;

    directives[beat.beatId] = VisualDirectiveSchema.parse({
      source,
      slug,
      secondarySource: secSource,
      secondarySlug: raw?.secondarySlug?.trim() || fallback.secondarySlug,
      animation,
      emotionalTrigger: trigger,
      viralTag: raw?.viralTag?.trim() || fallback.viralTag,
      reason: raw?.reason?.trim() || fallback.reason,
      mediaQuery,
      mediaAsset,
      chartSpec,
    });

    if (raw?.highlightPhrase?.trim()) {
      highlightPhrases[beat.beatId] = raw.highlightPhrase.trim().slice(0, 36);
    }
  }

  return {
    directives,
    highlightPhrases,
    customCreatedCount,
    customReusedCount,
    openMediaFetchedCount,
    chartsPlannedCount,
    provider: directorProviderLabel,
  };
}
