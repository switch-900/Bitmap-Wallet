/**
 * btcapi - Bitcoin & Ordinals API Bridge
 * Provides Bitcoin/Ordinals data APIs + CORS proxy for inscriptions
 */

const MEMPOOL_API = 'https://mempool.space/api';
const MEMPOOL_TESTNET_API = 'https://mempool.space/testnet/api';
const MEMPOOL_SIGNET_API = 'https://mempool.space/signet/api';
const BLOCKSTREAM_API = 'https://blockstream.info/api';
const BLOCKSTREAM_TESTNET_API = 'https://blockstream.info/testnet/api';
const ORDINALS_API = 'https://ordinals.com';

import { getAddressUtxosWithFallback, type NetworkName } from './providers/providerRouter';

// WebSocket connections for block subscriptions
const wsConnections = new Map<string, WebSocket>();

/**
 * Universal fetch proxy - bypasses CORS restrictions
 */
export async function proxyFetch(url: string, options: any = {}) {
  const { method = 'GET', headers = {}, body = null, timeoutMs } = options;
  const controller = typeof AbortController !== 'undefined' && timeoutMs ? new AbortController() : undefined;
  const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      signal: controller?.signal
    });
    if (timeout) clearTimeout(timeout);
    
    const contentType = response.headers.get('content-type') || '';
    let responseBody: any;
    
    if (contentType.includes('application/json')) {
      responseBody = await response.json();
    } else if (contentType.includes('text/')) {
      responseBody = await response.text();
    } else {
      const arrayBuffer = await response.arrayBuffer();
      responseBody = Array.from(new Uint8Array(arrayBuffer));
    }
    
    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      body: responseBody,
      url: response.url
    };
  } catch (error: any) {
    if (timeout) clearTimeout(timeout);
    throw error;
  }
}

type NetworkKind = 'mainnet' | 'testnet' | 'signet';

function resolveNetworkKind(input: any): NetworkKind {
  const n = String(input || '').toLowerCase();
  if (n === 'testnet') return 'testnet';
  if (n === 'signet' || n === 'regtest') return 'signet';
  return 'mainnet';
}

function mempoolBase(network: NetworkKind): string {
  if (network === 'testnet') return MEMPOOL_TESTNET_API;
  if (network === 'signet') return MEMPOOL_SIGNET_API;
  return MEMPOOL_API;
}

function blockstreamBase(network: NetworkKind): string | null {
  // blockstream.info does not support signet.
  if (network === 'signet') return null;
  if (network === 'testnet') return BLOCKSTREAM_TESTNET_API;
  return BLOCKSTREAM_API;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function tryProviders<T>(
  providers: Array<{ name: string; fn: () => Promise<T> }>,
  opts: { maxRetries?: number; retryDelayMs?: number } = {}
): Promise<{ provider: string; result: T }> {
  const maxRetries = typeof opts.maxRetries === 'number' ? opts.maxRetries : 2;
  const retryDelayMs = typeof opts.retryDelayMs === 'number' ? opts.retryDelayMs : 200;

  let lastErr: any;
  for (const provider of providers) {
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const result = await provider.fn();
        return { provider: provider.name, result };
      } catch (e: any) {
        lastErr = e;
        if (attempt < maxRetries - 1) {
          await sleep(retryDelayMs * Math.pow(2, attempt));
        }
      }
    }
  }
  throw lastErr || new Error('All providers failed');
}

function parseFeeEstimates(provider: string, data: any) {
  let fast = 25, medium = 15, slow = 5;
  if (provider === 'mempool.space') {
    fast = Number(data?.fastestFee) || fast;
    medium = Number(data?.halfHourFee) || medium;
    slow = Number(data?.hourFee) || slow;
  } else if (provider === 'blockstream.info') {
    // Map target blocks to approximate tiers.
    fast = Math.ceil(Number(data?.['2']) || fast);
    medium = Math.ceil(Number(data?.['6']) || medium);
    slow = Math.ceil(Number(data?.['24']) || slow);
  } else if (provider === 'blockcypher.com') {
    fast = Math.ceil(Number(data?.high_fee_per_kb || 100000) / 1000);
    medium = Math.ceil(Number(data?.medium_fee_per_kb || 50000) / 1000);
    slow = Math.ceil(Number(data?.low_fee_per_kb || 25000) / 1000);
  }
  return { fast, medium, slow, isDefault: false, provider };
}

function normalizeUtxosForAddress(list: any, address: string) {
  if (!Array.isArray(list)) return [];
  return list.map((u) => ({ ...u, address }));
}

/**
 * Get version
 */
export async function getVersion(): Promise<string> {
  return '4.0.0';
}

/**
 * Get address UTXOs from mempool.space
 */
export async function getAddressUtxos(address: string, network = 'mainnet') {
  // Prefer the shared provider router for large-wallet support.
  const net: NetworkName = network === 'testnet' ? 'testnet' : 'mainnet';
  // btcapi path doesn't (yet) expose settings; use mempool+blockstream fallback by default.
  const utxos = await getAddressUtxosWithFallback(address, { network: net });
  return utxos;
}

/**
 * Nexus-style: GET /utxo/{address}
 * Returns UTXOs for a single address with Blockstream->Mempool fallback.
 */
export async function utxo(address: string, network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempool = `${mempoolBase(kind)}/address/${address}/utxo`;
  const blockstream = blockstreamBase(kind) ? `${blockstreamBase(kind)}/address/${address}/utxo` : null;

  const { provider, result } = await tryProviders<any>([
    ...(blockstream
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstream, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempool, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);

  return { provider, network: kind, utxos: normalizeUtxosForAddress(result, address) };
}

/**
 * Nexus-style: GET /complete/{addressParam}
 * Accepts comma-separated addresses (plain; encoded support is handled by Nexus proxy, not required here).
 */
export async function complete(addressParam: string, network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const addresses = String(addressParam || '')
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);

  if (!addresses.length) {
    throw new Error('No valid addresses');
  }

  const utxoResults = await Promise.allSettled(addresses.map((a) => utxo(a, kind)));
  const allUtxos: any[] = [];
  const addressUtxoMap: Record<string, string> = {};
  const utxoProviders = new Set<string>();

  for (const r of utxoResults) {
    if (r.status !== 'fulfilled') continue;
    utxoProviders.add(r.value.provider);
    const list = Array.isArray(r.value.utxos) ? r.value.utxos : [];
    for (const u of list) {
      allUtxos.push(u);
      if (u?.txid && typeof u?.vout === 'number' && u?.address) {
        addressUtxoMap[`${u.txid}:${u.vout}`] = u.address;
      }
    }
  }

  const fees = await feeEstimates(kind).catch(() => ({
    fast: 25,
    medium: 15,
    slow: 5,
    isDefault: true,
    provider: 'fallback'
  }));

  return {
    success: true,
    network: kind,
    addresses,
    addressCount: addresses.length,
    timestamp: new Date().toISOString(),
    utxos: allUtxos,
    utxoCount: allUtxos.length,
    addressUtxoMap,
    fees,
    providers: {
      utxos: utxoProviders.size ? Array.from(utxoProviders).join(' + ') : 'fallback',
      fees: fees.provider || (fees.isDefault ? 'fallback' : 'unknown')
    }
  };
}

export async function addressTxs(address: string, network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempool = `${mempoolBase(kind)}/address/${address}/txs`;
  const blockstream = blockstreamBase(kind) ? `${blockstreamBase(kind)}/address/${address}/txs` : null;
  const { provider, result } = await tryProviders<any>([
    ...(blockstream
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstream, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempool, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);
  return { provider, network: kind, txs: result };
}

export async function addressTxsMempool(address: string, network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempool = `${mempoolBase(kind)}/address/${address}/txs/mempool`;
  const blockstream = blockstreamBase(kind) ? `${blockstreamBase(kind)}/address/${address}/txs/mempool` : null;
  const { provider, result } = await tryProviders<any>([
    ...(blockstream
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstream, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempool, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);
  return { provider, network: kind, txs: result };
}

export async function txStatus(txid: string, network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempool = `${mempoolBase(kind)}/tx/${txid}/status`;
  const blockstream = blockstreamBase(kind) ? `${blockstreamBase(kind)}/tx/${txid}/status` : null;
  const { provider, result } = await tryProviders<any>([
    ...(blockstream
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstream, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempool, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);
  return { provider, network: kind, status: result };
}

export async function block(hashOrHeight: string, network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempool = `${mempoolBase(kind)}/block/${hashOrHeight}`;
  const blockstream = blockstreamBase(kind) ? `${blockstreamBase(kind)}/block/${hashOrHeight}` : null;
  const { provider, result } = await tryProviders<any>([
    ...(blockstream
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstream, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempool, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);
  return { provider, network: kind, block: result };
}

async function mempoolFetchAllBlockTxs(blockHash: string, network: NetworkKind) {
  const base = mempoolBase(network);
  const out: any[] = [];
  let start = 0;
  const pageSizeGuess = 25;
  const maxTxs = 20000;

  while (out.length < maxTxs) {
    const url = `${base}/block/${blockHash}/txs/${start}`;
    const r = await proxyFetch(url, { timeoutMs: 8000 });
    if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
    const page = Array.isArray(r.body) ? r.body : [];
    if (!page.length) break;
    out.push(...page);
    if (page.length < pageSizeGuess) break;
    start += page.length;
  }
  return out;
}

export async function blockTxs(blockHash: string, network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const bsBase = blockstreamBase(kind);

  // Prefer Blockstream (returns all txs in one response). If unavailable (signet), page mempool.
  if (bsBase) {
    const url = `${bsBase}/block/${blockHash}/txs`;
    const r = await proxyFetch(url, { timeoutMs: 12000 });
    if (r.ok) return { provider: 'blockstream.info', network: kind, txs: r.body };
  }

  const txs = await mempoolFetchAllBlockTxs(blockHash, kind);
  return { provider: 'mempool.space', network: kind, txs };
}

export async function blockHeight(network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempool = `${mempoolBase(kind)}/blocks/tip/height`;
  const bsBase = blockstreamBase(kind);
  const blockstream = bsBase ? `${bsBase}/blocks/tip/height` : null;
  const { provider, result } = await tryProviders<string>([
    ...(blockstream
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstream, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return String(r.body);
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempool, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return String(r.body);
      }
    }
  ]);
  return { provider, network: kind, height: Number(result) };
}

export async function mempoolInfo(network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const url = `${mempoolBase(kind)}/mempool`;
  const r = await proxyFetch(url, { timeoutMs: 8000 });
  if (!r.ok) throw new Error(`Failed to fetch mempool info: ${r.status}`);
  const data = r.body || {};
  return {
    success: true,
    network: kind,
    data: {
      count: data.count || 0,
      vsize: data.vsize || 0,
      total_fee: data.total_fee || 0,
      fee_histogram: data.fee_histogram || []
    }
  };
}

export async function feeEstimates(network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempoolUrl = `${mempoolBase(kind)}/v1/fees/recommended`;
  const bsBase = blockstreamBase(kind);
  const blockstreamUrl = bsBase ? `${bsBase}/fee-estimates` : null;
  const blockcypherUrl = kind === 'mainnet' ? 'https://api.blockcypher.com/v1/btc/main' : null;

  try {
    const { provider, result } = await tryProviders<any>([
      ...(blockstreamUrl
        ? [{
            name: 'blockstream.info',
            fn: async () => {
              const r = await proxyFetch(blockstreamUrl, { timeoutMs: 8000 });
              if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
              return r.body;
            }
          }]
        : []),
      {
        name: 'mempool.space',
        fn: async () => {
          const r = await proxyFetch(mempoolUrl, { timeoutMs: 8000 });
          if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
          return r.body;
        }
      },
      ...(blockcypherUrl
        ? [{
            name: 'blockcypher.com',
            fn: async () => {
              const r = await proxyFetch(blockcypherUrl, { timeoutMs: 8000 });
              if (!r.ok) throw new Error(`blockcypher.com returned ${r.status}`);
              return r.body;
            }
          }]
        : [])
    ]);

    return parseFeeEstimates(provider, result);
  } catch (e: any) {
    return { fast: 25, medium: 15, slow: 5, isDefault: true, provider: 'fallback', error: e?.message };
  }
}

export async function push(txHex: string, network: string = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempoolUrl = `${mempoolBase(kind)}/tx`;
  const bsBase = blockstreamBase(kind);
  const blockstreamUrl = bsBase ? `${bsBase}/tx` : null;

  const { provider, result } = await tryProviders<string>([
    ...(blockstreamUrl
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstreamUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain' },
              body: txHex,
              timeoutMs: 12000
            });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status} ${r.statusText}`);
            return String(r.body);
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempoolUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: txHex,
          timeoutMs: 12000
        });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status} ${r.statusText}`);
        return String(r.body);
      }
    }
  ], { maxRetries: 1 });

  return { provider, network: kind, txid: result };
}

export async function pushPackage(transactions: string[], opts: { waitMs?: number; network?: string } = {}) {
  const waitMs = typeof opts.waitMs === 'number' ? opts.waitMs : 3000;
  const network = opts.network || 'mainnet';
  const results: Array<{ index: number; success: boolean; txid?: string; provider?: string; error?: string }> = [];

  for (let i = 0; i < transactions.length; i++) {
    const txHex = transactions[i];
    try {
      const r = await push(txHex, network);
      results.push({ index: i, success: true, txid: r.txid, provider: r.provider });
      if (i < transactions.length - 1) {
        await sleep(waitMs);
      }
    } catch (e: any) {
      results.push({ index: i, success: false, error: e?.message || String(e) });
      break;
    }
  }

  return {
    success: results.every((r) => r.success),
    data: {
      commit: results[0],
      reveal: results[1],
      all: results
    },
    meta: {
      totalTransactions: transactions.length,
      successCount: results.filter((r) => r.success).length,
      failedCount: results.filter((r) => !r.success).length
    }
  };
}

// ---------------------------------------------------------------------------
// Inscription API (rough): mirrors Nexus worker estimate/build signatures
// ---------------------------------------------------------------------------

const AllowedEncodings = new Set(['identity', 'br', 'gzip', 'deflate']);

function roughScriptSizeEstimate(payload: any) {
  const toLen = (v: any) => (typeof v === 'string' ? v.length : (v ? JSON.stringify(v).length : 0));
  const contentSize = typeof payload?.content === 'string' ? payload.content.length : (payload?.contentSize || 0);
  const metadataSize = toLen(payload?.metadata);
  const propertiesSize = toLen(payload?.properties);
  const chunks = (n: number) => (n > 0 ? Math.ceil(n / 520) : 0);
  const overhead = 100
    + (payload?.pointer != null ? 10 : 0)
    + (payload?.contentEncoding ? 20 : 0)
    + (metadataSize > 0 ? 10 + chunks(metadataSize) * 8 : 0)
    + (propertiesSize > 0 ? 10 + chunks(propertiesSize) * 8 : 0)
    + (Array.isArray(payload?.customTags) ? payload.customTags.length * 12 : 0);
  return overhead + contentSize + metadataSize + propertiesSize;
}

function estimateFeesRough(scriptSize: number, feeRateSatVb: number, parentCount = 0, isReinscription = false, postage = 546) {
  const effectiveFeeRate = feeRateSatVb;
  const commitInputs = 2;
  const commitOutputs = 2;
  const commitSize = Math.ceil((10 + (commitInputs * 41) + (commitOutputs * 43)) * 1.2);
  const commitFee = Math.ceil(commitSize * effectiveFeeRate);

  const revealInputs = (isReinscription ? 1 : 0) + parentCount + 1;
  const revealOutputs = parentCount + 1;
  const revealSize = Math.ceil((10 + (revealInputs * 41) + (revealOutputs * 43)) * 1.1 + (scriptSize / 4));
  const revealFee = Math.ceil(revealSize * effectiveFeeRate);

  const effectivePostage = isReinscription ? 0 : postage;
  const P2TR_DUST_LIMIT = 330;
  let revealFunding = revealFee + effectivePostage;
  if (isReinscription && revealFunding < P2TR_DUST_LIMIT) {
    revealFunding = P2TR_DUST_LIMIT;
  }

  return {
    commitFee,
    revealFee,
    postage: effectivePostage,
    revealFunding,
    totalRequired: commitFee + revealFunding,
    commitSize,
    revealSize,
    scriptSize
  };
}

function validateInscribePayload(payload: any): string[] {
  const errors: string[] = [];
  if (!payload) return ['Missing JSON body'];
  const type = payload.type;
  if (!type || !['single', 'parent-child', 'batch', 'reinscribe'].includes(type)) {
    errors.push('Invalid type (single|parent-child|batch|reinscribe)');
  }
  const validateItem = (item: any, prefix: string) => {
    if (!item?.contentType || typeof item.contentType !== 'string') errors.push(`${prefix}contentType is required`);
    if (item?.contentEncoding && !AllowedEncodings.has(item.contentEncoding)) errors.push(`${prefix}Unsupported contentEncoding: ${item.contentEncoding}`);
    if (typeof item?.content !== 'string' && !(typeof item?.contentSize === 'number' && item.contentSize >= 0)) {
      errors.push(`${prefix}Provide content (string) or contentSize (bytes)`);
    }
    if (item?.parents && !Array.isArray(item.parents)) errors.push(`${prefix}parents must be an array of inscription IDs`);
    if (item?.delegateId && typeof item.delegateId !== 'string') errors.push(`${prefix}delegateId must be a string`);
    if (item?.metadata && typeof item.metadata !== 'object') errors.push(`${prefix}metadata must be an object`);
    if (item?.properties && typeof item.properties !== 'object') errors.push(`${prefix}properties must be an object`);
    if (item?.feeRate != null && (typeof item.feeRate !== 'number' || item.feeRate <= 0)) errors.push(`${prefix}feeRate must be a positive number`);
  };

  if (type === 'batch') {
    if (!Array.isArray(payload.items) || payload.items.length === 0) {
      errors.push('Batch payload requires non-empty items[]');
    } else {
      payload.items.forEach((it: any, idx: number) => validateItem(it, `items[${idx}]: `));
    }
  } else {
    validateItem(payload, '');
  }
  return errors;
}

export async function inscribeEstimate(payload: any) {
  const errors = validateInscribePayload(payload);
  if (errors.length) return { success: false, errors };
  if (payload.type === 'batch') {
    const items = payload.items.map((it: any) => {
      const fr = it.feeRate || payload.feeRate;
      const pc = Array.isArray(it.parents) ? it.parents.length : 0;
      const scriptSize = roughScriptSizeEstimate(it);
      const fees = estimateFeesRough(scriptSize, fr, pc, false, it.postage || payload.postage || 546);
      return { feeRate: fr, parentCount: pc, scriptSize, fees };
    });
    const totals = items.reduce(
      (acc: any, it: any) => {
        acc.commitFee += it.fees.commitFee;
        acc.revealFee += it.fees.revealFee;
        acc.postage += it.fees.postage;
        acc.revealFunding += it.fees.revealFunding;
        acc.totalRequired += it.fees.totalRequired;
        return acc;
      },
      { commitFee: 0, revealFee: 0, postage: 0, revealFunding: 0, totalRequired: 0 }
    );
    return { success: true, data: { items, totals, note: 'Commit fee summation is an approximation for batch.' } };
  }

  const feeRate = payload.feeRate;
  const parentCount = Array.isArray(payload.parents) ? payload.parents.length : 0;
  const isReinscribe = payload.type === 'reinscribe';
  const scriptSize = roughScriptSizeEstimate(payload);
  const fees = estimateFeesRough(scriptSize, feeRate, parentCount, isReinscribe, payload.postage || 546);
  return { success: true, data: { feeRate, parentCount, isReinscribe, ...fees } };
}

export async function inscribeBuild(payload: any) {
  const errors = validateInscribePayload(payload);
  if (errors.length) return { success: false, errors };
  if (payload.type === 'batch') {
    const items = payload.items.map((it: any) => ({
      contentType: it.contentType,
      contentEncoding: it.contentEncoding || 'identity',
      parentCount: Array.isArray(it.parents) ? it.parents.length : 0,
      hasMetadata: !!it.metadata,
      hasProperties: !!it.properties,
      scriptSizeEstimate: roughScriptSizeEstimate(it)
    }));
    return {
      success: true,
      status: 'acknowledged',
      message: 'Batch build acknowledged; PSBT construction to be enabled later.',
      data: { type: 'batch', count: items.length, items }
    };
  }
  const scriptSize = roughScriptSizeEstimate(payload);
  return {
    success: true,
    status: 'acknowledged',
    message: 'Build endpoint is available; PSBT construction will be enabled after bundling.',
    data: {
      type: payload.type,
      contentType: payload.contentType,
      contentEncoding: payload.contentEncoding || 'identity',
      parentCount: Array.isArray(payload.parents) ? payload.parents.length : 0,
      hasMetadata: !!payload.metadata,
      hasProperties: !!payload.properties,
      scriptSizeEstimate: scriptSize
    }
  };
}

export async function inscribedJs(inscriptionId: string) {
  const id = String(inscriptionId || '').replace(/\.js$/i, '');
  const url = `${ORDINALS_API}/content/${id}`;
  const r = await proxyFetch(url, { timeoutMs: 12000 });
  if (!r.ok) throw new Error(`Failed to fetch inscribed JS: ${r.status}`);
  return { inscriptionId: id, content: r.body };
}

/**
 * Get transaction details with multi-provider fallback
 */
export async function getTransaction(txid: string, network = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempoolUrl = `${mempoolBase(kind)}/tx/${txid}`;
  const bsBase = blockstreamBase(kind);
  const blockstreamUrl = bsBase ? `${bsBase}/tx/${txid}` : null;

  const { result } = await tryProviders<any>([
    ...(blockstreamUrl
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstreamUrl, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempoolUrl, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);
  return result;
}

/**
 * Get transaction hex with multi-provider fallback
 */
export async function getTransactionHex(txid: string, network = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempoolUrl = `${mempoolBase(kind)}/tx/${txid}/hex`;
  const bsBase = blockstreamBase(kind);
  const blockstreamUrl = bsBase ? `${bsBase}/tx/${txid}/hex` : null;

  const { result } = await tryProviders<any>([
    ...(blockstreamUrl
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstreamUrl, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempoolUrl, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);
  return result;
}

/**
 * Get block info with multi-provider fallback
 */
export async function getBlock(hash: string, network = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempoolUrl = `${mempoolBase(kind)}/block/${hash}`;
  const bsBase = blockstreamBase(kind);
  const blockstreamUrl = bsBase ? `${bsBase}/block/${hash}` : null;

  const { result } = await tryProviders<any>([
    ...(blockstreamUrl
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstreamUrl, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempoolUrl, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);
  return result;
}

/**
 * Get block with full transaction details from blockchain.info
 * This includes all transaction data in one call (no pagination needed)
 * @param blockNumber - Block height/number
 * @returns Block with tx array containing full transaction objects
 */
export async function getBlockWithTxs(blockNumber: number) {
  const url = `https://blockchain.info/rawblock/${blockNumber}?cors=true`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch block ${blockNumber}: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Get block at height with multi-provider fallback
 */
export async function getBlockAtHeight(height: number, network = 'mainnet') {
  const kind = resolveNetworkKind(network);
  const mempoolUrl = `${mempoolBase(kind)}/block-height/${height}`;
  const bsBase = blockstreamBase(kind);
  const blockstreamUrl = bsBase ? `${bsBase}/block-height/${height}` : null;

  const { result } = await tryProviders<any>([
    ...(blockstreamUrl
      ? [{
          name: 'blockstream.info',
          fn: async () => {
            const r = await proxyFetch(blockstreamUrl, { timeoutMs: 8000 });
            if (!r.ok) throw new Error(`blockstream.info returned ${r.status}`);
            return r.body;
          }
        }]
      : []),
    {
      name: 'mempool.space',
      fn: async () => {
        const r = await proxyFetch(mempoolUrl, { timeoutMs: 8000 });
        if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
        return r.body;
      }
    }
  ]);
  return result;
}

/**
 * Get current fee rates with multi-provider fallback
 */
export async function getFeeRates(network = 'mainnet') {
  // Delegate to the existing feeEstimates() which already has blockstream → mempool → blockcypher fallback
  const fees = await feeEstimates(network);
  return {
    fastestFee: fees.fast,
    halfHourFee: fees.medium,
    hourFee: fees.slow,
    economyFee: Math.max(1, fees.slow - 2),
    minimumFee: 1,
    provider: fees.provider
  };
}

/**
 * Broadcast transaction with multi-provider fallback
 */
export async function broadcastTransaction(txHex: string, network = 'mainnet') {
  // Delegate to the existing push() which already has mempool → blockstream fallback
  const result = await push(txHex, network);
  return result.txid;
}

/**
 * Get ordinals data for a UTXO from ordinals.com
 */
export async function getOrdinals(outpoint: string) {
  const url = `${ORDINALS_API}/r/utxo/${outpoint}`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ordinals: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Get inscription data from ordinals.com
 */
export async function getInscription(inscriptionId: string) {
  const url = `${ORDINALS_API}/inscription/${inscriptionId}`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch inscription: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Get sat info from ordinals.com
 */
export async function getSat(satNumber: number) {
  const url = `${ORDINALS_API}/sat/${satNumber}`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch sat: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Clear cache (placeholder for future implementation)
 */
export async function clearCache() {
  return { cleared: true, timestamp: Date.now() };
}

/**
 * Subscribe to real-time block updates via WebSocket with auto-reconnect
 */
export function subscribeToBlocks(network: string, tabId: number) {
  const wsKey = `${tabId}-${network}`;
  
  // Close existing connection if any
  const existing = wsConnections.get(wsKey);
  if (existing) {
    try { existing.close(); } catch {}
  }
  
  // WebSocket URLs to try in order
  const wsUrls = network === 'testnet' 
    ? ['wss://mempool.space/testnet/api/v1/ws']
    : ['wss://mempool.space/api/v1/ws'];
  
  let urlIdx = 0;
  let reconnectAttempt = 0;

  function connect() {
    const wsUrl = wsUrls[urlIdx % wsUrls.length];
    try {
      const ws = new WebSocket(wsUrl);
      
      ws.onopen = () => {
        reconnectAttempt = 0;
        try {
          ws.send(JSON.stringify({ action: 'want', data: ['blocks'] }));
        } catch {}
      };
      
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          const block = Array.isArray(data) ? data[0] : (data.block || data);
          
          if (block && typeof block.height === 'number') {
            chrome.tabs.sendMessage(tabId, {
              channel: 'btcapi',
              type: 'BLOCK_UPDATE',
              network,
              data: block
            }).catch(() => {
              ws.close();
              wsConnections.delete(wsKey);
            });
          }
        } catch {}
      };
      
      ws.onerror = () => { /* handled by onclose */ };
      
      ws.onclose = () => {
        wsConnections.delete(wsKey);
        // Auto-reconnect with exponential backoff, rotating providers
        reconnectAttempt++;
        urlIdx++;
        const delay = Math.min(1000 * Math.pow(2, reconnectAttempt), 60000);
        setTimeout(connect, delay);
      };
      
      wsConnections.set(wsKey, ws);
    } catch (error) {
      console.error('[btcapi] WebSocket connection failed:', error);
      // Try next provider
      reconnectAttempt++;
      urlIdx++;
      const delay = Math.min(1000 * Math.pow(2, reconnectAttempt), 60000);
      setTimeout(connect, delay);
    }
  }

  connect();
  
  return { subscribed: true };
}

/**
 * Unsubscribe from block updates
 */
export function unsubscribeFromBlocks(network: string, tabId: number) {
  const wsKey = `${tabId}-${network}`;
  const ws = wsConnections.get(wsKey);
  
  if (ws) {
    try { ws.close(); } catch {}
    wsConnections.delete(wsKey);
  }
  
  return { unsubscribed: true };
}

/**
 * Handle btcapi messages
 */
export async function handleBtcapiMessage(action: string, data: any, tabId?: number): Promise<any> {
  switch (action) {
    case 'health':
      return { status: 'healthy', version: await getVersion(), timestamp: new Date().toISOString() };

    case 'getVersion':
      return { version: await getVersion() };
      
    case 'getAddressUtxos':
      return await getAddressUtxos(data.address, data.network);

    // Nexus-style aliases
    case 'utxo':
      return await utxo(data.address, data.network);

    case 'complete':
      return await complete(data.addressParam ?? data.address ?? data.addresses ?? '', data.network);
      
    case 'getTransaction':
      return await getTransaction(data.txid, data.network);

    case 'tx':
      return await getTransaction(data.txid, data.network);
      
    case 'getTransactionHex':
      return await getTransactionHex(data.txid, data.network);

    case 'txHex':
    case 'tx-hex':
      return await getTransactionHex(data.txid, data.network);

    case 'txStatus':
    case 'tx-status':
      return await txStatus(data.txid, data.network);
      
    case 'getBlock':
      return await getBlock(data.hash, data.network);

    case 'block':
      return await block(data.hash ?? data.blockHash ?? data.height ?? data.param, data.network);

    case 'blockTxs':
    case 'block-txs':
      return await blockTxs(data.hash ?? data.blockHash, data.network);

    case 'blockHeight':
    case 'block-height':
      return await blockHeight(data.network);
      
    case 'getBlockWithTxs':
      return await getBlockWithTxs(data.blockNumber);
      
    case 'getBlockAtHeight':
      return await getBlockAtHeight(data.height, data.network);
      
    case 'getFeeRates':
      return await getFeeRates(data.network);

    case 'feeEstimates':
    case 'fee-estimates':
      return await feeEstimates(data.network);

    case 'mempoolInfo':
    case 'mempool-info':
      return await mempoolInfo(data.network);
      
    case 'broadcastTransaction':
      return await broadcastTransaction(data.txHex, data.network);

    case 'push':
      return await push(data.txHex, data.network);

    case 'pushPackage':
    case 'push-package':
      return await pushPackage(data.transactions || [], { waitMs: data.waitMs, network: data.network });
      
    case 'getOrdinals':
      return await getOrdinals(data.outpoint);
      
    case 'getInscription':
      return await getInscription(data.inscriptionId);
      
    case 'getSat':
      return await getSat(data.satNumber);

    case 'addressTxs':
    case 'address-txs':
      return await addressTxs(data.address, data.network);

    case 'addressTxsMempool':
    case 'address-txs-mempool':
      return await addressTxsMempool(data.address, data.network);
      
    case 'fetch':
      if (!data.url || typeof data.url !== 'string') throw new Error('fetch: url is required');
      return await proxyFetch(data.url, data.options || {});
      
    case 'clearCache':
      return await clearCache();

    case 'inscribeEstimate':
    case 'inscribe/estimate':
      return await inscribeEstimate(data.payload ?? data);

    case 'inscribeBuild':
    case 'inscribe/build':
      return await inscribeBuild(data.payload ?? data);

    case 'inscribedJs':
    case 'inscribed':
      return await inscribedJs(data.inscriptionId ?? data.id ?? data.inscription);
      
    case 'subscribeToBlocks':
      if (typeof tabId !== 'number') throw new Error('Tab ID required for subscriptions');
      return subscribeToBlocks(data.network, tabId);
      
    case 'unsubscribeFromBlocks':
      if (typeof tabId !== 'number') throw new Error('Tab ID required for subscriptions');
      return unsubscribeFromBlocks(data.network, tabId);
      
    default:
      throw new Error(`Unknown btcapi action: ${action}`);
  }
}
