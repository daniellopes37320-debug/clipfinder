# ClipFinder local

ClipFinder propose des moments forts pour des Shorts verticaux 9:16. Le serveur reste local sur `127.0.0.1` ; l’analyse de l’interface et du CLI utilise **uniquement Gemini cloud avec une clé API Gemini**.

## Prérequis

- Node.js 18 ou plus récent
- FFmpeg avec `ffmpeg` et `ffprobe` dans le PATH pour lire les vidéos, générer les miniatures et exporter
- Une clé API Gemini depuis [Google AI Studio](https://aistudio.google.com/)

Whisper n’est pas nécessaire.

## Application web locale

```bash
npm install
npm start
```

Ouvre `http://127.0.0.1:3000`.

### 1. Configurer Gemini

Ouvre **Réglages IA — Gemini cloud**, colle ta clé API Gemini, puis clique sur **Enregistrer la clé**. Le champ reste masqué et la clé n’est jamais renvoyée par l’API.

Clique sur **Tester la connexion** :

- un message de confirmation indique que la connexion réussit et affiche le modèle utilisé ;
- un message rouge explique l’erreur : clé absente ou invalide, quota atteint, modèle indisponible ou délai dépassé.

Le modèle est choisi automatiquement parmi les modèles Gemini Flash compatibles disponibles pour la clé, avec une priorité aux modèles les plus adaptés aux Shorts. Le caractère gratuit dépend du quota de ton compte Google : une erreur 402 ou 429 est affichée au lieu d’une bascule vers un autre service.

### 2. Importer et analyser

1. Choisis ou glisse-dépose ta vidéo source.
2. Ajoute son lien YouTube si elle a des sous-titres, ou importe un fichier SRT/VTT pour une vidéo locale.
3. Clique sur **Analyser avec Gemini**.

La transcription est envoyée à Gemini pour choisir les moments forts ; la vidéo elle-même reste sur ton PC. Sans clé Gemini, sans transcription YouTube ou sans fichier SRT/VTT, l’analyse refuse clairement l’opération au lieu de produire des moments estimés localement.

L’analyse est limitée à **60 secondes**. En cas de dépassement, le serveur annule les appels en cours et affiche un message d’expiration. Il n’y a aucun repli Mistral, Whisper ou local dans le parcours web.

### 3. Vérifier et exporter

Modifie les temps, réorganise ou supprime les clips, puis coche les clips à exporter. Valide ta sélection et lance l’export 9:16 en qualité rapide ou haute. Les plans sont enregistrés dans `tmp/plans` et peuvent être rouverts depuis **Mes plans de clips**.

La bibliothèque conserve **Mes Shorts générés**, **Mes vidéos importées** et les plans. Les Shorts peuvent être téléchargés individuellement ou dans une archive ZIP. Les exports sont stockés dans `shorts/`.

Les options avancées repliées permettent d’importer plusieurs vidéos séquentiellement, d’affiner les coupes avec la détection de scènes FFmpeg, de modifier les métadonnées d’un clip et d’exporter en `9:16`, `1:1` ou `16:9`. L’option **Sous-titres incrustés** utilise `libass` avec la police et la taille choisies. Le CLI accepte les options correspondantes `--detect-scenes`, `--format`, `--burn-subtitles`, `--subtitle-font` et `--subtitle-size`.

Linterface reste courte : Mistral, Whisper et la sélection manuelle du modèle sont retirés de la page ; les options techniques restent repliées.

## Sauvegarde, historique et cache

La section **Sauvegarde locale** télécharge une archive ZIP contenant les réglages non secrets, les plans et leurs métadonnées, l’historique des exports et le cache d’analyses. Les vidéos, les clés API et les secrets sont exclus. La restauration ne modifie pas les vidéos importées et conserve les secrets déjà configurés.

La catégorie **Historique des exports** présente les exports terminés, annulés ou en échec, avec les clips, la durée et la taille. Les miniatures des vidéos et des Shorts peuvent être rechargées à une position précise. Le cache conserve 100 analyses Gemini pendant 7 jours maximum ; le mode hors-ligne ne réutilise que des résultats cloud déjà en cache et refuse une analyse absente au lieu d’appeler un service local.

## Sous-titres SRT/VTT

Pour une vidéo locale sans lien YouTube avec sous-titres, choisis un fichier `.srt` ou `.vtt` avant l’analyse. Son contenu est lu localement puis transmis à Gemini avec la demande d’analyse. Les cues sont conservés dans le plan lorsque c’est possible.

## Clé API et confidentialité

Sous Windows, la clé Gemini est chiffrée avec DPAPI pour le compte utilisateur dans `tmp/settings.json`, qui est ignoré par Git. Sur les autres systèmes, elle reste active pour la session du serveur sauf si tu la définis avec `GEMINI_API_KEY` dans l’environnement.

Le serveur refuse les hôtes non locaux et les requêtes sans token de sécurité. Ne partage jamais ta clé API et ne publie pas le dossier `tmp/`.

## CLI

```bash
node clipfinder.js analyze --url "https://www.youtube.com/watch?v=VIDEO_ID" --video "/chemin/vers/ma-video.mp4" --duration 40
node clipfinder.js analyze --video "/chemin/vers/ma-video-locale.mp4" --subtitles "/chemin/vers/sous-titres.srt"
node clipfinder.js export --plan clipfinder-plan.json --video "/chemin/vers/ma-video.mp4" --out ./shorts --quality 720 --approve
node clipfinder.js subtitles --plan clipfinder-plan.json --format vtt --out ./subtitles
```

Le CLI utilise aussi `cloudOnly: true` pour l’analyse Gemini. La commande `export` exige `--approve` après relecture du plan.

## Limites des imports

Par défaut, un upload est limité à 4 Go, à 20 fichiers et à 50 Go au total. Ces valeurs peuvent être réglées avec `MAX_UPLOAD_GB`, `MAX_UPLOADS` et `MAX_TOTAL_UPLOAD_GB`.

## Développement

```bash
npm run check
npm test
```

Les tests couvrent notamment la sécurité, les uploads, les exports, les plans, les sous-titres, la sélection automatique du modèle Gemini, l’absence de repli local, les erreurs de connexion et l’expiration des analyses. Le test d’intégration FFmpeg est ignoré si FFmpeg est absent. La CI exécute les contrôles sur Node 18, 20 et 22.

## Droits

Utilise uniquement tes propres vidéos ou celles dont tu as l’autorisation. ClipFinder ne publie pas sur YouTube.
