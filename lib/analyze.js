import path from 'node:path';
import { extractVideoId, fetchTranscript, probeVideo } from './video.js';
import { askAiHighlights, findHighlights } from './highlights.js';

export async function analyzeVideo({ url, video, target = 40, count = 3 }) {
  const videoId = extractVideoId(url);
  if (!videoId) throw new Error('Lien YouTube invalide.');
  if (!video) throw new Error('Fichier vidéo source requis.');
  const targetDuration = Math.min(90, Math.max(15, Number(target) || 40));
  const clipCount = Math.min(6, Math.max(1, Number(count) || 3));
  const info = await probeVideo(video);
  let segments;
  try {
    segments = await fetchTranscript(videoId);
  } catch (error) {
    throw new Error(`${error.message} La vidéo YouTube doit avoir des sous-titres.`);
  }
  let mode = 'local';
  let notice = '';
  let clips;
  if (process.env.MISTRAL_API_KEY) {
    try {
      clips = await askAiHighlights(segments, info.duration, targetDuration, clipCount);
      mode = 'mistral';
    } catch (error) {
      notice = `IA indisponible (${error.message}) ; analyse locale utilisée.`;
      clips = findHighlights(segments, info.duration, targetDuration, clipCount);
    }
  } else {
    clips = findHighlights(segments, info.duration, targetDuration, clipCount);
  }
  if (!clips.length) throw new Error('Aucun moment fort proposé. Essaie une durée plus courte ou une vidéo plus longue.');
  const plan = {
    version: 1,
    video: path.resolve(video),
    videoId,
    duration: info.duration,
    width: info.width,
    height: info.height,
    targetDuration,
    mode,
    clips,
  };
  return { plan, mode, clips, notice };
}
