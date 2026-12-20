import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface StagedVideoAsset {
  publicUrl: string;
  assetId?: number;
  fileName: string;
  provider: 'github-release' | 'public-base-url';
}

const STAGING_TAG = 'media-staging';

function getGitHubRepoContext(): { token: string; owner: string; repo: string } | null {
  const token = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
  const fullRepo = process.env.GITHUB_REPOSITORY?.trim();
  if (!token || !fullRepo || !fullRepo.includes('/')) return null;
  const [owner, repo] = fullRepo.split('/');
  if (!owner || !repo) return null;
  return { token, owner, repo };
}

async function ensureStagingRelease(ctx: {
  token: string;
  owner: string;
  repo: string;
}): Promise<{ id: number; upload_url: string }> {
  const headers = {
    Authorization: `Bearer ${ctx.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'whiteboard-engine-media-staging/1.0',
  };

  const getRes = await fetch(
    `https://api.github.com/repos/${ctx.owner}/${ctx.repo}/releases/tags/${STAGING_TAG}`,
    { headers },
  );
  if (getRes.ok) {
    return (await getRes.json()) as { id: number; upload_url: string };
  }

  const createRes = await fetch(
    `https://api.github.com/repos/${ctx.owner}/${ctx.repo}/releases`,
    {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: STAGING_TAG,
        name: 'Autonomous Media Staging (Temporary MP4s)',
        body: 'Temporary public MP4 staging release used by whiteboard-engine for Instagram Reels & Telegram approval workflows. Assets are automatically deleted after publishing.',
        draft: false,
        prerelease: true,
      }),
    },
  );
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to create GitHub media-staging release: HTTP ${createRes.status} ${errText.slice(0, 220)}`);
  }
  return (await createRes.json()) as { id: number; upload_url: string };
}

/**
 * Stages a rendered final_video.mp4 at a direct public HTTPS URL ($0/month!).
 * - In GitHub Actions (public repo): uploads to the rolling "media-staging" GitHub Release.
 * - Locally with PUBLIC_BASE_URL (e.g. Cloudflare Tunnel): returns the direct Studio UI video URL.
 */
export async function stageVideoForPublicPull(
  videoPath: string,
  options: { channelId: string; jobId: string; slug: string },
): Promise<StagedVideoAsset | null> {
  if (!existsSync(videoPath)) return null;

  const gh = getGitHubRepoContext();
  if (gh) {
    const release = await ensureStagingRelease(gh);
    const fileName = `${options.channelId}_${options.jobId}.mp4`.replace(/[^a-zA-Z0-9._-]/g, '_');
    const uploadBase = release.upload_url.replace(/\{[^}]+\}$/, '');
    const uploadUrl = `${uploadBase}?name=${encodeURIComponent(fileName)}`;
    const buf = readFileSync(videoPath);

    const upRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${gh.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'video/mp4',
        'Content-Length': String(buf.length),
        'User-Agent': 'whiteboard-engine-media-staging/1.0',
      },
      body: buf,
    });
    if (!upRes.ok) {
      const errText = await upRes.text();
      throw new Error(`GitHub Release video upload failed: HTTP ${upRes.status} ${errText.slice(0, 220)}`);
    }
    const asset = (await upRes.json()) as { id: number; browser_download_url: string };
    return {
      publicUrl: asset.browser_download_url,
      assetId: asset.id,
      fileName,
      provider: 'github-release',
    };
  }

  const publicBase = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (publicBase) {
    return {
      publicUrl: `${publicBase}/api/projects/${encodeURIComponent(options.slug)}/file/final_video.mp4`,
      fileName: `${options.slug}.mp4`,
      provider: 'public-base-url',
    };
  }

  return null;
}

/**
 * Deletes a temporary staged MP4 from GitHub Releases after publishing or discarding.
 */
export async function deleteStagedGitHubAsset(assetId?: number): Promise<boolean> {
  if (!assetId) return false;
  const gh = getGitHubRepoContext();
  if (!gh) return false;
  const res = await fetch(
    `https://api.github.com/repos/${gh.owner}/${gh.repo}/releases/assets/${assetId}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${gh.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'whiteboard-engine-media-staging/1.0',
      },
    },
  );
  return res.ok || res.status === 404;
}

/**
 * Downloads a previously staged MP4 back onto a GitHub Actions runner when the user clicks
 * [✅ Publish] in Telegram hours later.
 */
export async function downloadStagedVideo(publicUrl: string, destPath: string): Promise<string> {
  mkdirSync(path.dirname(destPath), { recursive: true });
  const res = await fetch(publicUrl, {
    headers: { 'User-Agent': 'whiteboard-engine-media-staging/1.0' },
  });
  if (!res.ok) {
    throw new Error(`Failed to download staged video (${res.status}) from ${publicUrl}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1024) {
    throw new Error(`Downloaded staged video is unexpectedly small (${buf.length} bytes)`);
  }
  writeFileSync(destPath, buf);
  return destPath;
}

export function getVideoSizeMb(videoPath: string): number {
  if (!existsSync(videoPath)) return 0;
  return statSync(videoPath).size / (1024 * 1024);
}
