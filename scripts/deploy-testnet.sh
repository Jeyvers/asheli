#!/usr/bin/env bash
# Builds the escrow contract, deploys it to Stellar testnet, allowlists USDC and XLM,
# and writes web/src/generated/deployment.json for the web app.
#
# Usage: scripts/deploy-testnet.sh [admin-key-name]
# The admin key also acts as arbiter and fee recipient until you call set_arbiter / set_fee.
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
ADMIN=${1:-asheli-admin}
FEE_BPS=${FEE_BPS:-100}   # 1%
USDC_ISSUER=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5  # Circle testnet USDC
WASM=target/wasm32v1-none/release/asheli_escrow.wasm
OUT=web/src/generated/deployment.json

stellar contract build

if ! stellar keys address "$ADMIN" >/dev/null 2>&1; then
  echo "Creating and funding testnet key '$ADMIN'"
  stellar keys generate "$ADMIN" --network "$NETWORK" --fund
fi
ADMIN_ADDR=$(stellar keys address "$ADMIN")

asset_sac() {
  # Deploys the asset's Stellar Asset Contract if it isn't already, then prints its id.
  stellar contract asset deploy --asset "$1" --source "$ADMIN" --network "$NETWORK" >/dev/null 2>&1 || true
  stellar contract id asset --asset "$1" --network "$NETWORK"
}
USDC_SAC=$(asset_sac "USDC:$USDC_ISSUER")
XLM_SAC=$(asset_sac native)

CONTRACT_ID=$(stellar contract deploy --wasm "$WASM" --source "$ADMIN" --network "$NETWORK" --alias asheli-escrow \
  -- --admin "$ADMIN_ADDR" --arbiter "$ADMIN_ADDR" --fee_to "$ADMIN_ADDR" --fee_bps "$FEE_BPS")

for T in "$USDC_SAC" "$XLM_SAC"; do
  stellar contract invoke --id "$CONTRACT_ID" --source "$ADMIN" --network "$NETWORK" --send yes \
    -- set_token --token "$T" --allowed true >/dev/null
done

SPEC=$(stellar contract info interface --wasm "$WASM" --output xdr-base64)

cat > "$OUT" <<JSON
{
  "network": "$NETWORK",
  "networkPassphrase": "Test SDF Network ; September 2015",
  "rpcUrl": "https://soroban-testnet.stellar.org",
  "contractId": "$CONTRACT_ID",
  "arbiter": "$ADMIN_ADDR",
  "tokens": {
    "USDC": { "id": "$USDC_SAC", "decimals": 7, "issuer": "$USDC_ISSUER" },
    "XLM": { "id": "$XLM_SAC", "decimals": 7 }
  },
  "spec": "$SPEC"
}
JSON

echo
echo "Escrow deployed: $CONTRACT_ID"
echo "Admin/arbiter:   $ADMIN_ADDR"
echo "Wrote $OUT"
