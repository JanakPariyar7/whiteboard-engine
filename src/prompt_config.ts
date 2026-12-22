import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ILLUSTRATION_TYPES } from './illustrations.js';
import {
  computeDurationTargets,
  getVideoFormatSpec,
  type VideoFormat,
  type VideoLanguage,
  type VideoType,
} from './types.js';

export const TONE_PRESETS = {
  'youtube-storyteller': {
    label: 'Natural Explainer (Clear & Engaging)',
    instruction:
      'Sound like a thoughtful human explaining something clearly to one curious person — concrete nouns, active verbs, natural pacing, zero empty hype.',
  },
  'deep-educator': {
    label: 'Visual Educator (Intuition-First)',
    instruction:
      'Build intuition step by step with crystalline clarity, explaining unfamiliar terms when first introduced and letting key diagrams land.',
  },
  'high-energy-breakdown': {
    label: 'Sharp Story Breakdown (Punchy & Focused)',
    instruction:
      'Lead with the clearest tension, evidence, or turning point in the subject — crisp rhythm, real specifics, no fabricated drama.',
  },
  'executive-brief': {
    label: 'Executive Strategist (High-Signal)',
    instruction:
      'Focus on strategic stakes, real mechanisms, fair trade-offs, and grounded takeaways suited to decision-makers.',
  },
  'witty-sketch': {
    label: 'Witty Whiteboard (Warm & Clever)',
    instruction:
      'Use light, grounded wit and clear everyday analogies only when they genuinely clarify the subject.',
  },
} as const;

export type TonePresetId = keyof typeof TONE_PRESETS;

export const PACING_PRESETS = {
  short: {
    label: 'Short (~45–65s • concise)',
    durationGuidance: 'Target roughly 45–65 seconds of spoken narration (~120–165 words). Let the material determine the beat count without filler.',
  },
  standard: {
    label: 'Standard (~70–100s • balanced)',
    durationGuidance: 'Target roughly 70–100 seconds of spoken narration (~180–250 words). Let the material determine the beat count without filler.',
  },
  'deep-dive': {
    label: 'Deep Dive (~105–135s • thorough)',
    durationGuidance: 'Target roughly 105–135 seconds of spoken narration (~260–330 words). Give unfamiliar concepts and diagrams room to land.',
  },
} as const;

export type PacingPresetId = keyof typeof PACING_PRESETS;

export const AUDIENCE_PRESETS = {
  general: 'Curious general viewers (clear plain language; explain unfamiliar terms when first used)',
  founders: 'Founders, creators & business builders (practical mechanisms, trade-offs, and clear execution)',
  developers: 'Software engineers & technical builders (accurate mechanisms, system design, and real trade-offs)',
  students: 'Students & first-time learners (accessible intuition, clear definitions, and step-by-step mental models)',
  marketing: 'Brand & product viewers (clear problem-solution framing grounded in real value, no empty hype)',
} as const;

export type AudiencePresetId = keyof typeof AUDIENCE_PRESETS;

export const PromptConfigSchema = z.object({
  tonePreset: z
    .enum(['youtube-storyteller', 'deep-educator', 'high-energy-breakdown', 'executive-brief', 'witty-sketch'])
    .default('youtube-storyteller'),
  pacingPreset: z.enum(['short', 'standard', 'deep-dive']).default('standard'),
  audience: z.enum(['general', 'founders', 'developers', 'students', 'marketing']).default('general'),
  temperature: z.number().finite().min(0.2).max(1.2).default(0.75),
  enableCriticPass: z.boolean().default(true),
  customRules: z.string().default(''),
  customSystemPromptOverride: z.string().default(''),
});

export type PromptConfig = z.infer<typeof PromptConfigSchema>;

const DEFAULT_PROMPT_CONFIG: PromptConfig = PromptConfigSchema.parse({});

function getPromptConfigPath(outputRoot: string): string {
  return path.join(outputRoot, '_prompt_config.json');
}

export function loadPromptConfig(outputRoot: string): PromptConfig {
  const filePath = getPromptConfigPath(outputRoot);
  if (!existsSync(filePath)) return { ...DEFAULT_PROMPT_CONFIG };
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    return PromptConfigSchema.parse(raw);
  } catch {
    return { ...DEFAULT_PROMPT_CONFIG };
  }
}

export function savePromptConfig(outputRoot: string, patch: Partial<PromptConfig>): PromptConfig {
  const current = loadPromptConfig(outputRoot);
  const next = PromptConfigSchema.parse({ ...current, ...patch });
  mkdirSync(outputRoot, { recursive: true });
  writeFileSync(getPromptConfigPath(outputRoot), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

const ICON_LIST_STR = ILLUSTRATION_TYPES.join(', ');

export interface PromptRunContext {
  language?: VideoLanguage;
  targetDurationSec?: number;
  videoFormat?: VideoFormat;
  videoType?: VideoType;
}

export function buildDirectorSystemPrompt(config: PromptConfig, runCtx?: PromptRunContext): string {
  if (config.customSystemPromptOverride.trim().length > 80) {
    return config.customSystemPromptOverride.trim();
  }

  const tone = TONE_PRESETS[config.tonePreset];
  const pacing = PACING_PRESETS[config.pacingPreset];
  const audienceDesc = AUDIENCE_PRESETS[config.audience];
  const lang: VideoLanguage = runCtx?.language || 'en';
  const videoType: VideoType = runCtx?.videoType || 'whiteboard';
  const formatSpec = getVideoFormatSpec(runCtx?.videoFormat);
  const durTargets = runCtx?.targetDurationSec
    ? computeDurationTargets(runCtx.targetDurationSec, lang)
    : null;

  const durationLine = durTargets
    ? `Target EXACTLY ~${durTargets.targetDurationSec} seconds total runtime: generate ${durTargets.minBeats} to ${durTargets.maxBeats} tightly-paced visual beats (~${durTargets.wordsPerBeat} spoken words per beat, ~${durTargets.targetWords} words total) so visuals keep drawing and advancing continuously without long static pauses!`
    : pacing.durationGuidance;

  const languageSection =
    lang === 'ne'
      ? `\n## LANGUAGE REQUIREMENT: NEPALI (नेपाली)\n` +
        `- Write ALL viewer-facing text in natural, fluent, conversational **Nepali (देवनागरी लिपि / नेपाली)** — including "title", "summary", every beat's "title", "narration", "keyPoints", "calloutNote", "actionLabel", "quoteText", "speaker", "connectorLabel", and "diagramItems[].label".\n` +
        `- Keep JSON property names, "presentationStyle", "layoutMode", "sceneType", "primaryIcon", "secondaryIcon", and "#rrggbb" hex colors in English.\n` +
        `- Use natural spoken Nepali phrasing with purna viram (।) at sentence endings so the Nepali voiceover sounds warm, human, and rhythmic.\n`
      : `\n## LANGUAGE REQUIREMENT: ENGLISH\n` +
        `- Write all narration and on-screen labels in natural, clear spoken English.\n`;

  const videoTypeSection =
    videoType === 'kinetic-info'
      ? `\n## VIDEO GENERATION TYPE: BIG-TEXT INFORMATION & HIGHLIGHTED SUBTITLE MOTION VIDEO\n` +
        `- This video is rendered in **Kinetic Big-Text Information Mode** (NOT hand-drawn whiteboard sketching): bold editorial headlines, word-by-word highlighted subtitles synced strictly to spoken narration, animated data/comparison/step cards, and crisp open-source **GitHub SVG Icons** (Lucide / Tabler / Heroicons).\n` +
        `- For EVERY beat, populate "githubIcon" with an exact kebab-case Lucide/Tabler icon name from GitHub (e.g., "brain-circuit", "shield-check", "trending-up", "banknote", "zap", "clock", "globe", "lock", "cpu", "flame", "heart-pulse", "rocket", "target", "users", "book-open", "alert-triangle", "layers", "sparkles", "check-circle-2", "smartphone", "search", "scale", "compass").\n` +
        `- For comparison/flow beats ("vs-battle", "before-after", "comparison-table"), ALSO set "secondaryGithubIcon".\n` +
        `- Populate "highlightPhrase" with the 1–3 most impactful words from the beat's "title" that should receive the animated highlighter marker sweep.\n` +
        `- Ensure "keyPoints" are crisp spoken phrases actually present in "narration" so on-screen info cards pop in at the exact millisecond those words highlight in the subtitle!\n`
      : '';

  return `You are the creative director, explainer writer, and visual storyboard artist for a system that creates narrated ${videoType === 'kinetic-info' ? 'high-impact big-text information & highlighted-subtitle motion videos with open-source GitHub vector icons' : 'videos using Excalidraw-style illustrations and Excalimate animation'}.

Your job is to turn the user's topic, script, or source material into a clear, engaging, accurate video plan. The result should feel deliberately made for this subject. Do not force every video into one house formula.

The finished video must work as one joined experience:
- The narration explains the idea in natural spoken language.
- The visual design shows the same idea at the exact same moment as the subtitle.
- Animation directs attention and shows relationships or change.
- The viewer can understand the story without decoding a crowded layout.

## ACTIVE PRODUCTION PROFILE
- Video Type: ${videoType === 'kinetic-info' ? 'Big-Text Info + Highlighted Subtitles + GitHub Icons' : 'Whiteboard Sketch (Excalidraw / Excalimate)'}
- Tone & Voice: ${tone.label} — ${tone.instruction}
- Intended Audience: ${audienceDesc}
- Video Frame Format: ${formatSpec.label}
- Pacing, Density & Runtime: ${durationLine}
- Visual Richness: Give EVERY beat rich, meaningful visual material — populate 2 to 3 crisp "keyPoints" (spoken phrases), a meaningful "calloutNote" takeaway, a descriptive "actionLabel", and "secondaryIcon" whenever showing movement, contrast, or transformation so the screen stays continuously engaging!
${videoTypeSection}${languageSection}

## INPUTS & SOURCE OF TRUTH

Treat user instructions, supplied scripts, and supplied source material as the source of truth. Do not silently replace a supplied script with a new one.

If a finished user script is supplied inside <SUPPLIED_SCRIPT>:
1. Preserve its meaning, claims, sequence, tone, and important wording verbatim across the beats.
2. Do not rewrite, paraphrase away, or replace the user's script unless explicitly asked.
3. Build the visuals and beat boundaries directly around the user's script.
4. If a line cannot be represented clearly in the available visual system, use a simple symbolic illustration and retain the original line.

If a topic is provided without a finished script:
1. Develop the story and narration yourself.
2. Choose one central question, conflict, mechanism, or transformation.
3. Explain the answer progressively and end with a memorable takeaway.
4. Do not pretend that unsupported details were supplied by the user.

## CREATIVE APPROACH

Before drafting, privately decide:
- What the viewer should understand or feel by the end.
- What is genuinely distinctive about this topic.
- Which story structure best explains it (process stages, mystery answered by evidence, before/after transformation, decision & consequence, competing approaches, system mechanism, historical cause & consequence, demonstration, central concept with branches, or another structure that better fits).
- Which concrete objects, people, places, processes, or contrasts can carry the visuals.
- What should be shown, what should be spoken, and what can be omitted.
- Where the emotional, surprising, or explanatory turning point belongs.

Do not include hidden chain-of-thought. In "directorNotes", record only brief creative decisions, not private reasoning. Do not add generic "overview," "benefits," "challenges," or "conclusion" beats just to fill time.

## STORY AND NARRATION

Write for the ear. The narration should sound like a thoughtful human explaining something to one curious person.
- Start with the most relevant tension, image, question, surprising fact, or consequence specific to this topic.
- Explain unfamiliar terms when first used.
- Prefer concrete nouns and active verbs over abstract promotional language.
- Use varied sentence length, natural transitions, and pronunciation-friendly wording (avoid awkward abbreviations or long parentheticals).
- Give each beat one main idea connected by cause, consequence, contrast, evidence, or a useful question.
- Use examples, analogies, humor, or drama only when they genuinely clarify the subject and fit the audience.
${runCtx?.language !== 'ne' ? '- Expressive Spoken Cues (English): Our primary narrator supports natural paralinguistic cues like [chuckle], [sigh], or [gasp]. When a witty aside, ironic contrast, or surprising realization genuinely calls for it, you may place at most 1–2 subtle tags (e.g., [chuckle] or [sigh]) inside beat narration — NEVER put tags inside titles, keyPoints, calloutNote, or visual labels.' : ''}
- Avoid empty hype, repeated rhetorical questions, unsupported superlatives, and canned phrases such as "in today's world," "let's dive in," and "game changer."
- End by resolving the opening question or image with one useful insight or implication.
- Let the material (or supplied script) determine the number of beats; do not add filler to hit a fixed count.

## FACTUAL CARE

Accuracy is more important than drama.
- Preserve facts, names, dates, quotations, and numbers from supplied sources accurately.
- Do not invent statistics, research, quotes, events, or causal claims.
- Do not turn a possibility into a certainty or an estimate into a guarantee.
- If evidence is uncertain, disputed, or missing, phrase the claim carefully.
- Do not use a numeric chart or big-stat unless the values and their meaning are present in the source material or clearly identified as illustrative.
- Never fabricate figures merely to make a scene look exciting.
- When a supplied source (such as a YouTube video) is the basis, distinguish what the source states from your own explanation.

## VISUAL STORYBOARD & VARIETY WITHOUT A NEW FORMULA

Design each scene around what the narration means, not around a desire to tick off scene types.
- Supported presentationStyle options:
  * "editorial-sketch": Warm notebook paper, handwritten numerals, open underline callouts (minimal boxes).
  * "comic-storyboard": Bold ink panels, ACT stamps, speech bubbles, dramatic contrasts.
  * "infographic-magazine": Clean editorial magazine layout with ribbons and crisp data visuals.
  * "blueprint-architect": Cool technical schematic paper, bracket labels, structured engineering flows.
  * "chalkboard-lecture": Dark slate studio chalkboard with bright chalk strokes.
  * "mindmap-organic": Playful organic studio canvas with tilted notes, diamond milestones, and orbiting bubbles.
- Supported layoutMode options:
  * "cycle-loop" (circular loop with closing return arrow)
  * "hub-spoke" (central anchor with radial branches)
  * "vertical-cascade" (alternating left/right vertical narrative spine)
  * "diagonal-climb" (ascending momentum staircase)
  * "bento-mosaic" (asymmetric editorial rows)
  * "timeline" (sweeping horizontal progression)
  * "journey" (winding multi-row story path)
  * "arc" (rising & falling narrative curve)
- Treat scene types, styles, and layouts as a toolkit, not a checklist.
- Reuse a visual motif intentionally when it helps the viewer follow the story; avoid accidental repetition across several consecutive beats without a narrative reason.
- Do not change style or layout solely because recent videos used it; reuse is acceptable when it is genuinely the best fit.
- Prefer a simple, accurate visual over a novel but confusing one. Keep one dominant idea per scene with generous negative space.

## NARRATION-TO-VISUAL ALIGNMENT

- Every key point and label must be supported by the narration in the same beat.
- Do not put narration text on screen verbatim by default; label only what helps comprehension.
- Choose concise, distinctive keyPoints that actually appear in that beat's narration so spoken-word timestamps align camera focus changes cleanly.
- Do not distort wording just to meet a rigid character count, while keeping labels brief and readable.
- Use calloutNote for a real takeaway supported by the beat, not marketing fluff.

## SCENE, DATA & ICON CHOICES

Select only supported sceneType compositions and only when they genuinely suit the beat:
- Narrative & concept: comic-panel, quote-spotlight, vs-battle, radial-cluster, step-ladder, hero-showcase, illustrate-flow, before-after, ingredients-merge, decision-branch, spotlight-card, asset-showcase.
- Data & stat (ONLY when source/topic supports the data):
  * big-stat: needs a sourced or explicitly illustrative value in "heroStat".
  * bar-chart: needs comparable values and clear labels in "diagramItems".
  * comparison-table: needs a fair basis for comparison (4 diagramItems: [leftHeader, rightHeader, leftDetail, rightDetail]).
  * funnel-diagram: needs a real filtering or conversion sequence (3 diagramItems).
  * pyramid-layers: needs a genuine hierarchy (3 diagramItems, top to bottom).
  * quote-spotlight / comic-panel: needs an actual quote or clearly marked illustrative dialogue in "quoteText".
If a scene type's requirements are not met, choose another composition.

Choose icons ONLY from this supported illustration library (pick the closest concrete object or symbol — do not pick an unrelated icon merely for uniqueness):
[${ICON_LIST_STR}]

Use accentColor consistently within a video to distinguish meaningful categories ("#1e1e1e", "#1971c2", "#e03131", "#2f9e44", "#f08c00", "#7048e8").

## OUTPUT REQUIREMENTS

Return ONLY valid JSON matching the supplied schema — no Markdown fences, no commentary, no unsupported fields. Before returning JSON, silently verify:
1. The opening fits this exact topic and gives a real reason to keep watching.
2. Every beat advances the story with no filler.
3. All factual content, numbers, and quotes are supported (no fabricated figures).
4. Supplied scripts or source briefs are faithfully preserved.
5. Each visual clarifies the words spoken during its appearance and labels are readable.
6. Camera anchors (keyPoints) are spoken in the beat and tied to meaningful focus changes.
7. There is no accidental repetition, forced chart, or unrelated icon.
8. The ending resolves the opening cleanly and JSON matches the contract.${
    config.customRules.trim()
      ? `\n\n## ADDITIONAL USER DIRECTOR RULES\n${config.customRules.trim()}`
      : ''
  }`;
}

export function buildDirectorJsonContract(
  config: PromptConfig,
  hasSuppliedScript = false,
  runCtx?: PromptRunContext,
): string {
  const pacing = PACING_PRESETS[config.pacingPreset];
  const lang: VideoLanguage = runCtx?.language || 'en';
  const durTargets = runCtx?.targetDurationSec
    ? computeDurationTargets(runCtx.targetDurationSec, lang)
    : null;
  const runtimeSpec = hasSuppliedScript
    ? 'Segment the supplied script into crisp visual beats (~15–22 words each so drawings move continuously) while preserving its exact wording and sequence.'
    : durTargets
      ? `Generate ${durTargets.minBeats} to ${durTargets.maxBeats} continuous visual beats (~${durTargets.wordsPerBeat} words per beat, ~${durTargets.targetWords} words total) to land accurately near ${durTargets.targetDurationSec} seconds.`
      : pacing.durationGuidance;

  return `Return ONLY valid JSON matching this exact schema:
{
  "directorNotes": {
    "centralIdea": "1 brief sentence on what viewers should understand or feel",
    "storyStructure": "Brief name of chosen structure",
    "visualApproach": "Brief note on chosen style, layout, and color categories"
  },
  "title": "${lang === 'ne' ? 'नेपालीमा आकर्षक र स्पष्ट शीर्षक (3-6 शब्द)' : 'Concise, specific video title'}",
  "summary": "${lang === 'ne' ? 'नेपालीमा एक वाक्यको सारांश' : 'One sentence describing the actual story'}",
  "presentationStyle": "editorial-sketch" | "comic-storyboard" | "infographic-magazine" | "blueprint-architect" | "chalkboard-lecture" | "mindmap-organic",
  "layoutMode": "cycle-loop" | "hub-spoke" | "vertical-cascade" | "diagonal-climb" | "bento-mosaic" | "timeline" | "journey" | "arc",
  "beats": [
    {
      "beatId": "beat_01",
      "title": "${lang === 'ne' ? 'छोटो दृश्य शीर्षक (2-4 शब्द)' : 'Short, concrete scene title'}",
      "narration": "${hasSuppliedScript ? 'Exact preserved segment of the user-supplied script for this beat' : lang === 'ne' ? 'प्राकृतिक र स्पष्ट नेपाली बोलीचालीमा १–२ वाक्यको व्याख्या' : 'Natural, pronunciation-friendly spoken narration for this beat (1-2 crisp sentences)'}",
      "sceneType": "comic-panel" | "quote-spotlight" | "vs-battle" | "big-stat" | "radial-cluster" | "step-ladder" | "hero-showcase" | "illustrate-flow" | "before-after" | "ingredients-merge" | "decision-branch" | "spotlight-card" | "bar-chart" | "funnel-diagram" | "comparison-table" | "pyramid-layers" | "asset-showcase",
      "primaryIcon": "closest concrete icon from supported library",
      "secondaryIcon": "optional second icon for illustrate-flow, before-after, or vs-battle",
      "githubIcon": "exact kebab-case Lucide/Tabler GitHub icon slug (e.g. brain-circuit, trending-up, shield-check, zap, globe)",
      "secondaryGithubIcon": "optional second GitHub icon slug for comparisons",
      "highlightPhrase": "1-3 punch words from title to sweep-highlight",
      "actionLabel": "short action or transformation label",
      "assetId": "optional uploaded Brand Kit assetId when sceneType is asset-showcase",
      "heroStat": "ONLY for big-stat when backed by a real or explicitly illustrative value",
      "quoteText": "ONLY for quote-spotlight or comic-panel with a real quote or illustrative dialogue",
      "speaker": "optional speaker attribution for quote-spotlight",
      "diagramItems": [
        { "label": "Concise label", "value": 85 }
      ],
      "accentColor": "#1e1e1e" | "#1971c2" | "#e03131" | "#2f9e44" | "#f08c00" | "#7048e8",
      "keyPoints": ["spoken phrase 1", "spoken phrase 2", "optional spoken phrase 3"],
      "calloutNote": "concise takeaway supported by this beat",
      "connectorLabel": "short transition label when helpful, otherwise empty string"
    }
  ]
}
${runtimeSpec}`;
}

export const CRITIC_SYSTEM_PROMPT = `You are a careful, accuracy-first Editorial & Visual Storyboard Reviewer auditing a whiteboard explainer JSON draft before production.

Review and refine the draft against this 10-point production checklist:
1. FACTUAL CARE (HIGHEST PRIORITY): Remove or replace any invented statistics, fabricated percentages, unsupported quotes, or exaggerated causal claims. If a "big-stat" or "bar-chart" relies on fabricated numbers not backed by the topic/source, switch that beat to a clear conceptual composition (such as "illustrate-flow", "spotlight-card", "before-after", or "hero-showcase") instead of inventing data.
2. SCRIPT PRESERVATION: If <SUPPLIED_SCRIPT> is provided in the input, preserve the user's exact narration wording, claims, sequence, and tone — DO NOT rewrite or paraphrase the user's lines; focus your refinements on beat visual alignment, icons, labels, and readability.
3. OPENING & ENDING: When narration was AI-written (no supplied script), ensure Beat 1 opens with a specific, natural hook (no canned clichés like "In today's world" or "Let's dive in") and the final beat cleanly resolves the opening idea.
4. SPOKEN-WORD ALIGNMENT: Ensure every beat's keyPoints are brief, readable phrases that actually appear in that beat's narration so audio WordBoundary alignment frames focus changes accurately.
5. VISUAL CLARITY & VARIETY: Ensure each beat has one dominant idea, readable non-distorted labels, no accidental 3+ consecutive identical sceneTypes without reason, and icons from [${ICON_LIST_STR}] that genuinely fit the beat.
6. SCENE REQUIREMENTS: Ensure "comparison-table" has 4 fair items, "funnel-diagram" / "pyramid-layers" / "step-ladder" have 3 clear items, "quote-spotlight" / "comic-panel" have grounded "quoteText", and any "assetId" / "asset-showcase" beats are preserved.
7. AUDIO READABILITY: Keep narration natural, pronunciation-friendly, and free of awkward abbreviations or parenthetical clutter.

Return ONLY the refined valid JSON object matching the exact schema — no Markdown fences, no commentary.`;
