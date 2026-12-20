# ClipFinder local

Application web locale avec lecteur intégré, sélecteur de fichier et CLI pour proposer 3 moments forts d’une vidéo YouTube autorisée, puis exporter des Shorts verticaux 9:16 avec ffmpeg. Le serveur écoute uniquement sur `127.0.0.1` et ne publie rien.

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

Ouvre `http://127.0.0.1:3000`, colle le lien YouTube et clique sur **Choisir une vidéo** pour sélectionner le fichier source dans l’Explorateur. Le fichier est envoyé au serveur local et stocké dans `tmp/uploads`.

Après l’analyse, vérifie les moments proposés, coche la case de validation, choisis la qualité d’export, puis lance l’export.

- **Rapide — 720 × 1280** : export par défaut avec preset `ultrafast`, plus rapide et plus léger.
- **Haute — 1080 × 1920** : export avec preset `veryfast` pour une qualité supérieure.

Les Shorts générés apparaissent dans **Mes Shorts générés**, avec un lecteur intégré, un bouton de téléchargement et un bouton **Actualiser**. Les fichiers sont stockés dans `shorts/`.

La taille maximale d’un upload est de 4 Go par défaut ; elle peut être réglée avec `MAX_UPLOAD_GB`.

## CLI

```bash
node clipfinder.js analyze --url "https://www.youtube.com/watch?v=VIDEO_ID" --video "/chemin/vers/ma-video.mp4" --duration 40
node clipfinder.js export --plan clipfinder-plan.json --video "/chemin/vers/ma-video.mp4" --out ./shorts --quality 720 --approve
```

Utilise `--quality 1080` pour l’export haute définition. La commande `analyze` écrit `clipfinder-plan.json` sans exporter de vidéo. La commande `export` exige `--approve` après relecture du plan.

## Analyse locale ou IA

Sans configuration, le script utilise une analyse locale gratuite basée sur l’accroche, le rythme et les coupures naturelles.

Pour utiliser Mistral, définis `MISTRAL_API_KEY` dans ton environnement. `MISTRAL_MODEL` est facultatif. La transcription est alors envoyée à l’API Mistral ; en cas d’échec, le script revient à l’analyse locale.

## Exporter tes propres vidéos YouTube

1. Ouvre [YouTube Studio](https://studio.youtube.com/) avec le compte de ta chaîne.
2. Pour télécharger tes propres vidéos, utilise les options d’export de ta chaîne ou [Google Takeout](https://takeout.google.com/).
3. Dans Google Takeout, sélectionne uniquement YouTube, puis suis les étapes d’export.
4. Extrais le fichier ZIP reçu et choisis une vidéo MP4 avec le bouton **Choisir une vidéo** dans ClipFinder.

Ces options concernent uniquement ta propre chaîne ou des vidéos dont tu as l’autorisation.

## Développement

```bash
npm run check
npm test
```

## Droits

Utilise uniquement tes propres vidéos ou celles dont tu as l’autorisation. L’application ne gère pas la publication YouTube.
