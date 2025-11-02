// API utility for BitmapWallet
export async function fetchUtxos(address: string): Promise<any[]> {
  // Back-compat mainnet-only helper
  const url = `https://mempool.space/api/address/${address}/utxo`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Failed to fetch UTXOs');
  return await res.json();
}

export async function fetchUtxosByNetwork(address: string, network: 'mainnet'|'testnet' = 'mainnet'): Promise<any[]> {
  const base = network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
  const res = await fetch(`${base}/api/address/${address}/utxo`);
  if (!res.ok) throw new Error(`Failed to fetch UTXOs (${res.status})`);
  return await res.json();
}

export async function fetchOrdinals(outpoint: string): Promise<any> {
  const res = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
  if (!res.ok) return null;
  return await res.json();
}

export async function broadcastTx(rawTx: string): Promise<string> {
  const url = 'https://mempool.space/api/tx';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: rawTx
  });
  if (!res.ok) throw new Error('Broadcast failed');
  return await res.text();
}

export async function fetchTx(txid: string): Promise<any> {
  const url = `https://mempool.space/api/tx/${txid}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch tx ${txid}`);
  return await res.json();
}

export async function fetchTxByNetwork(txid: string, network: 'mainnet'|'testnet' = 'mainnet'): Promise<any> {
  const base = network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
  const url = `${base}/api/tx/${txid}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch tx ${txid} (${network})`);
  return await res.json();
}

export async function fetchTxHexByNetwork(txid: string, network: 'mainnet'|'testnet' = 'mainnet'): Promise<string> {
  const base = network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
  const url = `${base}/api/tx/${txid}/hex`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch tx hex ${txid} (${network})`);
  return await res.text();
}

// Fetch recommended feerates from mempool.space
export type RecommendedFees = {
  fastestFee: number;
  halfHourFee: number;
  hourFee: number;
  economyFee?: number;
  minimumFee?: number;
};

export async function fetchRecommendedFeesByNetwork(network: 'mainnet'|'testnet' = 'mainnet'): Promise<RecommendedFees> {
  const base = network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
  const url = `${base}/api/v1/fees/recommended`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch recommended fees (${network})`);
  return await res.json();
}
