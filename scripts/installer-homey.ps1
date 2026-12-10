<#
.SYNOPSIS
  Installe une app Homey (SDK 3) sur la Homey Pro sélectionnée, via le CLI Homey.

.DESCRIPTION
  Sans paramètre : cherche toutes les apps Homey (dossiers contenant un app.json)
  dans les dossiers voisins de ce projet, affiche un menu numéroté et installe celle choisie.
  Avec -Path : installe directement l'app de ce dossier.

  Étapes : vérifie Node et le CLI homey, vérifie la connexion au compte Athom,
  valide l'app (homey app validate), puis l'installe (homey app install).

.EXAMPLE
  .\installer-homey.ps1
  .\installer-homey.ps1 -Path "C:\...\projet thermo-plan\install_thermo-plan"
  .\installer-homey.ps1 -Path . -SansValidation
#>
[CmdletBinding()]
param(
  # Dossier de l'app à installer. Vide = menu de choix.
  [string]$Path,
  # Dossier où chercher les apps (par défaut : le dossier qui contient ce projet).
  [string]$Racine,
  # Ne pas lancer « homey app validate » avant l'installation.
  [switch]$SansValidation,
  # Installation propre (efface les données de l'app sur la Homey : --clean).
  [switch]$Propre,
  # Valider seulement, sans installer.
  [switch]$ValiderSeulement,
  # Lister les apps trouvées, sans rien installer.
  [switch]$Lister
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

function Write-Etape([string]$texte) { Write-Host ""; Write-Host "==> $texte" -ForegroundColor Cyan }
function Write-Ok([string]$texte)    { Write-Host "    OK  $texte" -ForegroundColor Green }
function Write-Erreur([string]$texte){ Write-Host "    ERREUR  $texte" -ForegroundColor Red }

function Get-AppInfo([string]$dossier) {
  $fichier = Join-Path $dossier 'app.json'
  try {
    $json = Get-Content -LiteralPath $fichier -Raw -Encoding UTF8 | ConvertFrom-Json
    $nom = $json.name
    if ($nom -and $nom.fr) { $nom = $nom.fr } elseif ($nom -and $nom.en) { $nom = $nom.en }
    [pscustomobject]@{ Id = $json.id; Version = $json.version; Nom = [string]$nom; Dossier = $dossier }
  } catch {
    [pscustomobject]@{ Id = '?'; Version = '?'; Nom = '(app.json illisible)'; Dossier = $dossier }
  }
}

function Find-AppsHomey([string]$racine) {
  Get-ChildItem -LiteralPath $racine -Recurse -Depth 3 -Filter 'app.json' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '\\(\.homeycompose|\.homeybuild|node_modules|\.git)\\' } |
    ForEach-Object { Get-AppInfo $_.DirectoryName } |
    Sort-Object Dossier
}

# --- 1. Outils -------------------------------------------------------------
Write-Etape 'Vérification des outils'
# Lancé « en tant qu'administrateur », le CLI Homey part de C:\Windows\System32 et tente
# de copier des fichiers Windows dans l'app (erreur EBUSY). Il n'a pas besoin de ces droits.
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($admin) {
  Write-Erreur "Ce script est lancé en tant qu'administrateur. Ferme cette fenêtre et relance-le par un simple double-clic (sans « Exécuter en tant qu'administrateur »)."
  exit 1
}
Write-Ok 'Lancé sans droits administrateur'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Erreur "Node.js n'est pas installé. Installe-le depuis https://nodejs.org (version LTS), puis relance."
  exit 1
}
Write-Ok "Node $(node -v)"

if (-not (Get-Command homey -ErrorAction SilentlyContinue)) {
  Write-Host '    Le CLI Homey est absent : installation avec « npm install -g homey »...' -ForegroundColor Yellow
  npm install -g homey
  if ($LASTEXITCODE -ne 0 -or -not (Get-Command homey -ErrorAction SilentlyContinue)) {
    Write-Erreur "Installation du CLI Homey impossible. Lance « npm install -g homey » à la main."
    exit 1
  }
}
Write-Ok "CLI Homey $(homey --version)"

# --- 2. Compte Athom -------------------------------------------------------
Write-Etape 'Connexion au compte Homey'
$moi = (homey whoami 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $moi -notmatch '@') {
  Write-Host '    Tu n''es pas connecté. Une page de connexion Homey va s''ouvrir dans ton navigateur.' -ForegroundColor Yellow
  homey login
  if ($LASTEXITCODE -ne 0) { Write-Erreur 'Connexion annulée ou impossible.'; exit 1 }
  $moi = (homey whoami 2>&1 | Out-String).Trim()
}
Write-Ok $moi

# --- 3. Choix de l'app -----------------------------------------------------
if (-not $Path) {
  if (-not $Racine) {
    # Remonte jusqu'au dossier qui contient les dossiers « projet ... » (ex. Documents).
    $d = Get-Item -LiteralPath $PSScriptRoot
    while ($d -and -not (Get-ChildItem -LiteralPath $d.FullName -Directory -Filter 'projet *' -ErrorAction SilentlyContinue)) { $d = $d.Parent }
    $Racine = if ($d) { $d.FullName } else { Split-Path -Parent (Split-Path -Parent $PSScriptRoot) }
  }
  Write-Etape "Recherche des apps Homey dans $Racine"
  $apps = @(Find-AppsHomey $Racine)
  if ($apps.Count -eq 0) { Write-Erreur 'Aucune app Homey (app.json) trouvée.'; exit 1 }

  for ($i = 0; $i -lt $apps.Count; $i++) {
    $a = $apps[$i]
    $relatif = $a.Dossier.Substring($Racine.Length).TrimStart('\')
    Write-Host ("  [{0,2}] {1,-28} v{2,-8} {3}" -f ($i + 1), $a.Id, $a.Version, $relatif)
  }
  if ($Lister) { exit 0 }
  Write-Host ''
  $choix = Read-Host 'Numéro de l''app à installer (Entrée pour annuler)'
  if (-not $choix) { Write-Host 'Annulé.'; exit 0 }
  $n = 0
  if (-not [int]::TryParse($choix, [ref]$n) -or $n -lt 1 -or $n -gt $apps.Count) {
    Write-Erreur "Choix invalide : $choix"; exit 1
  }
  $Path = $apps[$n - 1].Dossier
}

$Path = (Resolve-Path -LiteralPath $Path).Path
if (-not (Test-Path -LiteralPath (Join-Path $Path 'app.json'))) {
  Write-Erreur "Pas de app.json dans $Path : ce n'est pas une app Homey."
  exit 1
}
$app = Get-AppInfo $Path
Write-Etape "App choisie : $($app.Nom) ($($app.Id) v$($app.Version))"
Write-Host "    $Path"
# Le CLI Homey et npm travaillent depuis le dossier courant : on se place dans celui de l'app.
Set-Location -LiteralPath $Path
[Environment]::CurrentDirectory = $Path

# --- 4. Validation ---------------------------------------------------------
if (-not $SansValidation) {
  Write-Etape 'Validation (homey app validate --level debug)'
  homey app validate --level debug --path "$Path"
  if ($LASTEXITCODE -ne 0) {
    Write-Erreur 'La validation a échoué : corrige les erreurs ci-dessus (ou relance avec -SansValidation).'
    exit 1
  }
  Write-Ok 'App valide'
}
if ($ValiderSeulement) { Write-Host ''; Write-Host 'Validation seule : rien n''a été installé.' -ForegroundColor Green; exit 0 }

# --- 5. Installation -------------------------------------------------------
Write-Etape 'Installation sur la Homey (homey app install)'
$installArgs = @('app', 'install', '--path', $Path)
if ($Propre) { $installArgs += '--clean' }
# Le CLI Homey peut afficher une erreur (« × ... ») tout en sortant avec le code 0 :
# on vérifie donc qu'il annonce bien « successfully installed ».
$sortie = homey @installArgs 2>&1 | ForEach-Object { $ligne = "$_"; Write-Host $ligne; $ligne }
$reussi = ($sortie -join "`n") -match 'successfully installed'
if ($LASTEXITCODE -ne 0 -or -not $reussi) {
  Write-Erreur "L'installation a échoué (voir les messages ci-dessus). Vérifie que la Homey est allumée et joignable."
  exit 1
}
Write-Host ''
Write-Host "Terminé : $($app.Nom) v$($app.Version) est installée sur ta Homey." -ForegroundColor Green
exit 0
