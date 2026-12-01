# Install the FutureOS connector for magpie from GitHub in one command: add the
# plugin, set up magpie's provider inside FutureOS, and pin the setting magpie
# may write. Windows counterpart of install.sh.
#
#   .\install.ps1                 set up FutureOS and pin it (quit FutureOS first)
#   .\install.ps1 -Uninstall      remove the plugin and put FutureOS back as it was
#   .\install.ps1 -List           show what is set up now, change nothing
#   .\install.ps1 -DryRun         say what would change, write nothing
#   .\install.ps1 -NoModels       keep FutureOS's model list as it is
#   .\install.ps1 -Link           also put a `magpie` command on PATH (WindowsApps)
#   .\install.ps1 -Magpie <path>  where magpie.exe is
#   .\install.ps1 -Gateway <url>  magpie's gateway if it is not 127.0.0.1:3425/v1
#
# The one-liner `irm ... | iex` runs this without parameters; clone the repo for
# the switches above.
#
# NOT RUN ON A REAL WINDOWS MACHINE YET. The shell script beside it is tested on
# macOS; this one follows the same steps and its own path conventions, but treat
# it as reviewed, not proven.
#
# Why a script at all: magpie runs agent plugins in moejs, with no fs and no
# process.env, so a plugin can neither read FutureOS's files nor create a
# provider. FutureOS also spreads the job over models.json (the provider),
# auth.json (its key) and settings.json (which model is the default), while
# magpie writes exactly one file.
param(
  [switch]$List,
  [switch]$Uninstall,
  [switch]$DryRun,
  [switch]$NoModels,
  [switch]$Force,
  [switch]$Link,
  [string]$Magpie,
  [string]$Spec = "github:YaoYinYing/futureos-connector",
  [string]$Gateway,
  [string]$Key
)

$ErrorActionPreference = "Stop"
$Name = "futureos-connector"
$Agent = "futureos"

function Say($s) { Write-Host $s }
function Die($s) { Write-Host "install.ps1: $s" -ForegroundColor Red; exit 1 }

function Resolve-Magpie {
  if ($Magpie) {
    if (-not (Test-Path $Magpie)) { Die "-Magpie $Magpie does not exist" }
    return (Resolve-Path $Magpie).Path
  }
  foreach ($cmd in @("magpie", "magpie-cli", "magpie.exe", "magpie-cli.exe")) {
    $c = Get-Command $cmd -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
  }
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA "Programs\magpie\magpie.exe"),
    (Join-Path $env:LOCALAPPDATA "magpie\magpie.exe"),
    (Join-Path $env:ProgramFiles "magpie\magpie.exe"),
    (Join-Path ${env:ProgramFiles(x86)} "magpie\magpie.exe"),
    (Join-Path $env:USERPROFILE "magpie\magpie.exe"),
    (Join-Path $env:USERPROFILE "Downloads\magpie.exe")
  )
  foreach ($p in $candidates) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  # a downloaded release lands under Downloads with its version in the name
  $found = Get-ChildItem -Path (Join-Path $env:USERPROFILE "Downloads") -Filter "magpie*.exe" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($found) { return $found.FullName }
  return $null
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Die "node is not on PATH — install Node.js 18 or newer, then run this again"
}

$MagpiePath = Resolve-Magpie
if (-not $MagpiePath) {
  Die "no magpie found. Looked on PATH, then in %LOCALAPPDATA%\Programs\magpie, %ProgramFiles%\magpie and Downloads.`n  Point at it with:  .\install.ps1 -Magpie 'C:\path\to\magpie.exe'"
}
Say "→ magpie: $MagpiePath"

# FutureOS's Agent is the only writer of models.json and auth.json: a provider
# written underneath a running Agent is lost at its next save.
if (-not $Force) {
  $running = Get-Process -Name "futureos", "future", "FutureOS" -ErrorAction SilentlyContinue
  if ($running) {
    Die "FutureOS is running (pid $($running[0].Id)), and its Agent is the only writer of models.json / auth.json.`n  Quit FutureOS (from the tray), then run this again. -Force writes anyway."
  }
}

# the flags that belong to tools/pin-slot.mjs
$pinArgs = @()
if ($Uninstall) { $pinArgs += "--uninstall" }
if ($List) { $pinArgs += "--list" }
if ($DryRun) { $pinArgs += "--dry-run" }
if ($NoModels) { $pinArgs += "--no-models" }
if ($Force) { $pinArgs += "--force" }
if ($Gateway) { $pinArgs += @("--gateway", $Gateway) }
if ($Key) { $pinArgs += @("--key", $Key) }

if ($Link -and (-not $List) -and (-not $DryRun)) {
  $binDir = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps"
  if (Test-Path $binDir) {
    $shim = Join-Path $binDir "magpie.cmd"
    Set-Content -Path $shim -Encoding ASCII -Value "@echo off`r`n`"$MagpiePath`" %*"
    Say "→ linked $shim → $MagpiePath"
  } else {
    Say "  note: $binDir is missing; skipping -Link"
  }
}

if (-not $List -and -not $DryRun) {
  Say "→ installing $Spec"
  & $MagpiePath plugin add $Spec
  if ($LASTEXITCODE -ne 0) { Die "magpie plugin add failed" }
}

# magpie loads plugins from its own folder, so that copy is the slot.js it reads
$cfg = if ($env:MAGPIE_CONFIG_DIR) { $env:MAGPIE_CONFIG_DIR } else { Join-Path $env:USERPROFILE ".config\magpie" }
$nm = Join-Path $cfg "plugins\node_modules"
$pluginDir = $null
if (Test-Path $nm) {
  foreach ($dir in Get-ChildItem $nm -Directory) {
    $pkgFile = Join-Path $dir.FullName "package.json"
    if (Test-Path $pkgFile) {
      try {
        if ((Get-Content $pkgFile -Raw | ConvertFrom-Json).name -eq $Name) { $pluginDir = $dir.FullName; break }
      } catch {}
    }
  }
}
if (-not $pluginDir) { Die "could not find the installed $Name under $nm" }

Say "→ plugin lives at $pluginDir"
Say "→ setting up magpie's provider inside FutureOS"
& node (Join-Path $pluginDir "tools\pin-slot.mjs") @pinArgs
if ($LASTEXITCODE -ne 0) { Die "setup failed (see above)" }

if ($List -or $DryRun) { exit 0 }

& $MagpiePath plugin off $Name 2>$null | Out-Null
& $MagpiePath plugin on $Name 2>$null | Out-Null

Say ""
Say "Done. Start FutureOS, then in magpie → Agents → the FutureOS row, pick a model."
Say "FutureOS reads defaultModel when a session starts: send the next message or open a new session."
Say "Undo: pick FutureOS's previous model in that row, or `"$MagpiePath`" $Agent default."
