// API utility for BitmapWallet
// All calls route through the background service worker which has
// multi-provider fallback (blockstream.info → mempool.space → blockcypher).

/**
 * Send a request to the background service worker and return the result.
 * Falls back to the provided directFetch if chrome.runtime is unavailable.
 */
async function bgRequest<T>(method: string, params: Record<string, any> = {}, directFetch?: () => Promise<T>): Promise<T> {
  try {
    // @ts-ignore
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      const resp: any = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { channel: 'bitmapwallet', type: 'BITMAP_WALLET_REQUEST', method, params },
          (r) => resolve(r)
        );
      });
      if (resp?.error) throw new Error(resp.error.message || 'Background request failed');
      if (resp?.result !== undefined) return resp.result as T;
      // Some handlers return { data } instead of { result }
      if (resp?.data !== undefined) return resp.data as T;
    }
  } catch (e: any) {
    // If directFetch is provided, fall through; otherwise rethrow
    if (!directFetch) throw e;
  }
  // Fallback: direct fetch (blockstream → mempool)
  if (directFetch) return directFetch();
  throw new Error(`Background request for ${method} failed and no fallback available`);
}

/**
 * Direct multi-provider fetch helper for when background is unavailable.
 * Tries each URL in order until one succeeds.
 */
async function tryDirectFetch<T>(urls: string[], opts?: { method?: string; body?: string; parseJson?: boolean }): Promise<T> {
  const { method = 'GET', body, parseJson = true } = opts || {};
  let lastErr: any;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'text/plain' } : undefined,
        body: method === 'POST' ? body : undefined
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (parseJson ? await res.json() : await res.text()) as T;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('All providers failed');
}

function mempoolBase(network: 'mainnet' | 'testnet' = 'mainnet'): string {
  return network === 'testnet' ? 'https://mempool.space/testnet/api' : 'https://mempool.space/api';
}

function blockstreamBase(network: 'mainnet' | 'testnet' = 'mainnet'): string {
  return network === 'testnet' ? 'https://blockstream.info/testnet/api' : 'https://blockstream.info/api';
}

export async function fetchUtxos(address: string): Promise<any[]> {
  return bgRequest<any[]>('getUtxos', { address }, () =>
    tryDirectFetch<any[]>([
      `${blockstreamBase()}/address/${address}/utxo`,
      `${mempoolBase()}/address/${address}/utxo`
    ])
  );
}

export async function fetchUtxosByNetwork(address: string, network: 'mainnet'|'testnet' = 'mainnet'): Promise<any[]> {
  return bgRequest<any[]>('getUtxos', { address, network }, () =>
    tryDirectFetch<any[]>([
      `${blockstreamBase(network)}/address/${address}/utxo`,
      `${mempoolBase(network)}/address/${address}/utxo`
    ])
  );
}

export async function fetchOrdinals(outpoint: string): Promise<any> {
  // Ordinals.com is the only provider for this data
  const res = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
  if (!res.ok) return null;
  return await res.json();
}

export async function broadcastTx(rawTx: string): Promise<string> {
  return bgRequest<string>('broadcastTransaction', { txHex: rawTx }, () =>
    tryDirectFetch<string>(
      [`${blockstreamBase()}/tx`, `${mempoolBase()}/tx`],
      { method: 'POST', body: rawTx, parseJson: false }
    )
  );
}

export async function fetchTx(txid: string): Promise<any> {
  return bgRequest<any>('getTransaction', { txid }, () =>
    tryDirectFetch<any>([
      `${blockstreamBase()}/tx/${txid}`,
      `${mempoolBase()}/tx/${txid}`
    ])
  );
}

export async function fetchTxByNetwork(txid: string, network: 'mainnet'|'testnet' = 'mainnet'): Promise<any> {
  return bgRequest<any>('getTransaction', { txid, network }, () =>
    tryDirectFetch<any>([
      `${blockstreamBase(network)}/tx/${txid}`,
      `${mempoolBase(network)}/tx/${txid}`
    ])
  );
}

export async function fetchTxHexByNetwork(txid: string, network: 'mainnet'|'testnet' = 'mainnet'): Promise<string> {
  return bgRequest<string>('getTransactionHex', { txid, network }, () =>
    tryDirectFetch<string>(
      [`${blockstreamBase(network)}/tx/${txid}/hex`, `${mempoolBase(network)}/tx/${txid}/hex`],
      { parseJson: false }
    )
  );
}

// Fetch recommended feerates with provider fallback
export type RecommendedFees = {
  fastestFee: number;
  halfHourFee: number;
  hourFee: number;
  economyFee?: number;
  minimumFee?: number;
};

export async function fetchRecommendedFeesByNetwork(network: 'mainnet'|'testnet' = 'mainnet'): Promise<RecommendedFees> {
  return bgRequest<RecommendedFees>('getFeeRate', { network }, async () => {
    // Try blockstream first, then mempool (both Esplora-compatible)
    try {
      // Blockstream returns { "2": 25.5, "6": 12.3, ... } format
      const bsData: any = await tryDirectFetch<any>([`${blockstreamBase(network)}/fee-estimates`]);
      return {
        fastestFee: Math.ceil(Number(bsData?.['2']) || 25),
        halfHourFee: Math.ceil(Number(bsData?.['6']) || 15),
        hourFee: Math.ceil(Number(bsData?.['24']) || 5)
      };
    } catch {
      return await tryDirectFetch<RecommendedFees>([`${mempoolBase(network)}/v1/fees/recommended`]);
    }
  });
}

/**
 * Get the block explorer URL for a transaction.
 * Reads user preference from chrome.storage; falls back to mempool.space.
 */
export async function getTxExplorerUrl(txid: string, network: 'mainnet' | 'testnet' = 'mainnet'): Promise<string> {
  let explorer = 'blockstream.info';
  try {
    // @ts-ignore
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      const data = await chrome.storage.local.get('preferredExplorer');
      if (data?.preferredExplorer) explorer = data.preferredExplorer;
    }
  } catch {}

  const explorers: Record<string, { mainnet: string; testnet: string }> = {
    'mempool.space': {
      mainnet: `https://mempool.space/tx/${txid}`,
      testnet: `https://mempool.space/testnet/tx/${txid}`
    },
    'blockstream.info': {
      mainnet: `https://blockstream.info/tx/${txid}`,
      testnet: `https://blockstream.info/testnet/tx/${txid}`
    },
    'blockchain.com': {
      mainnet: `https://www.blockchain.com/btc/tx/${txid}`,
      testnet: `https://www.blockchain.com/btc-testnet/tx/${txid}`
    }
  };

  const urls = explorers[explorer] || explorers['mempool.space'];
  return network === 'testnet' ? urls.testnet : urls.mainnet;
}
