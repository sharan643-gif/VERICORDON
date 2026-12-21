#!/bin/sh
# Start a local Anvil chain, deploy the VeriCordon contracts with Foundry,
# write /data/deployments.json for the API, then keep Anvil in the foreground.
set -eu

RPC_URL="http://127.0.0.1:8545"
CHAIN_ID="${CHAIN_ID:-31337}"
DATA_DIR="${DATA_DIR:-/data}"
# Public, well-known Anvil development account #0. Local use only.
DEPLOYER_KEY="${DEPLOYER_PRIVATE_KEY:-0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80}"

mkdir -p "$DATA_DIR"

echo "[chain] starting anvil on chain id $CHAIN_ID"
anvil --host 0.0.0.0 --port 8545 --chain-id "$CHAIN_ID" --silent &
ANVIL_PID=$!

cleanup() {
  kill "$ANVIL_PID" 2>/dev/null || true
}
trap cleanup INT TERM

# Wait for the RPC endpoint.
i=0
until cast chain-id --rpc-url "$RPC_URL" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then
    echo "[chain] anvil did not become ready" >&2
    exit 1
  fi
  sleep 0.5
done

cd /contracts
echo "[chain] deploying contracts"
forge script script/Deploy.s.sol:Deploy --rpc-url "$RPC_URL" --private-key "$DEPLOYER_KEY" --broadcast

BROADCAST="/contracts/broadcast/Deploy.s.sol/${CHAIN_ID}/run-latest.json"

extract_address() {
  name="$1"
  grep -A8 "\"contractName\": \"$name\"" "$BROADCAST" \
    | grep -m1 '"contractAddress"' \
    | sed -E 's/.*"(0x[0-9a-fA-F]+)".*/\1/'
}

REGISTRY="$(extract_address TaskCapsuleRegistry)"
REVOCATION="$(extract_address CapsuleRevocationRegistry)"
ANCHOR="$(extract_address ReceiptAnchor)"

if [ -z "$REGISTRY" ] || [ -z "$REVOCATION" ] || [ -z "$ANCHOR" ]; then
  echo "[chain] could not read deployed contract addresses from $BROADCAST" >&2
  exit 1
fi

cat > "$DATA_DIR/deployments.json" <<EOF
{
  "chainId": ${CHAIN_ID},
  "name": "Anvil Local (Docker)",
  "rpcUrl": "${RPC_URL}",
  "registry": "${REGISTRY}",
  "revocationRegistry": "${REVOCATION}",
  "receiptAnchor": "${ANCHOR}",
  "deployer": null,
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF

echo "[chain] contracts deployed; addresses written to $DATA_DIR/deployments.json"
wait "$ANVIL_PID"
