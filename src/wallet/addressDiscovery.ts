/**
 * wallet/addressDiscovery.ts — BIP44-style gap limit address discovery
 *
 * Implements deterministic address scanning to find all used addresses
 * derived from the wallet's seed phrase.
 *
 * Algorithm:
 * 1. Start from index 0 (or last known used index)
 * 2. Derive addresses in batches
 * 3. Check each address for on-chain activity
 * 4. If an address has activity, mark it as used and continue
 * 5. If `gapLimit` consecutive addresses have NO activity, stop
 * 6. This works for both receive (branch 0) and change (branch 1) chains
 *
 * This is how the wallet rebuilds state from seed alone.
 * On normal startup, it only needs to scan near the frontier.
 */

import { deriveAddressRange, toAddressRecord } from './derivation';
import type { ChainProvider } from './types';
import type { AddressRecord, NetworkName, WalletState } from './types';

// ---------------------------------------------------------------------------
// Discovery options
// ---------------------------------------------------------------------------

export interface DiscoveryOptions {
  /** Seed buffer */
  seed: Buffer;
  /** BIP86 account index */
  accountIndex: number;
  /** Network to scan */
  network: NetworkName;
  /** Gap limit — stop after this many consecutive unused addresses (default: 20) */
  gapLimit?: number;
  /** Chain data provider */
  chainProvider: ChainProvider;
  /** Existing wallet state to update in place */
  walletState: WalletState;
  /** Progress callback */
  onProgress?: (checked: number, found: number, phase: string) => void;
  /** Abort signal */
  abortSignal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Discovery result
// ---------------------------------------------------------------------------

export interface DiscoveryResult {
  /** All discovered addresses (receive + change) */
  addresses: Record<string, AddressRecord>;
  /** Highest used receive index found */
  lastUsedReceiveIndex: number;
  /** Highest used change index found */
  lastUsedChangeIndex: number;
  /** Total addresses checked */
  totalChecked: number;
  /** Total addresses with activity */
  totalUsed: number;
  /** Whether discovery was aborted */
  aborted: boolean;
}

// ---------------------------------------------------------------------------
// Core discovery function
// ---------------------------------------------------------------------------

/**
 * Discover all used addresses on a single branch (receive or change).
 *
 * Uses batch derivation + parallel activity checks for efficiency.
 * Batch size = gapLimit to minimize derivation overhead.
 */
async function discoverBranch(
  seed: Buffer,
  accountIndex: number,
  branchIndex: 0 | 1,
  startIndex: number,
  gapLimit: number,
  network: NetworkName,
  chainProvider: ChainProvider,
  abortSignal?: AbortSignal,
  onProgress?: (checked: number, found: number) => void,
): Promise<{ addresses: AddressRecord[]; lastUsedIndex: number; totalChecked: number }> {
  const addresses: AddressRecord[] = [];
  let lastUsedIndex = -1;
  let totalChecked = 0;
  let consecutiveUnused = 0;
  let currentIndex = startIndex;

  // Derive and check in batches of gapLimit for efficiency
  const BATCH_SIZE = Math.min(gapLimit, 10); // balance between speed and API load

  while (consecutiveUnused < gapLimit) {
    if (abortSignal?.aborted) break;

    const endIndex = currentIndex + BATCH_SIZE - 1;
    const derived = deriveAddressRange(seed, accountIndex, branchIndex, currentIndex, endIndex, network);

    // Check activity for all addresses in this batch in parallel (with concurrency limit)
    const CONCURRENCY = 5;
    for (let i = 0; i < derived.length; i += CONCURRENCY) {
      if (abortSignal?.aborted) break;

      const batch = derived.slice(i, i + CONCURRENCY);
      const activityResults = await Promise.allSettled(
        batch.map((d) => chainProvider.hasActivity(d.address, network))
      );

      for (let j = 0; j < batch.length; j++) {
        const d = batch[j];
        const r = activityResults[j];
        const hasActivity =
          r.status === 'fulfilled' && (r as PromiseFulfilledResult<boolean>).value;

        const record = toAddressRecord(d);
        record.used = hasActivity;

        addresses.push(record);
        totalChecked++;

        if (hasActivity) {
          lastUsedIndex = d.derivation.addressIndex;
          consecutiveUnused = 0;
        } else {
          consecutiveUnused++;
        }

        onProgress?.(totalChecked, addresses.filter((a) => a.used).length);

        if (consecutiveUnused >= gapLimit) break;
      }

      if (consecutiveUnused >= gapLimit) break;
    }

    currentIndex = endIndex + 1;
  }

  return { addresses, lastUsedIndex, totalChecked };
}

// ---------------------------------------------------------------------------
// Full wallet discovery
// ---------------------------------------------------------------------------

/**
 * Run full address discovery for both receive and change chains.
 *
 * This is the function to call when:
 * - Restoring from seed (startIndex = 0)
 * - Doing a periodic rescan (startIndex = lastUsed + 1)
 * - After detecting a new transaction on a frontier address
 */
export async function discoverAddresses(opts: DiscoveryOptions): Promise<DiscoveryResult> {
  const {
    seed,
    accountIndex,
    network,
    gapLimit = 20,
    chainProvider,
    walletState,
    onProgress,
    abortSignal,
  } = opts;

  let totalChecked = 0;
  let totalUsed = 0;

  // Determine start indexes:
  // - For fresh discovery (restore from seed): start at 0
  // - For incremental discovery: start after last known used + 1
  const receiveStart = Math.max(0, walletState.meta.lastUsedReceiveIndex + 1);
  const changeStart = Math.max(0, walletState.meta.lastUsedChangeIndex + 1);

  // Phase 1: Discover receive addresses
  onProgress?.(0, 0, 'Scanning receive addresses...');
  const receiveResult = await discoverBranch(
    seed,
    accountIndex,
    0, // receive
    receiveStart,
    gapLimit,
    network,
    chainProvider,
    abortSignal,
    (checked, found) => {
      onProgress?.(checked, found, 'Scanning receive addresses...');
    }
  );
  totalChecked += receiveResult.totalChecked;

  // Phase 2: Discover change addresses
  onProgress?.(totalChecked, 0, 'Scanning change addresses...');
  const changeResult = await discoverBranch(
    seed,
    accountIndex,
    1, // change
    changeStart,
    gapLimit,
    network,
    chainProvider,
    abortSignal,
    (checked, found) => {
      onProgress?.(totalChecked + checked, found, 'Scanning change addresses...');
    }
  );
  totalChecked += changeResult.totalChecked;

  // Merge results into address map
  const addresses: Record<string, AddressRecord> = {};
  for (const addr of [...receiveResult.addresses, ...changeResult.addresses]) {
    addresses[addr.address] = addr;
  }
  totalUsed = Object.values(addresses).filter((a) => a.used).length;

  // Resolve final lastUsed indexes (consider both cached and newly discovered)
  const lastUsedReceiveIndex = Math.max(
    walletState.meta.lastUsedReceiveIndex,
    receiveResult.lastUsedIndex
  );
  const lastUsedChangeIndex = Math.max(
    walletState.meta.lastUsedChangeIndex,
    changeResult.lastUsedIndex
  );

  return {
    addresses,
    lastUsedReceiveIndex,
    lastUsedChangeIndex,
    totalChecked,
    totalUsed,
    aborted: abortSignal?.aborted ?? false,
  };
}

// ---------------------------------------------------------------------------
// Incremental frontier scan (lightweight, for normal startup)
// ---------------------------------------------------------------------------

/**
 * Quick scan around the frontier of known addresses.
 * Only checks a small window beyond the last known used index.
 *
 * Use this on normal startup instead of full discovery.
 * Falls back to full discovery if it detects the gap has grown.
 */
export async function scanFrontier(opts: DiscoveryOptions): Promise<DiscoveryResult> {
  const {
    seed,
    accountIndex,
    network,
    gapLimit = 20,
    chainProvider,
    walletState,
    onProgress,
    abortSignal,
  } = opts;

  // We only need to check from lastUsed+1 up to lastUsed+gapLimit
  // This is much faster than a full discovery
  const receiveStart = Math.max(0, walletState.meta.lastUsedReceiveIndex + 1);
  const changeStart = Math.max(0, walletState.meta.lastUsedChangeIndex + 1);

  // Quick receive scan
  onProgress?.(0, 0, 'Checking for new receive activity...');
  const receiveResult = await discoverBranch(
    seed, accountIndex, 0, receiveStart, gapLimit, network,
    chainProvider, abortSignal,
    (checked, found) => onProgress?.(checked, found, 'Checking for new receive activity...')
  );

  // Quick change scan
  onProgress?.(receiveResult.totalChecked, 0, 'Checking for new change activity...');
  const changeResult = await discoverBranch(
    seed, accountIndex, 1, changeStart, gapLimit, network,
    chainProvider, abortSignal,
    (checked, found) => onProgress?.(receiveResult.totalChecked + checked, found, 'Checking for new change activity...')
  );

  const addresses: Record<string, AddressRecord> = {};
  for (const addr of [...receiveResult.addresses, ...changeResult.addresses]) {
    addresses[addr.address] = addr;
  }

  return {
    addresses,
    lastUsedReceiveIndex: Math.max(
      walletState.meta.lastUsedReceiveIndex,
      receiveResult.lastUsedIndex
    ),
    lastUsedChangeIndex: Math.max(
      walletState.meta.lastUsedChangeIndex,
      changeResult.lastUsedIndex
    ),
    totalChecked: receiveResult.totalChecked + changeResult.totalChecked,
    totalUsed: Object.values(addresses).filter((a) => a.used).length,
    aborted: abortSignal?.aborted ?? false,
  };
}

// ---------------------------------------------------------------------------
// Utility: pre-derive addresses without scanning (for cache warming)
// ---------------------------------------------------------------------------

/**
 * Pre-derive addresses up to a given index without checking chain activity.
 * Useful for populating the address cache on startup from known state.
 */
export function preDeriveAddresses(
  seed: Buffer,
  accountIndex: number,
  receiveUpTo: number,
  changeUpTo: number,
  network: NetworkName
): Record<string, AddressRecord> {
  const addresses: Record<string, AddressRecord> = {};

  if (receiveUpTo >= 0) {
    const receiveAddrs = deriveAddressRange(seed, accountIndex, 0, 0, receiveUpTo, network);
    for (const d of receiveAddrs) {
      addresses[d.address] = toAddressRecord(d);
    }
  }

  if (changeUpTo >= 0) {
    const changeAddrs = deriveAddressRange(seed, accountIndex, 1, 0, changeUpTo, network);
    for (const d of changeAddrs) {
      addresses[d.address] = toAddressRecord(d);
    }
  }

  return addresses;
}
