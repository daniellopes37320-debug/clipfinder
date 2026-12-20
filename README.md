# ClipFinder CLI

Script local pour proposer 3 moments forts d’une vidéo YouTube autorisée, puis exporter des Shorts verticaux 9:16 avec ffmpeg. Il ne télécharge pas la vidéo YouTube et ne publie rien : tu fournis toi-même le fichier source.

## Prérequis

- Node.js 18 ou plus récent
- FFmpeg avec `ffmpeg` et `ffprobe` dans le PATH

## Installation

```bash
npm install
```

## 1. Proposer les moments forts

```bash
node clipfinder.js analyze --url "https://www.youtube.com/watch?v=VIDEO_ID" --video "/chemin/vers/ma-video.mp4" --duration 40
```

Le script lit la transcription YouTube, écrit `clipfinder-plan.json` et affiche 3 propositions. Aucune vidéo n’est exportée à cette étape.

Vérifie le fichier `clipfinder-plan.json` et modifie si besoin les temps `start` et `end` de chaque clip.

## 2. Exporter après validation

```bash
node clipfinder.js export --plan clipfinder-plan.json --video "/chemin/vers/ma-video.mp4" --out ./shorts --approve
```

L’option `--approve` est obligatoire après relecture du plan. Les fichiers `short-1.mp4`, `short-2.mp4`, etc. sont recadrés au centre en 1080 × 1920.

## Analyse locale ou IA

Sans configuration, le script utilise une analyse locale gratuite basée sur l’accroche, le rythme et les coupures naturelles.

Pour utiliser Mistral, définis `MISTRAL_API_KEY` dans ton environnement. `MISTRAL_MODEL` est facultatif. La transcription est alors envoyée à l’API Mistral ; en cas d’échec, le script revient à l’analyse locale.

## Développement

```bash
npm run check
npm test
```

## Droits

Utilise uniquement tes propres vidéos ou celles dont tu as l’autorisation. Le script ne gère pas la publication YouTube.
