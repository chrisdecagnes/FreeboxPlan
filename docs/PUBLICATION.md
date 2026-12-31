# Installer, tester et publier FreeboxPlan

Dossiers du projet (`C:\Users\chris\OneDrive\Documents\projet FreeboxPlan`), comme pour les autres applications :

- `develop_freebox-plan` : version en cours de développement et de test (et les zips livrés) ;
- `install_freebox-plan` : dernière version installée sur la Homey ;
- `github_freebox-plan` : clone du dépôt GitHub (dernière version poussée) ;
- `publication_freebox-plan` : dernière version publiée (GitHub et Homey).

Deux paquets sont livrés pour chaque version :

- `freeboxplan-<version>-github.zip` : le dépôt complet (sources, tests, banc d'essai, docs), sans `node_modules` ;
- `freeboxplan-<version>-homey-store.zip` : uniquement ce que Homey installe (fichiers de `.homeyignore` exclus).

## 1. Installer la version de test (0.1.0)

Décompressez `freeboxplan-0.1.0-github.zip` dans `install_freebox-plan`, puis, **depuis le dossier `FreeboxPlan` obtenu**, dans PowerShell :

```powershell
npm install
homey app install
```

Puis :

1. Ouvrez les réglages de l’application (Homey → Applications → FreeboxPlan → Configurer), touchez **Associer** et acceptez la demande sur l’écran du Freebox Server.
2. Dans Freebox OS (mafreebox.freebox.fr) → **Paramètres de la Freebox → Gestion des accès → Applications**, modifiez **FreeboxPlan** et cochez **Modification des réglages de la Freebox**.
3. Appareils → **+** → FreeboxPlan → **Freebox Server**, puis **Répéteur Wi-Fi** (un appareil par répéteur).

**À vérifier sur la vraie box** (l’API des répéteurs n’est pas documentée par Free) : nom, état et lien des répéteurs, nombre d’appareils par répéteur, températures. Si un champ est faux ou vide : onglet Diagnostic → Export pour le support → Afficher, et envoyez ce texte (il contient les noms de vos appareils).

## 2. Créer le dépôt GitHub (première fois seulement)

1. Sur github.com : **New repository**, nom **`FreeboxPlan`**, propriétaire `chrisdecagnes`, **Public** (licence GPL-3.0, et `app.json` pointe vers https://github.com/chrisdecagnes/FreeboxPlan), sans README ni licence (ils sont dans le zip).
2. Dans GitHub Desktop : **File → Clone repository** → `chrisdecagnes/FreeboxPlan`, chemin local : le dossier `github_freebox-plan` du projet.

## 3. Pousser la version sur GitHub

1. Décompressez `freeboxplan-<version>-github.zip`, ouvrez le dossier `FreeboxPlan` qu'il contient, sélectionnez **tout son contenu** (Ctrl+A) et copiez-le dans `github_freebox-plan`, en remplaçant les fichiers. Pour voir `.github`, `.gitignore` et `.homeyignore` : **Affichage → Afficher → Éléments masqués**. Ne copiez pas de `node_modules`.
2. GitHub Desktop, onglet **Changes** : tout cocher, **Summary** : `FreeboxPlan v<version>`, **Commit to main** puis **Publish branch** (ou **Push origin**).
3. Onglet **Actions** sur github.com : les tests se lancent (Node 18, 20, 22).

## 4. Publier sur le Homey App Store (après les essais)

Décompressez `freeboxplan-<version>-homey-store.zip` dans `publication_freebox-plan`, puis, **depuis le dossier `FreeboxPlan` obtenu** :

```powershell
npm install
homey login
homey app validate --level publish
homey app publish
```

Quand `homey app publish` propose d'augmenter la version, répondez **Non**. Sur [tools.developer.homey.app](https://tools.developer.homey.app) : la version arrive en **Test** ; vérifiez la fiche, installez-la depuis le lien de test, puis **Submit for certification**.

### Texte pour la certification (anglais)

> FreeboxPlan monitors and controls the home network of the Freebox Server (French ISP Free: Pop, Delta, Ultra, Revolution) and its Free Wi-Fi repeaters through the local Freebox OS API: internet state and rates, Wi-Fi devices and their rates, repeater state and link, outage history, live presence of chosen devices, Wi-Fi guest access, parental control by profile (pause and resume), read-only MAC filter, a dashboard widget, and a Wi-Fi diagnostic (crowded 2.4 GHz channel, weak devices, weak repeater link) with one-tap fixes. The user authorises the app once on the Freebox Server screen; no cloud service or account is involved. The app needs no Homey permission.
>
> About the existing "Freebox" app (net.franceweb.freebox): it focuses on the Freebox Player (TV power, volume, channels, remote keys). FreeboxPlan does not control the Player at all; it covers the network side (Wi-Fi, repeaters, diagnostic, guest access, parental control, presence), which that app does not offer. Both can be installed side by side. The name FreeboxPlan is used because "Freebox" is already taken by that app; the app is not affiliated with Free or Iliad, which the readme does not claim either.

### Images de la fiche

Règles de la boutique : l'image de l'application doit être une photo vivante (pas un logo ni un dessin sur fond uni) ; les images des appareils doivent être une photo de l'appareil sur **fond blanc**, différente de l'image de l'application. Les aperçus du widget (1024 × 1024, fond transparent, sans texte) se régénèrent avec `npm run widget-preview`.

## 5. Versions suivantes

Travaillez dans `develop_freebox-plan`, changez la version dans `.homeycompose/app.json` et `package.json`, ajoutez l'entrée dans `.homeychangelog.json` (fr, en, nl, de) et `CHANGELOG.md`, puis `npm run compose`, `npm test` et `npm run check-ui`.
