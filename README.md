# Gestion des Échantillons Produits — WEPA Professional France

Application web interne pour suivre les demandes d'échantillons produits (essuyage papier, savons, gels SANITIZER, EPI) envoyées aux clients et prospects.

## Utilisation

Ouvrir simplement `index.html` dans un navigateur (double-clic). Aucune installation, aucun serveur : l'application fonctionne entièrement en local.

## Fonctionnalités

- **Cycle de vie complet** d'une demande : Demandé → En préparation → Expédié → Livré → Clôturé, avec bouton d'avancement rapide au statut suivant.
- **Suivi commercial** : résultat de chaque envoi (en attente / converti en commande / sans suite) et taux de conversion calculé automatiquement.
- **Alertes de relance** : les demandes expédiées depuis plus de 14 jours sans retour client sont signalées « À relancer » (indicateur dédié en tête de page).
- **Fiche demande** : client, contact, adresse de livraison, commercial, transporteur et n° de suivi, commentaires, et liste des produits (référence, désignation, gamme Evadis / TIFON / SANITIZER / JET, quantité).
- **Recherche et filtres** : par texte libre, statut, résultat, commercial, ou « à relancer uniquement ». Tri par colonne.
- **Export CSV** (compatible Excel, séparateur `;`, encodage UTF-8) respectant les filtres actifs.
- **Sauvegarde / restauration** des données au format JSON.

## Stockage des données

Les données sont stockées dans le `localStorage` du navigateur (clé `wpf_echantillons_v1`). Elles restent donc **locales au poste et au navigateur utilisé**. Utiliser les boutons « Sauvegarde » / « Restaurer » pour transférer les données d'un poste à un autre ou faire des sauvegardes régulières.

## Personnalisation rapide

Dans `index.html` :

- `JOURS_AVANT_RELANCE` : délai (en jours) avant qu'une demande sans retour soit signalée à relancer (14 par défaut).
- `MARQUES` : liste des gammes proposées dans le formulaire produit.
