// Bitcoin utility functions for BitmapWallet
//
// NOTE: For HD multi-address functionality, use the wallet module (src/wallet/).
// This file retains backward-compatible single-address helpers for legacy code
// and delegates to the wallet module where possible.
import * as bip39 from 'bip39';
import * as bitcoin from 'bitcoinjs-lib';
import * as bip32 from 'bip32';
import { ecc } from './ecc'; // shared ECC init

export function generateMnemonic(): string {
  return bip39.generateMnemonic();
}

export function mnemonicToSeed(mnemonic: string): Promise<Buffer> {
  return bip39.mnemonicToSeed(mnemonic);
}

export function mnemonicToSeedWithPassphrase(mnemonic: string, passphrase?: string): Promise<Buffer> {
  return bip39.mnemonicToSeed(mnemonic, passphrase || '');
}

/**
 * Derive a single Taproot address from a seed.
 *
 * LEGACY: This derives only m/86'/coinType'/accountIndex'/0/0 (the first receive address).
 * For HD multi-address derivation with branch/index control, use:
 *   import { deriveAddress } from '../wallet/derivation';
 *
 * @param seed BIP39 seed buffer
 * @param accountIndex BIP86 account index (default 0)
 * @param opts.network mainnet or testnet
 * @param opts.derivation derivation scheme (only 'bip86' supported)
 * @param opts.branchIndex 0 for receive, 1 for change (default 0)
 * @param opts.addressIndex sequential index within the branch (default 0)
 */
export function getTaprootAddress(
  seed: Buffer,
  accountIndex: number = 0,
  opts?: {
    network?: 'mainnet' | 'testnet';
    derivation?: 'bip86';
    branchIndex?: 0 | 1;
    addressIndex?: number;
  }
): string {
  const bip32Factory = (bip32 as any).BIP32Factory(ecc);
  const root = bip32Factory.fromSeed(seed);
  const networkName = opts?.network || 'mainnet';
  const coinType = networkName === 'testnet' ? 1 : 0; // SLIP-44 coin types
  const branchIndex = opts?.branchIndex ?? 0;
  const addressIndex = opts?.addressIndex ?? 0;
  // BIP86 derivation path for Taproot: m/86'/coin_type'/account'/branch/index
  const child = root.derivePath(`m/86'/${coinType}'/${accountIndex}'/${branchIndex}/${addressIndex}`);
  // Taproot requires x-only (32-byte) internal pubkey
  const xOnlyPubkey = child.publicKey.slice(1, 33);
  const net = networkName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
  const { address } = bitcoin.payments.p2tr({ internalPubkey: xOnlyPubkey, network: net });
  return address!;
}

/**
 * Derive a range of Taproot addresses from a seed.
 * Convenience wrapper that calls getTaprootAddress for each index.
 *
 * @returns Array of { address, branchIndex, addressIndex }
 */
export function getTaprootAddressRange(
  seed: Buffer,
  accountIndex: number = 0,
  branchIndex: 0 | 1 = 0,
  fromIndex: number = 0,
  toIndex: number = 0,
  network: 'mainnet' | 'testnet' = 'mainnet'
): Array<{ address: string; branchIndex: 0 | 1; addressIndex: number }> {
  const results: Array<{ address: string; branchIndex: 0 | 1; addressIndex: number }> = [];
  for (let i = fromIndex; i <= toIndex; i++) {
    const address = getTaprootAddress(seed, accountIndex, { network, branchIndex, addressIndex: i });
    results.push({ address, branchIndex, addressIndex: i });
  }
  return results;
}

// signTransaction removed: signing is handled by the PSBT module (src/utils/psbt/signing.ts)
