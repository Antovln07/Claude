# Kontrolgma2

Projet **Kontrolgma2** — WEPA Professional France (MPH1865).

> ⚠️ Projet en cours de cadrage : le contenu fonctionnel reste à définir.
> Ce dépôt ne contient pour l'instant que la structure et les conventions.

## Organisation du dépôt

Ce dépôt héberge plusieurs projets indépendants, **un par branche**. Aucune branche ne mélange deux projets.

| Branche | Projet |
| --- | --- |
| `main` | Base commune (vide, point de départ des nouvelles branches) |
| `claude/wpf-product-samples-app-e8bwiv` | Gestion des Échantillons Produits — application web mobile-first |
| `claude/nouveau-depot-v50tsf` | **Kontrolgma2** (cette branche) |

### Démarrer un nouveau projet

```bash
git fetch origin main
git checkout -b <nom-de-branche> origin/main
```

Repartir systématiquement de `main` : cela garantit qu'un projet n'hérite jamais des fichiers d'un autre.

## Structure

```
README.md     documentation du projet Kontrolgma2
.gitignore    fichiers exclus du suivi Git
```

## À définir

- [ ] Périmètre fonctionnel et utilisateurs cibles
- [ ] Nature du livrable (application web autonome, front + base de données, script…)
- [ ] Sources de données à interroger
- [ ] Mode de déploiement et d'accès
