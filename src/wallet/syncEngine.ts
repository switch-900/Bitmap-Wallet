/**
 * wallet/syncEngine.ts — Wallet sync orchestrator
 *
 * Coordinates the full sync pipeline:
 * 1. Load cached wallet state from storage
 * 2. Run address discovery (frontier scan or full)
 * 3. Fetch UTXOs for discovered addresses
 * 4. Inspect UTXOs for assets
 * 5. Persist updated state
 *
 * Designed for efficient incremental sync:
 * - On normal startup: quick frontier scan + UTXO fetch for known used addresses
 * - On restore from seed: full gap-limit discovery
 * - On new block: refetch UTXOs for used addresses only
 * - Background sync via extension alarms
 */

import type {
  NetworkName,
  WalletState,
  SyncProgress,
  ChainProvider,
  AssetInspector,
} from './types';
import { walletStore } from './walletStore';
import { discoverAddresses, scanFrontier, preDeriveAddresses } from './addressDiscovery';
import { syncUtxos, calculateBalances } from './utxoManager';
import { deriveFreshReceiveAddress, deriveFreshChangeAddress, toAddressRecord } from './derivation';

// ---------------------------------------------------------------------------
// Sync mode
// ---------------------------------------------------------------------------

export type SyncMode =
  | 'full'       // Full discovery from index 0 (restore from seed)
  | 'frontier'   // Quick scan near frontier (normal startup)
  | 'utxo-only'; // Just re-fetch UTXOs for known addresses (on new block)

// ---------------------------------------------------------------------------
// Sync options
// ---------------------------------------------------------------------------

export interface SyncOptions {
  seed: Buffer;
  accountIndex: number;
  network: NetworkName;
  mode: SyncMode;
  chainProvider: ChainProvider;
  assetInspector: AssetInspector;
  gapLimit?: number;
  onProgress?: (progress: SyncProgress) => void;
  abortSignal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Sync result
// ---------------------------------------------------------------------------

export interface SyncResult {
  state: WalletState;
  balance: {
    confirmed: number;
    pending: number;
    assetLocked: number;
    spendable: number;
  };
  addressesDiscovered: number;
  utxosFound: number;
  /** The fresh receive address for payments (not yet used) */
  freshReceiveAddress: string;
  /** The fresh receive address for ordinals/inscriptions (not yet used, different from payment) */
  freshOrdinalsAddress: string;
  /** The fresh change address (not yet used) */
  freshChangeAddress: string;
  /** Whether sync was aborted */
  aborted: boolean;
}

// ---------------------------------------------------------------------------
// Main sync function
// ---------------------------------------------------------------------------

/**
 * Run a wallet sync operation.
 *
 * This is the primary entry point for all wallet sync activities.
 * It coordinates discovery, UTXO fetching, asset inspection, and state persistence.
 */
export async function syncWallet(opts: SyncOptions): Promise<SyncResult> {
  const {
    seed,
    accountIndex,
    network,
    mode,
    chainProvider,
    assetInspector,
    gapLimit = 20,
    onProgress,
    abortSignal,
  } = opts;

  // Step 1: Load existing state
  onProgress?.({
    phase: 'idle',
    addressesChecked: 0,
    addressesTotal: 0,
    utxosFound: 0,
  });

  let state = await walletStore.load(network, accountIndex);

  // Update gap limit if different
  state.meta.gapLimit = gapLimit;

  // Step 2: Address discovery (unless utxo-only mode)
  if (mode !== 'utxo-only') {
    onProgress?.({
      phase: 'addresses',
      addressesChecked: 0,
      addressesTotal: gapLimit * 2,
      utxosFound: 0,
    });

    const discoverFn = mode === 'full' ? discoverAddresses : scanFrontier;

    // For full discovery, reset the wallet state so we start from scratch.
    // Note: lastDerivedReceiveIndex is preserved so that manually-rotated
    // addresses (from "New Address") are re-derived by preDeriveAddresses below.
    if (mode === 'full') {
      state.meta.lastUsedReceiveIndex = -1;
      state.meta.lastUsedChangeIndex = -1;
      state.addresses = {};
    }

    const discoveryResult = await discoverFn({
      seed,
      accountIndex,
      network,
      gapLimit,
      chainProvider,
      walletState: state,
      onProgress: (checked, found, _phase) => {
        onProgress?.({
          phase: 'addresses',
          addressesChecked: checked,
          addressesTotal: Math.max(checked + gapLimit, gapLimit * 2),
          utxosFound: found,
        });
      },
      abortSignal,
    });

    if (abortSignal?.aborted) {
      return makeAbortedResult(state, seed, accountIndex, network);
    }

    // Merge discovered addresses into state
    state.addresses = { ...state.addresses, ...discoveryResult.addresses };
    state.meta.lastUsedReceiveIndex = discoveryResult.lastUsedReceiveIndex;
    state.meta.lastUsedChangeIndex = discoveryResult.lastUsedChangeIndex;

    // Also pre-derive the "look-ahead" addresses (fresh receive + change + gap)
    const lookAheadReceiveEnd = discoveryResult.lastUsedReceiveIndex + gapLimit;
    const lookAheadChangeEnd = discoveryResult.lastUsedChangeIndex + gapLimit;
    const lastDerivedReceive = Math.max(state.meta.lastDerivedReceiveIndex, lookAheadReceiveEnd);
    const lastDerivedChange = Math.max(state.meta.lastDerivedChangeIndex, lookAheadChangeEnd);

    const preDerived = preDeriveAddresses(seed, accountIndex, lastDerivedReceive, lastDerivedChange, network);
    for (const [addr, record] of Object.entries(preDerived)) {
      if (!state.addresses[addr]) {
        state.addresses[addr] = record;
      }
    }

    state.meta.lastDerivedReceiveIndex = lastDerivedReceive;
    state.meta.lastDerivedChangeIndex = lastDerivedChange;
  }

  // Step 3: Fetch and inspect UTXOs
  onProgress?.({
    phase: 'utxos',
    addressesChecked: Object.values(state.addresses).filter((a) => a.used).length,
    addressesTotal: Object.values(state.addresses).filter((a) => a.used).length,
    utxosFound: 0,
  });

  const utxoResult = await syncUtxos(state, chainProvider, assetInspector, {
    skipKnownAssets: mode === 'utxo-only',
    onProgress: (_phase, current, _total) => {
      onProgress?.({
        phase: 'utxos',
        addressesChecked: Object.values(state.addresses).filter((a) => a.used).length,
        addressesTotal: Object.values(state.addresses).filter((a) => a.used).length,
        utxosFound: current,
      });
    },
    abortSignal,
  });

  if (abortSignal?.aborted) {
    return makeAbortedResult(state, seed, accountIndex, network);
  }

  // Update state with UTXO results
  state.utxos = utxoResult.utxos;
  state.assets = utxoResult.assets;
  state.meta.lastSyncTimestamp = Date.now();

  // Mark any address that now has UTXOs as used.  This is critical for
  // utxo-only mode which skips address discovery — without this, an address
  // can receive funds without being flagged as used, so the wallet won't
  // rotate to the next fresh address.
  const addressesWithUtxos = new Set<string>();
  for (const utxo of Object.values(state.utxos)) {
    addressesWithUtxos.add(utxo.address);
  }
  for (const record of Object.values(state.addresses)) {
    if (!record.used && addressesWithUtxos.has(record.address)) {
      record.used = true;
    }
    // Update lastUsedReceiveIndex / lastUsedChangeIndex to the highest used index
    if (record.used && record.branch === 'receive') {
      state.meta.lastUsedReceiveIndex = Math.max(
        state.meta.lastUsedReceiveIndex,
        record.derivation.addressIndex
      );
    }
    if (record.used && record.branch === 'change') {
      state.meta.lastUsedChangeIndex = Math.max(
        state.meta.lastUsedChangeIndex,
        record.derivation.addressIndex
      );
    }
  }

  // Ensure fresh addresses exist in state
  const freshReceive = deriveFreshReceiveAddress(seed, accountIndex, state.meta.lastUsedReceiveIndex, network);
  const freshChange = deriveFreshChangeAddress(seed, accountIndex, state.meta.lastUsedChangeIndex, network);
  // Ordinals address is the next receive address after the payment address
  const freshOrdinals = deriveFreshReceiveAddress(seed, accountIndex, state.meta.lastUsedReceiveIndex + 1, network);

  if (!state.addresses[freshReceive.address]) {
    state.addresses[freshReceive.address] = toAddressRecord(freshReceive);
  }
  if (!state.addresses[freshOrdinals.address]) {
    state.addresses[freshOrdinals.address] = toAddressRecord(freshOrdinals);
  }
  if (!state.addresses[freshChange.address]) {
    state.addresses[freshChange.address] = toAddressRecord(freshChange);
  }

  // Step 4: Persist state
  try {
    await walletStore.save(state);
  } catch (e) {
    console.warn('[syncEngine] Failed to persist wallet state:', e);
  }

  // Prune stale assets no longer in UTXO set
  try {
    await walletStore.pruneAssets(new Set(Object.keys(state.utxos)));
  } catch {}

  onProgress?.({
    phase: 'done',
    addressesChecked: Object.values(state.addresses).filter((a) => a.used).length,
    addressesTotal: Object.values(state.addresses).filter((a) => a.used).length,
    utxosFound: Object.keys(state.utxos).length,
  });

  return {
    state,
    balance: utxoResult.balance,
    addressesDiscovered: Object.values(state.addresses).filter((a) => a.used).length,
    utxosFound: Object.keys(state.utxos).length,
    freshReceiveAddress: freshReceive.address,
    freshOrdinalsAddress: freshOrdinals.address,
    freshChangeAddress: freshChange.address,
    aborted: false,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeAbortedResult(
  state: WalletState,
  seed: Buffer,
  accountIndex: number,
  network: NetworkName,
): SyncResult {
  const freshReceive = deriveFreshReceiveAddress(seed, accountIndex, state.meta.lastUsedReceiveIndex, network);
  const freshChange = deriveFreshChangeAddress(seed, accountIndex, state.meta.lastUsedChangeIndex, network);
  const freshOrdinals = deriveFreshReceiveAddress(seed, accountIndex, state.meta.lastUsedReceiveIndex + 1, network);

  return {
    state,
    balance: calculateBalances(state.utxos),
    addressesDiscovered: Object.values(state.addresses).filter((a) => a.used).length,
    utxosFound: Object.keys(state.utxos).length,
    freshReceiveAddress: freshReceive.address,
    freshOrdinalsAddress: freshOrdinals.address,
    freshChangeAddress: freshChange.address,
    aborted: true,
  };
}

// ---------------------------------------------------------------------------
// Quick UTXO re-sync for block events
// ---------------------------------------------------------------------------

/**
 * Quick UTXO re-sync triggered by a new block detection.
 * Does NOT re-run address discovery — just fetches fresh UTXOs
 * and re-inspects new ones.
 */
export async function quickUtxoSync(
  seed: Buffer,
  accountIndex: number,
  network: NetworkName,
  chainProvider: ChainProvider,
  assetInspector: AssetInspector,
): Promise<SyncResult> {
  return syncWallet({
    seed,
    accountIndex,
    network,
    mode: 'utxo-only',
    chainProvider,
    assetInspector,
  });
}

// ---------------------------------------------------------------------------
// Full restore from seed
// ---------------------------------------------------------------------------

/**
 * Full wallet restore from seed phrase.
 * Wipes existing cache and runs full gap-limit discovery.
 */
export async function restoreFromSeed(
  seed: Buffer,
  accountIndex: number,
  network: NetworkName,
  chainProvider: ChainProvider,
  assetInspector: AssetInspector,
  gapLimit: number = 20,
  onProgress?: (progress: SyncProgress) => void,
): Promise<SyncResult> {
  // Clear existing cache for this account
  await walletStore.clear(network, accountIndex);

  return syncWallet({
    seed,
    accountIndex,
    network,
    mode: 'full',
    chainProvider,
    assetInspector,
    gapLimit,
    onProgress,
  });
}
