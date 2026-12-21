# Blockchain

VeriCordon uses three Solidity contracts compiled and tested with Foundry (Solc 0.8.28,
Cancun EVM). The chain provides tamper-evident commitments, not enforcement: authorization
never depends on chain availability.

## Contracts

### `TaskCapsuleRegistry`

- `registerCapsule(capsuleId, authorizationHash, issuer, policyHash, expiry)` — stores the
  capsule hash, issuer address, policy hash and expiry.
- Rejects zero values and duplicate registrations.
- Owner manages registrars.
- Emits an event with capsule id, issuer, authorization hash, policy hash and expiry.

### `CapsuleRevocationRegistry`

- `revokeCapsule(capsuleId, reason)` — records the revocation identity and reason.
- Rejects zero id and duplicate revocations.
- Owner manages revokers; emits a revocation event.

### `ReceiptAnchor`

- `anchorBatch(batchId, merkleRoot, fromSeq, toSeq, leafCount)` — stores a Merkle root with
  sequence boundaries and leaf count.
- `verifyInclusion(batchId, leaf, proof[])` — verifies a Merkle inclusion proof on-chain.
- Rejects invalid input and duplicate batches.
- Owner manages anchorers; emits an anchor event.

No personal data, credentials, full tool arguments or confidential documents are stored.
Only hashes and minimal metadata are written.

## Local development

```bash
npm run contracts:build     # compile and export ABIs to contracts/abi
npm run contracts:test      # run Foundry tests (17 tests)
npm run chain:local         # start Anvil, deploy contracts, write data/deployments.local.json
```

`npm run chain:local` starts `anvil` on `127.0.0.1:8545` (chain id 31337), runs
`forge script script/Deploy.s.sol:Deploy --broadcast` and writes the deployment addresses.
The API picks up `data/deployments.local.json` automatically. The UI shows the chain as
local.

## Testnet deployment

```bash
node scripts/contracts.mjs deploy --rpc-url "$CHAIN_RPC_URL" --private-key "$DEPLOYER_PRIVATE_KEY" --broadcast
```

Set `CHAIN_ID`, `CHAIN_RPC_URL`, the three contract address variables,
`CHAIN_RELAYER_PRIVATE_KEY` and `CHAIN_EXPLORER_URL`. Use only addresses from your own
deployment output. The application never invents addresses or transactions.

## How the application uses the contracts

- Capsule creation sends a registration transaction asynchronously; status is stored in the
  capsule/blockchain tables and shown in the UI.
- Revocation sends a revocation transaction.
- Completed receipts are batched. The Merkle root and sequence range are anchored with a
  transaction. Failed anchoring is recorded and can be retried from the UI/API.
- Receipt verification checks: offline Ed25519 signature and Merkle proof, ledger match, and —
  when the batch is anchored — the on-chain Merkle root and on-chain inclusion proof.

## Keys and secrets

The relayer private key is read from `CHAIN_RELAYER_PRIVATE_KEY` (or `DEPLOYER_PRIVATE_KEY`
for local Anvil). It is never stored in the database or returned by the API. Local Anvil
uses the well-known public development key from Anvil account #0; never use it with real
funds.

## Environment availability

If contract addresses or the RPC are missing or unreachable, the API reports the chain as
`unavailable`, batches remain `pending`/`failed`, and all other functionality continues.
