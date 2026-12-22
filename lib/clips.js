import { httpError } from './errors.js';

export const MAX_PLAN_CLIPS = 6;

function normalizeClipMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, 100) : '';
  const description = typeof value.description === 'string' ? value.description.trim().slice(0, 1000) : '';
  const sourceTags = Array.isArray(value.hashtags) ? value.hashtags : String(value.hashtags || '').split(/\s+/);
  const seen = new Set();
  const hashtags = [];
  for (const source of sourceTags) {
    const tag = String(source || '').trim().replace(/^#+/, '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 40);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    hashtags.push(`#${tag}`);
    if (hashtags.length === 5) break;
  }
  if (!title && !description && !hashtags.length) return null;
  return { title, description, hashtags };
}

export function normalizePlanClips(input, { duration } = {}) {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_PLAN_CLIPS) {
    throw httpError(400, `Le plan doit contenir entre 1 et ${MAX_PLAN_CLIPS} clips.`);
  }
  const numericDuration = Number(duration);
  const maximumDuration = Number.isFinite(numericDuration) && numericDuration > 0 ? numericDuration : null;
  return input.map((clip, index) => {
    if (!clip || typeof clip !== 'object' || Array.isArray(clip)) {
      throw httpError(400, `Clip ${index + 1} invalide.`);
    }
    const start = Number(clip.start);
    const end = Number(clip.end);
    const length = end - start;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || length < 1 || length > 95 || (maximumDuration && end > maximumDuration)) {
      throw httpError(400, `Clip ${index + 1} : bornes invalides pour cette vidéo.`);
    }
    const score = Number(clip.score);
    const segments = (Array.isArray(clip.segments) ? clip.segments : []).slice(0, 100).map((segment) => {
      const segmentStart = Number(segment?.start);
      const segmentDuration = Number(segment?.dur ?? segment?.duration);
      const text = String(segment?.text || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
      if (!Number.isFinite(segmentStart) || !Number.isFinite(segmentDuration) || segmentDuration <= 0 || !text) return null;
      const clampedStart = Math.max(start, segmentStart);
      const clampedEnd = Math.min(end, segmentStart + segmentDuration);
      if (clampedEnd <= clampedStart) return null;
      return { start: clampedStart, dur: clampedEnd - clampedStart, text };
    }).filter(Boolean);
    const metadata = normalizeClipMetadata(clip.metadata);
    return {
      start,
      end,
      score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : 0,
      title: typeof clip.title === 'string' ? clip.title.slice(0, 200) : `Clip ${index + 1}`,
      reason: typeof clip.reason === 'string' ? clip.reason.slice(0, 500) : '',
      text: typeof clip.text === 'string' ? clip.text.slice(0, 20000) : '',
      ...(segments.length ? { segments } : {}),
      ...(metadata ? { metadata } : {}),
    };
  });
}
