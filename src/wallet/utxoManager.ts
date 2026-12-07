/**
 * wallet/utxoManager.ts — UTXO tracking and management
 *
 * Fetches and tracks UTXOs for all discovered addresses.
 * Maps UTXOs to addresses and derivation paths.
 * Provides UTXO classification (cardinal vs asset-bearing).
 *
 * Key rule: If the wallet controls the UTXO, it controls the sats,
 * therefore it controls any inscription on those sats.
 */

import type {
  WalletState,
  UtxoRecord,
  UtxoClassification,
  AssetRecord,
  ChainProvider,
  AssetInspector,
  AddressRecord,
} from './types';

// ---------------------------------------------------------------------------
// UTXO fetch result
// ---------------------------------------------------------------------------

export interface UtxoSyncResult {
  /** Updated UTXO map */
  utxos: Record<string, UtxoRecord>;
  /** Updated asset map */
  assets: Record<string, AssetRecord>;
  /** Aggregated balances */
  balance: {
    /** Total confirmed balance (sats) */
    confirmed: number;
    /** Total unconfirmed/pending balance (sats) */
    pending: number;
    /** Total balance locked in asset-bearing UTXOs */
    assetLocked: number;
    /** Total spendable balance (confirmed cardinals only) */
    spendable: number;
  };
  /** Number of addresses queried */
  addressesQueried: number;
  /** Number of UTXOs found */
  utxoCount: number;
}

// ---------------------------------------------------------------------------
// Fetch UTXOs for all known used addresses
// ---------------------------------------------------------------------------

/**
 * Fetch UTXOs for all used addresses in the wallet state.
 * This is the main sync operation for UTXO data.
 *
 * Strategy:
 * 1. Gather all used addresses from wallet state
 * 2. Fetch UTXOs for each address (batched with concurrency)
 * 3. Build a new UTXO map
 * 4. Inspect new/changed UTXOs for assets
 * 5. Classify each UTXO
 */
export async function syncUtxos(
  walletState: WalletState,
  chainProvider: ChainProvider,
  assetInspector: AssetInspector,
  options?: {
    /** Only inspect UTXOs that aren't already in the asset cache */
    skipKnownAssets?: boolean;
    /** Only fetch for receive addresses (skip change) */
    receiveOnly?: boolean;
    /** Progress callback */
    onProgress?: (phase: string, current: number, total: number) => void;
    /** Abort signal */
    abortSignal?: AbortSignal;
  }
): Promise<UtxoSyncResult> {
  const {
    skipKnownAssets = true,
    receiveOnly = false,
    onProgress,
    abortSignal,
  } = options || {};

  const network = walletState.meta.network;

  // Step 1: Gather addresses to query
  const addressesToQuery: AddressRecord[] = Object.values(walletState.addresses).filter(
    (a) => a.used && (!receiveOnly || a.branch === 'receive')
  );

  // Also include the next fresh receive address (it may have received funds)
  // and the next fresh change address
  const allAddressList = Object.values(walletState.addresses);
  // Also include fresh addresses that may have received funds but aren't yet
  // marked as used. This covers the payment address, ordinals address, and change.
  const freshUnused = allAddressList.filter(
    (a) => !a.used && !addressesToQuery.some(q => q.address === a.address)
  );
  // Add all pre-derived unused addresses (these are within the gap limit)
  for (const fr of freshUnused) {
    addressesToQuery.push(fr);
  }

  if (addressesToQuery.length === 0) {
    return {
      utxos: {},
      assets: {},
      balance: { confirmed: 0, pending: 0, assetLocked: 0, spendable: 0 },
      addressesQueried: 0,
      utxoCount: 0,
    };
  }

  // Step 2: Fetch UTXOs from chain
  const newUtxos: Record<string, UtxoRecord> = {};
  const CONCURRENCY = 3;

  for (let i = 0; i < addressesToQuery.length; i += CONCURRENCY) {
    if (abortSignal?.aborted) break;

    const batch = addressesToQuery.slice(i, i + CONCURRENCY);
    onProgress?.('Fetching UTXOs', i, addressesToQuery.length);

    const results = await Promise.allSettled(
      batch.map((addr) => chainProvider.fetchUtxos(addr.address, network))
    );

    for (let j = 0; j < batch.length; j++) {
      if (results[j].status !== 'fulfilled') {
        console.warn(`[utxoManager] Failed to fetch UTXOs for ${batch[j].address}:`, (results[j] as PromiseRejectedResult).reason?.message || 'unknown error');
        continue;
      }
      const rawUtxos = (results[j] as PromiseFulfilledResult<any[]>).value;
      const addrRecord = batch[j];

      for (const raw of rawUtxos) {
        const outpoint = `${raw.txid}:${raw.vout}`;
        newUtxos[outpoint] = {
          outpoint,
          txid: raw.txid,
          vout: raw.vout,
          address: addrRecord.address,
          value: raw.value,
          scriptPubKey: addrRecord.scriptPubKey,
          status: raw.status?.confirmed ? 'unspent' : 'pending',
          height: raw.status?.block_height || 0,
          inspected: false,
          classification: 'unknown',
        };
      }
    }
  }

  // Step 3: Inspect UTXOs for assets
  const existingAssets = { ...walletState.assets };
  const newAssets: Record<string, AssetRecord> = {};
  const utxosToInspect: Array<{ txid: string; vout: number; value: number; outpoint: string }> = [];

  for (const [outpoint, utxo] of Object.entries(newUtxos)) {
    if (skipKnownAssets && existingAssets[outpoint]) {
      // Reuse existing asset data
      newAssets[outpoint] = existingAssets[outpoint];
      utxo.inspected = true;
      utxo.classification = classifyFromAssetRecord(existingAssets[outpoint]);
    } else {
      utxosToInspect.push({ txid: utxo.txid, vout: utxo.vout, value: utxo.value, outpoint });
    }
  }

  // Batch inspect new UTXOs
  if (utxosToInspect.length > 0 && !abortSignal?.aborted) {
    onProgress?.('Inspecting assets', 0, utxosToInspect.length);

    if (assetInspector.inspectUtxos) {
      const inspectionResults = await assetInspector.inspectUtxos(
        utxosToInspect.map((u) => ({ txid: u.txid, vout: u.vout, value: u.value }))
      );
      for (const [outpoint, record] of inspectionResults) {
        newAssets[outpoint] = record;
        if (newUtxos[outpoint]) {
          newUtxos[outpoint].inspected = true;
          newUtxos[outpoint].classification = classifyFromAssetRecord(record);
        }
      }
    } else {
      // Sequential fallback
      let inspected = 0;
      for (const u of utxosToInspect) {
        if (abortSignal?.aborted) break;
        try {
          const record = await assetInspector.inspectUtxo(u.txid, u.vout, u.value);
          newAssets[u.outpoint] = record;
          if (newUtxos[u.outpoint]) {
            newUtxos[u.outpoint].inspected = true;
            newUtxos[u.outpoint].classification = classifyFromAssetRecord(record);
          }
        } catch {
          // Non-fatal: leave as unknown
        }
        inspected++;
        onProgress?.('Inspecting assets', inspected, utxosToInspect.length);
      }
    }
  }

  // Step 4: Calculate balances
  const balance = calculateBalances(newUtxos);

  return {
    utxos: newUtxos,
    assets: newAssets,
    balance,
    addressesQueried: addressesToQuery.length,
    utxoCount: Object.keys(newUtxos).length,
  };
}

// ---------------------------------------------------------------------------
// UTXO classification
// ---------------------------------------------------------------------------

/**
 * Classify a UTXO based on its asset record.
 */
export function classifyFromAssetRecord(record: AssetRecord): UtxoClassification {
  const hasInscriptions = record.inscriptions.length > 0;
  const hasRunes = record.runes.length > 0;
  const hasRareSats = record.rareSats.length > 0;

  const types = [hasInscriptions, hasRunes, hasRareSats].filter(Boolean).length;

  if (types === 0) return 'cardinal';
  if (types > 1) return 'mixed';
  if (hasInscriptions) return 'inscription';
  if (hasRunes) return 'rune';
  if (hasRareSats) return 'rare-sat';
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Balance calculation
// ---------------------------------------------------------------------------

export function calculateBalances(utxos: Record<string, UtxoRecord>): {
  confirmed: number;
  pending: number;
  assetLocked: number;
  spendable: number;
} {
  let confirmed = 0;
  let pending = 0;
  let assetLocked = 0;
  let spendable = 0;

  for (const utxo of Object.values(utxos)) {
    if (utxo.status === 'pending') {
      pending += utxo.value;
    } else {
      confirmed += utxo.value;
    }

    if (utxo.classification === 'cardinal' || utxo.classification === 'unknown') {
      if (utxo.status === 'unspent') {
        spendable += utxo.value;
      }
    } else {
      assetLocked += utxo.value;
    }
  }

  return { confirmed, pending, assetLocked, spendable };
}

// ---------------------------------------------------------------------------
// Getters for categorized UTXOs
// ---------------------------------------------------------------------------

/** Get only cardinal (safe-to-spend) UTXOs */
export function getSpendableUtxos(state: WalletState): UtxoRecord[] {
  return Object.values(state.utxos).filter(
    (u) => u.status === 'unspent' && (u.classification === 'cardinal' || u.classification === 'unknown')
  );
}

/** Get only asset-bearing UTXOs (inscriptions, runes, rare sats) */
export function getAssetUtxos(state: WalletState): UtxoRecord[] {
  return Object.values(state.utxos).filter(
    (u) =>
      u.classification === 'inscription' ||
      u.classification === 'rune' ||
      u.classification === 'rare-sat' ||
      u.classification === 'mixed'
  );
}

/** Get all UTXOs for a specific address */
export function getUtxosForAddress(state: WalletState, address: string): UtxoRecord[] {
  return Object.values(state.utxos).filter((u) => u.address === address);
}

/** Get the asset record for a UTXO, if any */
export function getAssetForUtxo(state: WalletState, outpoint: string): AssetRecord | undefined {
  return state.assets[outpoint];
}

/** Get all inscriptions across the entire wallet */
export function getAllInscriptions(state: WalletState): Array<{
  inscriptionId: string;
  outpoint: string;
  address: string;
  value: number;
  contentType?: string;
}> {
  const results: Array<{
    inscriptionId: string;
    outpoint: string;
    address: string;
    value: number;
    contentType?: string;
  }> = [];

  for (const [outpoint, assetRecord] of Object.entries(state.assets)) {
    const utxo = state.utxos[outpoint];
    if (!utxo) continue;

    for (const insc of assetRecord.inscriptions) {
      results.push({
        inscriptionId: insc.inscriptionId,
        outpoint,
        address: utxo.address,
        value: utxo.value,
        contentType: insc.contentType,
      });
    }
  }

  return results;
}
