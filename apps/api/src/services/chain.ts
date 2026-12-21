import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseAbi,
  decodeEventLog,
  type Hex,
  type PublicClient,
  type WalletClient,
  type Account,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sha256Hex } from '@vericordon/crypto';
import type { AppContext } from '../context';

export const REGISTRY_ABI = parseAbi([
  'function registerCapsule(bytes32 capsuleId, bytes32 payloadHash, address issuer, bytes32 issuerKeyId, bytes32 policyHash, uint64 expiresAt)',
  'function getCapsule(bytes32 capsuleId) view returns (bytes32 payloadHash, address issuer, bytes32 issuerKeyId, bytes32 policyHash, uint64 expiresAt, uint64 registeredAt)',
  'function isRegistered(bytes32 capsuleId) view returns (bool)',
  'event CapsuleRegistered(bytes32 indexed capsuleId, bytes32 payloadHash, address indexed issuer, bytes32 issuerKeyId, bytes32 policyHash, uint64 expiresAt, uint64 registeredAt)',
]);

export const REVOCATION_ABI = parseAbi([
  'function revokeCapsule(bytes32 capsuleId, address revokedBy, bytes32 reasonHash)',
  'function isRevoked(bytes32 capsuleId) view returns (bool)',
  'function getRevocation(bytes32 capsuleId) view returns (address revokedBy, uint64 revokedAt, bytes32 reasonHash)',
  'event CapsuleRevoked(bytes32 indexed capsuleId, address indexed revokedBy, bytes32 reasonHash, uint64 revokedAt)',
]);

export const ANCHOR_ABI = parseAbi([
  'function anchorBatch(bytes32 batchId, bytes32 merkleRoot, bytes32 orgId, uint64 fromSeq, uint64 toSeq, uint64 leafCount)',
  'function getBatch(bytes32 batchId) view returns (bytes32 merkleRoot, bytes32 orgId, uint64 fromSeq, uint64 toSeq, uint64 leafCount, uint64 anchoredAt, address submitter)',
  'function hasAnchored(bytes32 batchId) view returns (bool)',
  'function verifyLeaf(bytes32 batchId, bytes32 leaf, bytes32[] proof) view returns (bool)',
  'event BatchAnchored(bytes32 indexed batchId, bytes32 indexed orgId, bytes32 merkleRoot, uint64 fromSeq, uint64 toSeq, uint64 leafCount, uint64 anchoredAt)',
]);

/** Convert an arbitrary identifier into a bytes32 commitment. */
export function toBytes32Id(id: string): Hex {
  return ('0x' + sha256Hex(id)) as Hex;
}

export function hashToBytes32(hashHex: string): Hex {
  const clean = hashHex.startsWith('0x') ? hashHex.slice(2) : hashHex;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) throw new Error('Hash is not 32 bytes');
  return ('0x' + clean.toLowerCase()) as Hex;
}

export interface ChainStatus {
  available: boolean;
  mode: 'local' | 'testnet' | 'unavailable';
  chainId: number;
  rpcUrl: string;
  explorerUrl: string | null;
  blockNumber: number | null;
  relayerAddress: string | null;
  contracts: { registry: string | null; revocationRegistry: string | null; receiptAnchor: string | null };
  error?: string;
}

export interface ChainAnchorResult {
  txHash: string | null;
  status: 'confirmed' | 'submitted' | 'failed';
  blockNumber: number | null;
  error: string | null;
}

export class ChainService {
  private publicClient: PublicClient | null = null;
  private walletClient: WalletClient | null = null;
  private account: Account | null = null;
  private available = false;
  private lastError: string | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private ctx: AppContext) {}

  private get cfg() {
    return this.ctx.config.chain;
  }

  private chainDef() {
    return defineChain({
      id: this.cfg.chainId,
      name: this.cfg.chainId === 31337 ? 'Anvil Local' : `Chain ${this.cfg.chainId}`,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [this.cfg.rpcUrl] } },
    });
  }

  async init(): Promise<void> {
    try {
      if (this.cfg.enabled) {
        this.publicClient = createPublicClient({ chain: this.chainDef(), transport: http(this.cfg.rpcUrl, { timeout: 5000 }) }) as PublicClient;
        if (this.cfg.relayerPrivateKey) {
          try {
            this.account = privateKeyToAccount(this.cfg.relayerPrivateKey as Hex);
            this.walletClient = createWalletClient({
              chain: this.chainDef(),
              transport: http(this.cfg.rpcUrl, { timeout: 10000 }),
              account: this.account,
            }) as WalletClient;
          } catch (e) {
            this.lastError = `Invalid relayer key: ${(e as Error).message}`;
          }
        }
        await this.ctx.db.query(
          `INSERT INTO chain_deployments (chain_id, name, rpc_url, registry_address, revocation_address, anchor_address)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (chain_id) DO UPDATE SET rpc_url = EXCLUDED.rpc_url, registry_address = EXCLUDED.registry_address,
             revocation_address = EXCLUDED.revocation_address, anchor_address = EXCLUDED.anchor_address`,
          [this.cfg.chainId, this.cfg.chainId === 31337 ? 'Anvil Local' : 'Configured Network', this.cfg.rpcUrl, this.cfg.registryAddress, this.cfg.revocationAddress, this.cfg.anchorAddress],
        );
      }
      await this.ping();
    } catch (e) {
      this.available = false;
      this.lastError = (e as Error).message;
    }
  }

  async ping(): Promise<boolean> {
    if (!this.cfg.enabled || !this.publicClient) {
      this.available = false;
      if (!this.lastError) this.lastError = 'No contract deployment configured';
      return false;
    }
    try {
      const id = await this.publicClient.getChainId();
      if (id !== this.cfg.chainId) throw new Error(`RPC chain id ${id} does not match configured chain id ${this.cfg.chainId}`);
      this.available = true;
      this.lastError = null;
      return true;
    } catch (e) {
      this.available = false;
      this.lastError = (e as Error).message;
      return false;
    }
  }

  async status(): Promise<ChainStatus> {
    let blockNumber: number | null = null;
    let available = this.available;
    if (available && this.publicClient) {
      try {
        blockNumber = Number(await this.publicClient.getBlockNumber());
        this.available = true;
      } catch (e) {
        available = false;
        this.available = false;
        this.lastError = (e as Error).message;
      }
    }
    return {
      available,
      mode: available ? this.cfg.mode : this.cfg.mode === 'unavailable' ? 'unavailable' : this.cfg.mode,
      chainId: this.cfg.chainId,
      rpcUrl: this.cfg.rpcUrl,
      explorerUrl: this.cfg.explorerUrl,
      blockNumber,
      relayerAddress: this.account?.address ?? null,
      contracts: {
        registry: this.cfg.registryAddress,
        revocationRegistry: this.cfg.revocationAddress,
        receiptAnchor: this.cfg.anchorAddress,
      },
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(fn, fn);
    this.writeQueue = run.catch(() => undefined);
    return run;
  }

  private async waitForReceipt(hash: Hex, timeoutMs = 15000): Promise<{ blockNumber: number } | null> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const r = await this.publicClient!.getTransactionReceipt({ hash });
        if (r) {
          if (r.status === 'reverted') throw new Error('Transaction reverted');
          return { blockNumber: Number(r.blockNumber) };
        }
      } catch (e: any) {
        if (String(e?.message ?? '').includes('reverted')) throw e;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    return null;
  }

  private async recordTx(orgId: string, kind: string, refId: string, contract: string): Promise<string> {
    const id = 'tx_' + sha256Hex(`${orgId}:${kind}:${refId}:${Date.now()}`).slice(0, 20);
    await this.ctx.db.query(
      `INSERT INTO blockchain_transactions (id, org_id, kind, ref_id, contract_address, status, chain_id) VALUES ($1,$2,$3,$4,$5,'pending',$6)`,
      [id, orgId, kind, refId, contract, this.cfg.chainId],
    );
    return id;
  }

  private async finalizeTx(
    txId: string,
    hash: string | null,
    result: ChainAnchorResult,
  ): Promise<ChainAnchorResult> {
    await this.ctx.db.query(
      `UPDATE blockchain_transactions SET tx_hash = $2, status = $3, block_number = $4, error = $5,
         confirmed_at = CASE WHEN $3 = 'confirmed' THEN now() ELSE confirmed_at END WHERE id = $1`,
      [txId, hash, result.status, result.blockNumber, result.error],
    );
    return result;
  }

  private async submit(
    orgId: string,
    kind: 'capsule_register' | 'capsule_revoke' | 'receipt_anchor',
    refId: string,
    contract: string,
    write: (wallet: WalletClient, account: Account) => Promise<Hex>,
  ): Promise<ChainAnchorResult> {
    const txId = await this.recordTx(orgId, kind, refId, contract);
    if (!this.available) await this.ping();
    if (!this.available || !this.publicClient || !this.walletClient || !this.account) {
      return this.finalizeTx(txId, null, {
        txHash: null,
        status: 'failed',
        blockNumber: null,
        error: this.lastError ?? 'Blockchain node is unavailable',
      });
    }
    try {
      return await this.serialize(async () => {
        const hash = await write(this.walletClient!, this.account!);
        await this.ctx.db.query(`UPDATE blockchain_transactions SET tx_hash = $2, status = 'submitted' WHERE id = $1`, [txId, hash]);
        try {
          const receipt = await this.waitForReceipt(hash);
          if (!receipt) {
            return this.finalizeTx(txId, hash, { txHash: hash, status: 'submitted', blockNumber: null, error: null });
          }
          this.ctx.hub.broadcast(orgId, {
            type: 'blockchain.updated',
            at: new Date().toISOString(),
            data: { kind, refId, txHash: hash, status: 'confirmed', blockNumber: receipt.blockNumber },
          });
          return this.finalizeTx(txId, hash, { txHash: hash, status: 'confirmed', blockNumber: receipt.blockNumber, error: null });
        } catch (e) {
          return this.finalizeTx(txId, hash, { txHash: hash, status: 'failed', blockNumber: null, error: (e as Error).message });
        }
      });
    } catch (e: any) {
      return this.finalizeTx(txId, null, { txHash: null, status: 'failed', blockNumber: null, error: e?.shortMessage ?? e?.message ?? String(e) });
    }
  }

  async registerCapsule(
    orgId: string,
    capsuleId: string,
    payloadHash: string,
    policyHash: string,
    issuerKeyId: string,
    expiresAt: string,
  ): Promise<ChainAnchorResult> {
    const address = this.cfg.registryAddress as Hex | null;
    if (!address || !this.cfg.enabled) {
      const txId = await this.recordTx(orgId, 'capsule_register', capsuleId, '');
      return this.finalizeTx(txId, null, { txHash: null, status: 'failed', blockNumber: null, error: 'No TaskCapsuleRegistry deployment configured' });
    }
    const res = await this.submit(orgId, 'capsule_register', capsuleId, address, (wallet, account) =>
      wallet.writeContract({
        address,
        abi: REGISTRY_ABI,
        functionName: 'registerCapsule',
        args: [
          toBytes32Id(capsuleId),
          hashToBytes32(payloadHash),
          account.address,
          toBytes32Id(issuerKeyId),
          hashToBytes32(policyHash || sha256Hex('')),
          BigInt(Math.floor(new Date(expiresAt).getTime() / 1000)),
        ],
        account,
        chain: this.chainDef(),
      }),
    );
    await this.ctx.db.query(`UPDATE task_capsules SET blockchain_status = $2, chain_tx_hash = COALESCE($3, chain_tx_hash), chain_ref = $4 WHERE id = $1`, [
      capsuleId,
      res.status === 'confirmed' ? 'confirmed' : res.status === 'submitted' ? 'submitted' : 'failed',
      res.txHash,
      toBytes32Id(capsuleId),
    ]);
    return res;
  }

  async revokeCapsule(orgId: string, capsuleId: string, reason: string): Promise<ChainAnchorResult> {
    const address = this.cfg.revocationAddress as Hex | null;
    if (!address || !this.cfg.enabled) {
      const txId = await this.recordTx(orgId, 'capsule_revoke', capsuleId, '');
      return this.finalizeTx(txId, null, { txHash: null, status: 'failed', blockNumber: null, error: 'No CapsuleRevocationRegistry deployment configured' });
    }
    return this.submit(orgId, 'capsule_revoke', capsuleId, address, (wallet, account) =>
      wallet.writeContract({
        address,
        abi: REVOCATION_ABI,
        functionName: 'revokeCapsule',
        args: [toBytes32Id(capsuleId), account.address, hashToBytes32(sha256Hex(reason || 'revoked'))],
        account,
        chain: this.chainDef(),
      }),
    );
  }

  async anchorBatch(
    orgId: string,
    batchId: string,
    merkleRootHex: string,
    fromSeq: number,
    toSeq: number,
    leafCount: number,
  ): Promise<ChainAnchorResult> {
    const address = this.cfg.anchorAddress as Hex | null;
    if (!address || !this.cfg.enabled) {
      const txId = await this.recordTx(orgId, 'receipt_anchor', batchId, '');
      return this.finalizeTx(txId, null, { txHash: null, status: 'failed', blockNumber: null, error: 'No ReceiptAnchor deployment configured' });
    }
    return this.submit(orgId, 'receipt_anchor', batchId, address, (wallet, account) =>
      wallet.writeContract({
        address,
        abi: ANCHOR_ABI,
        functionName: 'anchorBatch',
        args: [toBytes32Id(batchId), hashToBytes32(merkleRootHex), toBytes32Id(orgId), BigInt(fromSeq), BigInt(toSeq), BigInt(leafCount)],
        account,
        chain: this.chainDef(),
      }),
    );
  }

  async verifyLeafOnChain(batchId: string, leafHex: string, proofHashes: string[]): Promise<boolean | null> {
    if (!this.available) await this.ping();
    if (!this.available || !this.publicClient || !this.cfg.anchorAddress) return null;
    try {
      const ok = await this.publicClient.readContract({
        address: this.cfg.anchorAddress as Hex,
        abi: ANCHOR_ABI,
        functionName: 'verifyLeaf',
        args: [toBytes32Id(batchId), hashToBytes32(leafHex), proofHashes.map((h) => hashToBytes32(h))],
      });
      return Boolean(ok);
    } catch {
      return null;
    }
  }

  async getBatchOnChain(batchId: string): Promise<{ merkleRoot: string; timestamp: number } | null> {
    if (!this.available) await this.ping();
    if (!this.available || !this.publicClient || !this.cfg.anchorAddress) return null;
    try {
      const res = (await this.publicClient.readContract({
        address: this.cfg.anchorAddress as Hex,
        abi: ANCHOR_ABI,
        functionName: 'getBatch',
        args: [toBytes32Id(batchId)],
      })) as readonly [Hex, Hex, bigint, bigint, bigint, bigint, Hex];
      return { merkleRoot: String(res[0]).toLowerCase().replace(/^0x/, ''), timestamp: Number(res[5]) };
    } catch {
      return null;
    }
  }

  /** Re-check submitted transactions against the node. */
  async syncTransactions(orgId: string): Promise<number> {
    if (!this.available) await this.ping();
    if (!this.available || !this.publicClient) return 0;
    const rows = await this.ctx.db.query<any>(
      `SELECT id, kind, ref_id, tx_hash FROM blockchain_transactions WHERE org_id = $1 AND status IN ('pending','submitted') AND tx_hash IS NOT NULL`,
      [orgId],
    );
    let updated = 0;
    for (const row of rows.rows) {
      try {
        const receipt = await this.publicClient.getTransactionReceipt({ hash: row.tx_hash as Hex });
        if (!receipt) continue;
        const confirmed = receipt.status === 'success';
        await this.ctx.db.query(
          `UPDATE blockchain_transactions SET status = $2, block_number = $3, error = $4, confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() ELSE confirmed_at END WHERE id = $1`,
          [row.id, confirmed ? 'confirmed' : 'failed', Number(receipt.blockNumber), confirmed ? null : 'Transaction reverted'],
        );
        updated++;
        if (row.kind === 'capsule_register') {
          await this.ctx.db.query(`UPDATE task_capsules SET blockchain_status = $2 WHERE id = $1`, [row.ref_id, confirmed ? 'confirmed' : 'failed']);
        } else if (row.kind === 'receipt_anchor') {
          await this.ctx.db.query(
            `UPDATE receipt_batches SET status = $2, tx_hash = $3, block_number = $4, anchored_at = CASE WHEN $2 = 'anchored' THEN now() ELSE anchored_at END WHERE id = $1`,
            [row.ref_id, confirmed ? 'anchored' : 'failed', row.tx_hash, Number(receipt.blockNumber)],
          );
        }
      } catch {
        /* receipt not available yet */
      }
    }
    return updated;
  }

  /**
   * Index contract events emitted for this organisation and reconcile local records.
   * Uses event logs as the source of truth for on-chain state.
   */
  async indexEvents(orgId: string): Promise<{ indexed: number }> {
    if (!this.available) await this.ping();
    if (!this.available || !this.publicClient) return { indexed: 0 };
    let indexed = 0;
    const addresses = [this.cfg.registryAddress, this.cfg.revocationAddress, this.cfg.anchorAddress].filter(Boolean) as Hex[];
    if (addresses.length === 0) return { indexed: 0 };

    const capsules = await this.ctx.db.query<any>(`SELECT id, chain_ref, blockchain_status FROM task_capsules WHERE org_id = $1`, [orgId]);
    const capsuleByRef = new Map<string, any>();
    for (const c of capsules.rows) capsuleByRef.set(c.chain_ref ?? toBytes32Id(c.id), c);
    const batches = await this.ctx.db.query<any>(`SELECT id, status FROM receipt_batches WHERE org_id = $1`, [orgId]);
    const batchByRef = new Map<string, any>();
    for (const b of batches.rows) batchByRef.set(toBytes32Id(b.id), b);

    for (const address of addresses) {
      let logs: any[] = [];
      try {
        logs = (await this.publicClient.getContractEvents({
          address,
          abi: [...REGISTRY_ABI, ...REVOCATION_ABI, ...ANCHOR_ABI],
          fromBlock: 0n,
          toBlock: 'latest',
        } as any)) as any[];
      } catch {
        continue;
      }
      for (const log of logs) {
        try {
          const ref = String(log.args?.capsuleId ?? log.args?.batchId ?? '').toLowerCase();
          if (log.eventName === 'CapsuleRegistered') {
            const c = capsuleByRef.get(ref);
            if (c && c.blockchain_status !== 'confirmed') {
              await this.ctx.db.query(`UPDATE task_capsules SET blockchain_status = 'confirmed', chain_tx_hash = $2 WHERE id = $1`, [c.id, log.transactionHash]);
              indexed++;
            }
          } else if (log.eventName === 'CapsuleRevoked') {
            const c = capsuleByRef.get(ref);
            if (c) {
              await this.ctx.db.query(`UPDATE task_capsules SET status = CASE WHEN status = 'revoked' THEN status ELSE status END WHERE id = $1`, [c.id]);
              indexed++;
            }
          } else if (log.eventName === 'BatchAnchored') {
            const b = batchByRef.get(ref);
            if (b && b.status !== 'anchored') {
              await this.ctx.db.query(
                `UPDATE receipt_batches SET status = 'anchored', tx_hash = COALESCE(tx_hash, $2), block_number = COALESCE(block_number, $3), anchored_at = COALESCE(anchored_at, now()) WHERE id = $1`,
                [b.id, log.transactionHash, Number(log.blockNumber ?? 0)],
              );
              indexed++;
            }
          }
        } catch {
          /* skip malformed log */
        }
      }
    }
    return { indexed };
  }
}

export function createChainService(ctx: AppContext): ChainService {
  return new ChainService(ctx);
}

/** Decode a contract event (used by tests and tooling). */
export function decodeLog(abi: any, log: any) {
  return decodeEventLog({ abi, data: log.data, topics: log.topics });
}
