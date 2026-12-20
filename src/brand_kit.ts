import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  BrandAssetSchema,
  BrandThemeSchema,
  type BrandAsset,
  type BrandTheme,
} from './types.js';

export interface BrandKitPreset {
  id: string;
  name: string;
  description: string;
  theme: Omit<BrandTheme, 'brandName' | 'tagline' | 'logoAssetId' | 'activeAssetIds' | 'includePromoOutro'>;
}

export const BRAND_THEME_PRESETS: readonly BrandKitPreset[] = [
  {
    id: 'classic',
    name: 'Classic Whiteboard',
    description: 'Crisp pure white canvas with classic marker ink & blue highlights',
    theme: {
      presetId: 'classic',
      primaryColor: '#1e1e1e',
      accentColor: '#1971c2',
      secondaryColor: '#7048e8',
      successColor: '#2f9e44',
      warningColor: '#e03131',
      highlightColor: '#f08c00',
      backgroundColor: '#ffffff',
    },
  },
  {
    id: 'editorial-cream',
    name: 'Warm Editorial',
    description: 'Warm paper cream backdrop with espresso ink, terracotta & forest accents',
    theme: {
      presetId: 'editorial-cream',
      primaryColor: '#2b2623',
      accentColor: '#c2410c',
      secondaryColor: '#0f766e',
      successColor: '#15803d',
      warningColor: '#b91c1c',
      highlightColor: '#d97706',
      backgroundColor: '#fdfbf7',
    },
  },
  {
    id: 'saas-indigo',
    name: 'SaaS Product Promo',
    description: 'Clean cool slate canvas with electric indigo, cyan & emerald highlights',
    theme: {
      presetId: 'saas-indigo',
      primaryColor: '#1e293b',
      accentColor: '#4f46e5',
      secondaryColor: '#0284c7',
      successColor: '#059669',
      warningColor: '#dc2626',
      highlightColor: '#ea580c',
      backgroundColor: '#f8fafc',
    },
  },
  {
    id: 'emerald-fintech',
    name: 'Fintech Emerald',
    description: 'Soft mint-white canvas with deep pine, emerald & warm gold accents',
    theme: {
      presetId: 'emerald-fintech',
      primaryColor: '#14332a',
      accentColor: '#047857',
      secondaryColor: '#0369a1',
      successColor: '#16a34a',
      warningColor: '#dc2626',
      highlightColor: '#ca8a04',
      backgroundColor: '#f5fbf8',
    },
  },
  {
    id: 'creator-sunset',
    name: 'Creator Bold',
    description: 'Warm blush-white canvas with coral red, royal violet & sunny amber',
    theme: {
      presetId: 'creator-sunset',
      primaryColor: '#1f1a24',
      accentColor: '#e11d48',
      secondaryColor: '#7c3aed',
      successColor: '#0d9488',
      warningColor: '#dc2626',
      highlightColor: '#f59e0b',
      backgroundColor: '#fffbf9',
    },
  },
  {
    id: 'royal-academy',
    name: 'Royal Academy',
    description: 'Soft lavender-white canvas with deep navy, violet & magenta markers',
    theme: {
      presetId: 'royal-academy',
      primaryColor: '#1e1b4b',
      accentColor: '#6d28d9',
      secondaryColor: '#2563eb',
      successColor: '#059669',
      warningColor: '#be123c',
      highlightColor: '#d97706',
      backgroundColor: '#faf8ff',
    },
  },
];

export interface StoredBrandKit {
  theme: BrandTheme;
  assets: BrandAsset[];
}

export interface ResolvedBrandAsset extends BrandAsset {
  dataUrl: string;
}

export interface ResolvedBrandKit {
  theme: BrandTheme;
  logo: ResolvedBrandAsset | null;
  activeAssets: ResolvedBrandAsset[];
}

const DEFAULT_THEME: BrandTheme = BrandThemeSchema.parse({});

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

export function getBrandKitDir(outputRoot: string): string {
  return path.join(outputRoot, '_brand_kit');
}

function getBrandKitJsonPath(outputRoot: string): string {
  return path.join(getBrandKitDir(outputRoot), 'brand_kit.json');
}

function getBrandAssetsDir(outputRoot: string): string {
  return path.join(getBrandKitDir(outputRoot), 'assets');
}

export function loadBrandKit(outputRoot: string): StoredBrandKit {
  const filePath = getBrandKitJsonPath(outputRoot);
  if (!existsSync(filePath)) {
    return { theme: { ...DEFAULT_THEME }, assets: [] };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as {
      theme?: unknown;
      assets?: unknown[];
    };
    const theme = BrandThemeSchema.parse(raw.theme ?? {});
    const assetsDir = getBrandAssetsDir(outputRoot);
    const assets: BrandAsset[] = [];
    for (const item of raw.assets ?? []) {
      const parsed = BrandAssetSchema.safeParse(item);
      if (parsed.success && existsSync(path.join(assetsDir, parsed.data.fileName))) {
        assets.push(parsed.data);
      }
    }
    const validIds = new Set(assets.map((a) => a.id));
    if (theme.logoAssetId && !validIds.has(theme.logoAssetId)) {
      theme.logoAssetId = null;
    }
    theme.activeAssetIds = theme.activeAssetIds.filter((id) => validIds.has(id));
    return { theme, assets };
  } catch {
    return { theme: { ...DEFAULT_THEME }, assets: [] };
  }
}

function persistBrandKit(outputRoot: string, kit: StoredBrandKit): void {
  mkdirSync(getBrandKitDir(outputRoot), { recursive: true });
  writeFileSync(getBrandKitJsonPath(outputRoot), JSON.stringify(kit, null, 2), 'utf8');
}

export function saveBrandTheme(
  outputRoot: string,
  patch: Partial<BrandTheme>,
): StoredBrandKit {
  const current = loadBrandKit(outputRoot);
  const nextTheme = BrandThemeSchema.parse({
    ...current.theme,
    ...patch,
  });
  const validIds = new Set(current.assets.map((a) => a.id));
  if (nextTheme.logoAssetId && !validIds.has(nextTheme.logoAssetId)) {
    nextTheme.logoAssetId = null;
  }
  nextTheme.activeAssetIds = [...new Set(nextTheme.activeAssetIds.filter((id) => validIds.has(id)))];

  const updated: StoredBrandKit = {
    theme: nextTheme,
    assets: current.assets,
  };
  persistBrandKit(outputRoot, updated);
  return updated;
}

export function saveUploadedBrandAsset(
  outputRoot: string,
  input: {
    name: string;
    role: 'logo' | 'promo' | 'visual';
    dataUrl: string;
    width?: number;
    height?: number;
  },
): { kit: StoredBrandKit; asset: BrandAsset } {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    input.dataUrl.trim(),
  );
  if (!match) {
    throw new Error('Unsupported image format. Please upload a PNG, JPG, WebP, or SVG image.');
  }

  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const ext = MIME_TO_EXT[mimeType] || 'png';
  const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');

  if (buf.byteLength === 0) {
    throw new Error('Uploaded image is empty.');
  }
  if (buf.byteLength > 6 * 1024 * 1024) {
    throw new Error('Uploaded image exceeds 6 MB limit. Please upload a smaller or compressed image.');
  }

  const id = `asset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const fileName = `${id}.${ext}`;
  const assetsDir = getBrandAssetsDir(outputRoot);
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(path.join(assetsDir, fileName), buf);

  const cleanName = input.name.trim().replace(/\.[^.]+$/, '').slice(0, 48) || 'Brand Asset';
  const asset: BrandAsset = BrandAssetSchema.parse({
    id,
    name: cleanName,
    role: input.role,
    mimeType,
    fileName,
    width: input.width && input.width > 0 ? Math.round(input.width) : undefined,
    height: input.height && input.height > 0 ? Math.round(input.height) : undefined,
    createdAt: new Date().toISOString(),
  });

  const kit = loadBrandKit(outputRoot);
  kit.assets.unshift(asset);
  if (asset.role === 'logo') {
    kit.theme.logoAssetId = asset.id;
  } else {
    kit.theme.activeAssetIds = [...new Set([...kit.theme.activeAssetIds, asset.id])];
  }
  persistBrandKit(outputRoot, kit);
  return { kit, asset };
}

export function deleteBrandAsset(outputRoot: string, assetId: string): StoredBrandKit {
  const kit = loadBrandKit(outputRoot);
  const idx = kit.assets.findIndex((a) => a.id === assetId);
  if (idx >= 0) {
    const [removed] = kit.assets.splice(idx, 1);
    const assetPath = path.join(getBrandAssetsDir(outputRoot), removed.fileName);
    if (existsSync(assetPath)) {
      rmSync(assetPath, { force: true });
    }
  }
  if (kit.theme.logoAssetId === assetId) {
    kit.theme.logoAssetId = null;
  }
  kit.theme.activeAssetIds = kit.theme.activeAssetIds.filter((id) => id !== assetId);
  persistBrandKit(outputRoot, kit);
  return kit;
}

export function getBrandAssetFile(
  outputRoot: string,
  assetId: string,
): { filePath: string; mimeType: string; asset: BrandAsset } | null {
  const kit = loadBrandKit(outputRoot);
  const asset = kit.assets.find((a) => a.id === assetId);
  if (!asset) return null;
  const filePath = path.join(getBrandAssetsDir(outputRoot), asset.fileName);
  if (!existsSync(filePath)) return null;
  return { filePath, mimeType: asset.mimeType, asset };
}

export function readBrandAssetDataUrl(outputRoot: string, assetId: string): string | null {
  const found = getBrandAssetFile(outputRoot, assetId);
  if (!found) return null;
  const buf = readFileSync(found.filePath);
  return `data:${found.mimeType};base64,${buf.toString('base64')}`;
}

export function resolveBrandKitForRun(outputRoot: string): ResolvedBrandKit {
  const kit = loadBrandKit(outputRoot);
  let logo: ResolvedBrandAsset | null = null;
  if (kit.theme.logoAssetId) {
    const logoAsset = kit.assets.find((a) => a.id === kit.theme.logoAssetId);
    const dataUrl = logoAsset ? readBrandAssetDataUrl(outputRoot, logoAsset.id) : null;
    if (logoAsset && dataUrl) {
      logo = { ...logoAsset, dataUrl };
    }
  }

  const activeAssets: ResolvedBrandAsset[] = [];
  for (const id of kit.theme.activeAssetIds) {
    if (id === kit.theme.logoAssetId) continue;
    const asset = kit.assets.find((a) => a.id === id);
    if (!asset) continue;
    const dataUrl = readBrandAssetDataUrl(outputRoot, asset.id);
    if (dataUrl) {
      activeAssets.push({ ...asset, dataUrl });
    }
  }

  return {
    theme: kit.theme,
    logo,
    activeAssets,
  };
}

/**
 * Mixes any #rrggbb color toward white to produce a soft whiteboard pastel fill tint.
 */
export function mixHexWithWhite(hex: string, whiteRatio = 0.88): string {
  const clean = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!clean) return '#f8f9fa';
  const num = Number.parseInt(clean[1], 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const mix = (c: number) => Math.round(c + (255 - c) * whiteRatio);
  const toHex = (c: number) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0');
  return `#${toHex(mix(r))}${toHex(mix(g))}${toHex(mix(b))}`;
}

export function isCustomBrandKitActive(kit?: ResolvedBrandKit | null): boolean {
  if (!kit) return false;
  const t = kit.theme;
  return Boolean(
    t.presetId !== 'classic' ||
      t.brandName.trim() ||
      t.tagline.trim() ||
      t.backgroundColor.toLowerCase() !== '#ffffff' ||
      t.accentColor.toLowerCase() !== '#1971c2' ||
      t.primaryColor.toLowerCase() !== '#1e1e1e' ||
      kit.logo ||
      kit.activeAssets.length > 0,
  );
}
