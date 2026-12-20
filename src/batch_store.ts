import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  PRESENTATION_STYLES,
  TTS_PROVIDERS,
  VIDEO_FORMATS,
  VIDEO_LANGUAGES,
  VIDEO_TYPES,
} from './types.js';
import type { ParsedBatchRow } from './batch_excel.js';

export const BatchItemStatusSchema = z.enum([
  'queued',
  'running',
  'done',
  'failed',
  'cancelled',
]);
export type BatchItemStatus = z.infer<typeof BatchItemStatusSchema>;

export const BatchRunStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'partial',
  'failed',
  'cancelled',
]);
export type BatchRunStatus = z.infer<typeof BatchRunStatusSchema>;

export const BatchItemSchema = z.object({
  id: z.string().min(1),
  rowNumber: z.number().int().positive(),
  sourceMode: z.enum(['topic', 'script', 'youtube']),
  topic: z.string().default(''),
  userScript: z.string().optional(),
  preserveScript: z.boolean().default(true),
  youtubeUrl: z.string().optional(),
  youtubeFocus: z.string().optional(),
  manualTranscript: z.string().optional(),
  videoType: z.enum(VIDEO_TYPES).default('whiteboard'),
  videoFormat: z.enum(VIDEO_FORMATS).default('16:9'),
  language: z.enum(VIDEO_LANGUAGES).default('en'),
  targetDurationSec: z.number().int().min(20).max(240).default(90),
  presentationStyle: z.union([z.enum(PRESENTATION_STYLES), z.literal('auto')]).default('auto'),
  ttsProvider: z.enum(TTS_PROVIDERS).optional(),
  ttsVoice: z.string().optional(),
  fps: z.number().int().min(10).max(60).default(30),
  useBrandKit: z.boolean().default(true),
  useDynamicAssets: z.boolean().default(true),
  enableCursor: z.boolean().default(true),
  keepFrames: z.boolean().default(false),
  planOnly: z.boolean().default(false),
  slug: z.string().min(1),
  displayTitle: z.string().min(1),
  status: BatchItemStatusSchema.default('queued'),
  jobId: z.string().nullable().default(null),
  percent: z.number().min(0).max(100).default(0),
  stage: z.string().default('queued'),
  statusText: z.string().default('Waiting in queue...'),
  error: z.string().nullable().default(null),
  hasVideo: z.boolean().default(false),
  durationSec: z.number().nullable().default(null),
  startedAt: z.string().nullable().default(null),
  finishedAt: z.string().nullable().default(null),
});

export type BatchItem = z.infer<typeof BatchItemSchema>;

export const BatchRunSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sourceFileName: z.string().default('batch.xlsx'),
  status: BatchRunStatusSchema.default('queued'),
  items: z.array(BatchItemSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
  startedAt: z.string().nullable().default(null),
  finishedAt: z.string().nullable().default(null),
});

export type BatchRun = z.infer<typeof BatchRunSchema>;

function getBatchDir(outputRoot: string): string {
  return path.join(outputRoot, '_batches');
}

function getBatchesPath(outputRoot: string): string {
  return path.join(getBatchDir(outputRoot), 'batches.json');
}

export function loadBatchRuns(outputRoot: string): BatchRun[] {
  const filePath = getBatchesPath(outputRoot);
  if (!existsSync(filePath)) return [];
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!Array.isArray(raw)) return [];
    const valid: BatchRun[] = [];
    for (const item of raw) {
      const parsed = BatchRunSchema.safeParse(item);
      if (parsed.success) valid.push(parsed.data);
    }
    return valid.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export function saveBatchRuns(outputRoot: string, runs: readonly BatchRun[]): void {
  mkdirSync(getBatchDir(outputRoot), { recursive: true });
  writeFileSync(getBatchesPath(outputRoot), JSON.stringify(runs.slice(0, 30), null, 2), 'utf8');
}

export function getBatchRunById(outputRoot: string, batchId: string): BatchRun | null {
  return loadBatchRuns(outputRoot).find((b) => b.id === batchId) ?? null;
}

export function createBatchRun(
  outputRoot: string,
  input: {
    name?: string;
    sourceFileName?: string;
    rows: ParsedBatchRow[];
  },
): BatchRun {
  const now = new Date().toISOString();
  const id = `batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const items: BatchItem[] = input.rows.map((r, idx) =>
    BatchItemSchema.parse({
      id: `${id}_item_${String(idx + 1).padStart(2, '0')}`,
      rowNumber: r.rowNumber,
      sourceMode: r.sourceMode,
      topic: r.topic,
      userScript: r.userScript,
      preserveScript: r.preserveScript,
      youtubeUrl: r.youtubeUrl,
      youtubeFocus: r.youtubeFocus,
      manualTranscript: r.manualTranscript,
      videoType: r.videoType,
      videoFormat: r.videoFormat,
      language: r.language,
      targetDurationSec: r.targetDurationSec,
      presentationStyle: r.presentationStyle,
      ttsProvider: r.ttsProvider,
      ttsVoice: r.ttsVoice,
      fps: r.fps,
      useBrandKit: r.useBrandKit,
      useDynamicAssets: r.useDynamicAssets,
      enableCursor: r.enableCursor,
      keepFrames: r.keepFrames,
      planOnly: r.planOnly,
      slug: r.slug,
      displayTitle: r.displayTitle,
      status: 'queued',
      jobId: null,
      percent: 0,
      stage: 'queued',
      statusText: 'Waiting in batch queue…',
      error: null,
      hasVideo: false,
      durationSec: null,
      startedAt: null,
      finishedAt: null,
    }),
  );

  const run = BatchRunSchema.parse({
    id,
    name: input.name?.trim() || `${input.sourceFileName || 'Excel Batch'} (${items.length} videos)`,
    sourceFileName: input.sourceFileName || 'batch.xlsx',
    status: 'queued',
    items,
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: null,
  });

  const existing = loadBatchRuns(outputRoot);
  saveBatchRuns(outputRoot, [run, ...existing]);
  return run;
}

export function updateBatchRun(
  outputRoot: string,
  batchId: string,
  updater: (run: BatchRun) => BatchRun,
): BatchRun | null {
  const runs = loadBatchRuns(outputRoot);
  const idx = runs.findIndex((r) => r.id === batchId);
  if (idx < 0) return null;
  const updated = BatchRunSchema.parse({
    ...updater(runs[idx]),
    updatedAt: new Date().toISOString(),
  });
  runs[idx] = updated;
  saveBatchRuns(outputRoot, runs);
  return updated;
}

export function updateBatchItem(
  outputRoot: string,
  batchId: string,
  itemId: string,
  updater: (item: BatchItem) => BatchItem,
): BatchRun | null {
  return updateBatchRun(outputRoot, batchId, (run) => ({
    ...run,
    items: run.items.map((it) => (it.id === itemId ? BatchItemSchema.parse(updater(it)) : it)),
  }));
}

export function computeBatchAggregateStatus(items: readonly BatchItem[]): BatchRunStatus {
  if (items.some((i) => i.status === 'running')) return 'running';
  if (items.some((i) => i.status === 'queued')) return 'queued';
  const doneCount = items.filter((i) => i.status === 'done').length;
  const failCount = items.filter((i) => i.status === 'failed').length;
  const cancelCount = items.filter((i) => i.status === 'cancelled').length;
  if (doneCount === items.length && items.length > 0) return 'completed';
  if (cancelCount > 0 && doneCount === 0 && failCount === 0) return 'cancelled';
  if (doneCount > 0) return 'partial';
  return failCount > 0 ? 'failed' : 'cancelled';
}

export function deleteBatchRun(outputRoot: string, batchId: string): boolean {
  const runs = loadBatchRuns(outputRoot);
  const next = runs.filter((r) => r.id !== batchId);
  if (next.length === runs.length) return false;
  saveBatchRuns(outputRoot, next);
  return true;
}
