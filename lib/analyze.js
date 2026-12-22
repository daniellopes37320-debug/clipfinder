import path from 'node:path';
import { extractVideoId, fetchTranscript, probeVideo } from './video.js';
import { askAiHighlights, createDurationClips, findHighlights } from './highlights.js';
import { httpError } from './errors.js';
import { aiNotice, getAiProvider, hasAiKey } from './ai.js';

export async function analyzeVideo({ url, video, uploadId = null, target = 40, count = 3, probe = probeVideo, transcript = fetchTranscript } = {}) {
  const hasUrl = Boolean(String(url || '').trim());
  const videoId = extractVideoId(url);
  if (hasUrl && !videoId) throw httpError(400, 'Lien YouTube invalide.');
  if (!video) throw httpError(400, 'Fichier vidéo source requis.');
  const targetDuration = Math.min(90, Math.max(15, Number(target) || 40));
  const clipCount = Math.min(6, Math.max(1, Number(count) || 3));
  const info = await probe(video);
  let segments = [];
  let mode = 'local';
  let notice = '';
  let retryable = false;
  let clips;
  if (videoId) {
    try {
      segments = await transcript(videoId, { totalSeconds: info.duration });
    } catch {
      throw httpError(422, 'Transcription YouTube indisponible. La vidéo doit avoir des sous-titres.');
    }
    const aiProvider = getAiProvider();
    if (hasAiKey(aiProvider)) {
      try {
        clips = await askAiHighlights(segments, info.duration, targetDuration, clipCount);
        mode = aiProvider;
      } catch (error) {
        notice = aiNotice(error);
        retryable = true;
        clips = findHighlights(segments, info.duration, targetDuration, clipCount);
      }
    } else {
      clips = findHighlights(segments, info.duration, targetDuration, clipCount);
    }
  } else {
    clips = createDurationClips(info.duration, targetDuration, clipCount);
    notice = 'Vidéo locale sans transcription YouTube : moments estimés à partir de la durée.';
  }
  if (!clips?.length) throw httpError(422, 'Aucun moment fort proposé. Essaie une durée plus courte ou une vidéo plus longue.');
  clips = clips.map((clip) => {
    const text = segments
      .filter((segment) => segment.start < clip.end && segment.start + segment.dur > clip.start)
      .map((segment) => segment.text)
      .join(' ')
      .trim();
    return { ...clip, text: text || (segments.length ? clip.text || clip.title || '' : '') };
  });
  const plan = {
    version: 2,
    ...(uploadId ? { uploadId } : { video: path.resolve(video) }),
    ...(videoId ? { videoId } : {}),
    duration: info.duration,
    width: info.width,
    height: info.height,
    targetDuration,
    mode,
    clips,
  };
  return { plan, mode, clips, notice, retryable };
}
