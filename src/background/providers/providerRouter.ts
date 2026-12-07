import { fetchAuto } from './http';
import { TtlCache } from './ttlCache';

export type NetworkName = 'mainnet' | 'testnet';

export type NormalizedUtxo = {
  txid: string;
  vout: number;
  value: number;
  status?: any;
  inscriptions?: any[];
  runes?: any;
  [k: string]: any;
};

export type ProviderSettings = {
  network: NetworkName;
};

const cache = new TtlCache();

function normalizeEsploraUtxos(raw: any): NormalizedUtxo[] {
  const arr: any[] = Array.isArray(raw) ? raw : (Array.isArray(raw?.utxos) ? raw.utxos : []);
  return arr
    .map((u: any) => {
      const txid = (u?.txid || u?.txId || u?.tx_hash || '').toString();
      const vout = Number(u?.vout ?? u?.tx_pos ?? u?.outputIndex ?? u?.n ?? 0);
      const value = Number(u?.value ?? u?.sats ?? u?.amount ?? 0);
      const status = u?.status || (typeof u?.confirmed === 'boolean' ? { confirmed: u.confirmed } : undefined);
      if (!txid || Number.isNaN(vout)) return null;
      return { ...u, txid, vout, value, status } as NormalizedUtxo;
    })
    .filter(Boolean) as NormalizedUtxo[];
}

async function fetchEsploraUtxos(baseUrl: string, address: string): Promise<NormalizedUtxo[]> {
  const url = `${baseUrl.replace(/\/$/, '')}/address/${address}/utxo`;
  const res = await fetchAuto(url, { expect: 'auto', timeoutMs: 20_000 });
  if (!res.ok) {
    const msg = (res.bodyJson?.message || res.bodyText || '').toString();
    const err: any = new Error(`Esplora UTXO fetch failed (${res.status})`);
    err.status = res.status;
    err.body = msg;
    throw err;
  }
  return normalizeEsploraUtxos(res.bodyJson ?? res.bodyText);
}

/**
 * Fetch UTXOs with multi-provider fallback.
 * Provider order: Blockstream (primary) → mempool.space (fallback)
 * Both use the Esplora API format so responses are compatible.
 */
export async function getAddressUtxosWithFallback(address: string, settings: ProviderSettings): Promise<NormalizedUtxo[]> {
  const network = settings.network;
  const cacheKey = `utxos:${network}:${address}`;
  const cached = cache.get<NormalizedUtxo[]>(cacheKey);
  if (cached) return cached;

  const errors: any[] = [];

  // Primary: Blockstream Esplora (generous rate limits, open source)
  const blockstreamBase = network === 'testnet' ? 'https://blockstream.info/testnet/api' : 'https://blockstream.info/api';
  try {
    const utxos = await fetchEsploraUtxos(blockstreamBase, address);
    cache.set(cacheKey, utxos, 10_000);
    return utxos;
  } catch (e: any) {
    errors.push(e);
  }

  // Fallback: mempool.space Esplora
  const mempoolBase = network === 'testnet' ? 'https://mempool.space/testnet/api' : 'https://mempool.space/api';
  try {
    const utxos = await fetchEsploraUtxos(mempoolBase, address);
    cache.set(cacheKey, utxos, 10_000);
    return utxos;
  } catch (e: any) {
    errors.push(e);
  }

  const last = errors[errors.length - 1];
  const err: any = new Error(last?.message || 'All UTXO providers failed');
  err.causes = errors.map((x) => ({ message: x?.message, status: x?.status, body: x?.body }));
  throw err;
}
