import { timestampToSeconds } from './transcription.js';
import { httpError } from './errors.js';

function cleanText(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&amp;#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSubtitle(input) {
  const text = String(input || '').replace(/^\uFEFF/, '').replace(/\r/g, '');
  if (!text.trim()) return [];
  const lines = text.split('\n');
  const segments = [];
  let index = 0;
  const timestamp = String.raw`(\d+(?::\d+){1,2}(?:[.,]\d+)?)`;
  const pattern = new RegExp(`${timestamp}\\s*-->\\s*${timestamp}`);
  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line || line === 'WEBVTT' || line.startsWith('NOTE') || line.startsWith('STYLE') || line.startsWith('REGION') || /^\d+$/.test(line)) {
      index += 1;
      continue;
    }
    const match = line.match(pattern);
    if (!match) {
      index += 1;
      continue;
    }
    const start = timestampToSeconds(match[1]);
    const end = timestampToSeconds(match[2]);
    const cueLines = [];
    index += 1;
    while (index < lines.length && lines[index].trim()) {
      cueLines.push(lines[index]);
      index += 1;
    }
    const cueText = cleanText(cueLines.join(' '));
    if (start !== null && end !== null && end > start && cueText) segments.push({ start, dur: end - start, text: cueText });
  }
  return segments.sort((a, b) => a.start - b.start);
}

function formatTimestamp(value, format) {
  const total = Math.max(0, Math.round(Number(value) * 1000));
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor((total % 3600000) / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const milliseconds = String(total % 1000).padStart(3, '0');
  const base = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${base}${format === 'vtt' ? '.' : ','}${milliseconds}`;
}

export function formatSubtitles(segments, format = 'srt') {
  if (!['srt', 'vtt'].includes(format)) throw httpError(400, 'Format de sous-titres invalide. Utilise SRT ou VTT.');
  const cues = (Array.isArray(segments) ? segments : []).map((segment) => {
    const start = Number(segment?.start);
    const duration = Number(segment?.dur ?? segment?.duration);
    const end = Number(segment?.end ?? (Number.isFinite(start) && Number.isFinite(duration) ? start + duration : NaN));
    const text = cleanText(segment?.text);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || !text) return null;
    return { start, end, text };
  }).filter(Boolean).sort((a, b) => a.start - b.start);
  if (!cues.length) return format === 'vtt' ? 'WEBVTT\n\n' : '';
  const blocks = cues.map((cue, index) => {
    const timing = `${formatTimestamp(cue.start, format)} --> ${formatTimestamp(cue.end, format)}`;
    return format === 'srt' ? `${index + 1}\n${timing}\n${cue.text}` : `${timing}\n${cue.text}`;
  });
  return `${format === 'vtt' ? 'WEBVTT\n\n' : ''}${blocks.join('\n\n')}\n`;
}

export function subtitlesForClip(clip, format = 'srt') {
  const start = Number(clip?.start) || 0;
  const end = Number(clip?.end);
  const duration = Number.isFinite(end) ? Math.max(0, end - start) : 0;
  if (Array.isArray(clip?.segments) && clip.segments.length && duration > 0) {
    const cues = clip.segments.map((segment) => {
      const segmentStart = Number(segment?.start);
      const segmentDuration = Number(segment?.dur ?? segment?.duration);
      const text = cleanText(segment?.text);
      if (!Number.isFinite(segmentStart) || !Number.isFinite(segmentDuration) || segmentDuration <= 0 || !text) return null;
      const cueStart = Math.max(0, segmentStart - start);
      const cueEnd = Math.min(duration, segmentStart + segmentDuration - start);
      if (cueEnd <= cueStart) return null;
      return { start: cueStart, dur: cueEnd - cueStart, text };
    }).filter(Boolean);
    if (cues.length) return cues;
  }
  const words = cleanText(clip?.text || clip?.title).split(/\s+/).filter(Boolean);
  if (!words.length || duration <= 0) return [];
  const chunks = [];
  for (let index = 0; index < words.length; index += 12) chunks.push(words.slice(index, index + 12).join(' '));
  const totalWords = chunks.reduce((total, chunk) => total + chunk.split(/\s+/).length, 0);
  let elapsed = 0;
  return chunks.map((text, index) => {
    const chunkStart = elapsed;
    elapsed += duration * (text.split(/\s+/).length / totalWords);
    const chunkEnd = index === chunks.length - 1 ? duration : elapsed;
    return { start: chunkStart, dur: chunkEnd - chunkStart, text };
  });
}

export function createSubtitleFiles(plan, format = 'srt') {
  if (!['srt', 'vtt'].includes(format)) throw httpError(400, 'Format de sous-titres invalide. Utilise SRT ou VTT.');
  if (!plan || !Array.isArray(plan.clips)) throw httpError(400, 'Plan de clips requis.');
  const rawId = typeof plan.id === 'string' ? plan.id : '';
  const prefix = /^[a-f0-9]{8,32}$/i.test(rawId) ? rawId.slice(0, 12) : 'clipfinder';
  return plan.clips.map((clip, index) => ({
    name: `${prefix}-clip-${index + 1}.${format}`,
    format,
    content: formatSubtitles(subtitlesForClip(clip, format), format),
  }));
}
