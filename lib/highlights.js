import { generateAiText } from './ai.js';
import { httpError } from './errors.js';

const HOOK_WORDS = [
  'attention', 'secret', 'jamais', 'toujours', 'incroyable', 'erreur', 'vérité', 'regardez', 'écoutez',
  'imaginez', 'pourquoi', 'comment', 'astuce', 'conseil', 'problème', 'solution', 'meilleur', 'pire',
  'never', 'always', 'mistake', 'truth', 'imagine', 'why', 'how', 'tip', 'problem', 'best', 'worst',
];

function countMatches(text, words) {
  return words.reduce((total, word) => total + (text.includes(word) ? 1 : 0), 0);
}

function truncate(value, maxLength) {
  const text = String(value || '').trim();
  if (text.length <= maxLength) return text;
  const shortened = text.slice(0, maxLength - 1);
  const space = shortened.lastIndexOf(' ');
  return `${space > 20 ? shortened.slice(0, space) : shortened}…`;
}

function bestSentence(text) {
  const sentences = text.split(/(?<=[.!?])\s+/).map((item) => item.trim()).filter(Boolean);
  if (!sentences.length) return text;
  let best = sentences[0];
  let bestScore = -Infinity;
  for (const sentence of sentences) {
    const lower = sentence.toLowerCase();
    const score = countMatches(lower, HOOK_WORDS) * 3 + (sentence.includes('?') ? 4 : 0) + (sentence.includes('!') ? 2 : 0) + (/\d/.test(sentence) ? 2 : 0);
    if (score > bestScore) {
      best = sentence;
      bestScore = score;
    }
  }
  return best;
}

export function findHighlights(segments, totalSeconds, targetSeconds = 40, count = 3) {
  const target = Math.min(90, Math.max(15, Number(targetSeconds) || 40));
  const maxClips = Math.min(6, Math.max(1, Number(count) || 3));
  const segs = segments.filter((item) => item.text && item.dur > 0).sort((a, b) => a.start - b.start);
  if (segs.length < 2 || !(totalSeconds > 0)) return [];
  const candidates = [];
  for (let i = 0; i < segs.length; i += 1) {
    let j = i;
    while (j < segs.length - 1 && segs[j].start + segs[j].dur - segs[i].start < target) j += 1;
    const start = Math.max(0, segs[i].start);
    const end = Math.min(totalSeconds, segs[j].start + segs[j].dur);
    const duration = end - start;
    if (duration < Math.max(8, target * 0.5) || duration > Math.min(95, target * 1.6)) continue;
    const text = segs.slice(i, j + 1).map((item) => item.text).join(' ');
    const opening = segs.slice(i, Math.min(j, i + 2) + 1).map((item) => item.text).join(' ');
    const words = text.split(/\s+/).filter(Boolean).length;
    if (words < 8) continue;
    const lowerOpening = opening.toLowerCase();
    const lowerText = text.toLowerCase();
    let score = 0;
    if (opening.includes('?')) score += 8;
    score += Math.min(12, countMatches(lowerOpening, HOOK_WORDS) * 4);
    score += Math.min(10, countMatches(lowerText, HOOK_WORDS) * 2);
    if (/\d/.test(opening)) score += 3;
    if (text.includes('!')) score += 4;
    const wordsPerSecond = words / duration;
    if (wordsPerSecond >= 2.2) score += 8;
    else if (wordsPerSecond >= 1.5) score += 4;
    else if (wordsPerSecond < 0.8) score -= 6;
    const previous = segs[i - 1];
    if (!previous || segs[i].start - (previous.start + previous.dur) > 0.5) score += 4;
    const next = segs[j + 1];
    if (!next || next.start - (segs[j].start + segs[j].dur) > 0.5) score += 5;
    if (/[.!?]$/.test(segs[j].text.trim())) score += 3;
    if (duration >= target * 0.75 && duration <= target * 1.25) score += 4;
    if (start < 2 || end > totalSeconds - 2) score -= 3;
    candidates.push({ start, end, score, text });
  }
  candidates.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const candidate of candidates) {
    if (picked.length >= maxClips) break;
    if (picked.some((item) => candidate.start < item.end + 3 && candidate.end > item.start - 3)) continue;
    picked.push(candidate);
  }
  const best = Math.max(1, picked[0]?.score || 1);
  return picked.map((candidate, index) => {
    const start = Math.floor(candidate.start);
    const end = Math.min(Math.ceil(candidate.end), Math.floor(totalSeconds));
    if (end - start < 1) return null;
    return {
      start,
      end,
      score: Math.max(1, Math.min(100, Math.round((candidate.score / best) * 90) + 10)),
      title: truncate(bestSentence(candidate.text), 60) || `Moment fort ${index + 1}`,
      reason: 'Passage sélectionné localement selon l’accroche, le rythme et les coupures naturelles.',
    };
  }).filter(Boolean);
}

export function createDurationClips(totalSeconds, targetSeconds = 40, count = 3) {
  const duration = Number(totalSeconds);
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const target = Math.min(90, Math.max(15, Number(targetSeconds) || 40));
  const maxCount = Math.min(6, Math.max(1, Number(count) || 3));
  const minimumSegment = Math.max(1, Math.min(5, duration));
  const desiredCount = Math.max(1, Math.min(maxCount, Math.floor(duration / Math.max(minimumSegment, target * 0.5))));
  const step = duration / desiredCount;
  const length = Math.min(target, Math.max(1, step));
  return Array.from({ length: desiredCount }, (_, index) => {
    const start = index * step;
    const end = Math.min(duration, start + length);
    return {
      start,
      end,
      score: 50,
      title: `Moment fort ${index + 1}`,
      reason: 'Segment estimé à partir de la durée, sans transcription YouTube.',
      text: '',
    };
  }).filter((clip) => clip.end - clip.start >= 1);
}

export function normalizeAiClips(raw, totalSeconds, count = 3) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return [];
  const picked = [];
  const maxCount = Math.min(6, Math.max(1, Number(count) || 3));
  return (Array.isArray(raw) ? raw : [])
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const start = Number(item.start);
      const end = Number(item.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > totalSeconds) return null;
      const score = Number(item.score);
      const roundedStart = Math.floor(start);
      const roundedEnd = Math.min(Math.ceil(end), Math.floor(totalSeconds));
      if (roundedEnd <= roundedStart) return null;
      return {
        start: roundedStart,
        end: roundedEnd,
        score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : 0,
        title: String(item.title || 'Moment fort').slice(0, 80),
        reason: String(item.reason || '').slice(0, 200),
      };
    })
    .filter((item) => item && item.end - item.start >= 5 && item.end - item.start <= Math.min(95, totalSeconds))
    .sort((a, b) => b.score - a.score)
    .filter((item) => {
      if (picked.some((other) => item.start < other.end && item.end > other.start)) return false;
      picked.push(item);
      return true;
    })
    .slice(0, maxCount);
}

export async function askAiHighlights(segments, totalSeconds, targetSeconds, count, { provider, automaticModel = false, signal } = {}) {
  const transcript = segments.map((item) => `[${Math.round(item.start)}] ${item.text}`).join('\n').slice(0, 120000);
  const { text } = await generateAiText({
    provider,
    automaticModel,
    signal,
    system: `Tu sélectionnes les meilleurs moments d’une vidéo pour des Shorts verticaux. Rédige les titres et les raisons en français, même si la transcription est dans une autre langue. Donne ${count} clips non chevauchants d’environ ${targetSeconds} secondes, avec une accroche forte et une fin nette. Réponds uniquement avec du JSON valide : {"clips":[{"start":secondes,"end":secondes,"score":0-100,"title":"titre","reason":"raison"}]}.`,
    user: `Durée totale : ${Math.round(totalSeconds)} secondes.\nTranscription :\n${transcript}`,
    temperature: 0.2,
  });
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first < 0 || last < 0) throw httpError(502, 'Réponse IA invalide.');
  let parsed;
  try {
    parsed = JSON.parse(text.slice(first, last + 1));
  } catch {
    throw httpError(502, 'Réponse IA invalide.');
  }
  const clips = normalizeAiClips(parsed.clips, totalSeconds, count);
  if (!clips.length) throw httpError(502, 'Aucun clip valide dans la réponse IA.');
  return clips;
}
