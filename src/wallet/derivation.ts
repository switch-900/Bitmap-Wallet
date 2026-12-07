/**
 * wallet/derivation.ts — Deterministic HD key derivation for BIP86 Taproot
 *
 * Derivation path: m/86'/coinType'/accountIndex'/branchIndex/addressIndex
 *
 * - branchIndex 0 = external (receive) addresses
 * - branchIndex 1 = internal (change) addresses
 *
 * SECURITY: This module handles raw key material. Callers must:
 * - Never persist derived private keys
 * - Wipe seed buffers after use via memoryGuard
 * - Only derive keys in the signing context, then discard immediately
 */

import * as bitcoin from 'bitcoinjs-lib';
import * as bip32 from 'bip32';
import { ecc } from '../utils/ecc';
import type { NetworkName, AddressRecord, DerivationInfo } from './types';

// ---------------------------------------------------------------------------
// BIP32 factory (cached singleton)
// ---------------------------------------------------------------------------

let _bip32Factory: ReturnType<typeof bip32.BIP32Factory> | null = null;
function getBip32Factory() {
  if (!_bip32Factory) {
    _bip32Factory = (bip32 as any).BIP32Factory(ecc);
  }
  return _bip32Factory;
}

// ---------------------------------------------------------------------------
// Network helpers
// ---------------------------------------------------------------------------

export function getNetwork(name: NetworkName): bitcoin.Network {
  return name === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
}

export function getCoinType(network: NetworkName): number {
  return network === 'testnet' ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Single address derivation
// ---------------------------------------------------------------------------

export interface DerivedAddress {
  address: string;
  xOnlyPubKey: Buffer;
  scriptPubKey: Buffer;
  derivation: DerivationInfo;
}

/**
 * Derive a single Taproot address from a seed.
 *
 * @param seed - BIP39 seed buffer
 * @param accountIndex - BIP86 account index (default 0)
 * @param branchIndex - 0 for receive, 1 for change
 * @param addressIndex - sequential index within the branch
 * @param network - mainnet or testnet
 */
export function deriveAddress(
  seed: Buffer,
  accountIndex: number,
  branchIndex: 0 | 1,
  addressIndex: number,
  network: NetworkName = 'mainnet'
): DerivedAddress {
  const factory = getBip32Factory()!;
  const root = factory.fromSeed(seed, getNetwork(network));
  const coinType = getCoinType(network);
  const path = `m/86'/${coinType}'/${accountIndex}'/${branchIndex}/${addressIndex}`;
  const child = root.derivePath(path);

  // Taproot requires the 32-byte x-only public key (drop the 0x02/0x03 prefix)
  const xOnlyPubKey = child.publicKey.slice(1, 33);
  const net = getNetwork(network);
  const p2tr = bitcoin.payments.p2tr({ internalPubkey: xOnlyPubKey, network: net });

  if (!p2tr.address || !p2tr.output) {
    throw new Error(`Failed to derive P2TR address at ${path}`);
  }

  return {
    address: p2tr.address,
    xOnlyPubKey,
    scriptPubKey: p2tr.output,
    derivation: {
      accountIndex,
      branchIndex,
      addressIndex,
      path,
    },
  };
}

// ---------------------------------------------------------------------------
// Batch address derivation
// ---------------------------------------------------------------------------

/**
 * Derive a range of addresses for a given branch.
 *
 * @param seed - BIP39 seed buffer
 * @param accountIndex - BIP86 account index
 * @param branchIndex - 0 for receive, 1 for change
 * @param fromIndex - start index (inclusive)
 * @param toIndex - end index (inclusive)
 * @param network - mainnet or testnet
 * @returns Array of DerivedAddress objects
 */
export function deriveAddressRange(
  seed: Buffer,
  accountIndex: number,
  branchIndex: 0 | 1,
  fromIndex: number,
  toIndex: number,
  network: NetworkName = 'mainnet'
): DerivedAddress[] {
  const factory = getBip32Factory()!;
  const root = factory.fromSeed(seed, getNetwork(network));
  const coinType = getCoinType(network);
  const basePath = `m/86'/${coinType}'/${accountIndex}'/${branchIndex}`;
  const parentNode = root.derivePath(basePath);
  const net = getNetwork(network);

  const results: DerivedAddress[] = [];
  for (let i = fromIndex; i <= toIndex; i++) {
    const child = parentNode.derive(i);
    const xOnlyPubKey = child.publicKey.slice(1, 33);
    const p2tr = bitcoin.payments.p2tr({ internalPubkey: xOnlyPubKey, network: net });

    if (!p2tr.address || !p2tr.output) {
      throw new Error(`Failed to derive P2TR address at ${basePath}/${i}`);
    }

    results.push({
      address: p2tr.address,
      xOnlyPubKey,
      scriptPubKey: p2tr.output,
      derivation: {
        accountIndex,
        branchIndex,
        addressIndex: i,
        path: `${basePath}/${i}`,
      },
    });
  }

  return results;
}

// ---------------------------------------------------------------------------
// Helpers to convert DerivedAddress -> AddressRecord
// ---------------------------------------------------------------------------

export function toAddressRecord(derived: DerivedAddress): AddressRecord {
  return {
    address: derived.address,
    derivation: derived.derivation,
    scriptPubKey: derived.scriptPubKey.toString('hex'),
    xOnlyPubKey: derived.xOnlyPubKey.toString('hex'),
    used: false,
    lastSeenHeight: 0,
    branch: derived.derivation.branchIndex === 0 ? 'receive' : 'change',
  };
}

// ---------------------------------------------------------------------------
// Key derivation for signing (private key access)
// ---------------------------------------------------------------------------

export interface DerivedKeypair {
  /** The BIP32 node (contains private key) */
  node: any;
  /** 32-byte x-only public key */
  xOnlyPubKey: Buffer;
  /** P2TR scriptPubKey */
  scriptPubKey: Buffer;
  /** P2TR address */
  address: string;
  /** Derivation info */
  derivation: DerivationInfo;
}

/**
 * Derive a full keypair (with private key) for signing.
 *
 * SECURITY: The returned node contains the private key.
 * Callers MUST discard this object immediately after signing.
 * Never store, serialize, or log this object.
 */
export function deriveKeypair(
  seed: Buffer,
  accountIndex: number,
  branchIndex: 0 | 1,
  addressIndex: number,
  network: NetworkName = 'mainnet'
): DerivedKeypair {
  const factory = getBip32Factory()!;
  const root = factory.fromSeed(seed, getNetwork(network));
  const coinType = getCoinType(network);
  const path = `m/86'/${coinType}'/${accountIndex}'/${branchIndex}/${addressIndex}`;
  const node = root.derivePath(path);

  const xOnlyPubKey = node.publicKey.slice(1, 33);
  const net = getNetwork(network);
  const p2tr = bitcoin.payments.p2tr({ internalPubkey: xOnlyPubKey, network: net });

  if (!p2tr.address || !p2tr.output) {
    throw new Error(`Failed to derive keypair at ${path}`);
  }

  return {
    node,
    xOnlyPubKey,
    scriptPubKey: p2tr.output,
    address: p2tr.address,
    derivation: {
      accountIndex,
      branchIndex,
      addressIndex,
      path,
    },
  };
}

/**
 * Derive a keypair by matching a known address from the wallet state.
 * Scans receive and change branches up to the given limits.
 *
 * SECURITY: Same rules as deriveKeypair — discard after signing.
 */
export function deriveKeypairForAddress(
  seed: Buffer,
  targetAddress: string,
  accountIndex: number,
  maxReceiveIndex: number,
  maxChangeIndex: number,
  network: NetworkName = 'mainnet'
): DerivedKeypair | null {
  // Try receive chain
  for (let i = 0; i <= maxReceiveIndex; i++) {
    const kp = deriveKeypair(seed, accountIndex, 0, i, network);
    if (kp.address === targetAddress) return kp;
  }
  // Try change chain
  for (let i = 0; i <= maxChangeIndex; i++) {
    const kp = deriveKeypair(seed, accountIndex, 1, i, network);
    if (kp.address === targetAddress) return kp;
  }
  return null;
}

/**
 * Get the next fresh receive address (first unused after lastUsedReceiveIndex).
 */
export function deriveFreshReceiveAddress(
  seed: Buffer,
  accountIndex: number,
  lastUsedReceiveIndex: number,
  network: NetworkName = 'mainnet'
): DerivedAddress {
  return deriveAddress(seed, accountIndex, 0, lastUsedReceiveIndex + 1, network);
}

/**
 * Get the next fresh change address (first unused after lastUsedChangeIndex).
 */
export function deriveFreshChangeAddress(
  seed: Buffer,
  accountIndex: number,
  lastUsedChangeIndex: number,
  network: NetworkName = 'mainnet'
): DerivedAddress {
  return deriveAddress(seed, accountIndex, 1, lastUsedChangeIndex + 1, network);
}

// ---------------------------------------------------------------------------
// Descriptor string generation (BIP380/BIP386/BIP389)
// ---------------------------------------------------------------------------

/**
 * Master key fingerprint (first 4 bytes of the hash160 of the master public key).
 * Used in descriptor key origin notation: [fingerprint/path]
 */
export function getMasterFingerprint(seed: Buffer, network: NetworkName = 'mainnet'): string {
  const factory = getBip32Factory()!;
  const root = factory.fromSeed(seed, getNetwork(network));
  return root.fingerprint.toString('hex');
}

/**
 * Get the account-level xpub for a given BIP86 account.
 * This is the extended public key at m/86'/coinType'/accountIndex'
 */
export function getAccountXpub(seed: Buffer, accountIndex: number, network: NetworkName = 'mainnet'): string {
  const factory = getBip32Factory()!;
  const root = factory.fromSeed(seed, getNetwork(network));
  const coinType = getCoinType(network);
  const accountPath = `m/86'/${coinType}'/${accountIndex}'`;
  const accountNode = root.derivePath(accountPath);
  return accountNode.neutered().toBase58();
}

/**
 * Generate BIP386 Taproot descriptor strings for receive and change keychains.
 *
 * Format: tr([FINGERPRINT/86'/COINTYPE'/ACCOUNT']xpub.../0/*)
 *
 * @returns Object with receive, change, and multipath descriptor strings
 */
export function getAccountDescriptors(
  seed: Buffer,
  accountIndex: number,
  network: NetworkName = 'mainnet'
): { receive: string; change: string; multipath: string } {
  const fingerprint = getMasterFingerprint(seed, network);
  const xpub = getAccountXpub(seed, accountIndex, network);
  const coinType = getCoinType(network);

  const keyOrigin = `${fingerprint}/86'/${coinType}'/${accountIndex}'`;

  return {
    /** BIP386 receive descriptor: tr([origin]xpub/0/*) */
    receive: `tr([${keyOrigin}]${xpub}/0/*)`,
    /** BIP386 change descriptor: tr([origin]xpub/1/*) */
    change: `tr([${keyOrigin}]${xpub}/1/*)`,
    /** BIP389 multipath descriptor: tr([origin]xpub/<0;1>/*) */
    multipath: `tr([${keyOrigin}]${xpub}/<0;1>/*)`,
  };
}
