# Gestion des Échantillons Produits — WEPA Professional France

Application web interne pour suivre les demandes d'échantillons produits (essuyage papier, savons, gels SANITIZER, EPI) envoyées aux clients et prospects.

Interface **mobile-first façon app iPhone** : cartes, filtres en pastilles, fiches et formulaires en panneaux coulissants, bouton flottant « + ». Fonctionne aussi très bien sur ordinateur (affichage centré type mobile).

## Utilisation

Ouvrir simplement `index.html` dans un navigateur. Aucune installation, aucun serveur : l'application fonctionne entièrement en local.

**Sur iPhone** : ouvrir la page dans Safari puis « Partager → Sur l'écran d'accueil ». L'app se lance alors en plein écran, avec son icône, comme une application native.

## Fonctionnalités

- **Cycle de vie complet** d'une demande : Demandé → En préparation → Expédié → Livré → Clôturé, avec un gros bouton « Passer à … » dans la fiche (la date d'expédition se remplit automatiquement au passage en Expédié).
- **Suivi commercial** : boutons « Converti en commande » / « Sans suite » directement dans la fiche, et taux de conversion calculé automatiquement.
- **Alertes de relance** : les demandes expédiées depuis plus de 14 jours sans retour client sont signalées « À relancer », remontent en tête de liste et ont leur propre filtre.
- **Fiche demande** : client, contact, adresse de livraison, commercial, transporteur et n° de suivi, commentaires, et liste des produits (référence, désignation, gamme Evadis / TIFON / SANITIZER / JET, quantité).
- **Recherche** plein texte et **filtres en pastilles** (en cours, à relancer, par statut, convertis…).
- **Export CSV** (compatible Excel, séparateur `;`, encodage UTF-8), **sauvegarde / restauration JSON** via le menu « ⋯ ».

## Stockage des données

Les données sont stockées dans le `localStorage` du navigateur (clé `wpf_echantillons_v1`). Elles restent donc **locales au poste et au navigateur utilisé**. Utiliser les boutons « Sauvegarde » / « Restaurer » pour transférer les données d'un poste à un autre ou faire des sauvegardes régulières.

## Personnalisation rapide

Dans `index.html` :

- `JOURS_AVANT_RELANCE` : délai (en jours) avant qu'une demande sans retour soit signalée à relancer (14 par défaut).
- `MARQUES` : liste des gammes proposées dans le formulaire produit.
