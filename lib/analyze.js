import path from 'node:path';
import { extractVideoId, fetchTranscript, probeVideo } from './video.js';
import { askAiHighlights, createDurationClips, findHighlights } from './highlights.js';
import { httpError } from './errors.js';
import { aiNotice, geminiCloudError, getAiProvider, hasAiKey } from './ai.js';
import { transcribeLocalVideo } from './transcription.js';
import { detectSilences, refineClipsWithSilences } from './silence.js';
import { parseSubtitle } from './subtitles.js';
import { detectSceneChanges, refineClipsWithSceneChanges } from './scene.js';

export async function analyzeVideo({
  url,
  video,
  uploadId = null,
  target = 40,
  count = 3,
  probe = probeVideo,
  transcript = fetchTranscript,
  localTranscription = false,
  transcribeLocal = transcribeLocalVideo,
  detectSilences: silenceDetection = false,
  silenceDetector = detectSilences,
  detectScenes: sceneDetection = false,
  sceneDetector = detectSceneChanges,
  subtitle = '',
  subtitleName = '',
  cloudOnly = false,
  signal,
} = {}) {
  if (cloudOnly && !hasAiKey('gemini')) throw httpError(401, 'Clé API Gemini requise pour lancer l’analyse cloud.');
  const hasUrl = Boolean(String(url || '').trim());
  const videoId = extractVideoId(url);
  if (hasUrl && !videoId) throw httpError(400, 'Lien YouTube invalide.');
  if (!video) throw httpError(400, 'Fichier vidéo source requis.');
  const targetDuration = Math.min(90, Math.max(15, Number(target) || 40));
  const clipCount = Math.min(6, Math.max(1, Number(count) || 3));
  const info = await probe(video, { signal });
  let segments = [];
  let mode = 'local';
  let notice = '';
  let retryable = false;
  let clips;
  let transcriptionMode = 'none';
  let subtitleFormat = '';
  if (String(subtitle || '').trim()) {
    segments = parseSubtitle(subtitle);
    if (!segments.length) throw httpError(422, 'Sous-titres SRT/VTT invalides ou sans cues exploitables.');
    transcriptionMode = 'subtitles';
    subtitleFormat = /^WEBVTT/i.test(String(subtitle).trim()) ? 'vtt' : 'srt';
    notice = `Sous-titres ${subtitleName || subtitleFormat.toUpperCase()} importés.`;
  }
  if (!segments.length && videoId) {
    try {
      segments = await transcript(videoId, { totalSeconds: info.duration, signal });
      transcriptionMode = 'youtube';
    } catch (error) {
      if (cloudOnly) throw httpError(422, 'Transcription YouTube indisponible. Ajoute un fichier SRT/VTT ou utilise une vidéo avec sous-titres.');
      if (!localTranscription) throw httpError(422, 'Transcription YouTube indisponible. La vidéo doit avoir des sous-titres.');
      try {
        segments = await transcribeLocal(video, { totalSeconds: info.duration });
        transcriptionMode = 'local';
        notice = 'Transcription YouTube indisponible : Whisper local utilisé.';
      } catch {
        throw httpError(422, 'Transcriptions YouTube et locale indisponibles. Vérifie les sous-titres ou Whisper.');
      }
    }
  } else if (!segments.length && localTranscription && !cloudOnly) {
    try {
      segments = await transcribeLocal(video, { totalSeconds: info.duration });
      transcriptionMode = 'local';
      notice = 'Transcription locale Whisper terminée.';
    } catch (error) {
      notice = error.statusCode === 503
        ? 'Whisper local est indisponible : moments estimés à partir de la durée. Installe Whisper pour analyser le contenu.'
        : 'Transcription locale impossible : moments estimés à partir de la durée. Vérifie Whisper et FFmpeg.';
    }
  }
  let silences = [];
  let silenceNotice = '';
  if (silenceDetection && !cloudOnly) {
    try {
      silences = await silenceDetector(video, { totalSeconds: info.duration });
      silenceNotice = silences.length ? 'Coupes affinées avec les silences FFmpeg.' : 'Aucun silence long détecté ; coupes conservées.';
    } catch {
      silenceNotice = 'Détection des silences indisponible ; coupes classiques conservées.';
    }
  }
  let sceneChanges = [];
  let sceneNotice = '';
  if (sceneDetection) {
    try {
      sceneChanges = await sceneDetector(video, { totalSeconds: info.duration });
      sceneNotice = sceneChanges.length ? 'Coupes affinées avec les changements de scène FFmpeg.' : 'Aucun changement de scène détecté ; coupes conservées.';
    } catch {
      sceneNotice = 'Détection des scènes indisponible ; coupes classiques conservées.';
    }
  }
  if (segments.length) {
    if (cloudOnly) {
      try {
        clips = await askAiHighlights(segments, info.duration, targetDuration, clipCount, { provider: 'gemini', automaticModel: true, signal });
        mode = 'gemini';
        notice = 'Analyse Gemini cloud terminée.';
      } catch (error) {
        throw geminiCloudError(error);
      }
    } else {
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
    }
  } else {
    if (cloudOnly) throw httpError(422, 'Analyse cloud impossible sans transcription. Ajoute un lien YouTube avec sous-titres ou un fichier SRT/VTT.');
    clips = createDurationClips(info.duration, targetDuration, clipCount);
    if (!notice) notice = 'Vidéo locale sans transcription YouTube : moments estimés à partir de la durée.';
  }
  if (!clips?.length) throw httpError(422, 'Aucun moment fort proposé. Essaie une durée plus courte ou une vidéo plus longue.');
  if (silences.length) clips = refineClipsWithSilences(clips, silences);
  if (sceneChanges.length) clips = refineClipsWithSceneChanges(clips, sceneChanges);
  clips = clips.map((clip) => {
    const overlapping = segments.filter((segment) => segment.start < clip.end && segment.start + segment.dur > clip.start);
    const text = overlapping.map((segment) => segment.text).join(' ').trim();
    return {
      ...clip,
      text: text || (segments.length ? clip.text || clip.title || '' : ''),
      ...(overlapping.length ? {
        segments: overlapping.map((segment) => ({ start: segment.start, dur: segment.dur, text: segment.text })),
      } : {}),
    };
  });
  if (silenceNotice || sceneNotice) notice = [notice, silenceNotice, sceneNotice].filter(Boolean).join(' ');
  const plan = {
    version: 2,
    ...(uploadId ? { uploadId } : { video: path.resolve(video) }),
    ...(videoId ? { videoId } : {}),
    duration: info.duration,
    width: info.width,
    height: info.height,
    targetDuration,
    mode,
    ...(transcriptionMode !== 'none' ? { transcription: transcriptionMode } : {}),
    ...(subtitleFormat ? { subtitleFormat } : {}),
    clips,
  };
  return { plan, mode, clips, notice, retryable, transcriptionMode: segments.length ? transcriptionMode : 'none' };
}
