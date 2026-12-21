#!/usr/bin/env bash
# VeriCordon local setup for Linux and macOS.
# Installs dependencies, creates .env, runs migrations and optionally seeds demo data.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "[setup] checking Node.js..."
node -e "const [maj, min] = process.versions.node.split('.').map(Number); if (maj < 22 || (maj === 22 && min < 5)) { console.error('Node.js >= 22.5 is required (found ' + process.versions.node + ')'); process.exit(1); }"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "[setup] created .env from .env.example"
fi

echo "[setup] installing npm dependencies..."
npm install

echo "[setup] applying database migrations..."
npm run db:migrate

read -r -p "Seed demo user, organisation and agent? [y/N] " answer
if [ "${answer:-}" = "y" ] || [ "${answer:-}" = "Y" ]; then
  npm run seed
fi

echo ""
echo "Setup complete."
echo "Local tools (optional):"
echo "  OPA binary:   place 'opa' at .tools/bin/opa or set OPA_BIN / OPA_URL"
echo "  Foundry:      place 'anvil' and 'forge' at .tools/bin/ or install Foundry"
echo ""
echo "Start the app:"
echo "  npm run chain:local   # terminal 1: local chain + contract deployment (optional)"
echo "  npm run dev           # terminal 2: API :4000, gateway :4010, web :5173"
echo "  or: docker compose up --build"
