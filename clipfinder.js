#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { extractVideoId, fetchTranscript, probeVideo } from './lib/video.js';
import { askAiHighlights, findHighlights } from './lib/highlights.js';
import { exportClips } from './lib/export.js';

function option(args, name, fallback = null) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Option --${name} sans valeur.`);
  return value;
}

function hasFlag(args, name) {
  return args.includes(`--${name}`);
}

function formatTime(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(rest).padStart(2, '0');
  return hours ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
}

function usage() {
  console.log(`Usage :
  node clipfinder.js analyze --url <lien-youTube> --video <fichier-source> [--duration 40] [--count 3] [--out clipfinder-plan.json]
  node clipfinder.js export --plan clipfinder-plan.json --video <fichier-source> --out ./shorts --approve`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'analyze') {
    const url = option(args, 'url');
    const video = option(args, 'video');
    const output = option(args, 'out', 'clipfinder-plan.json');
    const target = Number(option(args, 'duration', '40'));
    const count = Number(option(args, 'count', '3'));
    if (!url) throw new Error('Option --url requise.');
    if (!video) throw new Error('Option --video requise pour lire la durée et les dimensions de la source.');
    const videoId = extractVideoId(url);
    if (!videoId) throw new Error('Lien YouTube invalide.');
    const info = await probeVideo(video);
    let segments;
    try {
      segments = await fetchTranscript(videoId);
    } catch (error) {
      throw new Error(`${error.message} La vidéo YouTube doit avoir des sous-titres.`);
    }
    let mode = 'local';
    let clips;
    if (process.env.MISTRAL_API_KEY) {
      try {
        clips = await askAiHighlights(segments, info.duration, target, count);
        mode = 'mistral';
      } catch (error) {
        console.warn(`IA indisponible (${error.message}) ; analyse locale utilisée.`);
        clips = findHighlights(segments, info.duration, target, count);
      }
    } else {
      clips = findHighlights(segments, info.duration, target, count);
    }
    if (!clips.length) throw new Error('Aucun moment fort proposé. Essaie une durée plus courte ou une vidéo plus longue.');
    const plan = {
      version: 1,
      video: path.resolve(video),
      videoId,
      duration: info.duration,
      width: info.width,
      height: info.height,
      targetDuration: target,
      mode,
      clips,
    };
    await fs.writeFile(output, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`Analyse ${mode === 'mistral' ? 'IA' : 'locale'} — ${clips.length} moment(s) proposé(s).`);
    clips.forEach((clip, index) => console.log(`${index + 1}. ${formatTime(clip.start)} → ${formatTime(clip.end)} | ${clip.title}`));
    console.log(`\nPlan écrit dans ${output}. Vérifie ou modifie les temps, puis lance :\nnode clipfinder.js export --plan ${output} --video "${path.resolve(video)}" --out ./shorts --approve`);
    return;
  }
  if (command === 'export') {
    const planPath = option(args, 'plan');
    if (!planPath) throw new Error('Option --plan requise.');
    if (!hasFlag(args, 'approve')) throw new Error('Relis le plan puis relance avec --approve pour exporter.');
    const plan = JSON.parse(await fs.readFile(planPath, 'utf8'));
    const video = option(args, 'video', plan.video);
    const outDir = option(args, 'out', './shorts');
    if (!video) throw new Error('Option --video requise.');
    const outputs = await exportClips({ plan, video, outDir });
    outputs.forEach((output) => console.log(output));
    return;
  }
  usage();
  if (command) throw new Error(`Commande inconnue : ${command}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
