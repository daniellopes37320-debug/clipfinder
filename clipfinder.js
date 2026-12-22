#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { analyzeVideo } from './lib/analyze.js';
import { exportClips } from './lib/export.js';
import { createSubtitleFiles } from './lib/subtitles.js';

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
  node clipfinder.js analyze [--url <lien-youTube>] --video <fichier-source> [--duration 40] [--count 3] [--local-transcription] [--detect-silences] [--detect-scenes] [--subtitles <fichier-srt-vtt>] [--out clipfinder-plan.json]
  node clipfinder.js export --plan clipfinder-plan.json --video <fichier-source> --out ./shorts --quality 720 --format 9:16 --burn-subtitles --approve
  node clipfinder.js subtitles --plan clipfinder-plan.json --format srt --out ./subtitles`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'analyze') {
    const url = option(args, 'url');
    const video = option(args, 'video');
    const output = option(args, 'out', 'clipfinder-plan.json');
    const target = Number(option(args, 'duration', '40'));
    const count = Number(option(args, 'count', '3'));
    if (!video) throw new Error('Option --video requise pour lire la durée et les dimensions de la source.');
    const subtitlePath = option(args, 'subtitles');
    const subtitle = subtitlePath ? await fs.readFile(subtitlePath, 'utf8') : '';
    if (subtitle.length > 100000) throw new Error('Fichier de sous-titres trop volumineux (100000 caractères maximum).');
    const { plan, mode, clips, notice } = await analyzeVideo({
      url,
      video,
      target,
      count,
      localTranscription: hasFlag(args, 'local-transcription'),
      detectSilences: hasFlag(args, 'detect-silences'),
      detectScenes: hasFlag(args, 'detect-scenes'),
      subtitle,
      subtitleName: subtitlePath ? path.basename(subtitlePath) : '',
    });
    if (notice) console.warn(notice);
    await fs.writeFile(output, `${JSON.stringify(plan, null, 2)}\n`);
    const providerLabel = mode === 'gemini' ? 'Gemini' : mode === 'mistral' ? 'Mistral' : 'locale';
    console.log(`Analyse ${providerLabel} — ${clips.length} moment(s) proposé(s).`);
    clips.forEach((clip, index) => console.log(`${index + 1}. ${formatTime(clip.start)} → ${formatTime(clip.end)} | ${clip.title}`));
    console.log(`\nPlan écrit dans ${output}. Vérifie ou modifie les temps, puis lance :\nnode clipfinder.js export --plan ${output} --video "${path.resolve(video)}" --out ./shorts --approve`);
    return;
  }
  if (command === 'subtitles') {
    const planPath = option(args, 'plan');
    if (!planPath) throw new Error('Option --plan requise.');
    const format = option(args, 'format', 'srt');
    const outDir = option(args, 'out', './subtitles');
    const plan = JSON.parse(await fs.readFile(planPath, 'utf8'));
    const files = createSubtitleFiles(plan, format);
    await fs.mkdir(outDir, { recursive: true });
    for (const file of files) {
      const target = path.join(outDir, path.basename(file.name));
      await fs.writeFile(target, file.content, { encoding: 'utf8', flag: 'wx' });
      console.log(target);
    }
    return;
  }
  if (command === 'export') {
    const planPath = option(args, 'plan');
    if (!planPath) throw new Error('Option --plan requise.');
    if (!hasFlag(args, 'approve')) throw new Error('Relis le plan puis relance avec --approve pour exporter.');
    const plan = JSON.parse(await fs.readFile(planPath, 'utf8'));
    const video = option(args, 'video', plan.video);
    const outDir = option(args, 'out', './shorts');
    const quality = option(args, 'quality', '720');
    const format = option(args, 'format', '9:16');
    const burnSubtitles = hasFlag(args, 'burn-subtitles');
    const fontName = option(args, 'subtitle-font', 'Arial');
    const fontSize = option(args, 'subtitle-size', '24');
    if (!video) throw new Error('Option --video requise.');
    const outputs = await exportClips({ plan, video, outDir, quality, format, burnSubtitles, fontName, fontSize });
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
