/**
 * btcapi - Bitcoin & Ordinals API Bridge
 * Provides Bitcoin/Ordinals data APIs + CORS proxy for inscriptions
 */

const MEMPOOL_API = 'https://mempool.space/api';
const MEMPOOL_TESTNET_API = 'https://mempool.space/testnet/api';
const ORDINALS_API = 'https://ordinals.com';

// WebSocket connections for block subscriptions
const wsConnections = new Map<string, WebSocket>();

/**
 * Universal fetch proxy - bypasses CORS restrictions
 */
export async function proxyFetch(url: string, options: any = {}) {
  const { method = 'GET', headers = {}, body = null } = options;
  
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
    });
    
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
    throw error;
  }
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
  const baseUrl = network === 'testnet' ? MEMPOOL_TESTNET_API : MEMPOOL_API;
  const url = `${baseUrl}/address/${address}/utxo`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch UTXOs: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Get transaction details from mempool.space
 */
export async function getTransaction(txid: string, network = 'mainnet') {
  const baseUrl = network === 'testnet' ? MEMPOOL_TESTNET_API : MEMPOOL_API;
  const url = `${baseUrl}/tx/${txid}`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch transaction: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Get transaction hex from mempool.space
 */
export async function getTransactionHex(txid: string, network = 'mainnet') {
  const baseUrl = network === 'testnet' ? MEMPOOL_TESTNET_API : MEMPOOL_API;
  const url = `${baseUrl}/tx/${txid}/hex`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch transaction hex: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Get block info from mempool.space
 */
export async function getBlock(hash: string, network = 'mainnet') {
  const baseUrl = network === 'testnet' ? MEMPOOL_TESTNET_API : MEMPOOL_API;
  const url = `${baseUrl}/block/${hash}`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch block: ${response.status}`);
  }
  
  return response.body;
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
 * Get block at height from mempool.space
 */
export async function getBlockAtHeight(height: number, network = 'mainnet') {
  const baseUrl = network === 'testnet' ? MEMPOOL_TESTNET_API : MEMPOOL_API;
  const url = `${baseUrl}/block-height/${height}`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch block height: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Get current fee rates from mempool.space
 */
export async function getFeeRates(network = 'mainnet') {
  const baseUrl = network === 'testnet' ? MEMPOOL_TESTNET_API : MEMPOOL_API;
  const url = `${baseUrl}/v1/fees/recommended`;
  
  const response = await proxyFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch fee rates: ${response.status}`);
  }
  
  return response.body;
}

/**
 * Broadcast transaction to mempool.space
 */
export async function broadcastTransaction(txHex: string, network = 'mainnet') {
  const baseUrl = network === 'testnet' ? MEMPOOL_TESTNET_API : MEMPOOL_API;
  const url = `${baseUrl}/tx`;
  
  const response = await proxyFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: txHex
  });
  
  if (!response.ok) {
    throw new Error(`Failed to broadcast transaction: ${response.status} ${response.statusText}`);
  }
  
  return response.body;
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
 * Subscribe to real-time block updates via WebSocket
 */
export function subscribeToBlocks(network: string, tabId: number) {
  const wsKey = `${tabId}-${network}`;
  
  // Close existing connection if any
  const existing = wsConnections.get(wsKey);
  if (existing) {
    try { existing.close(); } catch {}
  }
  
  const wsUrl = network === 'testnet' 
    ? 'wss://mempool.space/testnet/api/v1/ws'
    : 'wss://mempool.space/api/v1/ws';
  
  try {
    const ws = new WebSocket(wsUrl);
    
    ws.onopen = () => {
      try {
        ws.send(JSON.stringify({ action: 'want', data: ['blocks'] }));
      } catch {}
    };
    
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        // Handle both array and single block messages
        const block = Array.isArray(data) ? data[0] : (data.block || data);
        
        if (block && typeof block.height === 'number') {
          // Send to content script, which forwards to page
          chrome.tabs.sendMessage(tabId, {
            channel: 'btcapi',
            type: 'BLOCK_UPDATE',
            network,
            data: block
          }).catch(() => {
            // Tab might be closed, clean up
            ws.close();
            wsConnections.delete(wsKey);
          });
        }
      } catch {}
    };
    
    ws.onerror = () => {
      wsConnections.delete(wsKey);
    };
    
    ws.onclose = () => {
      wsConnections.delete(wsKey);
    };
    
    wsConnections.set(wsKey, ws);
    
    return { subscribed: true };
  } catch (error) {
    console.error('[btcapi] WebSocket connection failed:', error);
    throw error;
  }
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
    case 'getVersion':
      return { version: await getVersion() };
      
    case 'getAddressUtxos':
      return await getAddressUtxos(data.address, data.network);
      
    case 'getTransaction':
      return await getTransaction(data.txid, data.network);
      
    case 'getTransactionHex':
      return await getTransactionHex(data.txid, data.network);
      
    case 'getBlock':
      return await getBlock(data.hash, data.network);
      
    case 'getBlockWithTxs':
      return await getBlockWithTxs(data.blockNumber);
      
    case 'getBlockAtHeight':
      return await getBlockAtHeight(data.height, data.network);
      
    case 'getFeeRates':
      return await getFeeRates(data.network);
      
    case 'broadcastTransaction':
      return await broadcastTransaction(data.txHex, data.network);
      
    case 'getOrdinals':
      return await getOrdinals(data.outpoint);
      
    case 'getInscription':
      return await getInscription(data.inscriptionId);
      
    case 'getSat':
      return await getSat(data.satNumber);
      
    case 'fetch':
      return await proxyFetch(data.url, data.options);
      
    case 'clearCache':
      return await clearCache();
      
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
