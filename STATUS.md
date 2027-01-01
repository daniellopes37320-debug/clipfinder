# STATUS — clipfinder

## Règle stricte pour l'IA
Lis ce fichier en premier. Ne modifie et ne refais JAMAIS un élément listé dans `DONE`.

## DONE (Verrouillé — ne pas toucher)
- ✅ Fix bandes noires export Shorts (computeCrop utilise evenNear() à la place de evenDown)
- ✅ Ajout boutons copie titre et description dans l'éditeur de métadonnées
- ✅ Suppression fonctionnalités 5 (plans) et 7 (bibliothèque/history) de l'interface
- ✅ Suppression tests liés aux features 5 et 7 (test/plans.test.js, test/library.test.js, test/backup.test.js, test/backup-server.test.js)
- ✅ Mise à jour test/ui.test.js pour interface simplifiée
- ✅ Serveur serveur.js avec stockage plans/history en mémoire (plus de dépendances fichiers disque)
- ✅ Interface utilisateur simplifiée : flux à 3 étapes (lien → vidéo → analyse/export)
- ✅ Interface moderne : première page lien YouTube, seconde page upload vidéo, troisième page analyse avec Gemini en haut
- ✅ Tous les tests passent sur le flux simplifié (80 réussites, 1 test FFmpeg ignoré)
- ✅ Restauration de l’interface validée après des modifications IA indesirables
- ✅ API clés Gemini fonctionnelle en header

## EN COURS (Seule tâche autorisée)
- [ ] Corriger les références restantes dans server.js aux API plans/history (supprimer routes non utilisées ou garder en mémoire seulement)

## NEXT (À faire uniquement après validation)
- [ ] Améliorations design système : accessibilité, états vides, responsive, palette cohérente
- [ ] Optionnelle remise en place des plans si besoin futur (feature 5 complètement supprimé du code)