// Bitcoin utility functions for BitmapWallet
import * as bip39 from 'bip39';
import * as bitcoin from 'bitcoinjs-lib';
import * as bip32 from 'bip32';
import * as ecc from '@bitcoinerlab/secp256k1';

// Initialize ECC library for bitcoinjs-lib (required for Taproot)
bitcoin.initEccLib(ecc as any);

export function generateMnemonic(): string {
  return bip39.generateMnemonic();
}

export function mnemonicToSeed(mnemonic: string): Promise<Buffer> {
  return bip39.mnemonicToSeed(mnemonic);
}

export function mnemonicToSeedWithPassphrase(mnemonic: string, passphrase?: string): Promise<Buffer> {
  return bip39.mnemonicToSeed(mnemonic, passphrase || '');
}

export function getTaprootAddress(seed: Buffer, accountIndex: number = 0, opts?: { network?: 'mainnet' | 'testnet'; derivation?: 'bip86' }): string {
  const bip32Factory = (bip32 as any).BIP32Factory(ecc);
  const root = bip32Factory.fromSeed(seed);
  const networkName = opts?.network || 'mainnet';
  const coinType = networkName === 'testnet' ? 1 : 0; // SLIP-44 coin types
  // BIP86 derivation path for Taproot: m/86'/coin_type'/account'/0/0
  const child = root.derivePath(`m/86'/${coinType}'/${accountIndex}'/0/0`);
  // Taproot requires x-only (32-byte) internal pubkey
  const xOnlyPubkey = child.publicKey.slice(1, 33);
  const net = networkName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
  const { address } = bitcoin.payments.p2tr({ internalPubkey: xOnlyPubkey, network: net });
  return address!;
}

export function signTransaction(/* params */) {
  // Implement transaction signing logic here
}
