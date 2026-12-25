# ClipFinder — instructions du projet

## Périmètre et sécurité

- Repository GitHub : `daniellopes37320-debug/clipfinder`.
- Le serveur reste local uniquement sur `127.0.0.1`. Ne jamais l’exposer publiquement.
- Ne jamais committer ou exposer de clés API, secrets, `.env`, vidéos personnelles, `node_modules/`, `tmp/` ou exports générés.
- Conserver les ES modules et les Node built-ins ; ne pas ajouter de dépendance sans nécessité clairement établie.

## Demandes répétées et idempotence

- Avant d’agir, vérifier l’état Git, les branches, les PR et les checks pour identifier le travail déjà effectué.
- Si la même demande est répétée dans le même message ou dans un échange ultérieur pour le même objectif, la traiter une seule fois.
- Si le résultat existe déjà, ne pas créer de nouveau commit, de nouvelle branche, de nouvelle PR ou une nouvelle fusion. Indiquer l’état et l’URL existants.
- Ne répéter une action que si l’état montre qu’elle est incomplète ou si l’utilisateur demande explicitement un changement nouveau.
- Une demande répétée ne doit jamais être utilisée comme autorisation de dupliquer des effets de bord.

## GitHub et livraison

- Utiliser `gh` pour les opérations GitHub et travailler sur le repository présélectionné.
- Pour une nouvelle tâche sans PR ciblée, partir de `origin/main` à jour et créer une branche `vibe/` ; ne pas empiler les change requests.
- Avant de livrer, exécuter `npm run check`, `npm test`, les contrôles de syntaxe et d’identifiants HTML, puis `git diff --check`.
- Stager uniquement les fichiers modifiés par chemin explicite ; ne jamais utiliser `git add -A` ou `git add .`.
- Pousser la branche et ouvrir une PR avec un titre et un corps via des fichiers, puis rapporter son URL.
- Ne fusionner que après une demande explicite de l’utilisateur et après des checks verts. Si l’utilisateur a demandé la fusion à chaque fois, vérifier l’état de la PR et la fusionner une seule fois ; ne jamais la fusionner deux fois.
- Si une PR est déjà fusionnée ou si la même demande a déjà été livrée, s’arrêter à ce constat au lieu de refaire le travail.

## Vérification locale

```bash
npm run check
npm test
git diff --check
```

Les tests d’intégration FFmpeg peuvent être ignorés lorsque FFmpeg est absent ; les comportements FFmpeg doivent alors être couverts avec des mocks.
