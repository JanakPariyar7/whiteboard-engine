import path from 'node:path';
import { dispatchPostToPlatforms } from './publish_connectors.js';
import {
  getPublishConnectionStatus,
  loadPublishQueue,
  updateScheduledPost,
  type ScheduledPost,
} from './publish_store.js';

const inFlightPosts = new Set<string>();

/**
 * Returns true if every platform in a scheduled post natively supports remote cloud scheduling
 * (YouTube Direct publishAt or Ayrshare scheduleDate), meaning we can upload ahead of time
 * so the post goes live even if the user's computer is turned off.
 */
export function canCloudScheduleImmediately(post: ScheduledPost): boolean {
  if (post.scheduleMode !== 'scheduled' || !post.scheduledAtIso) return false;
  const schedMs = Date.parse(post.scheduledAtIso);
  if (!Number.isFinite(schedMs) || schedMs <= Date.now() + 90_000) return false;

  const conn = getPublishConnectionStatus();
  return post.platforms.every((plat) => {
    if (plat === 'youtube' && conn.youtubeDirect.configured) return true;
    if (plat !== 'webhook' && conn.ayrshare.configured) return true;
    return false;
  });
}

export async function executeScheduledPost(
  outputRoot: string,
  postId: string,
): Promise<ScheduledPost | null> {
  if (inFlightPosts.has(postId)) {
    return loadPublishQueue(outputRoot).find((p) => p.id === postId) ?? null;
  }

  const existing = loadPublishQueue(outputRoot).find((p) => p.id === postId);
  if (!existing || existing.status === 'cancelled') return existing ?? null;

  inFlightPosts.add(postId);
  try {
    const publishing = updateScheduledPost(outputRoot, postId, (p) => ({
      ...p,
      status: 'publishing',
      error: null,
    }));
    if (!publishing) return null;

    const videoPath = path.join(outputRoot, publishing.slug, 'final_video.mp4');
    const results = await dispatchPostToPlatforms(publishing, videoPath);

    const outcomes = publishing.platforms.map((plat) => results[plat]);
    const okCount = outcomes.filter((r) => r?.ok).length;
    const failCount = outcomes.filter((r) => !r?.ok).length;

    const nextStatus: ScheduledPost['status'] =
      okCount === publishing.platforms.length
        ? 'published'
        : okCount > 0
          ? 'partial'
          : 'failed';

    const firstError = outcomes.find((r) => !r?.ok)?.error ?? null;

    const finalized = updateScheduledPost(outputRoot, postId, (p) => ({
      ...p,
      status: nextStatus,
      results,
      error: failCount > 0 ? firstError : null,
    }));

    console.log(
      `[Publish Scheduler] Post "${publishing.title}" (${postId}) finished -> ${nextStatus} (${okCount}/${publishing.platforms.length} platforms succeeded)`,
    );
    return finalized;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[Publish Scheduler] Post ${postId} failed: ${message}`);
    return updateScheduledPost(outputRoot, postId, (p) => ({
      ...p,
      status: 'failed',
      error: message,
    }));
  } finally {
    inFlightPosts.delete(postId);
  }
}

export async function runDueScheduledPosts(outputRoot: string): Promise<number> {
  const queue = loadPublishQueue(outputRoot);
  const now = Date.now();
  const due = queue.filter((post) => {
    if (post.status !== 'scheduled') return false;
    if (inFlightPosts.has(post.id)) return false;
    if (!post.scheduledAtIso) return true;
    const ts = Date.parse(post.scheduledAtIso);
    return Number.isFinite(ts) && ts <= now;
  });

  for (const post of due) {
    await executeScheduledPost(outputRoot, post.id);
  }
  return due.length;
}

export function startPublishScheduler(
  outputRoot: string,
  pollIntervalMs = 15_000,
): { stop: () => void } {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      await runDueScheduledPosts(outputRoot);
    } catch (err) {
      console.error(
        `[Publish Scheduler] Poll error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  // Run one initial catch-up check shortly after boot (e.g., if PC was asleep when a post was due)
  const bootTimer = setTimeout(() => {
    void tick();
  }, 2500);
  bootTimer.unref?.();

  const timer = setInterval(() => {
    void tick();
  }, pollIntervalMs);
  timer.unref?.();

  return {
    stop: () => {
      stopped = true;
      clearTimeout(bootTimer);
      clearInterval(timer);
    },
  };
}
