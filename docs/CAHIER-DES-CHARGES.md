# FreeboxPlan — cahier des charges

Version visée : 0.2.0 · Application Homey Pro (SDK 3) · identifiant `fr.cpistre.freeboxplan` · licence GPL-3.0

## 1. Objet

Surveiller et piloter le **Freebox Server** (Pop, Delta, Ultra, Revolution) et ses **répéteurs Wi-Fi Free** depuis Homey : redémarrage, état de la box, appareils connectés en Wi-Fi, état des répéteurs, et aide au réglage du Wi-Fi (canaux, signal).

Le Freebox **Player** n’est pas concerné (le Player Pop n’expose pas d’API ; l’application « Freebox » de la communauté le pilote déjà par le protocole Android TV).

## 2. Principes retenus

| Sujet | Choix |
|---|---|
| Accès | API Freebox OS **locale** (`http://mafreebox.freebox.fr` ou l’IP de la box), sans compte ni service en ligne |
| Association | une seule fois : demande d’autorisation validée **sur l’écran du Freebox Server**, puis droit « Modification des réglages » coché dans Freebox OS |
| Lecture | toutes les 60 s par défaut (15 s à 1 h) ; réseaux voisins toutes les 6 h |
| Modifications | uniquement sur demande : bouton de maintenance, carte Flow ou bouton de la page de réglages, avec confirmation |
| Optimisation | diagnostic avec conseils ; correction en un geste quand elle est sûre (canal 2,4 GHz, redémarrage d’un répéteur) ; « laisser la box choisir » toujours possible |
| Langues | français, anglais, néerlandais, allemand |

## 3. API Freebox OS utilisée

| Besoin | Appel | Droit |
|---|---|---|
| Version d’API, modèle | `GET /api_version` | aucun |
| Autorisation | `POST login/authorize/`, `GET login/authorize/{track_id}` | aucun |
| Session | `GET login/` (challenge), `POST login/session/` (HMAC-SHA1 du challenge avec l’app_token) | — |
| Système (températures, ventilateur, firmware, durée de fonctionnement) | `GET system/` | lecture |
| Connexion (état, débits, IPv4) | `GET connection/` | lecture |
| Wi-Fi global, planning | `GET/PUT wifi/config/`, `GET/PUT wifi/planning/` | modification pour PUT |
| Points d’accès, stations, voisins | `GET wifi/ap/`, `GET wifi/ap/{id}/stations/`, `GET wifi/ap/{id}/neighbors/` | lecture |
| Canal | `PUT wifi/ap/{id}` `{ config: { primary_channel } }` (0 = automatique) | modification |
| Appareils du réseau | `GET lan/browser/pub/` | lecture |
| Répéteurs | `GET repeater/`, `POST repeater/{id}/reboot/` (**non documentés** par Free) | modification pour POST |
| Redémarrage | `POST system/reboot/` | modification |

Les réponses sont mises en forme par `lib/normalize.js` (champs anciens et récents acceptés). L’onglet Diagnostic propose un **export des réponses brutes** (sans jeton) pour corriger un champ mal lu sur un modèle donné.

## 4. Appareils

### 4.1 « Freebox Server » (pilote `server`, un seul)

| Capacité | Type | Rôle |
|---|---|---|
| `freeboxplan_internet` | booléen | connexion Internet active |
| `freeboxplan_line_state` | texte | état de la liaison (`connection.state` : Active, Coupée, Connexion…, Déconnexion…) |
| `freeboxplan_media` | texte | média de la ligne (`connection.media` : FTTH, xDSL, 4G de secours) |
| `freeboxplan_rate_down` / `freeboxplan_rate_up` | nombre (Mbit/s) | débits instantanés |
| `freeboxplan_max_down` / `freeboxplan_max_up` | nombre (Mbit/s) | débit maximum de la ligne (`connection.bandwidth_down` / `bandwidth_up`) |
| `freeboxplan_clients` | nombre | appareils connectés en Wi-Fi (box et répéteurs) |
| `freeboxplan_temp` | nombre (°C) | température interne la plus haute |
| `freeboxplan_wifi` | booléen, lecture seule | Wi-Fi activé ou coupé (se pilote par carte Flow ou page de réglages : couper le Wi-Fi depuis une tuile, sans confirmation, pourrait déconnecter Homey) |
| `freeboxplan_uptime` | texte | en marche depuis |
| `freeboxplan_firmware` | texte | version du firmware (`system.firmware_version`) |
| `button.reboot` | bouton de maintenance | redémarrer la box |

Pas de `measure_temperature` : Homey l’utiliserait comme température de la pièce.

Les capacités ajoutées après coup sont ajoutées automatiquement aux appareils existants au démarrage de l’app (en fin de tuile ; supprimer et réajouter l’appareil pour retrouver l’ordre ci-dessus).

**Modèle et icône.** Le modèle est reconnu par `lib/normalize.js` (`family`) à partir de `system.model_info.pretty_name`, puis du nom de carte (`model_info.name` / `board_name` : `fbxgw8` Pop, `fbxgw7` Delta, `fbxgw9` Ultra, `fbxgw` / `fbxgw1` Revolution, `fbxgw2` Mini 4K), puis du `box_model_name` de `/api_version` (« Freebox v8 (r1) »). Sur une vraie Pop (firmware 4.13.11), `pretty_name` vaut « Freebox v8 (r1) » et la carte `fbxgw8-r1` : le nom commercial est alors déduit de la carte. L’appareil prend à l’ajout le nom du modèle (« Freebox Pop ») et une icône propre au modèle (Pop : galet rond avec bandeau noir et écran en façade) (`drivers/server/assets/pop.svg`, `delta.svg`, `ultra.svg`, `revolution.svg` ; icône générique sinon). Homey fixe l’icône à l’ajout de l’appareil : un appareil déjà ajouté garde la sienne tant qu’il n’est pas supprimé et réajouté. Les réglages de l’appareil affichent, en lecture seule, le modèle, la carte (`board_name`), le firmware et le média.

À vérifier sur une vraie box (le cloud ne joint pas dev.freebox.fr) : valeurs exactes de `board_name` et `model_info` sur Pop / Delta / Ultra, unité de `bandwidth_down` / `bandwidth_up` en FTTH (bits/s attendus : 5 Gbit/s → 5000), valeur de `media` en secours 4G.

### 4.2 « Répéteur Wi-Fi » (pilote `repeater`, un par répéteur)

`freeboxplan_online`, `freeboxplan_clients`, `freeboxplan_link` (Ethernet, ou Wi-Fi avec bande et signal), `button.reboot`.

Les appareils deviennent indisponibles quand la box ne répond plus, et un répéteur qui n’est plus déclaré par la box aussi.

## 5. Cartes Flow

**Déclencheurs** : Internet coupé (état), Internet rétabli (durée en minutes), la box a redémarré, la température dépasse N °C (au franchissement), le Wi-Fi a été activé ou coupé, un appareil se connecte / quitte le Wi-Fi (nom, MAC, IP, bande, point d’accès), un **appareil choisi** se connecte / quitte le Wi-Fi (présence), un appareil capte mal (une fois, puis de nouveau après une remontée de 5 dB), le diagnostic signale un nouveau problème (texte, niveau) ; par répéteur : hors ligne, de nouveau en ligne.

**Conditions** : Internet fonctionne, le Wi-Fi est activé, plus de N appareils Wi-Fi, un appareil choisi est connecté ; par répéteur : en ligne.

**Actions** : redémarrer le Freebox Server, activer / couper le Wi-Fi, activer / désactiver le planning Wi-Fi, appliquer le canal 2,4 GHz recommandé, laisser la box choisir les canaux, relire la box ; par répéteur : redémarrer.

**Jetons** : débit descendant, débit montant, appareils Wi-Fi, température.

## 6. Diagnostic (`lib/diagnostic.js`)

| Constat | Niveau | Règle (réglable) |
|---|---|---|
| Internet coupé | alerte | état de connexion ≠ `up` |
| Répéteur hors ligne | alerte | correction : redémarrer le répéteur |
| Box trop chaude | attention | température ≥ 85 °C |
| Point d’accès inactif | attention | état ≠ `active` alors que le Wi-Fi est activé |
| Canal 2,4 GHz encombré | attention | parmi 1, 6, 11, le canal le moins chargé (voisins pondérés par leur puissance) gagne au moins 1,5 sur le canal actuel ; correction : passer sur ce canal |
| Appareils qui captent mal | attention | signal ≤ -75 dBm |
| Lien répéteur faible | attention | lien Wi-Fi ≤ -72 dBm |
| 2,4 GHz en 40 MHz au milieu de voisins | info | ≥ 5 voisins à plus de -80 dBm |
| Canal 5 GHz partagé | info | ≥ 3 voisins à plus de -70 dBm sur le même canal |
| Trop d’appareils en 2,4 GHz | info | plus de 70 % (5 appareils au moins) |
| Wi-Fi coupé | info | — |
| Pas de redémarrage depuis longtemps | info | plus de 90 jours |

## 7. Page de réglages

Onglets **Freebox** (association, état, détails, répéteurs, relire, redémarrer), **Wi-Fi** (marche / arrêt, planning, points d’accès, appareils triés du plus faible signal au plus fort), **Diagnostic** (constats, corrections, laisser la box choisir, export brut), **Réglages** (intervalles, seuils, dissociation).

## 8. Sécurité

- L’app_token reste dans les réglages de l’application et n’est jamais renvoyé à la page ni à l’export.
- Appels en HTTP sur le réseau local (la Freebox signe son HTTPS avec sa propre autorité).
- Toute action qui coupe le réseau demande une confirmation dans la page ; par Flow, c’est l’utilisateur qui la programme.

## 8 bis. Ajouts de la 0.2

| Fonction | API | Remarques |
|---|---|---|
| Débits par appareil | `wifi/ap/{id}/stations/` : `tx_rate` (box → appareil, descendant) et `rx_rate` (montant), en octets/s | appareils reliés au Freebox Server seulement ; carte « le débit d’un appareil dépasse N Mbit/s » au franchissement |
| Historique des coupures | aucune : relevé par l’app (`lib/outages.js`) | 50 derniers événements dans les réglages de l’app ; capacité `freeboxplan_outages_30d` |
| Accès invité | `GET/POST wifi/custom_key/`, `DELETE wifi/custom_key/{id}` (non documentés), `GET wifi/bss/` pour le nom du Wi-Fi | création : corps à plat `{ description, key, duration, max_use_count, access_type }` (la lecture les renvoie sous `params`), nom du réseau dans `status.custom_key_ssid` de `wifi/bss/` ; droit « Modification des réglages » |
| Présence en direct | WebSocket `ws/event` : `{ action: 'register', events: ['lan_host_l3addr_reachable', 'lan_host_l3addr_unreachable'] }` | `lib/ws.js` (client minimal) et `lib/presence.js` ; départ après `presenceGrace` minutes (1 à 60, 5 par défaut) ; relevé périodique en secours |

## 8 ter. Ajouts de la 0.3

| Fonction | API | Remarques |
|---|---|---|
| Contrôle parental par profil | `GET profile/`, `GET network_control/`, `PUT network_control/{profile_id}` avec `{ override, override_mode, override_until }` | droit « Profils » ; `override_until` en secondes Unix, 0 = sans limite ; refus si le profil contient une adresse MAC de Homey |
| Filtrage MAC (lecture seule) | `GET wifi/mac_filter/`, `mac_filter_state` de `wifi/config/` | affiché dans l’onglet Wi-Fi |
| Widget « Résumé FreeboxPlan » | aucune : données du dernier relevé | `widgets/summary` |

## 9. Suite envisagée

- Modification du filtrage MAC, règles horaires de profil depuis Homey.
