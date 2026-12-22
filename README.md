# ClipFinder local

Application web locale avec lecteur intégré, sélecteur de fichier et CLI pour proposer des moments forts d’une vidéo YouTube autorisée, puis exporter des Shorts verticaux 9:16 avec FFmpeg. Le serveur écoute uniquement sur `127.0.0.1` et ne publie rien.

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

Ouvre `http://127.0.0.1:3000`, choisis ou glisse-dépose une ou plusieurs vidéos, puis ajoute éventuellement leur lien YouTube. Le fichier est envoyé au serveur local, vérifié avec `ffprobe`, puis stocké dans `tmp/uploads`. Le navigateur ne transmet jamais de chemin de fichier : l’analyse utilise un `uploadId` et l’export utilise un `planId` conservé côté serveur. Sans lien YouTube, ClipFinder propose par défaut des moments estimés à partir de la durée et l’indique clairement ; l’option Whisper locale permet une analyse du contenu.

La bibliothèque regroupe **Mes Shorts générés**, **Mes plans de clips** et **Mes vidéos importées** dans des catégories repliables avec recherche, tri et compteurs. Les Shorts ont un lecteur, un téléchargement individuel et un bouton **Télécharger tout (.zip)** pour récupérer toute la bibliothèque dans une archive protégée par token, limitée à 256 Mo.

Pour supprimer aussi le fichier original sur ton PC, ouvre **Options avancées**, utilise **Choisir le dossier parent** dans **Chrome ou Edge**, indique le nom exact de la vidéo, puis confirme. Le navigateur utilise l’API File System Access avec `removeEntry()` sur le dossier ; la copie importée dans ClipFinder reste à supprimer séparément.

Après l’analyse, utilise les miniatures JPEG générées localement avec FFmpeg et le **Aperçu** agrandi pour vérifier chaque segment. Les images de bibliothèque sont chargées paresseusement. Tu peux modifier les temps de début et de fin, réorganiser les clips avec les flèches ou les supprimer avant l’export. Les cases **Détecter les silences** et **Détecter les changements de scène** avec FFmpeg affinent les coupes. Le seuil de détection de scène est réglable avec `SCENE_THRESHOLD` (0,35 par défaut). Les plans sont automatiquement enregistrés dans `tmp/plans` ; la catégorie **Mes plans de clips** permet de les rouvrir, de les modifier et de les supprimer. Coche les clips à exporter, valide ta sélection, choisis la qualité, puis lance l’export multiple. La barre de progression indique les clips terminés et **Annuler** interrompt l’export en cours en conservant les clips déjà terminés. Les exports utilisent des noms uniques et des fichiers temporaires : ils ne remplacent pas les Shorts précédents.

Pour chaque extrait avec transcription, clique sur **Générer titre + description + #** pour obtenir un titre, une description et des hashtags basés sur son texte. Le bouton **Générer les métadonnées groupées** traite tous les clips sélectionnés dans une seule action. Le panneau de métadonnées permet de choisir le clip, de modifier les champs et de les enregistrer dans le plan. Le bouton **Copier le texte** copie le résultat complet. Pour les clips estimés sans transcription, la génération IA est désactivée afin de ne pas inventer de métadonnées.

- **Rapide — 720p** : export avec preset `ultrafast`.
- **Haute — 1080p** : export avec preset `veryfast`.
- Formats disponibles : **9:16**, **1:1** et **16:9**.

Les fichiers sont stockés dans `shorts/`. Les réponses de l’API contiennent des URL locales, jamais de chemins absolus.

## Sous-titres SRT/VTT

Choisis un fichier `.srt` ou `.vtt` avant l’analyse pour l’utiliser comme transcription locale ; son contenu est envoyé dans la requête JSON locale, sans chemin de fichier. Les cues d’origine sont conservés dans le plan lorsque c’est possible. Les boutons **Exporter les sous-titres SRT/VTT** téléchargent un fichier par clip sélectionné, avec des temps relatifs au début du clip. Pour les clips estimés sans cues, le texte est réparti proportionnellement sur la durée du clip. L’option **Sous-titres incrustés** intègre ces cues dans la vidéo avec FFmpeg et `libass`, avec une police et une taille configurables.

## Clés IA et confidentialité

Ouvre **Réglages IA** dans le site pour choisir **Mistral** ou **Gemini**, sélectionner le modèle, puis coller, enregistrer ou retirer la clé du fournisseur sélectionné. Le bouton **Tester la connexion IA** vérifie la clé et le modèle avec un appel minimal ; si le fournisseur actif échoue, l’autre fournisseur configuré est essayé et activé automatiquement. Le modèle est persisté avec les réglages. Le champ de clé est masqué et les clés ne sont jamais réaffichées ni renvoyées par l’API. En cas d’erreur IA, utilise **Réessayer** pour relancer la dernière action.

Sous Windows, chaque clé est chiffrée avec **DPAPI** pour le compte utilisateur dans `tmp/settings.json`, qui est ignoré par Git. Sur les autres systèmes, les clés restent actives uniquement pour la session du serveur ; tu peux aussi définir les variables suivantes dans l’environnement :

- `AI_PROVIDER` : `mistral` ou `gemini` (choix du fournisseur actif).
- `MISTRAL_API_KEY` et `GEMINI_API_KEY` : une clé distincte par fournisseur.
- `MISTRAL_MODEL`, `GEMINI_MODEL` et les délais `MISTRAL_TIMEOUT_MS`, `GEMINI_TIMEOUT_MS` sont facultatifs. Par défaut, Gemini utilise `gemini-3-flash-preview` ; tu peux définir un autre modèle avec `GEMINI_MODEL`.

Gemini propose un palier gratuit via **Google AI Studio**, selon les quotas et les conditions du compte ; crée ta clé dans cette console et vérifie les limites avant utilisation. Mistral peut demander un abonnement ou un budget API : une erreur **402 / code 2314** signifie qu’un budget est requis. Vérifie la facturation et les crédits dans ta console Mistral ; ce n’est pas un problème de stockage de la clé dans ClipFinder.

Si une clé du fournisseur actif est configurée, la transcription et les extraits sont envoyés à ce fournisseur. Les appels sont limités en fréquence et l’application revient à une génération locale en cas d’indisponibilité ou d’erreur. Sans clé, l’analyse et les métadonnées utilisent une génération locale gratuite. Les prompts IA demandent une rédaction **en français**, même pour une transcription anglaise ; en mode local, le texte conserve la langue de la transcription.

## Transcription locale Whisper (facultative)

Pour analyser le contenu d’une vidéo locale sans YouTube, installe [Whisper](https://github.com/openai/whisper) en ligne de commande et FFmpeg, puis coche **Utiliser Whisper en local pour transcrire une vidéo sans lien YouTube** avant l’analyse. La section **Transcription locale Whisper** permet d’enregistrer l’exécutable, le modèle, la langue et le délai dans `tmp/settings.json`. Sans cette option, le comportement reste une estimation à partir de la durée. Si Whisper est absent ou échoue, ClipFinder le signale et conserve ce repli.

Whisper est appelé localement, sans envoyer la vidéo à un service. Les variables facultatives sont :

- `WHISPER_COMMAND` : exécutable Whisper compatible avec l’interface Python `whisper` (défaut : `whisper`).
- `WHISPER_MODEL` : modèle local, `base` par défaut.
- `WHISPER_LANGUAGE` : langue forcée, détection automatique par défaut.
- `WHISPER_TIMEOUT_MS` : délai maximal de la transcription, 600000 ms par défaut.

La même option est disponible dans le CLI avec `--local-transcription`.

## Limites des imports

Par défaut, un upload est limité à 4 Go, à 20 fichiers et à 50 Go au total. Ces valeurs peuvent être réglées avec :

- `MAX_UPLOAD_GB`
- `MAX_UPLOADS`
- `MAX_TOTAL_UPLOAD_GB`

Le serveur refuse également les fichiers dont le contenu n’est pas une vidéo lisible, les chemins externes, les hôtes non locaux et les requêtes sans token de sécurité.

## CLI

```bash
node clipfinder.js analyze --url "https://www.youtube.com/watch?v=VIDEO_ID" --video "/chemin/vers/ma-video.mp4" --duration 40
node clipfinder.js analyze --video "/chemin/vers/ma-video-locale.mp4" --duration 40 --local-transcription --detect-silences --detect-scenes
node clipfinder.js analyze --video "/chemin/vers/ma-video-locale.mp4" --subtitles "/chemin/vers/sous-titres.srt"
node clipfinder.js export --plan clipfinder-plan.json --video "/chemin/vers/ma-video.mp4" --out ./shorts --quality 720 --format 16:9 --burn-subtitles --subtitle-font Arial --subtitle-size 28 --approve
node clipfinder.js subtitles --plan clipfinder-plan.json --format vtt --out ./subtitles
```

Utilise `--quality 1080` pour l’export haute définition et `--format 9:16`, `1:1` ou `16:9` pour choisir le ratio. L’option `--burn-subtitles` nécessite FFmpeg compilé avec `libass`. La commande `analyze` écrit `clipfinder-plan.json` sans exporter de vidéo ; `--url` est facultatif pour une vidéo locale. La commande `export` exige `--approve` après relecture du plan. Le CLI local peut conserver le chemin de la source dans ce plan ; l’API web, elle, ne l’accepte pas.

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

Les tests couvrent la sécurité des requêtes, les chemins arbitraires, les imports multiples, les ranges média, les exports FFmpeg et sélectifs, les formats et l’incrustation, la clé chiffrée, les modèles IA, l’analyse locale, les silences, les scènes, les plans persistants et leurs métadonnées, les SRT/VTT, la progression des exports, les réglages Whisper, les archives ZIP et l’interface. Le test d’intégration FFmpeg est ignoré si FFmpeg est absent. La CI exécute les contrôles sur Node 18, 20 et 22.

## Droits

Utilise uniquement tes propres vidéos ou celles dont tu as l’autorisation. L’application ne gère pas la publication YouTube.
