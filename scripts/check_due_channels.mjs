#!/usr/bin/env node
/**
 * Zero-dependency 0.2s pre-flight check for GitHub Actions autonomous-cron.yml.
 * Uses Smart Catch-Up Scheduling:
 *   If GitHub Actions delays or skips a cron hour, the next tick automatically catches up
 *   whenever todayCount < elapsedScheduledSlots (with a 45-min cooldown between attempts).
 *
 * Also skips channels that have NO automated feeds and an empty queue.csv (saves 100% idle runner time!).
 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const CHANNELS_DIR = path.resolve(process.cwd(), 'channels');

function hasActiveAutoSource(chDir, ch) {
  const src = ch.sources || {};
  if (src.nepalIpo?.enabled) return true;
  if (src.leetcode?.enabled) return true;
  if (ch.appMarketing?.enabled && ch.appMarketing?.mode === 'dedicated-app' && ch.appMarketing?.packageId) {
    return true;
  }
  if ((src.apiEndpoints || []).some((a) => a && a.enabled && a.url && !String(a.url).includes('YOUR-SPACE-NAME'))) {
    return true;
  }
  if ((src.rssFeeds || []).length > 0) return true;
  const qFile = (src.queueFile || 'queue.csv').trim();
  const qPath = path.join(chDir, qFile);
  if (existsSync(qPath)) {
    const lines = readFileSync(qPath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length >= 2) return true;
  }
  return false;
}

function main() {
  const now = new Date();
  const nowUtcHour = now.getUTCHours();
  const todayUtc = now.toISOString().slice(0, 10);
  const due = [];

  if (existsSync(CHANNELS_DIR)) {
    for (const entry of readdirSync(CHANNELS_DIR)) {
      const chDir = path.join(CHANNELS_DIR, entry);
      const cfgPath = path.join(chDir, 'channel.json');
      if (!existsSync(cfgPath)) continue;
      let ch;
      try {
        ch = JSON.parse(readFileSync(cfgPath, 'utf8'));
      } catch (e) {
        console.warn(`[check-due] Skipping invalid ${cfgPath}: ${e.message}`);
        continue;
      }
      if (!ch.enabled || !ch.schedule?.enabled) continue;
      if (!hasActiveAutoSource(chDir, ch)) {
        console.log(`[check-due] Skipping @${ch.id}: no active API/RSS/app feed or queue rows.`);
        continue;
      }

      const histPath = path.join(chDir, 'history.json');
      let jobs = [];
      if (existsSync(histPath)) {
        try {
          jobs = JSON.parse(readFileSync(histPath, 'utf8')).jobs || [];
        } catch {
          jobs = [];
        }
      }

      const todayCount = jobs.filter(
        (j) =>
          (j.status === 'published' || j.status === 'pending_approval') &&
          String(j.createdAt || '').slice(0, 10) === todayUtc,
      ).length;
      const postsPerDay = Number(ch.schedule.postsPerDay) || 1;
      if (todayCount >= postsPerDay) {
        console.log(`[check-due] Skipping @${ch.id}: reached daily cap (${todayCount}/${postsPerDay}).`);
        continue;
      }

      const utcHours = Array.isArray(ch.schedule.utcHours) ? ch.schedule.utcHours : [6];
      const elapsedSlots = utcHours.filter((h) => Number(h) <= nowUtcHour).length;
      if (todayCount >= elapsedSlots) {
        console.log(
          `[check-due] Skipping @${ch.id}: on track (${todayCount}/${elapsedSlots} elapsed slots at UTC ${nowUtcHour}:xx; schedule=[${utcHours.join(',')}]).`,
        );
        continue;
      }

      // 45-minute cooldown since last job attempt so transient errors never loop back-to-back
      const lastJob = jobs[jobs.length - 1];
      if (lastJob?.createdAt) {
        const ageMin = (Date.now() - Date.parse(lastJob.createdAt)) / 60_000;
        if (Number.isFinite(ageMin) && ageMin < 45) {
          console.log(`[check-due] Skipping @${ch.id}: cooldown active (${Math.round(ageMin)}m < 45m).`);
          continue;
        }
      }

      console.log(
        `[check-due] DUE: @${ch.id} (${todayCount}/${postsPerDay} today, ${elapsedSlots} slots elapsed by UTC ${nowUtcHour}:xx)`,
      );
      due.push(ch.id);
    }
  }

  const hasDue = due.length > 0;
  console.log(`[check-due] Result: has_due=${hasDue} | due=[${due.join(', ')}]`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `has_due=${hasDue}\ndue_channels=${due.join(',')}\n`);
  }
}

main();
