# Historique des versions

## 0.3.0 — contrôle parental, filtrage MAC, widget

- **Filtrage MAC** (lecture seule) : mode et appareils listés dans l’onglet Wi-Fi.
- **Contrôle parental par profil** (profils créés dans Freebox OS, app Profils) : liste dans l’onglet Freebox avec l’état de chaque profil, bouton « Couper » (30 min, 1 h, 2 h ou jusqu’à la reprise) et « Rétablir » ; cartes Flow « couper l’accès Internet d’un profil pendant N min », « rétablir l’accès » et condition « l’accès d’un profil est coupé ». Le planning du profil reprend la main à la fin de la pause. Refus si le profil contient Homey lui-même. Demande le droit « Profils ».
- **Widget de tableau de bord** « Résumé FreeboxPlan » : Internet et débits, appareils Wi-Fi, répéteurs en ligne, coupures sur 30 jours, premier problème du diagnostic ; mis à jour à chaque relevé.

## 0.2.0 — débits, coupures, accès invités, présence en direct

- **Présence en direct** : flux d’événements de la box (WebSocket `ws/event`, client sans dépendance dans `lib/ws.js`), reconnexion automatique. Cartes « un appareil choisi arrive sur le réseau / quitte le réseau » et condition « est sur le réseau », Wi-Fi et Ethernet ; départ après un délai de grâce réglable (5 min par défaut). Les relevés périodiques servent de secours.
- **Débits par appareil Wi-Fi** (appareils reliés au Freebox Server) : affichés dans l’onglet Wi-Fi ; carte Flow « le débit d’un appareil Wi-Fi dépasse N Mbit/s » (au franchissement).
- **Historique des coupures** : coupures d’Internet et redémarrages relevés par l’app (50 derniers), résumé 7 / 30 jours dans l’onglet Freebox, capacité « Coupures (30 jours) » suivie dans Insights.
- **Accès Wi-Fi invité** : liste, création (nom, durée, Internet seul ou tout le réseau, mot de passe tiré au hasard) et suppression dans l’onglet Wi-Fi ; cartes Flow « créer un accès invité » (jetons nom du Wi-Fi, mot de passe, durée) et « supprimer tous les accès invités ».
- Tuile **Freebox Server** enrichie : état de la liaison, média (FTTH / xDSL), débits maximums de la ligne (montant et descendant), version du firmware.
- Modèle reconnu (Pop, Delta, Ultra, Revolution, Mini 4K) : nom et icône propres au modèle à l’ajout de l’appareil, modèle / carte / firmware / média dans les réglages de l’appareil.
- Nouvelle icône générique pour le Freebox Server.
- Export du Diagnostic : lectures « sondes » en lecture seule (accès invité `wifi/custom_key/`, profils `network_control/` et `profile/`, contrôle parental `parental/`, filtrage MAC `wifi/mac_filter/`) pour préparer la 0.2. Mots de passe et clés masqués (`***`) dans tout l’export.

## 0.1.0 — première version (essais)

- Association à la Freebox par l’API locale Freebox OS (demande acceptée sur l’écran du Freebox Server), session renouvelée automatiquement.
- Appareil **Freebox Server** : Internet, débits, appareils Wi-Fi, température, durée de fonctionnement, Wi-Fi marche / arrêt, redémarrage.
- Appareil **Répéteur Wi-Fi** : en ligne, appareils rattachés, lien avec la box, redémarrage (API `repeater/`, non documentée par Free).
- **Diagnostic** : Internet, température, points d’accès, canal 2,4 GHz encombré (correction en un geste), largeur 40 MHz, canal 5 GHz partagé, appareils qui captent mal, répartition 2,4 / 5 GHz, répéteurs hors ligne ou mal reliés.
- **Flows** : 13 déclencheurs, 5 conditions, 7 actions, 4 jetons.
- Page de réglages (Freebox, Wi-Fi, Diagnostic, Réglages) avec export des réponses brutes pour le support.
- Banc d’essai avec Freebox simulée, tests, contrôle de la page dans les 4 langues.
