<#
.SYNOPSIS
  Starts SHADE locally so you can click through it: the admin on :3000 and the site on :4321.

.DESCRIPTION
  Does everything a fresh checkout needs, then runs the apps in this terminal:
  1. Starts the dev Postgres from docker-compose.yml (your content stays in its volume).
  2. Creates .env from .env.example with a random APP_SECRET, if there is none.
  3. Runs `pnpm install` if node_modules is missing.
  4. Applies the database migrations.
  5. Asks for the first admin's email and name (and password) if the database has no users yet.
  6. Starts the admin and the site (with .env's values, which Astro would not read from the repo root), and
     opens the admin in your browser once it answers. Without SHADE_API_TOKEN it says how to create one.
  Ctrl+C stops the apps. Postgres keeps running; `docker compose stop` stops it.

.PARAMETER NoBrowser
  Do not open the admin in the browser.

.PARAMETER Install
  Run `pnpm install` even when node_modules exists (after pulling new dependencies).

.EXAMPLE
  ./scripts/start.ps1
#>
param(
  [switch]$NoBrowser,
  [switch]$Install
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$adminUrl = 'http://localhost:3000'
$siteUrl = 'http://localhost:4321'

function Write-Step([string]$text) {
  Write-Host ''
  Write-Host "==> $text" -ForegroundColor Cyan
}

function Stop-WithError([string]$text) {
  Write-Host $text -ForegroundColor Red
  exit 1
}

Write-Step 'Postgres (docker compose)'
docker info *> $null
if ($LASTEXITCODE -ne 0) { Stop-WithError 'Docker is not running. Start Docker Desktop and try again.' }
docker compose up -d --wait postgres
if ($LASTEXITCODE -ne 0) { Stop-WithError 'Postgres did not start.' }

if (-not (Test-Path '.env')) {
  Write-Step 'Creating .env from .env.example'
  $secret = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
  (Get-Content '.env.example' -Raw) -replace '(?m)^APP_SECRET=.*$', "APP_SECRET=$secret" |
    Set-Content '.env' -NoNewline
}

if ($Install -or -not (Test-Path 'node_modules')) {
  Write-Step 'pnpm install'
  pnpm install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) {
    Stop-WithError 'pnpm install failed. If a Nuxt module "could not be loaded", delete every node_modules folder and run this script again.'
  }
}

Write-Step 'Database migrations'
pnpm db:migrate
if ($LASTEXITCODE -ne 0) { Stop-WithError 'The migrations failed; see the output above.' }

$users = docker compose exec -T postgres psql -U shade -d shade -tAc 'select count(*) from users'
if ($LASTEXITCODE -ne 0) { Stop-WithError 'Could not count the users in the database.' }
if ([int]$users -eq 0) {
  Write-Step 'First admin'
  Write-Host 'The database has no users yet. Create the admin you will sign in with.'
  $email = Read-Host 'Email'
  $name = Read-Host 'Name'
  # create-admin prompts for the password itself, without echo.
  pnpm --filter @shadecms/admin create-admin --email $email --name $name
  if ($LASTEXITCODE -ne 0) { Stop-WithError 'Creating the admin failed; see the output above.' }
}

# The admin reads .env itself (--dotenv); the site does not, so pass the values on through the environment.
# Empty values are left out, so the site's defaults apply.
foreach ($line in Get-Content '.env') {
  if ($line -match '^\s*([A-Z0-9_]+)=(.+)$') { Set-Item "env:$($Matches[1])" $Matches[2].Trim() }
}

# Local media storage, relative to apps/admin; it only appears on the first upload, and the admin logs an error until then.
if ($env:STORAGE_DRIVER -ne 's3') {
  $uploads = if ($env:STORAGE_LOCAL_ROOT) { $env:STORAGE_LOCAL_ROOT } else { '.data/uploads' }
  New-Item -ItemType Directory -Force (Join-Path 'apps/admin' $uploads) | Out-Null
}

$tokenMissing = -not $env:SHADE_API_TOKEN
if (-not $NoBrowser) {
  # Opens the admin once it answers; the first start compiles for a while.
  $opener = Start-Job -ArgumentList $adminUrl -ScriptBlock {
    param($url)
    for ($i = 0; $i -lt 180; $i++) {
      try {
        Invoke-WebRequest "$url/health" -UseBasicParsing -TimeoutSec 2 | Out-Null
        Start-Process $url
        return
      } catch { Start-Sleep -Seconds 1 }
    }
  }
}

Write-Step 'Starting the apps (Ctrl+C to stop)'
Write-Host "  Admin: $adminUrl"
Write-Host "  Site:  $siteUrl"
if ($tokenMissing) {
  Write-Host ''
  Write-Host 'The site needs a read token before it can show content. Once the admin is up:' -ForegroundColor Yellow
  Write-Host '  1. Sign in, open API tokens and create a token with the "read" scope.' -ForegroundColor Yellow
  Write-Host '  2. Put it in .env as SHADE_API_TOKEN=..., then stop (Ctrl+C) and run this script again.' -ForegroundColor Yellow
  Write-Host 'The site also needs a published home page (a page with an empty address).' -ForegroundColor Yellow
}
try {
  pnpm --parallel --filter './apps/*' dev
} finally {
  if ($opener) { Remove-Job $opener -Force }
  Write-Host ''
  Write-Host 'Apps stopped. Postgres is still running; `docker compose stop` stops it.' -ForegroundColor Yellow
}
