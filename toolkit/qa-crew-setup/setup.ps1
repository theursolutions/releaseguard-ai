# QA Crew setup for Windows. QA-Crew-Setup.cmd runs this; it needs no admin rights and installs for this user only.
#   1. Node.js, private to QA Crew, checked against the official SHA-256 checksum from nodejs.org
#   2. Claude Code, with Anthropic's official installer (skipped when it is already installed)
#   3. setup.js from GitHub, which installs the toolkit, the qa-crew plugin, the test browser and the QA Crew icon
# Running it again updates QA Crew and keeps the QA's apps, test cases, test accounts and reports.
#
# For testing: QA_CREW_HOME (install folder), QA_CREW_SOURCE (a local toolkit folder instead of GitHub),
# QA_CREW_REPO and QA_CREW_REF (another repository or branch), QA_CREW_SETUP_ARGS (more setup.js options, such as --no-start).

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

$Repo = if ($env:QA_CREW_REPO) { $env:QA_CREW_REPO } else { 'theursolutions/releaseguard-ai' }
$Ref = if ($env:QA_CREW_REF) { $env:QA_CREW_REF } else { 'main' }
$Base = if ($env:QA_CREW_HOME) { $env:QA_CREW_HOME } else { Join-Path $env:LOCALAPPDATA 'QA-Crew' }
$NodeRelease = 'https://nodejs.org/dist/latest-v24.x'

function Step([string]$Text) { Write-Host "  > $Text" }
function Stop-Setup([string]$Text) {
  Write-Host ''
  Write-Host "  Setup stopped: $Text" -ForegroundColor Red
  exit 1
}

Write-Host ''
Write-Host '  QA Crew setup' -ForegroundColor Cyan
Write-Host "  Installing into $Base (only for you; no admin rights needed)"
Write-Host ''

try {
  New-Item -ItemType Directory -Force -Path $Base, (Join-Path $Base 'download') | Out-Null

  # 1. Node.js
  $node = Join-Path $Base 'node\node.exe'
  if (-not (Test-Path $node)) {
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
    Step "Downloading Node.js ($arch)"
    $sums = (Invoke-WebRequest -UseBasicParsing "$NodeRelease/SHASUMS256.txt").Content
    if ($sums -is [byte[]]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }
    $match = [regex]::Match($sums, "(?m)^([0-9a-f]{64})\s+(node-v[\d.]+-win-$arch\.zip)\s*$")
    if (-not $match.Success) { Stop-Setup 'Could not find Node.js for this computer on nodejs.org.' }
    $file = $match.Groups[2].Value
    $zip = Join-Path $Base "download\$file"
    Invoke-WebRequest -UseBasicParsing "$NodeRelease/$file" -OutFile $zip
    $hash = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLowerInvariant()
    if ($hash -ne $match.Groups[1].Value) {
      Remove-Item -Force $zip
      Stop-Setup 'The Node.js download was damaged (its checksum does not match). Run setup again.'
    }
    $unpacked = Join-Path $Base 'download\node'
    if (Test-Path $unpacked) { Remove-Item -Recurse -Force $unpacked }
    New-Item -ItemType Directory -Force -Path $unpacked | Out-Null
    $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
    if (Test-Path $tar) {
      & $tar -xf $zip -C $unpacked
      if ($LASTEXITCODE -ne 0) { Stop-Setup 'Could not unpack Node.js.' }
    } else {
      Expand-Archive -Path $zip -DestinationPath $unpacked -Force
    }
    $inner = Get-ChildItem -Directory $unpacked | Select-Object -First 1
    $nodeDir = Join-Path $Base 'node'
    if (Test-Path $nodeDir) { Remove-Item -Recurse -Force $nodeDir }
    Move-Item $inner.FullName $nodeDir
    Remove-Item -Recurse -Force $unpacked, $zip
  }

  # 2. Claude Code
  $claude = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
  if (-not (Test-Path $claude) -and -not (Get-Command claude -ErrorAction SilentlyContinue)) {
    Step "Installing Claude Code (Anthropic's official installer)"
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command 'irm https://claude.ai/install.ps1 | iex'
    if (-not (Test-Path $claude) -and -not (Get-Command claude -ErrorAction SilentlyContinue)) {
      Stop-Setup 'Claude Code did not install. Check the internet connection and run setup again.'
    }
  }

  # 3. Everything else
  $setup = Join-Path $Base 'setup.js'
  $extra = @()
  if ($env:QA_CREW_SOURCE) {
    Copy-Item -Force (Join-Path $env:QA_CREW_SOURCE 'qa-crew-setup\setup.js') $setup
    $extra = @('--source', $env:QA_CREW_SOURCE)
  } else {
    Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/$Repo/$Ref/toolkit/qa-crew-setup/setup.js" -OutFile $setup
  }
} catch {
  Stop-Setup "$($_.Exception.Message) Check the internet connection and run setup again."
}

if ($env:QA_CREW_SETUP_ARGS) { $extra += $env:QA_CREW_SETUP_ARGS -split '\s+' | Where-Object { $_ } }
& $node $setup --base $Base --repo $Repo --ref $Ref @extra
exit $LASTEXITCODE
