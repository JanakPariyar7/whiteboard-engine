import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  CAMERA_FRAME_TARGET_ID,
  PROJECT_LIMITS,
  PROJECT_VERSION,
  parseProjectDocument,
  type AnimationTrack,
  type AudioAttachment,
  type EasingType,
  type Keyframe,
  type ProjectDocument,
} from '@excalimate/project-schema';
import {
  DEFAULT_DARK_GRAPH_THEME,
  DEFAULT_LIGHT_GRAPH_THEME,
  renderGraphToSvg,
} from './graph_engine.js';
import { readCachedMediaDataUrl, recolorUndrawSvg } from './open_media.js';
import { getVideoFormatSpec, type ConnectorArrow, type ElementSkeleton, type FocusShot, type TimedStoryboard } from './types.js';

const BASE_CAMERA_WIDTH = 1280;
const BASE_CAMERA_ASPECT = 16 / 9;

function hashStringToInt(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash % 2_000_000_000) + 1;
}

function makeExcalidrawBase(id: string, indexNum: number) {
  const seed = hashStringToInt(id);
  const versionNonce = hashStringToInt(`${id}:nonce`);
  return {
    id,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [] as string[],
    frameId: null,
    index: `a${String(indexNum).padStart(4, '0')}`,
    roundness: null as { type: number } | null,
    seed,
    version: 1,
    versionNonce,
    isDeleted: false,
    boundElements: null,
    updated: 1_700_000_000_000,
    link: null,
    locked: false,
  };
}

function skeletonToExcalidrawElement(
  el: ElementSkeleton,
  id: string,
  indexNum: number,
  files: Record<string, unknown>,
): Record<string, unknown> | null {
  const base = makeExcalidrawBase(id, indexNum);
  const angle = el.angle ?? 0;
  const strokeStyle = el.strokeStyle ?? 'solid';

  if (el.type === 'image') {
    if (!el.imageDataUrl) return null;
    const fileId = el.imageAssetId ? `file_${el.imageAssetId}` : `file_${id}`;
    if (!files[fileId]) {
      files[fileId] = {
        id: fileId,
        dataURL: el.imageDataUrl,
        mimeType: el.imageMimeType || 'image/png',
        created: 1_700_000_000_000,
        lastRetrieved: 1_700_000_000_000,
      };
    }
    return {
      ...base,
      type: 'image',
      x: el.x,
      y: el.y,
      width: Math.max(16, el.width),
      height: Math.max(16, el.height),
      angle,
      strokeColor: 'transparent',
      backgroundColor: 'transparent',
      fileId,
      status: 'saved',
      scale: [1, 1],
    };
  }

  if (el.type === 'text') {
    const fontSize = el.fontSize ?? 20;
    const text = el.text ?? '';
    return {
      ...base,
      type: 'text',
      x: el.x,
      y: el.y,
      width: Math.max(10, el.width),
      height: Math.max(10, el.height),
      angle,
      strokeColor: el.strokeColor,
      backgroundColor: 'transparent',
      roughness: el.roughness ?? 1,
      text,
      originalText: text,
      fontSize,
      fontFamily: el.fontFamily ?? 1,
      textAlign: el.textAlign ?? 'center',
      verticalAlign: 'top',
      containerId: null,
      autoResize: true,
      lineHeight: 1.25,
    };
  }

  if (el.type === 'arrow' || el.type === 'line') {
    const pts = el.points ?? [
      [0, 0],
      [el.width || 100, el.height || 0],
    ];
    const isClosedPolygon =
      el.type === 'line' &&
      pts.length >= 4 &&
      Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) < 4;
    return {
      ...base,
      type: el.type,
      x: el.x,
      y: el.y,
      width: Math.max(1, el.width),
      height: Math.max(1, el.height),
      angle,
      strokeColor: el.strokeColor,
      backgroundColor: el.type === 'line' ? (el.backgroundColor ?? 'transparent') : 'transparent',
      fillStyle: el.fillStyle ?? 'hachure',
      strokeWidth: el.strokeWidth ?? 2,
      strokeStyle,
      roughness: el.roughness ?? 1,
      roundness: isClosedPolygon ? null : { type: 2 },
      points: pts,
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: el.type === 'arrow' && el.role !== 'header' ? 'arrow' : null,
      ...(el.type === 'arrow' ? { elbowed: false } : {}),
    };
  }

  return {
    ...base,
    type: el.type,
    x: el.x,
    y: el.y,
    width: Math.max(10, el.width),
    height: Math.max(10, el.height),
    angle,
    strokeColor: el.strokeColor,
    backgroundColor: el.backgroundColor ?? 'transparent',
    fillStyle: el.fillStyle ?? 'hachure',
    strokeWidth: el.strokeWidth ?? 2,
    strokeStyle,
    roughness: el.roughness ?? 1,
    roundness: el.type === 'rectangle' ? { type: 3 } : el.type === 'diamond' ? { type: 2 } : null,
  };
}

function connectorToExcalidrawArrow(
  arrow: ConnectorArrow,
  id: string,
  indexNum: number,
): Record<string, unknown> {
  const base = makeExcalidrawBase(id, indexNum);
  return {
    ...base,
    type: 'arrow',
    x: arrow.x,
    y: arrow.y,
    width: Math.max(1, arrow.width),
    height: Math.max(1, arrow.height),
    strokeColor: arrow.strokeColor,
    backgroundColor: 'transparent',
    strokeWidth: 2.2,
    strokeStyle: arrow.strokeStyle ?? 'solid',
    roughness: arrow.roughness ?? 1,
    roundness: { type: 2 },
    points: arrow.points,
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: 'arrow',
    elbowed: false,
  };
}

function createPenCursorSvgDataUrl(): string {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">',
    '<g stroke="#1e1e1e" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">',
    '<path d="M8 40 L14 26 L34 6 C36 4 39 4 41 6 L42 7 C44 9 44 12 42 14 L22 34 Z" fill="#ffd43b"/>',
    '<path d="M30 10 L38 18" fill="none"/>',
    '<path d="M8 40 L11 33 L15 37 Z" fill="#1971c2"/>',
    '</g>',
    '</svg>',
  ].join('');
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function createGrabHandSvgDataUrl(): string {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">',
    '<g stroke="#1e1e1e" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">',
    '<path d="M16 22 V13 C16 11 19 11 19 13 V20 M19 20 V11 C19 9 23 9 23 11 V20 M23 20 V12 C23 10 27 10 27 12 V20 M27 20 V15 C27 13 31 13 31 15 V26 C31 33 27 38 21 38 C15 38 12 34 11 28 L9 22 C8.5 20 11 19 12.5 20.5 L16 24 Z" fill="#ffffff"/>',
    '</g>',
    '</svg>',
  ].join('');
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function makeTrack(
  id: string,
  targetId: string,
  property: AnimationTrack['property'],
  points: ReadonlyArray<{ time: number; value: number; easing: EasingType }>,
  durationMs: number,
): AnimationTrack {
  const sorted = [...points]
    .map((pt) => ({
      time: Math.max(0, Math.min(durationMs, Math.round(pt.time))),
      value: pt.value,
      easing: pt.easing,
    }))
    .sort((a, b) => a.time - b.time);

  const deduped: Array<{ time: number; value: number; easing: EasingType }> = [];
  for (const pt of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.time === pt.time) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }

  const keyframes: Keyframe[] = deduped.map((pt, idx) => ({
    id: `${id}_kf_${idx}`,
    time: pt.time,
    value: pt.value,
    easing: pt.easing,
  }));

  return {
    id,
    targetId,
    targetType: 'element',
    property,
    keyframes,
    enabled: true,
  };
}

interface CursorKeyframePoint {
  time: number;
  x: number;
  y: number;
  opacity: number;
  easing: EasingType;
}

export interface SceneBuildOptions {
  fps: number;
  enableCursor: boolean;
}

function appendPenPathTrace(
  penPoints: CursorKeyframePoint[],
  originX: number,
  originY: number,
  pts: ReadonlyArray<readonly [number, number]>,
  drawStart: number,
  drawDur: number,
  totalDurationMs: number,
): void {
  if (pts.length < 2) return;
  const tipOffsetX = -6;
  const tipOffsetY = -42;
  const drawEnd = Math.min(totalDurationMs, drawStart + drawDur);
  const firstX = Math.round(originX + pts[0][0] + tipOffsetX);
  const firstY = Math.round(originY + pts[0][1] + tipOffsetY);

  penPoints.push({
    time: Math.max(0, drawStart - 25),
    x: firstX,
    y: firstY,
    opacity: 0,
    easing: 'linear',
  });

  const stepCount = pts.length - 1;
  for (let i = 0; i < pts.length; i += 1) {
    const t = Math.round(drawStart + (i / stepCount) * (drawEnd - drawStart));
    penPoints.push({
      time: t,
      x: Math.round(originX + pts[i][0] + tipOffsetX),
      y: Math.round(originY + pts[i][1] + tipOffsetY),
      opacity: 1,
      easing: i === stepCount ? 'linear' : 'easeOutQuad',
    });
  }

  const last = pts[pts.length - 1];
  penPoints.push({
    time: Math.min(totalDurationMs, drawEnd + 90),
    x: Math.round(originX + last[0] + tipOffsetX + 14),
    y: Math.round(originY + last[1] + tipOffsetY + 14),
    opacity: 0,
    easing: 'linear',
  });
}

function appendPenBoxTrace(
  penPoints: CursorKeyframePoint[],
  skeleton: ElementSkeleton,
  drawStart: number,
  drawDur: number,
  totalDurationMs: number,
): void {
  if ((skeleton.type === 'line' || skeleton.type === 'arrow') && skeleton.points && skeleton.points.length >= 2) {
    appendPenPathTrace(
      penPoints,
      skeleton.x,
      skeleton.y,
      skeleton.points,
      drawStart,
      drawDur,
      totalDurationMs,
    );
    return;
  }

  const tipOffsetX = -6;
  const tipOffsetY = -42;
  const x1 = Math.round(skeleton.x + tipOffsetX);
  const y1 = Math.round(skeleton.y + tipOffsetY);
  const x2 = Math.round(skeleton.x + skeleton.width + tipOffsetX);
  const y2 = Math.round(skeleton.y + skeleton.height + tipOffsetY);
  const q = Math.max(55, Math.round(drawDur / 4));
  const drawEnd = Math.min(totalDurationMs, drawStart + drawDur);

  penPoints.push({
    time: Math.max(0, drawStart - 25),
    x: x1,
    y: y1,
    opacity: 0,
    easing: 'linear',
  });
  penPoints.push({ time: drawStart, x: x1, y: y1, opacity: 1, easing: 'linear' });
  penPoints.push({ time: Math.min(drawEnd, drawStart + q), x: x2, y: y1, opacity: 1, easing: 'linear' });
  penPoints.push({ time: Math.min(drawEnd, drawStart + q * 2), x: x2, y: y2, opacity: 1, easing: 'linear' });
  penPoints.push({ time: Math.min(drawEnd, drawStart + q * 3), x: x1, y: y2, opacity: 1, easing: 'linear' });
  penPoints.push({ time: drawEnd, x: x1, y: y1, opacity: 1, easing: 'linear' });
  penPoints.push({
    time: Math.min(totalDurationMs, drawEnd + 95),
    x: x1 + 16,
    y: y1 + 16,
    opacity: 0,
    easing: 'linear',
  });
}

export function buildExcalimateProject(
  storyboard: TimedStoryboard,
  outputDir: string,
  options: SceneBuildOptions,
): ProjectDocument {
  mkdirSync(outputDir, { recursive: true });

  const totalDurationMs = Math.max(2000, Math.round(storyboard.totalDurationMs));
  const formatSpec = getVideoFormatSpec(storyboard.videoFormat);
  const baseCamWidth = formatSpec.cameraWidth;
  const baseCamAspect = formatSpec.cameraWidth / formatSpec.cameraHeight;
  const elements: Record<string, unknown>[] = [];
  const files: Record<string, unknown> = {};
  const tracks: AnimationTrack[] = [];

  let elementIndex = 0;

  const firstCam = storyboard.beats[0].cameraTarget;
  const baseCameraX = firstCam.centerX;
  const baseCameraY = firstCam.centerY;

  const camTx: Array<{ time: number; value: number; easing: EasingType }> = [
    { time: 0, value: 0, easing: 'linear' },
  ];
  const camTy: Array<{ time: number; value: number; easing: EasingType }> = [
    { time: 0, value: 0, easing: 'linear' },
  ];
  const camScale: Array<{ time: number; value: number; easing: EasingType }> = [
    { time: 0, value: Number((1 / firstCam.zoom).toFixed(4)), easing: 'linear' },
  ];

  const penPoints: CursorKeyframePoint[] = [];
  const grabPoints: CursorKeyframePoint[] = [];

  let minSceneX = Infinity;
  let minSceneY = Infinity;
  let maxSceneX = -Infinity;
  let maxSceneY = -Infinity;

  const recordBounds = (x: number, y: number, w: number, h: number) => {
    minSceneX = Math.min(minSceneX, x);
    minSceneY = Math.min(minSceneY, y);
    maxSceneX = Math.max(maxSceneX, x + w);
    maxSceneY = Math.max(maxSceneY, y + h);
  };

  let curCamX = firstCam.centerX;
  let curCamY = firstCam.centerY;
  let curCamScale = Number((1 / firstCam.zoom).toFixed(4));
  let lastCamEndMs = 0;

  const scheduleCameraMove = (
    startMs: number,
    durationMs: number,
    targetX: number,
    targetY: number,
    targetZoom: number,
    showGrabHand: boolean,
    grabCutoffMs?: number,
  ) => {
    const nextScale = Number((1 / targetZoom).toFixed(4));
    const movedDist = Math.hypot(targetX - curCamX, targetY - curCamY);
    const scaleDelta = Math.abs(nextScale - curCamScale);
    // Skip negligible micro-moves so camera always feels deliberate and smooth
    if (movedDist < 28 && scaleDelta < 0.05) return;

    const safeStart = Math.max(lastCamEndMs + 20, Math.min(totalDurationMs - 200, Math.round(startMs)));
    const safeEnd = Math.min(totalDurationMs - 80, safeStart + Math.max(260, Math.round(durationMs)));
    if (safeEnd <= safeStart + 120) return;

    camTx.push({
      time: safeStart,
      value: Math.round(curCamX - baseCameraX),
      easing: 'easeInOutCubic',
    });
    camTx.push({
      time: safeEnd,
      value: Math.round(targetX - baseCameraX),
      easing: 'linear',
    });

    camTy.push({
      time: safeStart,
      value: Math.round(curCamY - baseCameraY),
      easing: 'easeInOutCubic',
    });
    camTy.push({
      time: safeEnd,
      value: Math.round(targetY - baseCameraY),
      easing: 'linear',
    });

    camScale.push({
      time: safeStart,
      value: curCamScale,
      easing: 'easeInOutCubic',
    });
    camScale.push({
      time: safeEnd,
      value: nextScale,
      easing: 'linear',
    });

    if (showGrabHand && options.enableCursor) {
      const grabStartX = Math.round(curCamX + 160);
      const grabStartY = Math.round(curCamY + 100);
      const grabEndX = Math.round(targetX + 110);
      const grabEndY = Math.round(targetY + 75);
      const grabFadeOut = Math.max(
        safeStart + 120,
        Math.min(safeEnd - 30, grabCutoffMs ?? safeEnd - 30),
      );

      grabPoints.push({
        time: Math.max(0, safeStart - 25),
        x: grabStartX,
        y: grabStartY,
        opacity: 0,
        easing: 'linear',
      });
      grabPoints.push({
        time: safeStart + 25,
        x: grabStartX,
        y: grabStartY,
        opacity: 1,
        easing: 'easeInOutCubic',
      });
      grabPoints.push({
        time: Math.max(safeStart + 60, grabFadeOut - 35),
        x: grabEndX,
        y: grabEndY,
        opacity: 1,
        easing: 'linear',
      });
      grabPoints.push({
        time: grabFadeOut,
        x: grabEndX,
        y: grabEndY,
        opacity: 0,
        easing: 'linear',
      });
    }

    curCamX = targetX;
    curCamY = targetY;
    curCamScale = nextScale;
    lastCamEndMs = safeEnd;
  };

  let lastPenEndMs = -1;

  for (let i = 0; i < storyboard.beats.length; i += 1) {
    const beat = storyboard.beats[i];
    const beatStart = beat.startTimeMs;
    const beatEnd = beat.endTimeMs;
    const beatDur = Math.max(1600, beatEnd - beatStart);

    const cues =
      Array.isArray(beat.clauseCuesMs) && beat.clauseCuesMs.length >= 4
        ? beat.clauseCuesMs
        : [
            Math.round(beatDur * 0.03),
            Math.round(beatDur * 0.32),
            Math.round(beatDur * 0.58),
            Math.round(beatDur * 0.78),
          ];

    const shotByStage = new Map<number, FocusShot>();
    for (const s of beat.focusShots ?? []) {
      shotByStage.set(s.cueStage, s);
    }

    // 1. Beat Entry Camera Sweep into establishing shot (beats 2..N)
    if (i > 0) {
      const entryShot = shotByStage.get(0) ?? beat.cameraTarget;
      scheduleCameraMove(
        beatStart - 300,
        Math.min(760, Math.round(beatDur * 0.3)),
        entryShot.centerX,
        entryShot.centerY,
        entryShot.zoom,
        true,
        beatStart - 25,
      );
    }

    // 2. Sweeping Connector Arrow (first 520ms of beat)
    let stage0BaseMs = beatStart + Math.min(160, cues[0]);
    if (beat.connectorArrow) {
      const arrowId = beat.connectorArrow.id || `${beat.beatId}_connector`;
      const arrowEl = connectorToExcalidrawArrow(beat.connectorArrow, arrowId, elementIndex++);
      elements.push(arrowEl);

      for (const [px, py] of beat.connectorArrow.points) {
        recordBounds(beat.connectorArrow.x + px, beat.connectorArrow.y + py, 10, 10);
      }

      const connDrawStart = beatStart;
      const connDrawEnd = Math.min(totalDurationMs, connDrawStart + 520);
      stage0BaseMs = connDrawEnd;

      tracks.push(
        makeTrack(
          `trk_${arrowId}_opacity`,
          arrowId,
          'opacity',
          [
            { time: 0, value: 0, easing: 'step' },
            { time: Math.max(0, connDrawStart - 10), value: 0, easing: 'linear' },
            { time: connDrawStart + 35, value: 1, easing: 'linear' },
          ],
          totalDurationMs,
        ),
      );
      tracks.push(
        makeTrack(
          `trk_${arrowId}_draw`,
          arrowId,
          'drawProgress',
          [
            { time: 0, value: 0, easing: 'linear' },
            { time: connDrawStart, value: 0, easing: 'easeOutCubic' },
            { time: connDrawEnd, value: 1, easing: 'linear' },
          ],
          totalDurationMs,
        ),
      );

      if (options.enableCursor && connDrawStart > lastPenEndMs + 30) {
        appendPenPathTrace(
          penPoints,
          beat.connectorArrow.x,
          beat.connectorArrow.y,
          beat.connectorArrow.points,
          connDrawStart,
          520,
          totalDurationMs,
        );
        lastPenEndMs = connDrawEnd + 95;
      }
    }

    // 3. Spoken-word cue timestamps spread smoothly across the full beat so drawing stays continuous
    const stage0Start = stage0BaseMs;
    const stage1Start = Math.min(beatEnd - 900, Math.max(stage0Start + Math.round(beatDur * 0.22), beatStart + cues[1]));
    const stage2Start = Math.min(beatEnd - 540, Math.max(stage1Start + Math.round(beatDur * 0.22), beatStart + cues[2]));
    const stage3Start = Math.min(beatEnd - 300, Math.max(stage2Start + Math.round(beatDur * 0.18), beatStart + cues[3]));

    const stageStartFor = (cueStage: number): number => {
      if (cueStage <= 0) return stage0Start;
      if (cueStage === 1) return Math.max(stage0Start + 420, stage1Start);
      if (cueStage === 2) return Math.max(stage1Start + 380, stage2Start);
      return Math.max(stage2Start + 340, stage3Start);
    };

    // 4. Schedule Dynamic Mid-Beat Camera Zooms & Glides synced to cueStage 1, 2, 3!
    const shot1 = shotByStage.get(1);
    if (shot1) {
      scheduleCameraMove(
        stageStartFor(1) - 180,
        540,
        shot1.centerX,
        shot1.centerY,
        shot1.zoom,
        false,
      );
    }

    const shot2 = shotByStage.get(2);
    if (shot2) {
      scheduleCameraMove(
        stageStartFor(2) - 180,
        540,
        shot2.centerX,
        shot2.centerY,
        shot2.zoom,
        false,
      );
    }

    const shot3 = shotByStage.get(3);
    if (shot3) {
      scheduleCameraMove(
        Math.min(beatEnd - 420, stageStartFor(3) - 120),
        520,
        shot3.centerX,
        shot3.centerY,
        shot3.zoom,
        false,
      );
    }

    // 5. Materialize Excalidraw elements & stagger drawings smoothly within each cueStage
    const beatSkeletons: ElementSkeleton[] = [...beat.elements];
    const dir = beat.visualDirective;
    const hasEmbeddedImage = beatSkeletons.some((el) => el.type === 'image');
    if (dir && !hasEmbeddedImage) {
      let extraDataUrl: string | null = null;
      let extraMime = 'image/svg+xml';
      let extraW = 290;
      let extraH = 190;

      if (dir.source === 'echarts-graph' && dir.chartSpec && dir.chartSpec.items.length > 0) {
        const isDarkCanvas =
          storyboard.presentationStyle === 'chalkboard-lecture' ||
          storyboard.presentationStyle === 'blueprint-architect';
        const baseTheme = isDarkCanvas ? DEFAULT_DARK_GRAPH_THEME : DEFAULT_LIGHT_GRAPH_THEME;
        const chartSvg = renderGraphToSvg(
          dir.chartSpec,
          { ...baseTheme, accent: beat.accentColor || baseTheme.accent },
          560,
          340,
          1,
        );
        extraDataUrl = `data:image/svg+xml;base64,${Buffer.from(chartSvg, 'utf8').toString('base64')}`;
        extraMime = 'image/svg+xml';
        extraW = 340;
        extraH = 210;
      } else if (
        dir.source === 'github-undraw' &&
        dir.mediaAsset?.localPath &&
        existsSync(dir.mediaAsset.localPath)
      ) {
        const isDarkCanvas =
          storyboard.presentationStyle === 'chalkboard-lecture' ||
          storyboard.presentationStyle === 'blueprint-architect';
        const rawSvg = readFileSync(dir.mediaAsset.localPath, 'utf8');
        const recolored = recolorUndrawSvg(rawSvg, beat.accentColor || '#1971c2', isDarkCanvas);
        extraDataUrl = `data:image/svg+xml;base64,${Buffer.from(recolored, 'utf8').toString('base64')}`;
        extraMime = 'image/svg+xml';
        extraW = 270;
        extraH = 190;
      } else if (
        dir.source === 'open-image' &&
        dir.mediaAsset?.localPath &&
        existsSync(dir.mediaAsset.localPath)
      ) {
        const loaded = readCachedMediaDataUrl(dir.mediaAsset.localPath);
        if (loaded) {
          extraDataUrl = loaded.dataUrl;
          extraMime = loaded.mimeType;
          extraW = 280;
          extraH = 186;
        }
      }

      if (extraDataUrl) {
        const maxElX = beatSkeletons.reduce((m, e) => Math.max(m, e.x + (e.width || 0)), beat.cameraTarget.centerX);
        const minElY = beatSkeletons.reduce((m, e) => Math.min(m, e.y), beat.cameraTarget.centerY - 120);
        const cardX = Math.round(maxElX + 26);
        const cardY = Math.round(minElY + 34);
        beatSkeletons.push({
          id: `${beat.beatId}_open_media_frame`,
          type: 'rectangle',
          x: cardX - 8,
          y: cardY - 8,
          width: extraW + 16,
          height: extraH + 16,
          angle: 0,
          strokeColor: beat.accentColor || '#1971c2',
          backgroundColor: storyboard.presentationStyle === 'chalkboard-lecture' ? '#1e293b' : '#ffffff',
          fillStyle: 'solid',
          strokeWidth: 2,
          strokeStyle: 'solid',
          roughness: 1,
          fontFamily: 1,
          role: 'illustration',
          cueStage: 1,
          animEffect: 'pop',
        });
        beatSkeletons.push({
          id: `${beat.beatId}_open_media_img`,
          type: 'image',
          x: cardX,
          y: cardY,
          width: extraW,
          height: extraH,
          angle: 0,
          strokeColor: 'transparent',
          backgroundColor: 'transparent',
          fillStyle: 'solid',
          strokeWidth: 1,
          strokeStyle: 'solid',
          roughness: 0,
          fontFamily: 1,
          imageAssetId: `${beat.beatId}_${dir.slug}`,
          imageDataUrl: extraDataUrl,
          imageMimeType: extraMime,
          role: 'brand_asset',
          cueStage: 1,
          animEffect: 'pop',
        });
      }
    }

    const indexedElements: Array<{ skeleton: ElementSkeleton; id: string; cueStage: number }> = [];
    for (let elIdx = 0; elIdx < beatSkeletons.length; elIdx += 1) {
      const skeleton = beatSkeletons[elIdx];
      const id = skeleton.id || `${beat.beatId}_el_${String(elIdx + 1).padStart(2, '0')}`;
      const excalEl = skeletonToExcalidrawElement(skeleton, id, elementIndex++, files);
      if (!excalEl) continue;
      elements.push(excalEl);

      if ((skeleton.type === 'line' || skeleton.type === 'arrow') && skeleton.points) {
        for (const [px, py] of skeleton.points) {
          recordBounds(skeleton.x + px, skeleton.y + py, 8, 8);
        }
      } else {
        recordBounds(skeleton.x, skeleton.y, skeleton.width, skeleton.height);
      }

      indexedElements.push({ skeleton, id, cueStage: skeleton.cueStage ?? 0 });
    }

    const stageShapeIndex = new Map<number, number>();
    const stageTextIndex = new Map<number, number>();
    const stageShapeEndMs = new Map<number, number>();

    // Animate shapes, lines, arrows
    for (const item of indexedElements) {
      const { skeleton, id, cueStage } = item;
      if (skeleton.type === 'text') continue;

      const isBanner = id.includes('_banner_');
      const isBadge = skeleton.role === 'badge' || skeleton.role === 'accent';
      const isFlipbookFrame =
        typeof skeleton.flipbookFrameCount === 'number' && skeleton.flipbookFrameCount > 1;
      const flipIdx = skeleton.flipbookFrameIndex ?? 0;
      const flipCount = skeleton.flipbookFrameCount ?? 1;
      const flipInterval = Math.max(120, skeleton.flipbookIntervalMs ?? 280);

      // Keep all frames of a flipbook aligned to the exact same reveal timestamp!
      const idxInStage =
        isFlipbookFrame && flipIdx > 0
          ? Math.max(0, (stageShapeIndex.get(cueStage) ?? 1) - 1)
          : (stageShapeIndex.get(cueStage) ?? 0);
      if (!isFlipbookFrame || flipIdx === 0) {
        stageShapeIndex.set(cueStage, idxInStage + 1);
      }

      const effect = skeleton.animEffect ?? (isBadge ? 'pop' : 'draw');
      const drawStart = isBanner
        ? Math.max(0, beatStart - 160)
        : stageStartFor(cueStage) + idxInStage * 95;
      const drawDur = isBanner ? 520 : effect === 'pop' ? 400 : isBadge ? 340 : 480;
      const drawEnd = Math.min(totalDurationMs, drawStart + drawDur);
      stageShapeEndMs.set(cueStage, Math.max(stageShapeEndMs.get(cueStage) ?? drawStart, drawEnd));

      if (isFlipbookFrame) {
        // Deterministic GIF-like animated flipbook: toggle opacity across stacked SVG frames every flipInterval ms!
        const opPts: Array<{ time: number; value: number; easing: EasingType }> = [
          { time: 0, value: 0, easing: 'step' },
        ];
        const loopEnd = Math.min(totalDurationMs, beatEnd + 600);
        let stepNum = 0;
        for (let t = drawStart; t < loopEnd; t += flipInterval) {
          const visible = stepNum % flipCount === flipIdx ? 1 : 0;
          opPts.push({ time: t, value: visible, easing: 'step' });
          stepNum += 1;
        }
        // Rest cleanly on frame 0 after beat finishes so panorama zoom-out looks crisp
        opPts.push({ time: loopEnd, value: flipIdx === 0 ? 1 : 0, easing: 'step' });

        tracks.push(
          makeTrack(`trk_${id}_opacity`, id, 'opacity', opPts, totalDurationMs),
          makeTrack(
            `trk_${id}_sx`,
            id,
            'scaleX',
            [
              { time: 0, value: 0.72, easing: 'linear' },
              { time: drawStart, value: 0.72, easing: 'easeOutBack' },
              { time: drawEnd, value: 1, easing: 'linear' },
            ],
            totalDurationMs,
          ),
          makeTrack(
            `trk_${id}_sy`,
            id,
            'scaleY',
            [
              { time: 0, value: 0.72, easing: 'linear' },
              { time: drawStart, value: 0.72, easing: 'easeOutBack' },
              { time: drawEnd, value: 1, easing: 'linear' },
            ],
            totalDurationMs,
          ),
        );
      } else if (effect === 'pop') {
        tracks.push(
          makeTrack(
            `trk_${id}_opacity`,
            id,
            'opacity',
            [
              { time: 0, value: 0, easing: 'linear' },
              { time: Math.max(0, drawStart - 10), value: 0, easing: 'easeOutCubic' },
              { time: Math.min(totalDurationMs, drawStart + 180), value: 1, easing: 'linear' },
            ],
            totalDurationMs,
          ),
          makeTrack(
            `trk_${id}_sx`,
            id,
            'scaleX',
            [
              { time: 0, value: 0.65, easing: 'linear' },
              { time: drawStart, value: 0.65, easing: 'easeOutBack' },
              { time: drawEnd, value: 1, easing: 'linear' },
            ],
            totalDurationMs,
          ),
          makeTrack(
            `trk_${id}_sy`,
            id,
            'scaleY',
            [
              { time: 0, value: 0.65, easing: 'linear' },
              { time: drawStart, value: 0.65, easing: 'easeOutBack' },
              { time: drawEnd, value: 1, easing: 'linear' },
            ],
            totalDurationMs,
          ),
        );
      } else {
        tracks.push(
          makeTrack(
            `trk_${id}_opacity`,
            id,
            'opacity',
            [
              { time: 0, value: 0, easing: 'step' },
              { time: Math.max(0, drawStart - 10), value: 0, easing: 'linear' },
              { time: drawStart + 35, value: 1, easing: 'linear' },
            ],
            totalDurationMs,
          ),
          makeTrack(
            `trk_${id}_draw`,
            id,
            'drawProgress',
            [
              { time: 0, value: 0, easing: 'linear' },
              { time: drawStart, value: 0, easing: 'easeInOutQuad' },
              { time: drawEnd, value: 1, easing: 'linear' },
            ],
            totalDurationMs,
          ),
        );

        // Pen traces primary hero element of each cueStage (non-overlapping pen schedule!)
        if (options.enableCursor && !isBanner && !isBadge && drawStart > lastPenEndMs + 40) {
          appendPenBoxTrace(penPoints, skeleton, drawStart, drawDur, totalDurationMs);
          lastPenEndMs = drawEnd + 100;
        }
      }

      // Expressive continuous motion presets for dynamic SVG/animated assets during the active beat!
      const motion = skeleton.motionPreset;
      if (motion && motion !== 'none' && drawEnd + 350 < beatEnd) {
        const mStart = drawEnd + 80;
        const mEnd = Math.min(totalDurationMs, beatEnd + 200);
        if (motion === 'float' || motion === 'bounce') {
          const amp = motion === 'bounce' ? -11 : -6;
          const halfPeriod = motion === 'bounce' ? 380 : 650;
          const tyPts: Array<{ time: number; value: number; easing: EasingType }> = [
            { time: 0, value: 0, easing: 'linear' },
            { time: mStart, value: 0, easing: 'easeInOutQuad' },
          ];
          let up = true;
          for (let t = mStart + halfPeriod; t < mEnd; t += halfPeriod) {
            tyPts.push({ time: t, value: up ? amp : 0, easing: 'easeInOutQuad' });
            up = !up;
          }
          tyPts.push({ time: mEnd, value: 0, easing: 'linear' });
          tracks.push(makeTrack(`trk_${id}_m_ty`, id, 'translateY', tyPts, totalDurationMs));
        } else if (motion === 'wiggle') {
          const rotPts: Array<{ time: number; value: number; easing: EasingType }> = [
            { time: 0, value: 0, easing: 'linear' },
            { time: mStart, value: 0, easing: 'easeInOutQuad' },
          ];
          let dir = 1;
          for (let t = mStart + 420; t < mEnd; t += 420) {
            rotPts.push({ time: t, value: dir * 0.08, easing: 'easeInOutQuad' });
            dir *= -1;
          }
          rotPts.push({ time: mEnd, value: 0, easing: 'linear' });
          tracks.push(makeTrack(`trk_${id}_m_rot`, id, 'rotation', rotPts, totalDurationMs));
        } else if (motion === 'spin') {
          tracks.push(
            makeTrack(
              `trk_${id}_m_rot`,
              id,
              'rotation',
              [
                { time: 0, value: 0, easing: 'linear' },
                { time: mStart, value: 0, easing: 'linear' },
                { time: mEnd, value: Math.PI * 2, easing: 'linear' },
              ],
              totalDurationMs,
            ),
          );
        } else if (motion === 'pulse') {
          const pulsePts: Array<{ time: number; value: number; easing: EasingType }> = [
            { time: 0, value: 0.65, easing: 'linear' },
            { time: drawStart, value: 0.65, easing: 'easeOutBack' },
            { time: drawEnd, value: 1, easing: 'easeInOutQuad' },
          ];
          let big = true;
          for (let t = mStart + 520; t < mEnd; t += 520) {
            pulsePts.push({ time: t, value: big ? 1.07 : 1, easing: 'easeInOutQuad' });
            big = !big;
          }
          pulsePts.push({ time: mEnd, value: 1, easing: 'linear' });
          // Replace the earlier static scaleX/scaleY pop tracks with pop+pulse tracks cleanly
          const existingSxIdx = tracks.findIndex((tr) => tr.id === `trk_${id}_sx`);
          if (existingSxIdx >= 0) tracks.splice(existingSxIdx, 1);
          const existingSyIdx = tracks.findIndex((tr) => tr.id === `trk_${id}_sy`);
          if (existingSyIdx >= 0) tracks.splice(existingSyIdx, 1);
          tracks.push(
            makeTrack(`trk_${id}_sx`, id, 'scaleX', pulsePts, totalDurationMs),
            makeTrack(`trk_${id}_sy`, id, 'scaleY', pulsePts, totalDurationMs),
          );
        }
      }
    }

    // Animate text annotations & headings with crisp fade / slideUp / pop
    for (const item of indexedElements) {
      const { skeleton, id, cueStage } = item;
      if (skeleton.type !== 'text') continue;

      const isBanner = id.includes('_banner_');
      const isConnLabel = id.endsWith('_conn_label');
      const isBadgeText = id.includes('_badge_text');
      const idxInStage = stageTextIndex.get(cueStage) ?? 0;
      stageTextIndex.set(cueStage, idxInStage + 1);

      let startMs: number;
      if (isBanner) {
        startMs = Math.max(0, beatStart - 200);
      } else if (isConnLabel) {
        startMs = beatStart + 240;
      } else if (isBadgeText) {
        startMs = stageStartFor(0) + 120;
      } else {
        const shapeEnd = stageShapeEndMs.get(cueStage);
        startMs = shapeEnd
          ? Math.max(stageStartFor(cueStage) + 180, shapeEnd - 180) + idxInStage * 90
          : stageStartFor(cueStage) + idxInStage * 90;
      }

      const clampedStart = Math.min(totalDurationMs - 100, Math.max(0, startMs));
      const fadeEnd = Math.min(totalDurationMs, clampedStart + 340);

      tracks.push(
        makeTrack(
          `trk_${id}_opacity`,
          id,
          'opacity',
          [
            { time: 0, value: 0, easing: 'linear' },
            { time: clampedStart, value: 0, easing: 'easeOutCubic' },
            { time: fadeEnd, value: 1, easing: 'linear' },
          ],
          totalDurationMs,
        ),
      );

      if (skeleton.animEffect === 'slideUp') {
        tracks.push(
          makeTrack(
            `trk_${id}_ty`,
            id,
            'translateY',
            [
              { time: 0, value: 14, easing: 'linear' },
              { time: clampedStart, value: 14, easing: 'easeOutCubic' },
              { time: fadeEnd, value: 0, easing: 'linear' },
            ],
            totalDurationMs,
          ),
        );
      }
    }
  }

  // Grand Finale Panoramic Zoom-Out revealing the entire illustrated whiteboard mural
  const lastBeat = storyboard.beats[storyboard.beats.length - 1];
  const outroStart = Math.min(
    totalDurationMs - 1650,
    Math.max(lastBeat.startTimeMs + 2200, lastBeat.endTimeMs - 300),
  );
  if (Number.isFinite(minSceneX) && totalDurationMs - outroStart > 450) {
    const padX = 240;
    const padY = 200;
    const fullW = maxSceneX - minSceneX + padX * 2;
    const fullH = maxSceneY - minSceneY + padY * 2;
    const neededW = Math.max(fullW, fullH * baseCamAspect);
    const overviewZoom = Number((baseCamWidth / Math.max(baseCamWidth, neededW)).toFixed(4));
    const overviewCenterX = Math.round((minSceneX + maxSceneX) / 2);
    const overviewCenterY = Math.round((minSceneY + maxSceneY) / 2);

    scheduleCameraMove(outroStart, 1100, overviewCenterX, overviewCenterY, overviewZoom, false);
  }

  tracks.push(
    makeTrack('trk_camera_tx', CAMERA_FRAME_TARGET_ID, 'translateX', camTx, totalDurationMs),
    makeTrack('trk_camera_ty', CAMERA_FRAME_TARGET_ID, 'translateY', camTy, totalDurationMs),
    makeTrack('trk_camera_sx', CAMERA_FRAME_TARGET_ID, 'scaleX', camScale, totalDurationMs),
    makeTrack('trk_camera_sy', CAMERA_FRAME_TARGET_ID, 'scaleY', camScale, totalDurationMs),
  );

  // Optional simulated pen & grab-hand cursor overlay elements
  if (options.enableCursor && (penPoints.length > 0 || grabPoints.length > 0)) {
    const penFileId = 'file_cursor_pen';
    const grabFileId = 'file_cursor_grab';

    files[penFileId] = {
      id: penFileId,
      mimeType: 'image/svg+xml',
      dataURL: createPenCursorSvgDataUrl(),
      created: 1_700_000_000_000,
    };
    files[grabFileId] = {
      id: grabFileId,
      mimeType: 'image/svg+xml',
      dataURL: createGrabHandSvgDataUrl(),
      created: 1_700_000_000_000,
    };

    const penId = 'overlay_cursor_pen';
    const grabId = 'overlay_cursor_grab';

    elements.push({
      ...makeExcalidrawBase(penId, elementIndex++),
      type: 'image',
      x: 0,
      y: 0,
      width: 48,
      height: 48,
      fileId: penFileId,
      status: 'saved',
      scale: [1, 1],
      crop: null,
    });

    elements.push({
      ...makeExcalidrawBase(grabId, elementIndex++),
      type: 'image',
      x: 0,
      y: 0,
      width: 48,
      height: 48,
      fileId: grabFileId,
      status: 'saved',
      scale: [1, 1],
      crop: null,
    });

    if (penPoints.length > 0) {
      tracks.push(
        makeTrack(
          'trk_pen_tx',
          penId,
          'translateX',
          [
            { time: 0, value: penPoints[0].x, easing: 'linear' },
            ...penPoints.map((p) => ({ time: p.time, value: p.x, easing: p.easing })),
          ],
          totalDurationMs,
        ),
        makeTrack(
          'trk_pen_ty',
          penId,
          'translateY',
          [
            { time: 0, value: penPoints[0].y, easing: 'linear' },
            ...penPoints.map((p) => ({ time: p.time, value: p.y, easing: p.easing })),
          ],
          totalDurationMs,
        ),
        makeTrack(
          'trk_pen_opacity',
          penId,
          'opacity',
          [
            { time: 0, value: 0, easing: 'linear' },
            ...penPoints.map((p) => ({ time: p.time, value: p.opacity, easing: p.easing })),
          ],
          totalDurationMs,
        ),
      );
    }

    if (grabPoints.length > 0) {
      tracks.push(
        makeTrack(
          'trk_grab_tx',
          grabId,
          'translateX',
          [
            { time: 0, value: grabPoints[0].x, easing: 'linear' },
            ...grabPoints.map((p) => ({ time: p.time, value: p.x, easing: p.easing })),
          ],
          totalDurationMs,
        ),
        makeTrack(
          'trk_grab_ty',
          grabId,
          'translateY',
          [
            { time: 0, value: grabPoints[0].y, easing: 'linear' },
            ...grabPoints.map((p) => ({ time: p.time, value: p.y, easing: p.easing })),
          ],
          totalDurationMs,
        ),
        makeTrack(
          'trk_grab_opacity',
          grabId,
          'opacity',
          [
            { time: 0, value: 0, easing: 'linear' },
            ...grabPoints.map((p) => ({ time: p.time, value: p.opacity, easing: p.easing })),
          ],
          totalDurationMs,
        ),
      );
    }
  }

  // Embed voiceover.mp3 natively in Excalimate V2 project document when within size limit
  let audioAttachment: AudioAttachment | undefined;
  const voiceoverPath = path.join(outputDir, 'voiceover.mp3');
  if (existsSync(voiceoverPath)) {
    const audioBuf = readFileSync(voiceoverPath);
    if (audioBuf.byteLength > 0 && audioBuf.byteLength <= PROJECT_LIMITS.maxAudioBytes) {
      audioAttachment = {
        fileName: 'voiceover.mp3',
        mimeType: 'audio/mpeg',
        sizeBytes: audioBuf.byteLength,
        durationMs: totalDurationMs,
        dataUrl: `data:audio/mpeg;base64,${audioBuf.toString('base64')}`,
      };
    }
  }

  const nowIso = new Date().toISOString();
  const rawProject = {
    version: PROJECT_VERSION,
    metadata: {
      id: `proj_${hashStringToInt(storyboard.topic)}`,
      name: storyboard.title,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    scene: {
      elements,
      appState: {
        viewBackgroundColor:
          storyboard.canvasBackground || storyboard.brandTheme?.backgroundColor || '#ffffff',
        gridSize: null,
      },
      files,
    },
    timeline: {
      id: 'main_timeline',
      name: storyboard.title,
      duration: totalDurationMs,
      fps: options.fps,
      tracks,
    },
    playback: {
      clipStart: 0,
      clipEnd: totalDurationMs,
      cameraFrame: {
        aspectRatio: formatSpec.excalimateAspectRatio,
        width: baseCamWidth,
        x: baseCameraX,
        y: baseCameraY,
      },
    },
    ...(audioAttachment ? { audio: audioAttachment } : {}),
    preferredWorkspace: 'studio' as const,
  };

  const validatedProject = parseProjectDocument(rawProject);

  const projectPath = path.join(outputDir, 'project.excalimate.json');
  writeFileSync(projectPath, JSON.stringify(validatedProject, null, 2), 'utf8');

  console.log(
    `[Module 3] Compiled dynamic illustrated Excalimate V2 project (${elements.length} elements, ${tracks.length} tracks, ${camTx.length} camera cues, ${(totalDurationMs / 1000).toFixed(2)}s) -> ${projectPath}`,
  );

  return validatedProject;
}
