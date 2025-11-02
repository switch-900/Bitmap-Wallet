import * as bitcoin from 'bitcoinjs-lib';

export type NetworkName = 'mainnet' | 'testnet';

export interface SpendInput {
  txid: string;
  vout: number;
  value?: number; // sats; optional if we fetch tx
  scriptPubKey?: string; // hex; optional if we fetch tx
}

export interface SpendOutput {
  address: string;
  value: number; // sats
}

export interface BuildPsbtOptions {
  network?: NetworkName;
  tapInternalKey?: Buffer; // x-only pubkey
}

// Asset to send with destination
export interface AssetToSend {
  txid: string;
  vout: number;
  value: number; // current postage (e.g., 546 or 330 sats)
  assetType: 'inscription' | 'rare-sat' | 'bitmap' | 'rune' | 'alkane';
  assetId: string; // inscription ID, rare sat name, bitmap number, rune name, etc.
  destination: string; // recipient address
}

export function getNetwork(name: NetworkName): bitcoin.Network {
  return name === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
}

export function detectNetworkFromAddress(addr: string): NetworkName {
  const a = (addr || '').toLowerCase();
  // Treat regtest as testnet-equivalent for selection
  if (a.startsWith('bcrt1')) return 'testnet';
  if (a.startsWith('tb1') || a.startsWith('m') || a.startsWith('n') || a.startsWith('2')) return 'testnet';
  // default to mainnet (bc1, 1, 3, etc.)
  return 'mainnet';
}

export function detectInputTypeFromScript(script: Buffer): 'p2tr'|'p2wpkh'|'p2wsh'|'unknown' {
  // p2tr: OP_1 (0x51) + 32-byte x-only key
  if (script && script.length === 34 && script[0] === 0x51 && script[1] === 0x20) return 'p2tr';
  // p2wpkh: OP_0 0x14 (20 bytes)
  if (script && script.length === 22 && script[0] === 0x00 && script[1] === 0x14) return 'p2wpkh';
  // p2wsh: OP_0 0x20 (32 bytes)
  if (script && script.length === 34 && script[0] === 0x00 && script[1] === 0x20) return 'p2wsh';
  return 'unknown';
}
