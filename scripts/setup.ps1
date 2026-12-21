# VeriCordon local setup for Windows PowerShell.
# Installs dependencies, creates .env, runs migrations and optionally seeds demo data.
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "[setup] checking Node.js..."
node -e "const [maj, min] = process.versions.node.split('.').map(Number); if (maj < 22 || (maj === 22 && min < 5)) { console.error('Node.js >= 22.5 is required (found ' + process.versions.node + ')'); process.exit(1); }"
if ($LASTEXITCODE -ne 0) { throw "Node.js 22.5 or newer is required." }

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[setup] created .env from .env.example"
}

Write-Host "[setup] installing npm dependencies..."
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install failed." }

Write-Host "[setup] applying database migrations..."
npm run db:migrate
if ($LASTEXITCODE -ne 0) { throw "database migration failed." }

$answer = Read-Host "Seed demo user, organisation and agent? [y/N]"
if ($answer -eq "y" -or $answer -eq "Y") {
  npm run seed
}

Write-Host ""
Write-Host "Setup complete."
Write-Host "Local tools (optional):"
Write-Host "  OPA binary:   place opa.exe at .tools\bin\opa.exe or set OPA_BIN / OPA_URL"
Write-Host "  Foundry:      place anvil.exe and forge.exe at .tools\bin\ or install Foundry"
Write-Host ""
Write-Host "Start the app:"
Write-Host "  npm run chain:local   # terminal 1: local chain + contract deployment (optional)"
Write-Host "  npm run dev           # terminal 2: API :4000, gateway :4010, web :5173"
Write-Host "  or: docker compose up --build"
