import type { AnimEffect, ElementSkeleton } from './types.js';

export const ILLUSTRATION_TYPES = [
  // Cooking & Physical Craft
  'bowl',
  'dumpling',
  'steamer',
  'rolling_pin',
  'plate',
  'ingredients',
  'flame',
  'clock',
  // SEO, Web & Marketing
  'search_bar',
  'webpage',
  'map_pin',
  'megaphone',
  'magnet',
  'mobile_phone',
  'link_chain',
  'target_bullseye',
  // Finance, Business & Strategy
  'flywheel',
  'money_stack',
  'growth_stairs',
  'handshake',
  'vault',
  'compass',
  // Tech & Systems
  'envelope',
  'server',
  'shield',
  'brain_ai',
  'magnifying_glass',
  'gear',
  'database',
  'cloud',
  'lock',
  'branch_tree',
  // Science, Health & Storytelling
  'atom',
  'flask',
  'globe',
  'heart_pulse',
  'tree_growth',
  'person',
  'lightbulb',
  'gauge',
  'chart',
  'checklist',
  'cycle',
  'book',
  'rocket',
  'trophy',
] as const;

export type IllustrationType = (typeof ILLUSTRATION_TYPES)[number];

interface DrawCtx {
  idPrefix: string;
  x: number;
  y: number;
  w: number;
  h: number;
  stroke: string;
  fill: string;
  cueStage: number;
}

function elBase(
  ctx: DrawCtx,
  suffix: string,
  type: ElementSkeleton['type'],
  overrides: Partial<ElementSkeleton>,
): ElementSkeleton {
  return {
    id: `${ctx.idPrefix}_${suffix}`,
    type,
    x: ctx.x,
    y: ctx.y,
    width: ctx.w,
    height: ctx.h,
    angle: 0,
    strokeColor: ctx.stroke,
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    fontFamily: 1,
    role: 'illustration',
    cueStage: ctx.cueStage,
    animEffect: 'draw' as AnimEffect,
    ...overrides,
  };
}

function linePts(
  ctx: DrawCtx,
  suffix: string,
  absPts: Array<[number, number]>,
  overrides?: Partial<ElementSkeleton>,
): ElementSkeleton {
  const [x0, y0] = absPts[0];
  const rel: Array<[number, number]> = absPts.map(([px, py]) => [
    Math.round(px - x0),
    Math.round(py - y0),
  ]);
  const xs = rel.map((p) => p[0]);
  const ys = rel.map((p) => p[1]);
  return elBase(ctx, suffix, 'line', {
    x: Math.round(x0),
    y: Math.round(y0),
    width: Math.max(2, Math.max(...xs) - Math.min(...xs)),
    height: Math.max(2, Math.max(...ys) - Math.min(...ys)),
    points: rel,
    ...overrides,
  });
}

function textLabel(
  ctx: DrawCtx,
  suffix: string,
  cx: number,
  y: number,
  text: string,
  fontSize: number,
  color: string,
  cueStage = ctx.cueStage,
): ElementSkeleton {
  const lines = text.split('\n');
  const maxLen = Math.max(1, ...lines.map((l) => l.length));
  const tw = Math.ceil(maxLen * fontSize * 0.61 + 14);
  const th = Math.ceil(lines.length * fontSize * 1.25);
  return elBase(ctx, suffix, 'text', {
    x: Math.round(cx - tw / 2),
    y: Math.round(y),
    width: tw,
    height: th,
    strokeColor: color,
    backgroundColor: 'transparent',
    fontSize,
    text,
    textAlign: 'center',
    role: 'subtext',
    cueStage,
    animEffect: 'fade',
  });
}

export function sanitizeIllustrationType(name?: string): IllustrationType {
  if (name && (ILLUSTRATION_TYPES as readonly string[]).includes(name)) {
    return name as IllustrationType;
  }
  return 'lightbulb';
}

/**
 * Draws a crisp, multi-stroke hand-drawn Excalidraw illustration strictly inside (x, y, w, h).
 */
export function buildIllustration(
  kind: IllustrationType,
  opts: DrawCtx,
): ElementSkeleton[] {
  const { x, y, w, h, stroke, fill } = opts;
  const px = (fx: number) => Math.round(x + w * fx);
  const py = (fy: number) => Math.round(y + h * fy);

  switch (kind) {
    // ── Cooking & Physical Craft ─────────────────────────────────
    case 'bowl':
      return [
        elBase(opts, 'spoon_handle', 'rectangle', {
          x: px(0.66),
          y: py(0.06),
          width: Math.round(w * 0.1),
          height: Math.round(h * 0.45),
          angle: 0.42,
          strokeColor: '#f08c00',
          backgroundColor: '#fff9db',
        }),
        elBase(opts, 'rim', 'ellipse', {
          x: px(0.08),
          y: py(0.32),
          width: Math.round(w * 0.84),
          height: Math.round(h * 0.24),
          backgroundColor: fill,
        }),
        linePts(
          opts,
          'body',
          [
            [px(0.08), py(0.44)],
            [px(0.16), py(0.76)],
            [px(0.35), py(0.92)],
            [px(0.65), py(0.92)],
            [px(0.84), py(0.76)],
            [px(0.92), py(0.44)],
          ],
          { strokeWidth: 2.4, backgroundColor: fill },
        ),
        linePts(opts, 'base', [[px(0.34), py(0.93)], [px(0.66), py(0.93)]], { strokeWidth: 2.5 }),
        linePts(
          opts,
          'contents',
          [[px(0.24), py(0.44)], [px(0.42), py(0.38)], [px(0.58), py(0.46)], [px(0.74), py(0.4)]],
          { strokeColor: '#1e1e1e', strokeStyle: 'dashed', strokeWidth: 1.6 },
        ),
      ];

    case 'dumpling':
      return [
        elBase(opts, 'body', 'ellipse', {
          x: px(0.08),
          y: py(0.26),
          width: Math.round(w * 0.84),
          height: Math.round(h * 0.62),
          backgroundColor: '#fff9db',
          strokeWidth: 2.5,
        }),
        linePts(
          opts,
          'crest',
          [
            [px(0.12), py(0.52)],
            [px(0.28), py(0.18)],
            [px(0.5), py(0.12)],
            [px(0.72), py(0.18)],
            [px(0.88), py(0.52)],
          ],
          { strokeWidth: 2.4 },
        ),
        linePts(opts, 'pleat1', [[px(0.3), py(0.22)], [px(0.36), py(0.52)]], { strokeWidth: 1.8 }),
        linePts(opts, 'pleat2', [[px(0.41), py(0.16)], [px(0.44), py(0.5)]], { strokeWidth: 1.8 }),
        linePts(opts, 'pleat3', [[px(0.5), py(0.14)], [px(0.5), py(0.52)]], { strokeWidth: 1.8 }),
        linePts(opts, 'pleat4', [[px(0.59), py(0.16)], [px(0.56), py(0.5)]], { strokeWidth: 1.8 }),
        linePts(opts, 'pleat5', [[px(0.7), py(0.22)], [px(0.64), py(0.52)]], { strokeWidth: 1.8 }),
      ];

    case 'steamer':
      return [
        linePts(opts, 'steam1', [[px(0.3), py(0.3)], [px(0.25), py(0.2)], [px(0.33), py(0.12)], [px(0.28), py(0.03)]], { strokeColor: '#1971c2', strokeWidth: 2.2 }),
        linePts(opts, 'steam2', [[px(0.5), py(0.28)], [px(0.45), py(0.18)], [px(0.54), py(0.1)], [px(0.49), py(0.02)]], { strokeColor: '#1971c2', strokeWidth: 2.2 }),
        linePts(opts, 'steam3', [[px(0.7), py(0.3)], [px(0.66), py(0.2)], [px(0.74), py(0.12)], [px(0.69), py(0.04)]], { strokeColor: '#1971c2', strokeWidth: 2.2 }),
        elBase(opts, 'lid', 'ellipse', { x: px(0.14), y: py(0.34), width: Math.round(w * 0.72), height: Math.round(h * 0.2), backgroundColor: '#ffe8cc', strokeColor: '#f08c00' }),
        elBase(opts, 'tier1', 'rectangle', { x: px(0.12), y: py(0.46), width: Math.round(w * 0.76), height: Math.round(h * 0.22), backgroundColor: '#fff9db', strokeColor: '#f08c00' }),
        elBase(opts, 'tier2', 'rectangle', { x: px(0.12), y: py(0.7), width: Math.round(w * 0.76), height: Math.round(h * 0.22), backgroundColor: fill }),
        linePts(opts, 'weave', [[px(0.14), py(0.57)], [px(0.86), py(0.57)]], { strokeColor: '#f08c00', strokeStyle: 'dashed', strokeWidth: 1.6 }),
      ];

    case 'rolling_pin':
      return [
        elBase(opts, 'wrapper', 'ellipse', { x: px(0.12), y: py(0.34), width: Math.round(w * 0.76), height: Math.round(h * 0.56), backgroundColor: '#fff9db', strokeColor: '#f08c00' }),
        elBase(opts, 'center', 'ellipse', { x: px(0.32), y: py(0.48), width: Math.round(w * 0.36), height: Math.round(h * 0.28), strokeColor: '#f08c00', strokeStyle: 'dashed', strokeWidth: 1.6 }),
        elBase(opts, 'pin', 'rectangle', { x: px(0.22), y: py(0.16), width: Math.round(w * 0.56), height: Math.round(h * 0.18), angle: -0.22, backgroundColor: '#ffe8cc', strokeColor: '#1e1e1e', strokeWidth: 2.2 }),
        elBase(opts, 'handle_l', 'rectangle', { x: px(0.08), y: py(0.24), width: Math.round(w * 0.15), height: Math.round(h * 0.1), angle: -0.22, backgroundColor: '#ffe8cc', strokeColor: '#1e1e1e' }),
        elBase(opts, 'handle_r', 'rectangle', { x: px(0.77), y: py(0.1), width: Math.round(w * 0.15), height: Math.round(h * 0.1), angle: -0.22, backgroundColor: '#ffe8cc', strokeColor: '#1e1e1e' }),
      ];

    case 'plate':
      return [
        elBase(opts, 'plate_outer', 'ellipse', { x: px(0.04), y: py(0.42), width: Math.round(w * 0.74), height: Math.round(h * 0.5), backgroundColor: '#f8f9fa' }),
        elBase(opts, 'item1', 'ellipse', { x: px(0.14), y: py(0.32), width: Math.round(w * 0.26), height: Math.round(h * 0.28), backgroundColor: '#fff9db', strokeColor: '#f08c00' }),
        elBase(opts, 'item2', 'ellipse', { x: px(0.42), y: py(0.36), width: Math.round(w * 0.26), height: Math.round(h * 0.28), backgroundColor: '#fff9db', strokeColor: '#f08c00' }),
        elBase(opts, 'dip', 'ellipse', { x: px(0.68), y: py(0.24), width: Math.round(w * 0.28), height: Math.round(h * 0.28), backgroundColor: '#ffe3e3', strokeColor: '#e03131', strokeWidth: 2.2 }),
        linePts(opts, 'wisp', [[px(0.35), py(0.24)], [px(0.31), py(0.14)], [px(0.39), py(0.06)]], { strokeColor: '#1971c2', strokeWidth: 1.8 }),
      ];

    case 'ingredients':
      return [
        elBase(opts, 'base_dish', 'ellipse', { x: px(0.08), y: py(0.56), width: Math.round(w * 0.84), height: Math.round(h * 0.36), backgroundColor: fill }),
        elBase(opts, 'spice1', 'diamond', { x: px(0.16), y: py(0.18), width: Math.round(w * 0.26), height: Math.round(h * 0.32), backgroundColor: '#ffe3e3', strokeColor: '#e03131' }),
        elBase(opts, 'herb', 'ellipse', { x: px(0.42), y: py(0.12), width: Math.round(w * 0.24), height: Math.round(h * 0.36), angle: 0.3, backgroundColor: '#d3f9d8', strokeColor: '#2f9e44' }),
        elBase(opts, 'drop', 'ellipse', { x: px(0.68), y: py(0.22), width: Math.round(w * 0.2), height: Math.round(h * 0.28), backgroundColor: '#d0ebff', strokeColor: '#1971c2' }),
      ];

    case 'flame':
      return [
        elBase(opts, 'outer', 'diamond', { x: px(0.16), y: py(0.08), width: Math.round(w * 0.68), height: Math.round(h * 0.82), strokeColor: '#e03131', backgroundColor: '#ffe3e3', strokeWidth: 2.4 }),
        elBase(opts, 'inner', 'ellipse', { x: px(0.32), y: py(0.34), width: Math.round(w * 0.36), height: Math.round(h * 0.44), strokeColor: '#f08c00', backgroundColor: '#fff9db' }),
        linePts(opts, 'heat1', [[px(0.1), py(0.26)], [px(0.04), py(0.12)]], { strokeColor: '#f08c00' }),
        linePts(opts, 'heat2', [[px(0.9), py(0.26)], [px(0.96), py(0.12)]], { strokeColor: '#f08c00' }),
      ];

    case 'clock':
      return [
        elBase(opts, 'face', 'ellipse', { x: px(0.12), y: py(0.1), width: Math.round(w * 0.76), height: Math.round(h * 0.8), backgroundColor: fill, strokeWidth: 2.4 }),
        linePts(opts, 'hands', [[px(0.5), py(0.24)], [px(0.5), py(0.5)], [px(0.7), py(0.56)]], { strokeWidth: 2.6 }),
        elBase(opts, 'hub', 'ellipse', { x: px(0.45), y: py(0.45), width: Math.round(w * 0.1), height: Math.round(h * 0.1), backgroundColor: stroke }),
      ];

    // ── SEO, Web & Marketing ─────────────────────────────────────
    case 'search_bar':
      return [
        // Rounded search input pill
        elBase(opts, 'bar', 'rectangle', { x: px(0.04), y: py(0.12), width: Math.round(w * 0.92), height: Math.round(h * 0.28), backgroundColor: '#ffffff', strokeColor: '#1971c2', strokeWidth: 2.4 }),
        elBase(opts, 'lens', 'ellipse', { x: px(0.1), y: py(0.18), width: Math.round(w * 0.12), height: Math.round(h * 0.14), strokeColor: '#1971c2' }),
        linePts(opts, 'lens_h', [[px(0.2), py(0.3)], [px(0.25), py(0.35)]], { strokeColor: '#1971c2', strokeWidth: 2.4 }),
        linePts(opts, 'query', [[px(0.32), py(0.26)], [px(0.78), py(0.26)]], { strokeColor: '#1e1e1e', strokeWidth: 2 }),
        // Top #1 search result card highlighted below
        elBase(opts, 'res1', 'rectangle', { x: px(0.08), y: py(0.48), width: Math.round(w * 0.84), height: Math.round(h * 0.24), backgroundColor: '#d3f9d8', strokeColor: '#2f9e44', strokeWidth: 2.2 }),
        textLabel(opts, 'rank1', px(0.5), py(0.54), '#1 Organic Result', 14, '#2f9e44'),
        // Lower muted result bars
        linePts(opts, 'res2', [[px(0.12), py(0.82)], [px(0.72), py(0.82)]], { strokeStyle: 'dashed', strokeWidth: 1.8 }),
        linePts(opts, 'res3', [[px(0.12), py(0.92)], [px(0.58), py(0.92)]], { strokeStyle: 'dashed', strokeWidth: 1.8 }),
      ];

    case 'webpage':
      return [
        elBase(opts, 'win', 'rectangle', { x: px(0.06), y: py(0.08), width: Math.round(w * 0.88), height: Math.round(h * 0.84), backgroundColor: '#ffffff', strokeWidth: 2.4 }),
        linePts(opts, 'topbar', [[px(0.06), py(0.24)], [px(0.94), py(0.24)]], { strokeWidth: 1.8 }),
        elBase(opts, 'dot1', 'ellipse', { x: px(0.12), y: py(0.13), width: 10, height: 10, strokeColor: '#e03131', backgroundColor: '#ffe3e3' }),
        elBase(opts, 'dot2', 'ellipse', { x: px(0.21), y: py(0.13), width: 10, height: 10, strokeColor: '#f08c00', backgroundColor: '#fff9db' }),
        elBase(opts, 'dot3', 'ellipse', { x: px(0.3), y: py(0.13), width: 10, height: 10, strokeColor: '#2f9e44', backgroundColor: '#d3f9d8' }),
        elBase(opts, 'hero', 'rectangle', { x: px(0.14), y: py(0.32), width: Math.round(w * 0.72), height: Math.round(h * 0.26), backgroundColor: fill, strokeColor: stroke }),
        linePts(opts, 'p1', [[px(0.14), py(0.68)], [px(0.82), py(0.68)]], { strokeWidth: 1.8 }),
        linePts(opts, 'p2', [[px(0.14), py(0.8)], [px(0.66), py(0.8)]], { strokeWidth: 1.8 }),
      ];

    case 'map_pin':
      return [
        // Location ripple rings
        elBase(opts, 'ring', 'ellipse', { x: px(0.14), y: py(0.66), width: Math.round(w * 0.72), height: Math.round(h * 0.26), backgroundColor: fill, strokeStyle: 'dashed' }),
        // Map pin teardrop
        linePts(
          opts,
          'pin_body',
          [
            [px(0.5), py(0.78)],
            [px(0.24), py(0.42)],
            [px(0.28), py(0.18)],
            [px(0.5), py(0.08)],
            [px(0.72), py(0.18)],
            [px(0.76), py(0.42)],
            [px(0.5), py(0.78)],
          ],
          { strokeColor: '#e03131', backgroundColor: '#ffe3e3', strokeWidth: 2.5 },
        ),
        elBase(opts, 'hole', 'ellipse', { x: px(0.39), y: py(0.24), width: Math.round(w * 0.22), height: Math.round(h * 0.2), backgroundColor: '#ffffff', strokeColor: '#e03131' }),
      ];

    case 'megaphone':
      return [
        linePts(
          opts,
          'cone',
          [
            [px(0.16), py(0.44)],
            [px(0.68), py(0.16)],
            [px(0.68), py(0.78)],
            [px(0.16), py(0.56)],
            [px(0.16), py(0.44)],
          ],
          { backgroundColor: fill, strokeWidth: 2.4 },
        ),
        elBase(opts, 'handle', 'rectangle', { x: px(0.22), y: py(0.56), width: Math.round(w * 0.12), height: Math.round(h * 0.3), angle: 0.25, backgroundColor: '#ffe8cc', strokeColor: '#1e1e1e' }),
        linePts(opts, 'wave1', [[px(0.76), py(0.36)], [px(0.86), py(0.28)]], { strokeColor: '#f08c00', strokeWidth: 2.4 }),
        linePts(opts, 'wave2', [[px(0.78), py(0.48)], [px(0.92), py(0.48)]], { strokeColor: '#f08c00', strokeWidth: 2.4 }),
        linePts(opts, 'wave3', [[px(0.76), py(0.6)], [px(0.86), py(0.68)]], { strokeColor: '#f08c00', strokeWidth: 2.4 }),
      ];

    case 'magnet':
      return [
        linePts(
          opts,
          'u_shape',
          [
            [px(0.2), py(0.16)],
            [px(0.2), py(0.68)],
            [px(0.34), py(0.86)],
            [px(0.66), py(0.86)],
            [px(0.8), py(0.68)],
            [px(0.8), py(0.16)],
          ],
          { strokeColor: '#e03131', strokeWidth: 3.4 },
        ),
        elBase(opts, 'tip_l', 'rectangle', { x: px(0.12), y: py(0.12), width: Math.round(w * 0.16), height: Math.round(h * 0.18), backgroundColor: '#f8f9fa', strokeColor: '#1e1e1e' }),
        elBase(opts, 'tip_r', 'rectangle', { x: px(0.72), y: py(0.12), width: Math.round(w * 0.16), height: Math.round(h * 0.18), backgroundColor: '#f8f9fa', strokeColor: '#1e1e1e' }),
        linePts(opts, 'spark1', [[px(0.38), py(0.08)], [px(0.5), py(0.22)], [px(0.62), py(0.08)]], { strokeColor: '#f08c00', strokeWidth: 2 }),
      ];

    case 'mobile_phone':
      return [
        elBase(opts, 'body', 'rectangle', { x: px(0.24), y: py(0.06), width: Math.round(w * 0.52), height: Math.round(h * 0.88), backgroundColor: '#ffffff', strokeWidth: 2.5 }),
        elBase(opts, 'screen', 'rectangle', { x: px(0.3), y: py(0.16), width: Math.round(w * 0.4), height: Math.round(h * 0.62), backgroundColor: fill, strokeColor: stroke }),
        elBase(opts, 'home', 'ellipse', { x: px(0.45), y: py(0.82), width: Math.round(w * 0.1), height: Math.round(h * 0.08), strokeColor: '#1e1e1e' }),
        linePts(opts, 'bolt', [[px(0.52), py(0.28)], [px(0.42), py(0.46)], [px(0.54), py(0.46)], [px(0.46), py(0.66)]], { strokeColor: '#2f9e44', strokeWidth: 2.6 }),
      ];

    case 'link_chain':
      return [
        elBase(opts, 'link1', 'rectangle', { x: px(0.08), y: py(0.34), width: Math.round(w * 0.48), height: Math.round(h * 0.34), angle: -0.2, backgroundColor: '#e7f5ff', strokeColor: '#1971c2', strokeWidth: 2.8 }),
        elBase(opts, 'link2', 'rectangle', { x: px(0.44), y: py(0.34), width: Math.round(w * 0.48), height: Math.round(h * 0.34), angle: -0.2, backgroundColor: '#ebfbee', strokeColor: '#2f9e44', strokeWidth: 2.8 }),
      ];

    case 'target_bullseye':
      return [
        elBase(opts, 'outer', 'ellipse', { x: px(0.1), y: py(0.1), width: Math.round(w * 0.76), height: Math.round(h * 0.8), backgroundColor: '#fff5f5', strokeColor: '#e03131', strokeWidth: 2.4 }),
        elBase(opts, 'mid', 'ellipse', { x: px(0.24), y: py(0.24), width: Math.round(w * 0.48), height: Math.round(h * 0.52), backgroundColor: '#ffffff', strokeColor: '#e03131', strokeWidth: 2 }),
        elBase(opts, 'core', 'ellipse', { x: px(0.38), y: py(0.38), width: Math.round(w * 0.2), height: Math.round(h * 0.24), backgroundColor: '#ffe3e3', strokeColor: '#e03131', strokeWidth: 2 }),
        elBase(opts, 'dart', 'arrow', { x: px(0.86), y: py(0.14), width: Math.round(w * 0.38), height: Math.round(h * 0.36), points: [[0, 0], [-Math.round(w * 0.36), Math.round(h * 0.34)]], strokeColor: '#1e1e1e', strokeWidth: 2.8 }),
      ];

    // ── Finance, Business & Strategy ─────────────────────────────
    case 'flywheel':
      return [
        elBase(opts, 'outer', 'ellipse', { x: px(0.1), y: py(0.08), width: Math.round(w * 0.8), height: Math.round(h * 0.84), backgroundColor: fill, strokeWidth: 3 }),
        elBase(opts, 'inner', 'ellipse', { x: px(0.32), y: py(0.3), width: Math.round(w * 0.36), height: Math.round(h * 0.4), backgroundColor: '#ffffff', strokeWidth: 2.2 }),
        linePts(opts, 's1', [[px(0.5), py(0.08)], [px(0.5), py(0.3)]], { strokeWidth: 2.2 }),
        linePts(opts, 's2', [[px(0.5), py(0.7)], [px(0.5), py(0.92)]], { strokeWidth: 2.2 }),
        linePts(opts, 's3', [[px(0.1), py(0.5)], [px(0.32), py(0.5)]], { strokeWidth: 2.2 }),
        linePts(opts, 's4', [[px(0.68), py(0.5)], [px(0.9), py(0.5)]], { strokeWidth: 2.2 }),
        elBase(opts, 'spin_arr', 'arrow', { x: px(0.74), y: py(0.14), width: Math.round(w * 0.2), height: Math.round(h * 0.24), points: [[0, 0], [Math.round(w * 0.16), Math.round(h * 0.12)], [Math.round(w * 0.18), Math.round(h * 0.26)]], strokeColor: '#2f9e44', strokeWidth: 2.6 }),
      ];

    case 'money_stack':
      return [
        elBase(opts, 'b1', 'rectangle', { x: px(0.08), y: py(0.6), width: Math.round(w * 0.56), height: Math.round(h * 0.28), backgroundColor: '#d3f9d8', strokeColor: '#2f9e44', strokeWidth: 2.2 }),
        elBase(opts, 'b2', 'rectangle', { x: px(0.14), y: py(0.38), width: Math.round(w * 0.56), height: Math.round(h * 0.28), backgroundColor: '#ebfbee', strokeColor: '#2f9e44', strokeWidth: 2.2 }),
        textLabel(opts, 'dollar', px(0.42), py(0.43), '$', 22, '#2f9e44'),
        // Coin stack on right
        elBase(opts, 'c1', 'ellipse', { x: px(0.62), y: py(0.66), width: Math.round(w * 0.3), height: Math.round(h * 0.18), backgroundColor: '#fff9db', strokeColor: '#f08c00' }),
        elBase(opts, 'c2', 'ellipse', { x: px(0.62), y: py(0.5), width: Math.round(w * 0.3), height: Math.round(h * 0.18), backgroundColor: '#fff9db', strokeColor: '#f08c00' }),
        elBase(opts, 'c3', 'ellipse', { x: px(0.62), y: py(0.34), width: Math.round(w * 0.3), height: Math.round(h * 0.18), backgroundColor: '#ffe8cc', strokeColor: '#f08c00' }),
      ];

    case 'growth_stairs':
      return [
        elBase(opts, 's1', 'rectangle', { x: px(0.08), y: py(0.66), width: Math.round(w * 0.22), height: Math.round(h * 0.24), backgroundColor: '#e7f5ff', strokeColor: '#1971c2' }),
        elBase(opts, 's2', 'rectangle', { x: px(0.36), y: py(0.48), width: Math.round(w * 0.22), height: Math.round(h * 0.42), backgroundColor: '#d0ebff', strokeColor: '#1971c2' }),
        elBase(opts, 's3', 'rectangle', { x: px(0.64), y: py(0.24), width: Math.round(w * 0.24), height: Math.round(h * 0.66), backgroundColor: '#d3f9d8', strokeColor: '#2f9e44', strokeWidth: 2.4 }),
        elBase(opts, 'trend', 'arrow', { x: px(0.14), y: py(0.54), width: Math.round(w * 0.68), height: Math.round(h * 0.44), points: [[0, 0], [Math.round(w * 0.34), -Math.round(h * 0.14)], [Math.round(w * 0.64), -Math.round(h * 0.42)]], strokeColor: '#2f9e44', strokeWidth: 2.8 }),
      ];

    case 'handshake':
      return [
        elBase(opts, 'left_p', 'ellipse', { x: px(0.06), y: py(0.22), width: Math.round(w * 0.34), height: Math.round(h * 0.42), backgroundColor: '#e7f5ff', strokeColor: '#1971c2' }),
        elBase(opts, 'right_p', 'ellipse', { x: px(0.6), y: py(0.22), width: Math.round(w * 0.34), height: Math.round(h * 0.42), backgroundColor: '#ebfbee', strokeColor: '#2f9e44' }),
        elBase(opts, 'bridge_top', 'arrow', { x: px(0.38), y: py(0.32), width: Math.round(w * 0.24), height: 18, points: [[0, 0], [Math.round(w * 0.12), -14], [Math.round(w * 0.24), 0]], strokeColor: '#1971c2', strokeWidth: 2.2 }),
        elBase(opts, 'bridge_bot', 'arrow', { x: px(0.62), y: py(0.54), width: Math.round(w * 0.24), height: 18, points: [[0, 0], [-Math.round(w * 0.12), 14], [-Math.round(w * 0.24), 0]], strokeColor: '#2f9e44', strokeWidth: 2.2 }),
        textLabel(opts, 'plus', px(0.5), py(0.72), 'Win ↔ Win', 15, stroke),
      ];

    case 'vault':
      return [
        elBase(opts, 'box', 'rectangle', { x: px(0.1), y: py(0.1), width: Math.round(w * 0.8), height: Math.round(h * 0.8), backgroundColor: fill, strokeWidth: 2.8 }),
        elBase(opts, 'wheel', 'ellipse', { x: px(0.3), y: py(0.28), width: Math.round(w * 0.4), height: Math.round(h * 0.44), backgroundColor: '#ffffff', strokeColor: stroke, strokeWidth: 2.4 }),
        linePts(opts, 'h1', [[px(0.5), py(0.28)], [px(0.5), py(0.72)]], { strokeWidth: 2 }),
        linePts(opts, 'h2', [[px(0.3), py(0.5)], [px(0.7), py(0.5)]], { strokeWidth: 2 }),
        elBase(opts, 'hinge1', 'rectangle', { x: px(0.06), y: py(0.24), width: 12, height: 22, backgroundColor: '#1e1e1e' }),
        elBase(opts, 'hinge2', 'rectangle', { x: px(0.06), y: py(0.6), width: 12, height: 22, backgroundColor: '#1e1e1e' }),
      ];

    case 'compass':
      return [
        elBase(opts, 'dial', 'ellipse', { x: px(0.12), y: py(0.1), width: Math.round(w * 0.76), height: Math.round(h * 0.8), backgroundColor: fill, strokeWidth: 2.4 }),
        elBase(opts, 'needle', 'diamond', { x: px(0.36), y: py(0.22), width: Math.round(w * 0.28), height: Math.round(h * 0.56), angle: 0.45, strokeColor: '#e03131', backgroundColor: '#ffe3e3' }),
        textLabel(opts, 'north', px(0.5), py(0.0), 'N', 14, '#1e1e1e'),
      ];

    // ── Tech & Systems ───────────────────────────────────────────
    case 'envelope':
      return [
        elBase(opts, 'body', 'rectangle', { x: px(0.06), y: py(0.18), width: Math.round(w * 0.88), height: Math.round(h * 0.66), backgroundColor: fill, strokeWidth: 2.4 }),
        linePts(opts, 'flap', [[px(0.08), py(0.2)], [px(0.5), py(0.56)], [px(0.92), py(0.2)]], { strokeWidth: 2.2 }),
        linePts(opts, 'fold_l', [[px(0.08), py(0.82)], [px(0.38), py(0.48)]], { strokeWidth: 1.6 }),
        linePts(opts, 'fold_r', [[px(0.92), py(0.82)], [px(0.62), py(0.48)]], { strokeWidth: 1.6 }),
      ];

    case 'server':
      return [
        elBase(opts, 'rack1', 'rectangle', { x: px(0.12), y: py(0.1), width: Math.round(w * 0.76), height: Math.round(h * 0.24), backgroundColor: fill }),
        elBase(opts, 'rack2', 'rectangle', { x: px(0.12), y: py(0.38), width: Math.round(w * 0.76), height: Math.round(h * 0.24), backgroundColor: fill }),
        elBase(opts, 'rack3', 'rectangle', { x: px(0.12), y: py(0.66), width: Math.round(w * 0.76), height: Math.round(h * 0.24), backgroundColor: fill }),
        elBase(opts, 'led1', 'ellipse', { x: px(0.2), y: py(0.18), width: 12, height: 12, strokeColor: '#2f9e44', backgroundColor: '#d3f9d8' }),
        elBase(opts, 'led2', 'ellipse', { x: px(0.2), y: py(0.46), width: 12, height: 12, strokeColor: '#1971c2', backgroundColor: '#d0ebff' }),
        elBase(opts, 'led3', 'ellipse', { x: px(0.2), y: py(0.74), width: 12, height: 12, strokeColor: '#f08c00', backgroundColor: '#fff9db' }),
      ];

    case 'shield':
      return [
        linePts(opts, 'outline', [[px(0.5), py(0.06)], [px(0.88), py(0.22)], [px(0.82), py(0.64)], [px(0.5), py(0.94)], [px(0.18), py(0.64)], [px(0.12), py(0.22)], [px(0.5), py(0.06)]], { backgroundColor: fill, strokeWidth: 2.5 }),
        linePts(opts, 'check', [[px(0.34), py(0.5)], [px(0.46), py(0.64)], [px(0.68), py(0.36)]], { strokeColor: '#2f9e44', strokeWidth: 3 }),
      ];

    case 'brain_ai':
      return [
        elBase(opts, 'n1', 'ellipse', { x: px(0.06), y: py(0.16), width: 26, height: 26, backgroundColor: '#d0ebff', strokeColor: '#1971c2' }),
        elBase(opts, 'n2', 'ellipse', { x: px(0.06), y: py(0.62), width: 26, height: 26, backgroundColor: '#d0ebff', strokeColor: '#1971c2' }),
        elBase(opts, 'h1', 'ellipse', { x: px(0.42), y: py(0.1), width: 28, height: 28, backgroundColor: '#f3f0ff', strokeColor: '#7048e8' }),
        elBase(opts, 'h2', 'ellipse', { x: px(0.42), y: py(0.44), width: 28, height: 28, backgroundColor: '#f3f0ff', strokeColor: '#7048e8' }),
        elBase(opts, 'h3', 'ellipse', { x: px(0.42), y: py(0.76), width: 28, height: 28, backgroundColor: '#f3f0ff', strokeColor: '#7048e8' }),
        elBase(opts, 'out', 'ellipse', { x: px(0.78), y: py(0.42), width: 32, height: 32, backgroundColor: '#d3f9d8', strokeColor: '#2f9e44' }),
        linePts(opts, 'e1', [[px(0.2), py(0.26)], [px(0.42), py(0.2)]], { strokeColor: '#7048e8', strokeWidth: 1.6 }),
        linePts(opts, 'e2', [[px(0.2), py(0.26)], [px(0.42), py(0.54)]], { strokeColor: '#7048e8', strokeWidth: 1.6 }),
        linePts(opts, 'e3', [[px(0.2), py(0.72)], [px(0.42), py(0.54)]], { strokeColor: '#7048e8', strokeWidth: 1.6 }),
        linePts(opts, 'e4', [[px(0.2), py(0.72)], [px(0.42), py(0.84)]], { strokeColor: '#7048e8', strokeWidth: 1.6 }),
        linePts(opts, 'e5', [[px(0.58), py(0.22)], [px(0.78), py(0.54)]], { strokeColor: '#2f9e44', strokeWidth: 1.8 }),
        linePts(opts, 'e6', [[px(0.58), py(0.54)], [px(0.78), py(0.54)]], { strokeColor: '#2f9e44', strokeWidth: 1.8 }),
        linePts(opts, 'e7', [[px(0.58), py(0.84)], [px(0.78), py(0.58)]], { strokeColor: '#2f9e44', strokeWidth: 1.8 }),
      ];

    case 'magnifying_glass':
      return [
        elBase(opts, 'lens', 'ellipse', { x: px(0.1), y: py(0.08), width: Math.round(w * 0.6), height: Math.round(h * 0.62), backgroundColor: '#e7f5ff', strokeWidth: 2.8 }),
        linePts(opts, 'glint', [[px(0.24), py(0.28)], [px(0.32), py(0.18)], [px(0.44), py(0.2)]], { strokeColor: '#1971c2', strokeWidth: 2 }),
        linePts(opts, 'handle', [[px(0.6), py(0.6)], [px(0.9), py(0.9)]], { strokeColor: '#1e1e1e', strokeWidth: 4 }),
      ];

    case 'gear':
      return [
        elBase(opts, 'outer', 'ellipse', { x: px(0.14), y: py(0.12), width: Math.round(w * 0.72), height: Math.round(h * 0.76), backgroundColor: fill, strokeStyle: 'dashed', strokeWidth: 3.2 }),
        elBase(opts, 'inner', 'ellipse', { x: px(0.34), y: py(0.32), width: Math.round(w * 0.32), height: Math.round(h * 0.36), backgroundColor: '#ffffff', strokeWidth: 2.2 }),
      ];

    case 'database':
      return [
        elBase(opts, 'body', 'rectangle', { x: px(0.14), y: py(0.22), width: Math.round(w * 0.72), height: Math.round(h * 0.64), backgroundColor: fill }),
        elBase(opts, 'top', 'ellipse', { x: px(0.14), y: py(0.1), width: Math.round(w * 0.72), height: Math.round(h * 0.24), backgroundColor: fill }),
        linePts(opts, 'mid', [[px(0.16), py(0.54)], [px(0.5), py(0.62)], [px(0.84), py(0.54)]], { strokeWidth: 1.8 }),
      ];

    case 'cloud':
      return [
        elBase(opts, 'c1', 'ellipse', { x: px(0.08), y: py(0.36), width: Math.round(w * 0.44), height: Math.round(h * 0.44), backgroundColor: '#e7f5ff', strokeColor: '#1971c2' }),
        elBase(opts, 'c2', 'ellipse', { x: px(0.28), y: py(0.14), width: Math.round(w * 0.48), height: Math.round(h * 0.56), backgroundColor: '#e7f5ff', strokeColor: '#1971c2' }),
        elBase(opts, 'c3', 'ellipse', { x: px(0.5), y: py(0.34), width: Math.round(w * 0.42), height: Math.round(h * 0.46), backgroundColor: '#e7f5ff', strokeColor: '#1971c2' }),
      ];

    case 'lock':
      return [
        linePts(opts, 'shackle', [[px(0.3), py(0.44)], [px(0.3), py(0.18)], [px(0.5), py(0.08)], [px(0.7), py(0.18)], [px(0.7), py(0.44)]], { strokeWidth: 3 }),
        elBase(opts, 'body', 'rectangle', { x: px(0.18), y: py(0.42), width: Math.round(w * 0.64), height: Math.round(h * 0.48), backgroundColor: fill, strokeWidth: 2.4 }),
        elBase(opts, 'keyhole', 'ellipse', { x: px(0.44), y: py(0.58), width: Math.round(w * 0.12), height: Math.round(h * 0.14), backgroundColor: stroke }),
      ];

    case 'branch_tree':
      return [
        linePts(opts, 'main', [[px(0.12), py(0.72)], [px(0.88), py(0.72)]], { strokeWidth: 2.6 }),
        linePts(opts, 'branch', [[px(0.34), py(0.72)], [px(0.52), py(0.28)], [px(0.82), py(0.28)]], { strokeColor: '#7048e8', strokeWidth: 2.4 }),
        elBase(opts, 'n1', 'ellipse', { x: px(0.16), y: py(0.62), width: 22, height: 22, backgroundColor: '#d0ebff', strokeColor: '#1971c2' }),
        elBase(opts, 'n2', 'ellipse', { x: px(0.5), y: py(0.18), width: 22, height: 22, backgroundColor: '#f3f0ff', strokeColor: '#7048e8' }),
        elBase(opts, 'n3', 'ellipse', { x: px(0.76), y: py(0.62), width: 22, height: 22, backgroundColor: '#d3f9d8', strokeColor: '#2f9e44' }),
      ];

    // ── Science, Health & Storytelling ───────────────────────────
    case 'atom':
      return [
        elBase(opts, 'o1', 'ellipse', { x: px(0.08), y: py(0.3), width: Math.round(w * 0.84), height: Math.round(h * 0.4), angle: 0.45, strokeColor: '#1971c2' }),
        elBase(opts, 'o2', 'ellipse', { x: px(0.08), y: py(0.3), width: Math.round(w * 0.84), height: Math.round(h * 0.4), angle: -0.45, strokeColor: '#7048e8' }),
        elBase(opts, 'nucleus', 'ellipse', { x: px(0.38), y: py(0.38), width: Math.round(w * 0.24), height: Math.round(h * 0.24), backgroundColor: '#ffe8cc', strokeColor: '#f08c00', strokeWidth: 2.4 }),
      ];

    case 'flask':
      return [
        linePts(opts, 'glass', [[px(0.38), py(0.1)], [px(0.38), py(0.36)], [px(0.14), py(0.88)], [px(0.86), py(0.88)], [px(0.62), py(0.36)], [px(0.62), py(0.1)]], { backgroundColor: fill, strokeWidth: 2.4 }),
        linePts(opts, 'lip', [[px(0.32), py(0.1)], [px(0.68), py(0.1)]], { strokeWidth: 2.8 }),
        elBase(opts, 'b1', 'ellipse', { x: px(0.42), y: py(0.62), width: 16, height: 16, backgroundColor: '#d3f9d8', strokeColor: '#2f9e44' }),
        elBase(opts, 'b2', 'ellipse', { x: px(0.54), y: py(0.46), width: 12, height: 12, backgroundColor: '#d0ebff', strokeColor: '#1971c2' }),
      ];

    case 'globe':
      return [
        elBase(opts, 'earth', 'ellipse', { x: px(0.1), y: py(0.08), width: Math.round(w * 0.8), height: Math.round(h * 0.84), backgroundColor: '#e7f5ff', strokeColor: '#1971c2', strokeWidth: 2.4 }),
        elBase(opts, 'meridian', 'ellipse', { x: px(0.3), y: py(0.08), width: Math.round(w * 0.4), height: Math.round(h * 0.84), strokeColor: '#1971c2', strokeWidth: 1.6 }),
        linePts(opts, 'eq', [[px(0.1), py(0.5)], [px(0.9), py(0.5)]], { strokeColor: '#1971c2', strokeWidth: 1.6 }),
      ];

    case 'heart_pulse':
      return [
        elBase(opts, 'frame', 'rectangle', { x: px(0.06), y: py(0.16), width: Math.round(w * 0.88), height: Math.round(h * 0.68), backgroundColor: '#fff5f5', strokeColor: '#e03131' }),
        linePts(opts, 'ecg', [[px(0.12), py(0.54)], [px(0.32), py(0.54)], [px(0.42), py(0.24)], [px(0.54), py(0.76)], [px(0.66), py(0.42)], [px(0.74), py(0.54)], [px(0.88), py(0.54)]], { strokeColor: '#e03131', strokeWidth: 2.8 }),
      ];

    case 'tree_growth':
      return [
        elBase(opts, 'canopy', 'ellipse', { x: px(0.18), y: py(0.08), width: Math.round(w * 0.64), height: Math.round(h * 0.54), backgroundColor: '#d3f9d8', strokeColor: '#2f9e44', strokeWidth: 2.4 }),
        linePts(opts, 'trunk', [[px(0.5), py(0.54)], [px(0.5), py(0.92)]], { strokeColor: '#f08c00', strokeWidth: 4 }),
        linePts(opts, 'roots', [[px(0.26), py(0.92)], [px(0.5), py(0.84)], [px(0.74), py(0.92)]], { strokeColor: '#f08c00', strokeWidth: 2 }),
      ];

    case 'person':
      return [
        elBase(opts, 'head', 'ellipse', { x: px(0.34), y: py(0.08), width: Math.round(w * 0.32), height: Math.round(h * 0.32), backgroundColor: fill }),
        linePts(opts, 'torso', [[px(0.5), py(0.4)], [px(0.5), py(0.72)]], { strokeWidth: 2.6 }),
        linePts(opts, 'arms', [[px(0.22), py(0.54)], [px(0.5), py(0.46)], [px(0.78), py(0.54)]], { strokeWidth: 2.4 }),
        linePts(opts, 'legs', [[px(0.28), py(0.94)], [px(0.5), py(0.72)], [px(0.72), py(0.94)]], { strokeWidth: 2.6 }),
      ];

    case 'lightbulb':
      return [
        elBase(opts, 'bulb', 'ellipse', { x: px(0.22), y: py(0.16), width: Math.round(w * 0.56), height: Math.round(h * 0.54), backgroundColor: '#fff9db', strokeColor: '#f08c00', strokeWidth: 2.4 }),
        elBase(opts, 'base', 'rectangle', { x: px(0.36), y: py(0.7), width: Math.round(w * 0.28), height: Math.round(h * 0.2), backgroundColor: '#f8f9fa' }),
        linePts(opts, 'ray1', [[px(0.5), py(0.02)], [px(0.5), py(0.1)]], { strokeColor: '#f08c00' }),
        linePts(opts, 'ray2', [[px(0.1), py(0.22)], [px(0.18), py(0.28)]], { strokeColor: '#f08c00' }),
        linePts(opts, 'ray3', [[px(0.9), py(0.22)], [px(0.82), py(0.28)]], { strokeColor: '#f08c00' }),
      ];

    case 'gauge':
      return [
        linePts(opts, 'arc', [[px(0.1), py(0.78)], [px(0.2), py(0.32)], [px(0.5), py(0.16)], [px(0.8), py(0.32)], [px(0.9), py(0.78)]], { strokeWidth: 3 }),
        linePts(opts, 'needle', [[px(0.5), py(0.76)], [px(0.72), py(0.34)]], { strokeColor: '#e03131', strokeWidth: 3 }),
        elBase(opts, 'pivot', 'ellipse', { x: px(0.43), y: py(0.68), width: Math.round(w * 0.14), height: Math.round(h * 0.16), backgroundColor: '#fff9db' }),
      ];

    case 'chart':
      return [
        linePts(opts, 'axes', [[px(0.12), py(0.12)], [px(0.12), py(0.86)], [px(0.9), py(0.86)]], { strokeWidth: 2.4 }),
        linePts(opts, 'curve', [[px(0.16), py(0.76)], [px(0.38), py(0.58)], [px(0.58), py(0.62)], [px(0.84), py(0.2)]], { strokeColor: '#2f9e44', strokeWidth: 3 }),
        elBase(opts, 'peak', 'ellipse', { x: px(0.78), y: py(0.14), width: 18, height: 18, strokeColor: '#2f9e44', backgroundColor: '#d3f9d8', animEffect: 'pop' }),
      ];

    case 'checklist':
      return [
        elBase(opts, 'board', 'rectangle', { x: px(0.14), y: py(0.1), width: Math.round(w * 0.72), height: Math.round(h * 0.82), backgroundColor: fill }),
        linePts(opts, 'l1', [[px(0.28), py(0.32)], [px(0.74), py(0.32)]], { strokeWidth: 2 }),
        linePts(opts, 'l2', [[px(0.28), py(0.54)], [px(0.74), py(0.54)]], { strokeWidth: 2 }),
        linePts(opts, 'l3', [[px(0.28), py(0.74)], [px(0.66), py(0.74)]], { strokeWidth: 2 }),
      ];

    case 'cycle':
      return [
        elBase(opts, 'ring', 'ellipse', { x: px(0.14), y: py(0.14), width: Math.round(w * 0.72), height: Math.round(h * 0.72), strokeStyle: 'dashed', strokeWidth: 2.8 }),
        elBase(opts, 'dot1', 'ellipse', { x: px(0.44), y: py(0.06), width: 20, height: 20, backgroundColor: '#d3f9d8', strokeColor: '#2f9e44' }),
        elBase(opts, 'dot2', 'ellipse', { x: px(0.44), y: py(0.76), width: 20, height: 20, backgroundColor: '#d0ebff', strokeColor: '#1971c2' }),
      ];

    case 'book':
      return [
        elBase(opts, 'left_page', 'rectangle', { x: px(0.08), y: py(0.16), width: Math.round(w * 0.42), height: Math.round(h * 0.7), backgroundColor: fill }),
        elBase(opts, 'right_page', 'rectangle', { x: px(0.5), y: py(0.16), width: Math.round(w * 0.42), height: Math.round(h * 0.7), backgroundColor: '#ffffff' }),
        linePts(opts, 't1', [[px(0.16), py(0.36)], [px(0.42), py(0.36)]], { strokeWidth: 1.6 }),
        linePts(opts, 't2', [[px(0.16), py(0.54)], [px(0.42), py(0.54)]], { strokeWidth: 1.6 }),
        linePts(opts, 't3', [[px(0.58), py(0.36)], [px(0.84), py(0.36)]], { strokeWidth: 1.6 }),
      ];

    case 'rocket':
      return [
        elBase(opts, 'body', 'ellipse', { x: px(0.28), y: py(0.08), width: Math.round(w * 0.44), height: Math.round(h * 0.66), backgroundColor: fill, strokeWidth: 2.4 }),
        elBase(opts, 'window', 'ellipse', { x: px(0.4), y: py(0.26), width: Math.round(w * 0.2), height: Math.round(h * 0.2), backgroundColor: '#d0ebff', strokeColor: '#1971c2' }),
        linePts(opts, 'fin_l', [[px(0.3), py(0.54)], [px(0.14), py(0.76)], [px(0.32), py(0.7)]], { strokeColor: '#e03131' }),
        linePts(opts, 'fin_r', [[px(0.7), py(0.54)], [px(0.86), py(0.76)], [px(0.68), py(0.7)]], { strokeColor: '#e03131' }),
        linePts(opts, 'fire', [[px(0.42), py(0.76)], [px(0.5), py(0.96)], [px(0.58), py(0.76)]], { strokeColor: '#f08c00', strokeWidth: 2.6 }),
      ];

    case 'trophy':
      return [
        elBase(opts, 'cup', 'ellipse', { x: px(0.2), y: py(0.1), width: Math.round(w * 0.6), height: Math.round(h * 0.5), backgroundColor: '#fff9db', strokeColor: '#f08c00', strokeWidth: 2.4 }),
        linePts(opts, 'stem', [[px(0.5), py(0.6)], [px(0.5), py(0.82)]], { strokeColor: '#f08c00', strokeWidth: 3 }),
        elBase(opts, 'base', 'rectangle', { x: px(0.28), y: py(0.8), width: Math.round(w * 0.44), height: Math.round(h * 0.14), backgroundColor: '#ffe8cc', strokeColor: '#f08c00' }),
      ];
  }
}

function fitShortText(text: string, maxCharsPerLine: number, maxLines = 2): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (lines.length >= maxLines) {
        current = '';
        break;
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines.join('\n');
}

/**
 * Structured hand-drawn whiteboard data diagrams (Bar Chart, Conversion Funnel,
 * Comparison T-Chart, Layered Pyramid) built from AI-supplied labels/values.
 */
export function buildDataDiagram(
  kind: 'bar-chart' | 'funnel-diagram' | 'comparison-table' | 'pyramid-layers',
  opts: {
    idPrefix: string;
    x: number;
    y: number;
    w: number;
    h: number;
    accent: string;
    items: Array<{ label: string; value?: number }>;
  },
): ElementSkeleton[] {
  const { idPrefix, x, y, w, h, accent, items } = opts;
  const ctx: DrawCtx = { idPrefix, x, y, w, h, stroke: accent, fill: '#f8f9fa', cueStage: 0 };
  const palette = ['#1971c2', '#f08c00', '#2f9e44', '#7048e8'];
  const fills = ['#e7f5ff', '#fff9db', '#d3f9d8', '#f3f0ff'];

  if (kind === 'bar-chart') {
    const bars = items.slice(0, 4);
    if (bars.length === 0) return [];
    const out: ElementSkeleton[] = [];
    const baseY = y + h - 46;
    const axisX = x + 32;
    const maxBarH = Math.max(64, h - 82);

    out.push(
      linePts(ctx, 'y_axis', [[axisX, y + 10], [axisX, baseY]], {
        strokeColor: '#1e1e1e',
        strokeWidth: 2.4,
        cueStage: 0,
      }),
      linePts(ctx, 'x_axis', [[axisX, baseY], [x + w - 16, baseY]], {
        strokeColor: '#1e1e1e',
        strokeWidth: 2.4,
        cueStage: 0,
      }),
    );

    const slotW = Math.floor((w - 64) / bars.length);
    const barW = Math.min(78, Math.max(44, slotW - 26));
    bars.forEach((item, idx) => {
      const val = typeof item.value === 'number' && Number.isFinite(item.value) ? item.value : (idx + 1) * 24 + 12;
      const pct = Math.max(0.24, Math.min(1, val / 100));
      const bh = Math.round(maxBarH * pct);
      const bx = axisX + 14 + idx * slotW + Math.round((slotW - barW) / 2);
      const by = baseY - bh - 4;
      const stage = Math.min(2, idx);
      const col = palette[idx % palette.length];
      const lbl = fitShortText(item.label, Math.max(10, Math.floor(slotW / 8.5)), 2);
      out.push(
        elBase({ ...ctx, cueStage: stage }, `bar_${idx}`, 'rectangle', {
          x: bx,
          y: by,
          width: barW,
          height: bh,
          strokeColor: col,
          backgroundColor: fills[idx % fills.length],
          strokeWidth: 2.2,
          animEffect: 'draw',
        }),
        textLabel({ ...ctx, cueStage: stage }, `bar_lbl_${idx}`, bx + barW / 2, baseY + 12, lbl, 13, '#1e1e1e', stage),
      );
      if (typeof item.value === 'number' && Number.isFinite(item.value)) {
        out.push(
          textLabel({ ...ctx, cueStage: stage }, `bar_val_${idx}`, bx + barW / 2, by - 22, `${Math.round(item.value)}%`, 13, col, stage),
        );
      }
    });
    return out;
  }

  if (kind === 'funnel-diagram') {
    const tiers = items.slice(0, 3);
    if (tiers.length === 0) return [];
    const out: ElementSkeleton[] = [];
    const tierH = Math.floor((h - 24) / tiers.length);
    const cx = x + w / 2;

    tiers.forEach((item, idx) => {
      const topW = Math.round(w * (0.92 - idx * 0.21));
      const botW = Math.round(w * (0.71 - idx * 0.21));
      const ty = y + 8 + idx * (tierH + 4);
      const by = ty + tierH - 4;
      const col = palette[idx % palette.length];
      const stage = Math.min(2, idx);
      const lbl = fitShortText(item.label, Math.max(14, Math.floor((botW - 24) / 9)), 2);
      const lineCount = lbl.split('\n').length;
      out.push(
        linePts(
          { ...ctx, cueStage: stage },
          `tier_${idx}`,
          [
            [cx - topW / 2, ty],
            [cx + topW / 2, ty],
            [cx + botW / 2, by],
            [cx - botW / 2, by],
            [cx - topW / 2, ty],
          ],
          { strokeColor: col, backgroundColor: fills[idx % fills.length], strokeWidth: 2.3 },
        ),
        textLabel(
          { ...ctx, cueStage: stage },
          `tier_lbl_${idx}`,
          cx,
          ty + Math.round((tierH - lineCount * 18) / 2),
          lbl,
          14,
          '#1e1e1e',
          stage,
        ),
      );
    });
    return out;
  }

  if (kind === 'pyramid-layers') {
    const tiers = items.slice(0, 3);
    if (tiers.length === 0) return [];
    const out: ElementSkeleton[] = [];
    const tierH = Math.floor((h - 24) / tiers.length);
    const cx = x + w / 2;

    tiers.forEach((item, idx) => {
      const topW = Math.round(w * (0.36 + idx * 0.22));
      const botW = Math.round(w * (0.58 + idx * 0.2));
      const ty = y + 8 + idx * (tierH + 4);
      const by = ty + tierH - 4;
      const col = palette[idx % palette.length];
      const stage = Math.min(2, idx);
      const lbl = fitShortText(item.label, Math.max(12, Math.floor((topW + botW) / 20)), 2);
      const lineCount = lbl.split('\n').length;
      out.push(
        linePts(
          { ...ctx, cueStage: stage },
          `pyr_${idx}`,
          [
            [cx - topW / 2, ty],
            [cx + topW / 2, ty],
            [cx + botW / 2, by],
            [cx - botW / 2, by],
            [cx - topW / 2, ty],
          ],
          { strokeColor: col, backgroundColor: fills[idx % fills.length], strokeWidth: 2.3 },
        ),
        textLabel(
          { ...ctx, cueStage: stage },
          `pyr_lbl_${idx}`,
          cx,
          ty + Math.round((tierH - lineCount * 18) / 2),
          lbl,
          14,
          '#1e1e1e',
          stage,
        ),
      );
    });
    return out;
  }

  // 'comparison-table': Clean hand-drawn 2-column vs T-chart (left ✗ vs right ✓)
  const leftLabel = fitShortText(items[0]?.label || 'Old Way', 18, 1);
  const rightLabel = fitShortText(items[1]?.label || 'Better Way', 18, 1);
  const leftDetail = fitShortText(items[2]?.label || 'High effort, slow growth', 22, 2);
  const rightDetail = fitShortText(items[3]?.label || 'Compounding value', 22, 2);
  const midX = Math.round(x + w / 2);
  const colW = Math.round(w / 2 - 18);

  return [
    elBase({ ...ctx, cueStage: 0 }, 'left_col', 'rectangle', {
      x: x + 8,
      y: y + 10,
      width: colW,
      height: h - 20,
      strokeColor: '#e03131',
      backgroundColor: '#fff5f5',
      strokeStyle: 'dashed',
    }),
    elBase({ ...ctx, cueStage: 0 }, 'right_col', 'rectangle', {
      x: midX + 10,
      y: y + 10,
      width: colW,
      height: h - 20,
      strokeColor: '#2f9e44',
      backgroundColor: '#ebfbee',
      strokeWidth: 2.4,
    }),
    linePts({ ...ctx, cueStage: 1 }, 'l_div', [[x + 22, y + 60], [x + colW - 6, y + 60]], {
      strokeColor: '#e03131',
      strokeWidth: 1.5,
      strokeStyle: 'dashed',
    }),
    linePts({ ...ctx, cueStage: 2 }, 'r_div', [[midX + 24, y + 60], [midX + colW - 4, y + 60]], {
      strokeColor: '#2f9e44',
      strokeWidth: 1.6,
    }),
    textLabel(ctx, 'l_hdr', x + 8 + colW / 2, y + 24, `✗ ${leftLabel}`, 15, '#e03131', 1),
    textLabel(ctx, 'l_sub', x + 8 + colW / 2, y + 84, leftDetail, 15, '#1e1e1e', 1),
    textLabel(ctx, 'r_hdr', midX + 10 + colW / 2, y + 24, `✓ ${rightLabel}`, 15, '#2f9e44', 2),
    textLabel(ctx, 'r_sub', midX + 10 + colW / 2, y + 84, rightDetail, 15, '#1e1e1e', 2),
  ];
}
