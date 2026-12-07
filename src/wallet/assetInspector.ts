/**
 * wallet/assetInspector.ts — Default AssetInspector implementation
 *
 * Wraps the existing utxoFilter + ordinals.com inspection logic
 * into the AssetInspector interface for clean adapter swapping.
 *
 * Current mode: Query ordinals.com per UTXO for inscription/rune/sat data.
 * Future mode: plug in direct witness parsing or other indexer here.
 */

import type { AssetInspector, AssetRecord } from './types';

// Timeout for ordinals.com requests (ms)
const ORDINALS_TIMEOUT = 15_000;

function fetchWithTimeout(url: string, opts?: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ORDINALS_TIMEOUT);
  return fetch(url, { ...opts, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

// Re-use the existing deep UTXO analysis from utxoFilter.js
// This is a JS module, so we import it dynamically
let _checkUtxoForAssets: ((txid: string, vout: number, value: number) => Promise<any>) | null = null;

async function getCheckUtxoForAssets() {
  if (!_checkUtxoForAssets) {
    try {
      const mod = await import('../utils/utxoFilter');
      _checkUtxoForAssets = mod.checkUtxoForAssets;
    } catch {
      // If utxoFilter is not available, return a no-op
      _checkUtxoForAssets = async () => null;
    }
  }
  return _checkUtxoForAssets;
}

/**
 * Default asset inspector using ordinals.com + deep tx analysis.
 */
export class OrdinalComAssetInspector implements AssetInspector {
  /**
   * Inspect a single UTXO for inscriptions, runes, and rare sats.
   *
   * Uses two-pass analysis:
   * 1. Query ordinals.com/r/utxo/{outpoint} for structured data
   * 2. Deep tx hex analysis for inscription envelopes (for suspicious values)
   */
  async inspectUtxo(txid: string, vout: number, value: number): Promise<AssetRecord> {
    const outpoint = `${txid}:${vout}`;
    const record: AssetRecord = {
      outpoint,
      inscriptions: [],
      runes: [],
      rareSats: [],
      satRanges: [],
    };

    try {
      // Try ordinals.com endpoint first (with timeout to avoid hanging)
      const res = await fetchWithTimeout(`https://ordinals.com/r/utxo/${txid}:${vout}`);
      if (res.ok) {
        const data = await res.json();

        // Parse inscriptions
        if (Array.isArray(data.inscriptions)) {
          record.inscriptions = data.inscriptions.map((id: string) => ({
            inscriptionId: id,
          }));
        }

        // Parse runes
        if (data.runes && typeof data.runes === 'object') {
          for (const [runeId, runeData] of Object.entries(data.runes as Record<string, any>)) {
            record.runes.push({
              runeId,
              runeName: runeData?.name || runeData?.spaced_name,
              amount: String(runeData?.amount ?? runeData?.balance ?? 0),
              symbol: runeData?.symbol,
            });
          }
        }

        // Parse sat ranges
        if (Array.isArray(data.sat_ranges)) {
          record.satRanges = data.sat_ranges.map((range: [number, number]) => ({
            start: range[0],
            end: range[1],
          }));
        }
      }
    } catch {
      // ordinals.com may be unavailable; fall through to deep analysis
    }

    // Deep analysis using existing utxoFilter for more thorough detection
    try {
      const check = await getCheckUtxoForAssets();
      const analysis = await check(txid, vout, value);
      if (analysis) {
        // Merge inscription data if deep analysis found more
        if (analysis.inscriptions && Array.isArray(analysis.inscriptions)) {
          const existingIds = new Set(record.inscriptions.map((i) => i.inscriptionId));
          for (const id of analysis.inscriptions) {
            if (!existingIds.has(id)) {
              record.inscriptions.push({ inscriptionId: id });
            }
          }
        }

        // Check for rare sats
        if (analysis.hasRareSats && Array.isArray(analysis.rareSats)) {
          record.rareSats = analysis.rareSats;
        }
      }
    } catch {
      // Deep analysis failure is non-fatal
    }

    return record;
  }

  /**
   * Batch inspect multiple UTXOs using the ordinals.com POST /outputs batch endpoint
   * with fallback to individual inspection.
   */
  async inspectUtxos(
    outpoints: Array<{ txid: string; vout: number; value: number }>
  ): Promise<Map<string, AssetRecord>> {
    const results = new Map<string, AssetRecord>();
    if (outpoints.length === 0) return results;

    // Try batch endpoint first (POST /outputs)
    const BATCH_SIZE = 50;
    const remainingOutpoints: Array<{ txid: string; vout: number; value: number }> = [];

    for (let i = 0; i < outpoints.length; i += BATCH_SIZE) {
      const batch = outpoints.slice(i, i + BATCH_SIZE);
      try {
        const body = batch.map(o => `${o.txid}:${o.vout}`);
        const res = await fetchWithTimeout('https://ordinals.com/outputs', {
          method: 'POST',
          headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            for (let j = 0; j < data.length; j++) {
              const entry = data[j];
              const op = batch[j];
              if (!op) continue;
              const outpoint = `${op.txid}:${op.vout}`;
              const record: AssetRecord = {
                outpoint,
                inscriptions: [],
                runes: [],
                rareSats: [],
                satRanges: [],
              };
              if (entry) {
                if (Array.isArray(entry.inscriptions)) {
                  record.inscriptions = entry.inscriptions.map((id: string) => ({ inscriptionId: id }));
                }
                if (entry.runes && typeof entry.runes === 'object') {
                  for (const [runeId, runeData] of Object.entries(entry.runes as Record<string, any>)) {
                    record.runes.push({
                      runeId,
                      runeName: runeData?.name || runeData?.spaced_name,
                      amount: String(runeData?.amount ?? runeData?.balance ?? 0),
                      symbol: runeData?.symbol,
                    });
                  }
                }
                if (Array.isArray(entry.sat_ranges)) {
                  record.satRanges = entry.sat_ranges.map((range: [number, number]) => ({
                    start: range[0], end: range[1],
                  }));
                }
              }
              results.set(outpoint, record);
            }
          } else {
            // Non-array response; fall back to individual
            remainingOutpoints.push(...batch);
          }
        } else {
          // Batch endpoint not available; fall back to individual
          remainingOutpoints.push(...batch);
        }
      } catch {
        // Batch endpoint failed; fall back to individual
        remainingOutpoints.push(...batch);
      }
    }

    // Fallback: inspect remaining UTXOs individually with controlled concurrency
    const CONCURRENCY = 5;
    for (let i = 0; i < remainingOutpoints.length; i += CONCURRENCY) {
      const batch = remainingOutpoints.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.allSettled(
        batch.map((o) => this.inspectUtxo(o.txid, o.vout, o.value))
      );
      for (const result of batchResults) {
        if (result.status === 'fulfilled') {
          results.set(result.value.outpoint, result.value);
        }
      }
    }

    return results;
  }
}

/** Singleton default inspector */
let _defaultInspector: OrdinalComAssetInspector | null = null;

export function getDefaultAssetInspector(): OrdinalComAssetInspector {
  if (!_defaultInspector) {
    _defaultInspector = new OrdinalComAssetInspector();
  }
  return _defaultInspector;
}
