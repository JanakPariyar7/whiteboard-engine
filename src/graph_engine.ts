import * as echarts from 'echarts';
import type { ChartSpec, ChartType } from './types.js';

export interface GraphThemePalette {
  isDark: boolean;
  bg: string;
  ink: string;
  muted: string;
  accent: string;
  secondary: string;
  success: string;
  danger: string;
  highlight: string;
  gridColor: string;
}

export const DEFAULT_LIGHT_GRAPH_THEME: GraphThemePalette = {
  isDark: false,
  bg: 'transparent',
  ink: '#0f172a',
  muted: '#475569',
  accent: '#2563eb',
  secondary: '#7c3aed',
  success: '#16a34a',
  danger: '#dc2626',
  highlight: '#f59e0b',
  gridColor: 'rgba(15, 23, 42, 0.10)',
};

export const DEFAULT_DARK_GRAPH_THEME: GraphThemePalette = {
  isDark: true,
  bg: 'transparent',
  ink: '#f8fafc',
  muted: '#94a3b8',
  accent: '#38bdf8',
  secondary: '#a78bfa',
  success: '#34d399',
  danger: '#fb7185',
  highlight: '#fbbf24',
  gridColor: 'rgba(148, 163, 184, 0.16)',
};

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function seriesColors(theme: GraphThemePalette): string[] {
  return [theme.accent, theme.highlight, theme.success, theme.secondary, theme.danger, '#06b6d4', '#ec4899'];
}

function escapeXml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatVal(val: number, unit?: string): string {
  const rounded = Math.abs(val) >= 100 ? Math.round(val) : Math.round(val * 10) / 10;
  return unit ? `${rounded}${unit}` : `${rounded}`;
}

/**
 * Deterministic Apache ECharts option generator.
 * Pass `progress` in [0..1] to drive smooth, exact frame-by-frame animation without
 * relying on wall-clock timers.
 */
export function buildEChartsOption(
  spec: ChartSpec,
  theme: GraphThemePalette = DEFAULT_DARK_GRAPH_THEME,
  progress = 1,
): Record<string, unknown> {
  const p = Math.max(0.001, Math.min(1, progress));
  const colors = seriesColors(theme);
  const items = spec.items.slice(0, 8);
  const labels = items.map((i) => i.label);
  const maxVal = Math.max(1, ...items.map((i) => Math.abs(i.value)));
  const unit = spec.unit || '';

  const baseText = {
    fontFamily: 'Inter, "Noto Sans Devanagari", system-ui, sans-serif',
    color: theme.ink,
  };

  const titleOpt = spec.title
    ? {
        text: spec.title,
        left: 'center',
        top: 6,
        textStyle: {
          color: theme.ink,
          fontSize: 20,
          fontWeight: 800,
          fontFamily: baseText.fontFamily,
        },
      }
    : undefined;

  // Staggered item progress for bar / funnel charts
  const staggered = (idx: number, total: number): number => {
    const start = (idx / Math.max(1, total)) * 0.38;
    const local = (p - start) / Math.max(0.25, 1 - start);
    return easeOutCubic(local);
  };

  if (spec.chartType === 'gauge') {
    const target = items[0]?.value ?? 75;
    const maxScale = target > 100 ? Math.ceil(target * 1.25) : 100;
    const animatedVal = Math.round(target * easeOutCubic(p) * 10) / 10;
    return {
      animation: false,
      backgroundColor: theme.bg,
      title: titleOpt,
      series: [
        {
          type: 'gauge',
          startAngle: 205,
          endAngle: -25,
          min: 0,
          max: maxScale,
          center: ['50%', '62%'],
          radius: '88%',
          progress: {
            show: true,
            width: 24,
            roundCap: true,
            itemStyle: { color: items[0]?.color || theme.accent },
          },
          axisLine: {
            roundCap: true,
            lineStyle: { width: 24, color: [[1, theme.gridColor]] },
          },
          pointer: {
            width: 7,
            length: '56%',
            itemStyle: { color: theme.highlight },
          },
          axisTick: { show: false },
          splitLine: { length: 10, lineStyle: { width: 2, color: theme.muted } },
          axisLabel: { distance: 28, color: theme.muted, fontSize: 13, fontWeight: 700 },
          title: {
            offsetCenter: [0, '36%'],
            color: theme.muted,
            fontSize: 16,
            fontWeight: 700,
          },
          detail: {
            valueAnimation: false,
            offsetCenter: [0, '10%'],
            fontSize: 44,
            fontWeight: 900,
            color: theme.ink,
            formatter: () => formatVal(animatedVal, unit || (maxScale === 100 ? '%' : '')),
          },
          data: [{ value: animatedVal, name: items[0]?.label || '' }],
        },
      ],
    };
  }

  if (spec.chartType === 'donut') {
    const eased = easeOutCubic(p);
    return {
      animation: false,
      backgroundColor: theme.bg,
      title: titleOpt,
      legend: {
        bottom: 6,
        textStyle: { color: theme.ink, fontSize: 14, fontWeight: 700 },
        itemWidth: 14,
        itemHeight: 14,
      },
      series: [
        {
          type: 'pie',
          radius: ['46%', '74%'],
          center: ['50%', '46%'],
          startAngle: 90,
          endAngle: 90 - 360 * Math.max(0.05, eased),
          avoidLabelOverlap: true,
          itemStyle: {
            borderRadius: 10,
            borderColor: theme.isDark ? '#0f172a' : '#ffffff',
            borderWidth: 3,
          },
          label: {
            show: eased > 0.35,
            color: theme.ink,
            fontSize: 14,
            fontWeight: 800,
            formatter: (params: { name?: string; value?: number }) =>
              `${params.name || ''}\n${formatVal(Number(params.value || 0), unit)}`,
          },
          data: items.map((item, idx) => ({
            name: item.label,
            value: item.value,
            itemStyle: { color: item.color || colors[idx % colors.length] },
          })),
        },
      ],
    };
  }

  if (spec.chartType === 'radar') {
    const eased = easeOutCubic(p);
    const radarMax = Math.ceil(maxVal * 1.15);
    return {
      animation: false,
      backgroundColor: theme.bg,
      title: titleOpt,
      radar: {
        radius: '66%',
        center: ['50%', '54%'],
        indicator: items.map((item) => ({ name: item.label, max: radarMax })),
        axisName: { color: theme.ink, fontSize: 14, fontWeight: 800 },
        splitLine: { lineStyle: { color: theme.gridColor, width: 1.5 } },
        splitArea: {
          areaStyle: {
            color: theme.isDark
              ? ['rgba(255,255,255,0.03)', 'rgba(255,255,255,0.06)']
              : ['rgba(15,23,42,0.02)', 'rgba(15,23,42,0.05)'],
          },
        },
        axisLine: { lineStyle: { color: theme.gridColor } },
      },
      series: [
        {
          type: 'radar',
          symbolSize: 8,
          lineStyle: { width: 3.5, color: theme.accent },
          itemStyle: { color: theme.highlight },
          areaStyle: { color: theme.accent, opacity: 0.28 },
          data: [
            {
              value: items.map((i) => Math.round(i.value * eased * 10) / 10),
              name: spec.title || 'Profile',
            },
          ],
        },
      ],
    };
  }

  if (spec.chartType === 'funnel') {
    return {
      animation: false,
      backgroundColor: theme.bg,
      title: titleOpt,
      series: [
        {
          type: 'funnel',
          left: '12%',
          top: spec.title ? 48 : 20,
          bottom: 20,
          width: '76%',
          minSize: '20%',
          maxSize: '100%',
          sort: 'descending',
          gap: 6,
          label: {
            show: true,
            position: 'inside',
            color: '#ffffff',
            fontSize: 15,
            fontWeight: 800,
            formatter: (params: { name?: string; value?: number }) =>
              `${params.name || ''}  •  ${formatVal(Number(params.value || 0), unit)}`,
          },
          itemStyle: { borderWidth: 0, borderRadius: 6 },
          data: items.map((item, idx) => ({
            name: item.label,
            value: Math.max(0.1, item.value * staggered(idx, items.length)),
            itemStyle: { color: item.color || colors[idx % colors.length] },
          })),
        },
      ],
    };
  }

  if (spec.chartType === 'line' || spec.chartType === 'area') {
    const visibleFloat = 1 + (items.length - 1) * easeOutCubic(p);
    const dataPoints = items.map((item, idx) => {
      if (idx <= Math.floor(visibleFloat)) return item.value;
      if (idx === Math.ceil(visibleFloat) && idx > 0) {
        const frac = visibleFloat - Math.floor(visibleFloat);
        const prev = items[idx - 1].value;
        return Math.round((prev + (item.value - prev) * frac) * 10) / 10;
      }
      return null;
    });

    return {
      animation: false,
      backgroundColor: theme.bg,
      title: titleOpt,
      grid: { left: 56, right: 28, top: spec.title ? 58 : 34, bottom: 48 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: theme.gridColor, width: 2 } },
        axisLabel: { color: theme.ink, fontSize: 13, fontWeight: 700, interval: 0 },
      },
      yAxis: {
        type: 'value',
        max: Math.ceil(maxVal * 1.18),
        splitLine: { lineStyle: { color: theme.gridColor, type: 'dashed' } },
        axisLabel: { color: theme.muted, fontSize: 12, fontWeight: 600 },
      },
      series: [
        {
          type: 'line',
          smooth: 0.35,
          symbol: 'circle',
          symbolSize: 11,
          lineStyle: { width: 4.5, color: theme.accent },
          itemStyle: {
            color: theme.highlight,
            borderColor: theme.isDark ? '#0f172a' : '#ffffff',
            borderWidth: 2.5,
          },
          label: {
            show: true,
            position: 'top',
            distance: 8,
            color: theme.ink,
            fontSize: 13,
            fontWeight: 800,
            formatter: (params: { value?: number }) =>
              params.value == null ? '' : formatVal(Number(params.value), unit),
          },
          areaStyle:
            spec.chartType === 'area'
              ? {
                  color: {
                    type: 'linear',
                    x: 0,
                    y: 0,
                    x2: 0,
                    y2: 1,
                    colorStops: [
                      { offset: 0, color: `${theme.accent}77` },
                      { offset: 1, color: `${theme.accent}05` },
                    ],
                  },
                }
              : undefined,
          data: dataPoints,
        },
      ],
    };
  }

  if (spec.chartType === 'horizontal-bar') {
    return {
      animation: false,
      backgroundColor: theme.bg,
      title: titleOpt,
      grid: { left: 130, right: 64, top: spec.title ? 52 : 24, bottom: 26 },
      xAxis: {
        type: 'value',
        max: Math.ceil(maxVal * 1.18),
        splitLine: { lineStyle: { color: theme.gridColor, type: 'dashed' } },
        axisLabel: { color: theme.muted, fontSize: 12 },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: theme.ink, fontSize: 14, fontWeight: 800 },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 34,
          label: {
            show: true,
            position: 'right',
            distance: 10,
            color: theme.ink,
            fontSize: 14,
            fontWeight: 900,
            formatter: (params: { value?: number }) => formatVal(Number(params.value || 0), unit),
          },
          data: items.map((item, idx) => ({
            value: Math.round(item.value * staggered(idx, items.length) * 10) / 10,
            itemStyle: {
              color: item.color || colors[idx % colors.length],
              borderRadius: [0, 10, 10, 0],
            },
          })),
        },
      ],
    };
  }

  // Default: vertical rounded bar chart
  return {
    animation: false,
    backgroundColor: theme.bg,
    title: titleOpt,
    grid: { left: 52, right: 24, top: spec.title ? 58 : 34, bottom: 48 },
    xAxis: {
      type: 'category',
      data: labels,
      axisLine: { lineStyle: { color: theme.gridColor, width: 2 } },
      axisTick: { show: false },
      axisLabel: { color: theme.ink, fontSize: 13, fontWeight: 800, interval: 0 },
    },
    yAxis: {
      type: 'value',
      max: Math.ceil(maxVal * 1.2),
      splitLine: { lineStyle: { color: theme.gridColor, type: 'dashed' } },
      axisLabel: { color: theme.muted, fontSize: 12, fontWeight: 600 },
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 58,
        label: {
          show: true,
          position: 'top',
          distance: 8,
          color: theme.ink,
          fontSize: 14,
          fontWeight: 900,
          formatter: (params: { value?: number }) => formatVal(Number(params.value || 0), unit),
        },
        data: items.map((item, idx) => ({
          value: Math.round(item.value * staggered(idx, items.length) * 10) / 10,
          itemStyle: {
            color: item.color || colors[idx % colors.length],
            borderRadius: [10, 10, 2, 2],
          },
        })),
      },
    ],
  };
}

/**
 * Generates an organic hand-sketched SVG bar chart (Rough.js / roughViz style) in pure Node
 * with deterministic wobble & diagonal hachure strokes — ideal for Whiteboard & editorial beats!
 */
export function renderRoughBarSvg(
  spec: ChartSpec,
  theme: GraphThemePalette = DEFAULT_LIGHT_GRAPH_THEME,
  width = 680,
  height = 400,
  progress = 1,
): string {
  const items = spec.items.slice(0, 7);
  const colors = seriesColors(theme);
  const maxVal = Math.max(1, ...items.map((i) => Math.abs(i.value)));
  const unit = spec.unit || '';
  const padL = 62;
  const padR = 28;
  const padT = spec.title ? 62 : 34;
  const padB = 58;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const slotW = plotW / Math.max(1, items.length);
  const barW = Math.min(72, slotW * 0.58);
  const baseY = padT + plotH;

  // Deterministic sketchy polyline wobble helper
  const sketchLine = (x1: number, y1: number, x2: number, y2: number, seed: number): string => {
    const mx = (x1 + x2) / 2 + (((seed * 17) % 5) - 2) * 0.8;
    const my = (y1 + y2) / 2 + (((seed * 31) % 5) - 2) * 0.8;
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
  );
  if (spec.title) {
    parts.push(
      `<text x="${width / 2}" y="34" text-anchor="middle" fill="${theme.ink}" font-family="Virgil, 'Comic Sans MS', Inter, sans-serif" font-size="22" font-weight="800">${escapeXml(spec.title)}</text>`,
    );
  }

  // Sketchy grid lines & axes
  for (let g = 1; g <= 3; g += 1) {
    const gy = baseY - (plotH * g) / 3;
    parts.push(
      `<path d="${sketchLine(padL, gy, width - padR, gy, g * 11)}" stroke="${theme.gridColor}" stroke-width="1.5" stroke-dasharray="6 5" fill="none" />`,
    );
  }
  parts.push(
    `<path d="${sketchLine(padL, padT - 6, padL, baseY, 3)}" stroke="${theme.ink}" stroke-width="2.8" stroke-linecap="round" fill="none" />`,
  );
  parts.push(
    `<path d="${sketchLine(padL, baseY, width - padR + 6, baseY, 7)}" stroke="${theme.ink}" stroke-width="2.8" stroke-linecap="round" fill="none" />`,
  );

  items.forEach((item, idx) => {
    const start = (idx / Math.max(1, items.length)) * 0.35;
    const localP = easeOutCubic((progress - start) / Math.max(0.25, 1 - start));
    const h = Math.max(4, (Math.abs(item.value) / (maxVal * 1.12)) * plotH * localP);
    const bx = padL + idx * slotW + (slotW - barW) / 2;
    const by = baseY - h;
    const fill = item.color || colors[idx % colors.length];

    // Hachure fill lines clipped to bar rectangle
    const clipId = `rc_${idx}`;
    parts.push(`<defs><clipPath id="${clipId}"><rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="5"/></clipPath></defs>`);
    parts.push(
      `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="${fill}" fill-opacity="0.22" />`,
    );
    parts.push(`<g clip-path="url(#${clipId})">`);
    for (let d = -h; d < barW + h; d += 10) {
      parts.push(
        `<line x1="${(bx + d).toFixed(1)}" y1="${by.toFixed(1)}" x2="${(bx + d - h * 0.55).toFixed(1)}" y2="${baseY.toFixed(1)}" stroke="${fill}" stroke-width="2.4" stroke-opacity="0.72" />`,
      );
    }
    parts.push(`</g>`);

    // Double-pass hand-drawn outline
    const outline =
      sketchLine(bx, by, bx + barW, by, idx * 5 + 1) +
      ' ' +
      sketchLine(bx + barW, by, bx + barW, baseY, idx * 5 + 2) +
      ' ' +
      sketchLine(bx, baseY, bx, by, idx * 5 + 3);
    parts.push(
      `<path d="${outline}" stroke="${theme.ink}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none" />`,
    );

    // Value label
    const displayVal = formatVal(item.value * localP, unit);
    parts.push(
      `<text x="${(bx + barW / 2).toFixed(1)}" y="${(by - 10).toFixed(1)}" text-anchor="middle" fill="${theme.ink}" font-family="Inter, system-ui, sans-serif" font-size="15" font-weight="900">${escapeXml(displayVal)}</text>`,
    );

    // Category label
    const labelText = item.label.length > 14 ? `${item.label.slice(0, 13)}…` : item.label;
    parts.push(
      `<text x="${(bx + barW / 2).toFixed(1)}" y="${(baseY + 26).toFixed(1)}" text-anchor="middle" fill="${theme.ink}" font-family="Inter, 'Noto Sans Devanagari', sans-serif" font-size="13.5" font-weight="700">${escapeXml(labelText)}</text>`,
    );
  });

  parts.push('</svg>');
  return parts.join('');
}

/**
 * Renders any ChartSpec directly to a clean standalone SVG string using Apache ECharts SSR
 * (or Rough.js sketchy style for `rough-bar` / `handDrawn: true`) — zero browser required!
 */
export function renderGraphToSvg(
  spec: ChartSpec,
  theme: GraphThemePalette = DEFAULT_DARK_GRAPH_THEME,
  width = 680,
  height = 400,
  progress = 1,
): string {
  if (spec.chartType === 'rough-bar' || (spec.handDrawn && spec.chartType === 'bar')) {
    return renderRoughBarSvg(spec, theme, width, height, progress);
  }
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height });
  try {
    const option = buildEChartsOption(spec, theme, progress);
    chart.setOption(option as Parameters<typeof chart.setOption>[0]);
    return chart.renderToSVGString();
  } finally {
    chart.dispose();
  }
}

/**
 * Infers a grounded ChartSpec from a beat's existing diagramItems or heroStat (never invents data).
 */
export function inferChartSpecFromBeat(beat: {
  title: string;
  sceneType?: string;
  heroStat?: string;
  diagramItems?: Array<{ label: string; value?: number }>;
}): ChartSpec | null {
  const numericItems = (beat.diagramItems ?? []).filter(
    (d): d is { label: string; value: number } =>
      Boolean(d.label) && typeof d.value === 'number' && Number.isFinite(d.value),
  );

  if (numericItems.length >= 2) {
    let chartType: ChartType = 'bar';
    if (beat.sceneType === 'funnel-diagram') chartType = 'funnel';
    else if (beat.sceneType === 'comparison-table') chartType = 'horizontal-bar';
    else if (beat.sceneType === 'radial-cluster') chartType = 'radar';
    else if (numericItems.length >= 4 && numericItems.every((i) => i.value >= 0)) chartType = 'area';
    return {
      chartType,
      title: beat.title.slice(0, 48),
      items: numericItems.slice(0, 7).map((i) => ({ label: i.label, value: i.value })),
    };
  }

  // If heroStat contains a clear percentage like "85%", render a crisp animated gauge!
  if (beat.heroStat) {
    const pct = /(\d+(?:\.\d+)?)\s*%/.exec(beat.heroStat);
    if (pct) {
      const val = Number.parseFloat(pct[1]);
      if (Number.isFinite(val) && val > 0 && val <= 100) {
        return {
          chartType: 'gauge',
          title: beat.title.slice(0, 48),
          unit: '%',
          items: [{ label: beat.heroStat, value: val }],
        };
      }
    }
  }
  return null;
}
