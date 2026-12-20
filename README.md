# ClipFinder local

Application web locale et CLI pour proposer 3 moments forts d’une vidéo YouTube autorisée, puis exporter des Shorts verticaux 9:16 avec ffmpeg. Le serveur écoute uniquement sur `127.0.0.1` et ne publie rien.

## Prérequis

- Node.js 18 ou plus récent
- FFmpeg avec `ffmpeg` et `ffprobe` dans le PATH

## Installation

```bash
npm install
```

## Application web locale

```bash
npm start
```

Ouvre `http://127.0.0.1:3000`, colle le lien YouTube et indique le chemin du fichier vidéo source. Après l’analyse, vérifie les moments proposés, coche la case de validation, puis lance l’export. Les vidéos sont écrites dans `shorts/`.

## CLI

```bash
node clipfinder.js analyze --url "https://www.youtube.com/watch?v=VIDEO_ID" --video "/chemin/vers/ma-video.mp4" --duration 40
node clipfinder.js export --plan clipfinder-plan.json --video "/chemin/vers/ma-video.mp4" --out ./shorts --approve
```

La commande `analyze` écrit `clipfinder-plan.json` sans exporter de vidéo. La commande `export` exige `--approve` après relecture du plan.

## Analyse locale ou IA

Sans configuration, le script utilise une analyse locale gratuite basée sur l’accroche, le rythme et les coupures naturelles.

Pour utiliser Mistral, définis `MISTRAL_API_KEY` dans ton environnement. `MISTRAL_MODEL` est facultatif. La transcription est alors envoyée à l’API Mistral ; en cas d’échec, le script revient à l’analyse locale.

## Développement

```bash
npm run check
npm test
```

## Droits

Utilise uniquement tes propres vidéos ou celles dont tu as l’autorisation. L’application ne gère pas la publication YouTube.
