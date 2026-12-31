# FreeboxPlan pour Homey

[![Tests](https://github.com/chrisdecagnes/FreeboxPlan/actions/workflows/ci.yml/badge.svg)](https://github.com/chrisdecagnes/FreeboxPlan/actions/workflows/ci.yml)
![Homey SDK 3](https://img.shields.io/badge/Homey-SDK%203-CD1E25)
![Homey Pro 2023](https://img.shields.io/badge/Homey%20Pro-2023-CD1E25)
[![Licence GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-blue.svg)](LICENSE)

> **English** — Monitor and control your Freebox Server (Pop, Delta, Ultra, Revolution) and its Free Wi-Fi repeaters from Homey: internet, rates, Wi-Fi devices, temperature, repeaters, reboot, Wi-Fi on/off and a Wi-Fi diagnostic with one-tap fixes. Local API, no cloud. Languages: French, English, Dutch, German.

<p align="center">
  <img src="docs/screenshots/freebox.png" width="220" alt="Freebox">
  <img src="docs/screenshots/wifi.png" width="220" alt="Wi-Fi">
  <img src="docs/screenshots/diagnostic.png" width="220" alt="Diagnostic">
</p>

Votre Freebox et vos répéteurs Wi-Fi dans Homey, par l’API locale de Freebox OS.

- **Un appareil « Freebox Server »** : Internet, débits, appareils Wi-Fi, température, durée de fonctionnement, Wi-Fi marche / arrêt, bouton de redémarrage.
- **Un appareil par répéteur Wi-Fi Free** : en ligne, appareils rattachés, lien avec la box (Ethernet, ou Wi-Fi avec le signal), redémarrage.
- **Flows** : Internet coupé / rétabli, la box a redémarré, la température dépasse…, un appareil (ou un appareil choisi) arrive ou quitte le Wi-Fi, un appareil capte mal, un répéteur décroche, le diagnostic signale un problème ; redémarrer la box ou un répéteur, couper le Wi-Fi, activer le planning, appliquer le meilleur canal.
- **Diagnostic** : canal 2,4 GHz encombré (canal recommandé et correction en un geste), appareils qui captent mal, lien répéteur faible, box trop chaude, répartition 2,4 / 5 GHz.

## Installation depuis un ordinateur

```
npm install
homey app install
```

Puis :

1. Réglages de l’app → **Associer**, et acceptez la demande sur l’écran du Freebox Server.
2. Freebox OS (mafreebox.freebox.fr) → Paramètres de la Freebox → Gestion des accès → Applications → FreeboxPlan : cochez **Modification des réglages de la Freebox** (redémarrage, Wi-Fi, canaux).
3. Appareils → + → FreeboxPlan → Freebox Server (et Répéteur Wi-Fi).

## Exemples de Flows

- Internet coupé → attendre 10 minutes → s’il ne fonctionne toujours pas, redémarrer le Freebox Server.
- Un répéteur est hors ligne → le redémarrer, puis notification s’il ne revient pas.
- « Téléphone de Léa » se connecte au Wi-Fi → Léa est à la maison (avec UserPlan).
- Chaque dimanche à 4 h → redémarrer le Freebox Server.
- Le diagnostic signale un problème → notification avec le texte.

## Développement

```
npm test            # tests (node --test)
npm run compose     # régénère app.json depuis .homeycompose et drivers/*/driver*.compose.json
npm run bench       # page de réglages sur une Homey et une Freebox simulées : http://localhost:8126/settings/
npm run check-ui    # contrôle de la page de réglages dans les 4 langues (Playwright)
```

```
app.js / api.js        application et API de la page de réglages
lib/freebox.js         client de l’API Freebox OS : découverte, autorisation, session, appels
lib/normalize.js       mise en forme des réponses (tous modèles, anciennes et nouvelles versions d’API)
lib/diagnostic.js      constats et corrections proposées
lib/monitor.js         événements entre deux relevés (déclencheurs)
drivers/server/        appareil « Freebox Server »
drivers/repeater/      appareil « Répéteur Wi-Fi »
settings/              page de réglages
bench/                 Freebox et Homey simulées, banc d’essai, contrôle de la page
docs/CAHIER-DES-CHARGES.md
```

## Langues

Français, anglais, néerlandais et allemand : page de réglages, appareils, cartes Flow et description du store (`README.txt`, `README.fr.txt`, `README.nl.txt`, `README.de.txt`).

## Publication

Procédure : [docs/PUBLICATION.md](docs/PUBLICATION.md).

## Licence

GPL-3.0.
