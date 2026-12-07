/**
 * wallet/walletStore.ts — Persistent wallet state cache (IndexedDB + chrome.storage)
 *
 * This is the local cache layer for wallet state. It is NEVER the source of truth.
 * Source of truth: seed -> derivation -> keys -> addresses -> UTXOs (on-chain data).
 *
 * The cache can be wiped and rebuilt from seed at any time via address discovery.
 *
 * Storage strategy:
 * - WalletMeta + address map: chrome.storage.local (small, fast access)
 * - UTXO map: chrome.storage.local (moderate size)
 * - Asset records: IndexedDB (potentially large, binary data)
 */

import type {
  WalletState,
  AddressRecord,
  UtxoRecord,
  AssetRecord,
  NetworkName,
} from './types';
import { createEmptyWalletState, normalizeAddressRecord } from './types';

// ---------------------------------------------------------------------------
// Storage key constants
// ---------------------------------------------------------------------------

const WALLET_STATE_KEY = 'hd_wallet_state';

// ---------------------------------------------------------------------------
// chrome.storage.local adapter (same pattern as existing storage.ts)
// ---------------------------------------------------------------------------

async function storageGet<T>(key: string): Promise<T | null> {
  try {
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      return new Promise((resolve) => {
        chrome.storage.local.get([key], (result: any) => resolve(result?.[key] ?? null));
      });
    }
  } catch {}
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function storageSet(key: string, value: any): Promise<void> {
  try {
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      return new Promise((resolve) => {
        chrome.storage.local.set({ [key]: value }, () => resolve());
      });
    }
  } catch {}
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

async function storageRemove(key: string): Promise<void> {
  try {
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      return new Promise((resolve) => {
        chrome.storage.local.remove([key], () => resolve());
      });
    }
  } catch {}
  try {
    localStorage.removeItem(key);
  } catch {}
}

// ---------------------------------------------------------------------------
// IndexedDB for asset records (heavier data)
// ---------------------------------------------------------------------------

const IDB_NAME = 'bitmapwallet-hd';
const IDB_VERSION = 1;
const ASSET_STORE = 'assets';

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB not available'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ASSET_STORE)) {
        db.createObjectStore(ASSET_STORE, { keyPath: 'outpoint' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ---------------------------------------------------------------------------
// WalletStore — public API
// ---------------------------------------------------------------------------

export const walletStore = {
  // -------------------------------------------------------------------------
  // Full wallet state
  // -------------------------------------------------------------------------

  /**
   * Load the full wallet state from cache.
   * Returns a fresh empty state if nothing is cached.
   */
  async load(network: NetworkName = 'mainnet', accountIndex: number = 0): Promise<WalletState> {
    const key = `${WALLET_STATE_KEY}:${network}:${accountIndex}`;
    const cached = await storageGet<Omit<WalletState, 'assets'>>(key);
    if (!cached || !cached.meta) {
      return createEmptyWalletState(network, accountIndex);
    }

    // Load asset records from IndexedDB
    const assets: Record<string, AssetRecord> = {};
    try {
      const db = await openAssetDb();
      const tx = db.transaction(ASSET_STORE, 'readonly');
      const store = tx.objectStore(ASSET_STORE);
      const allRecords: AssetRecord[] = await new Promise((resolve, reject) => {
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      // Filter to only assets whose outpoints exist in our UTXO set
      for (const rec of allRecords) {
        if (cached.utxos && cached.utxos[rec.outpoint]) {
          assets[rec.outpoint] = rec;
        }
      }
      db.close();
    } catch {
      // IndexedDB may not be available in all contexts
    }

    // Records cached before `scriptType` existed are read as P2TR
    const addresses: Record<string, AddressRecord> = {};
    for (const [addr, record] of Object.entries(cached.addresses || {})) {
      addresses[addr] = normalizeAddressRecord(record);
    }

    return {
      meta: cached.meta,
      addresses,
      utxos: cached.utxos || {},
      assets,
    };
  },

  /**
   * Persist the wallet state to cache.
   * Splits data between chrome.storage (meta, addresses, utxos)
   * and IndexedDB (assets).
   */
  async save(state: WalletState): Promise<void> {
    const key = `${WALLET_STATE_KEY}:${state.meta.network}:${state.meta.accountIndex}`;

    // Save meta + addresses + utxos to chrome.storage
    await storageSet(key, {
      meta: state.meta,
      addresses: state.addresses,
      utxos: state.utxos,
    });

    // Save asset records to IndexedDB
    try {
      const db = await openAssetDb();
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      const store = tx.objectStore(ASSET_STORE);
      for (const [outpoint, record] of Object.entries(state.assets)) {
        store.put({ ...record, outpoint });
      }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // IndexedDB failures are non-fatal; cache is a performance layer
    }
  },

  // -------------------------------------------------------------------------
  // Granular updates (avoid full state write for small changes)
  // -------------------------------------------------------------------------

  /** Update only the wallet metadata */
  async saveMeta(state: WalletState): Promise<void> {
    const key = `${WALLET_STATE_KEY}:${state.meta.network}:${state.meta.accountIndex}`;
    const existing = await storageGet<any>(key) || {};
    await storageSet(key, {
      ...existing,
      meta: state.meta,
    });
  },

  /** Update address records (merge into existing) */
  async mergeAddresses(
    network: NetworkName,
    accountIndex: number,
    addresses: Record<string, AddressRecord>
  ): Promise<void> {
    const key = `${WALLET_STATE_KEY}:${network}:${accountIndex}`;
    const existing = await storageGet<any>(key);
    if (!existing) return;
    await storageSet(key, {
      ...existing,
      addresses: { ...existing.addresses, ...addresses },
    });
  },

  /** Replace the UTXO set (full replacement on sync) */
  async replaceUtxos(
    network: NetworkName,
    accountIndex: number,
    utxos: Record<string, UtxoRecord>
  ): Promise<void> {
    const key = `${WALLET_STATE_KEY}:${network}:${accountIndex}`;
    const existing = await storageGet<any>(key);
    if (!existing) return;
    await storageSet(key, {
      ...existing,
      utxos,
    });
  },

  /** Save a single asset record to IndexedDB */
  async saveAsset(record: AssetRecord): Promise<void> {
    try {
      const db = await openAssetDb();
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      tx.objectStore(ASSET_STORE).put(record);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {}
  },

  /** Delete stale asset records for outpoints no longer in the UTXO set */
  async pruneAssets(validOutpoints: Set<string>): Promise<void> {
    try {
      const db = await openAssetDb();
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      const store = tx.objectStore(ASSET_STORE);
      const allKeys: IDBValidKey[] = await new Promise((resolve, reject) => {
        const req = store.getAllKeys();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      for (const key of allKeys) {
        if (!validOutpoints.has(String(key))) {
          store.delete(key);
        }
      }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {}
  },

  // -------------------------------------------------------------------------
  // Reset
  // -------------------------------------------------------------------------

  /** Wipe all cached wallet state for a given account */
  async clear(network: NetworkName, accountIndex: number): Promise<void> {
    const key = `${WALLET_STATE_KEY}:${network}:${accountIndex}`;
    await storageRemove(key);
    try {
      const db = await openAssetDb();
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      tx.objectStore(ASSET_STORE).clear();
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {}
  },

  /** Wipe ALL wallet caches across all accounts and networks */
  async clearAll(): Promise<void> {
    // Remove all hd_wallet_state keys
    try {
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        const all = await new Promise<Record<string, any>>((resolve) => {
          chrome.storage.local.get(null, (result) => resolve(result || {}));
        });
        const keysToRemove = Object.keys(all).filter((k) => k.startsWith(WALLET_STATE_KEY));
        if (keysToRemove.length) {
          await new Promise<void>((resolve) => {
            chrome.storage.local.remove(keysToRemove, () => resolve());
          });
        }
      }
    } catch {}

    try {
      const db = await openAssetDb();
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      tx.objectStore(ASSET_STORE).clear();
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {}
  },
};
