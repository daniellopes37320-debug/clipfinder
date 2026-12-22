import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { httpError } from './errors.js';

const execFileAsync = promisify(execFile);

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

export function timestampToSeconds(value) {
  const text = String(value || '').trim().replace(',', '.');
  const parts = text.split(':').map(Number);
  if (!parts.length || parts.some((part) => !Number.isFinite(part) || part < 0)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return null;
}

export function normalizeLocalTranscript(raw, totalSeconds) {
  const source = Array.isArray(raw) ? raw : raw?.segments;
  if (!Array.isArray(source)) return [];
  const maximum = Number(totalSeconds);
  return source.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const start = Number(item.start ?? item.offset);
    const end = Number(item.end);
    const duration = Number(item.dur ?? item.duration ?? (Number.isFinite(end) ? end - start : NaN));
    const text = cleanText(item.text);
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration <= 0 || !text) return null;
    const boundedEnd = Number.isFinite(maximum) && maximum > 0 ? Math.min(start + duration, maximum) : start + duration;
    if (boundedEnd <= start) return null;
    return { start, dur: boundedEnd - start, text };
  }).filter(Boolean).sort((a, b) => a.start - b.start);
}

export function parseWhisperText(value) {
  const text = String(value || '').trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    const segments = normalizeLocalTranscript(parsed);
    if (segments.length) return segments;
  } catch {}
  const segments = [];
  const pattern = /\[?(\d+(?::\d+){1,2}(?:[.,]\d+)?)\s*-->\s*(\d+(?::\d+){1,2}(?:[.,]\d+)?)\]?\s*(.*)$/;
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(pattern);
    if (!match) continue;
    const start = timestampToSeconds(match[1]);
    const end = timestampToSeconds(match[2]);
    const segmentText = cleanText(match[3]);
    if (start === null || end === null || end <= start || !segmentText) continue;
    segments.push({ start, end, text: segmentText });
  }
  return normalizeLocalTranscript(segments);
}

async function readWhisperSegments(outputDir, stdout) {
  const files = await fs.readdir(outputDir);
  for (const file of files.filter((name) => name.endsWith('.json')).sort()) {
    try {
      const parsed = JSON.parse(await fs.readFile(path.join(outputDir, file), 'utf8'));
      const segments = normalizeLocalTranscript(parsed);
      if (segments.length) return segments;
    } catch {}
  }
  return parseWhisperText(stdout);
}

export async function transcribeLocalVideo(video, { totalSeconds, signal } = {}) {
  if (typeof video !== 'string' || !video) throw httpError(400, 'Fichier vidéo requis.');
  const temporaryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipfinder-whisper-'));
  const audioPath = path.join(temporaryDir, 'audio.wav');
  const outputDir = path.join(temporaryDir, 'output');
  await fs.mkdir(outputDir);
  try {
    try {
      await execFileAsync('ffmpeg', [
        '-v', 'error', '-i', video, '-vn', '-ac', '1', '-ar', '16000', '-y', audioPath,
      ], { timeout: 600000, maxBuffer: 1024 * 1024, signal });
    } catch (error) {
      if (signal?.aborted) throw httpError(409, 'Transcription annulée.');
      if (error.code === 'ENOENT') throw httpError(503, 'FFmpeg est introuvable. Installe FFmpeg pour la transcription locale.');
      throw httpError(422, 'Impossible d’extraire l’audio pour la transcription locale.');
    }
    const command = String(process.env.WHISPER_COMMAND || 'whisper').trim();
    const model = String(process.env.WHISPER_MODEL || 'base').trim();
    const language = String(process.env.WHISPER_LANGUAGE || '').trim();
    const timeout = Number(process.env.WHISPER_TIMEOUT_MS) > 0 ? Number(process.env.WHISPER_TIMEOUT_MS) : 600000;
    const args = [audioPath, '--model', model, '--output_format', 'json', '--output_dir', outputDir, '--verbose', 'False'];
    if (language) args.push('--language', language);
    let stdout = '';
    try {
      const result = await execFileAsync(command, args, { timeout, maxBuffer: 4 * 1024 * 1024, signal });
      stdout = String(result.stdout || '');
    } catch (error) {
      if (signal?.aborted) throw httpError(409, 'Transcription annulée.');
      if (error.code === 'ENOENT') throw httpError(503, 'Whisper est introuvable. Installe Whisper ou configure WHISPER_COMMAND.');
      throw httpError(422, 'Whisper n’a pas pu transcrire cette vidéo. Vérifie sa configuration locale.');
    }
    const segments = await readWhisperSegments(outputDir, stdout);
    const bounded = normalizeLocalTranscript(segments, totalSeconds);
    if (!bounded.length) throw httpError(422, 'Whisper n’a produit aucune transcription exploitable.');
    return bounded;
  } finally {
    await fs.rm(temporaryDir, { recursive: true, force: true });
  }
}
