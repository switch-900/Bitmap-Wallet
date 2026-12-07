/**
 * wallet/chainProvider.ts — Default ChainProvider implementation
 *
 * Wraps the existing API layer (background service worker + direct fetch fallback)
 * into the ChainProvider interface for clean separation of concerns.
 *
 * Design:
 * - Uses the same multi-provider fallback (Blockstream → Mempool) as existing code
 * - Routes through background service worker when available
 * - Falls back to direct fetch in popup/dev contexts
 * - Results are NOT cached here (caching lives in the wallet store layer)
 */

import type { ChainProvider, NetworkName, RawUtxo } from './types';
import {
  fetchTxByNetwork,
  fetchTxHexByNetwork,
  broadcastTx,
  fetchRecommendedFeesByNetwork,
} from '../utils/api';

/**
 * Default chain provider using **direct Esplora API calls**.
 *
 * IMPORTANT: fetchUtxos() intentionally bypasses the background service worker
 * to avoid a circular dependency where the background's `getUtxos` handler
 * returns stale cached HD state instead of fresh chain data.
 */
export class DefaultChainProvider implements ChainProvider {
  private fetchWithTimeout(url: string, timeoutMs = 15_000): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    return fetch(url, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
  }

  private mempoolBase(network: NetworkName): string {
    return network === 'testnet' ? 'https://mempool.space/testnet/api' : 'https://mempool.space/api';
  }

  private blockstreamBase(network: NetworkName): string {
    return network === 'testnet' ? 'https://blockstream.info/testnet/api' : 'https://blockstream.info/api';
  }

  async fetchUtxos(address: string, network: NetworkName): Promise<RawUtxo[]> {
    // Direct fetch from chain APIs (never go through background RPC!)
    // Try multiple providers for resilience
    const urls = [
      `${this.mempoolBase(network)}/address/${address}/utxo`,
      `${this.blockstreamBase(network)}/address/${address}/utxo`,
    ];
    let lastErr: any;
    for (const url of urls) {
      try {
        const res = await this.fetchWithTimeout(url);
        if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); continue; }
        const raw = await res.json();
        if (!Array.isArray(raw)) continue;
        return raw.map((u: any) => ({
          txid: u.txid,
          vout: u.vout,
          value: u.value,
          status: {
            confirmed: u.status?.confirmed ?? true,
            block_height: u.status?.block_height ?? 0,
          },
        }));
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error(`Failed to fetch UTXOs for ${address}`);
  }

  async hasActivity(address: string, network: NetworkName): Promise<boolean> {
    // Check if the address has any on-chain transaction history.
    // Uses multiple fallback strategies:
    // 1. mempool.space /txs endpoint
    // 2. blockstream.info /txs endpoint
    // 3. mempool.space /utxo endpoint (catches addresses with only unconfirmed txs)
    // 4. blockstream.info /utxo endpoint
    const mBase = network === 'testnet'
      ? 'https://mempool.space/testnet/api'
      : 'https://mempool.space/api';
    const bsBase = network === 'testnet'
      ? 'https://blockstream.info/testnet/api'
      : 'https://blockstream.info/api';

    const TIMEOUT = 10_000;
    const fetchWithTimeout = (url: string): Promise<Response> => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
      return fetch(url, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
    };

    // Strategy 1: mempool /txs
    try {
      const res = await fetchWithTimeout(`${mBase}/address/${address}/txs`);
      if (res.ok) {
        const txs = await res.json();
        if (Array.isArray(txs) && txs.length > 0) return true;
        // Empty array → no txs; still try UTXOs below as a safety net
      }
    } catch { /* continue to next strategy */ }

    // Strategy 2: blockstream /txs
    try {
      const res = await fetchWithTimeout(`${bsBase}/address/${address}/txs`);
      if (res.ok) {
        const txs = await res.json();
        if (Array.isArray(txs) && txs.length > 0) return true;
      }
    } catch { /* continue to next strategy */ }

    // Strategy 3: check UTXOs directly — if address holds any funds it has activity
    try {
      const res = await fetchWithTimeout(`${mBase}/address/${address}/utxo`);
      if (res.ok) {
        const utxos = await res.json();
        if (Array.isArray(utxos) && utxos.length > 0) return true;
      }
    } catch { /* continue to next strategy */ }

    // Strategy 4: blockstream UTXOs
    try {
      const res = await fetchWithTimeout(`${bsBase}/address/${address}/utxo`);
      if (res.ok) {
        const utxos = await res.json();
        if (Array.isArray(utxos) && utxos.length > 0) return true;
      }
    } catch { /* all strategies exhausted */ }

    return false;
  }

  async fetchTx(txid: string, network: NetworkName): Promise<any> {
    return fetchTxByNetwork(txid, network);
  }

  async fetchTxHex(txid: string, network: NetworkName): Promise<string> {
    return fetchTxHexByNetwork(txid, network);
  }

  async broadcastTx(txHex: string, _network: NetworkName): Promise<string> {
    return broadcastTx(txHex);
  }

  async fetchFeeRates(network: NetworkName): Promise<{ fast: number; medium: number; slow: number }> {
    const fees = await fetchRecommendedFeesByNetwork(network);
    return {
      fast: fees.fastestFee,
      medium: fees.halfHourFee,
      slow: fees.hourFee,
    };
  }
}

/** Singleton default provider */
let _defaultProvider: DefaultChainProvider | null = null;

export function getDefaultChainProvider(): DefaultChainProvider {
  if (!_defaultProvider) {
    _defaultProvider = new DefaultChainProvider();
  }
  return _defaultProvider;
}
