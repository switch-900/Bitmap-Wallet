/**
 * wallet/derivation.ts — Deterministic HD key derivation
 *
 * Derivation path: m/purpose'/coinType'/accountIndex'/branchIndex/addressIndex
 *
 * - purpose comes from the address type's handler (wallet/scriptTypes/);
 *   86 for Taproot (BIP86), the only type today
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
import type { NetworkName, AddressRecord, DerivationInfo, ScriptType } from './types';
import { DEFAULT_SCRIPT_TYPE } from './types';
import { getHandler } from './scriptTypes';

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

/**
 * Account-level path for a script type: m/purpose'/coinType'/accountIndex'
 */
export function getAccountPath(
  accountIndex: number,
  network: NetworkName = 'mainnet',
  scriptType: ScriptType = DEFAULT_SCRIPT_TYPE
): string {
  return `m/${getHandler(scriptType).purpose}'/${getCoinType(network)}'/${accountIndex}'`;
}

// ---------------------------------------------------------------------------
// Single address derivation
// ---------------------------------------------------------------------------

export interface DerivedAddress {
  address: string;
  scriptType: ScriptType;
  /** Public key in the script type's native encoding (x-only for P2TR) */
  xOnlyPubKey: Buffer;
  scriptPubKey: Buffer;
  derivation: DerivationInfo;
}

/**
 * Derive a single address from a seed.
 *
 * @param seed - BIP39 seed buffer
 * @param accountIndex - account index (default 0)
 * @param branchIndex - 0 for receive, 1 for change
 * @param addressIndex - sequential index within the branch
 * @param network - mainnet or testnet
 * @param scriptType - address type (default P2TR)
 */
export function deriveAddress(
  seed: Buffer,
  accountIndex: number,
  branchIndex: 0 | 1,
  addressIndex: number,
  network: NetworkName = 'mainnet',
  scriptType: ScriptType = DEFAULT_SCRIPT_TYPE
): DerivedAddress {
  const factory = getBip32Factory()!;
  const net = getNetwork(network);
  const root = factory.fromSeed(seed, net);
  const path = `${getAccountPath(accountIndex, network, scriptType)}/${branchIndex}/${addressIndex}`;
  const child = root.derivePath(path);
  const out = getHandler(scriptType).deriveOutput(child, net);

  return {
    address: out.address,
    scriptType,
    xOnlyPubKey: out.publicKey,
    scriptPubKey: out.scriptPubKey,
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
 * @param scriptType - address type (default P2TR)
 * @returns Array of DerivedAddress objects
 */
export function deriveAddressRange(
  seed: Buffer,
  accountIndex: number,
  branchIndex: 0 | 1,
  fromIndex: number,
  toIndex: number,
  network: NetworkName = 'mainnet',
  scriptType: ScriptType = DEFAULT_SCRIPT_TYPE
): DerivedAddress[] {
  const factory = getBip32Factory()!;
  const net = getNetwork(network);
  const root = factory.fromSeed(seed, net);
  const basePath = `${getAccountPath(accountIndex, network, scriptType)}/${branchIndex}`;
  const parentNode = root.derivePath(basePath);
  const handler = getHandler(scriptType);

  const results: DerivedAddress[] = [];
  for (let i = fromIndex; i <= toIndex; i++) {
    const out = handler.deriveOutput(parentNode.derive(i), net);

    results.push({
      address: out.address,
      scriptType,
      xOnlyPubKey: out.publicKey,
      scriptPubKey: out.scriptPubKey,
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
    scriptType: derived.scriptType,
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
  /** Address type this keypair signs for */
  scriptType: ScriptType;
  /** Public key in the script type's native encoding (x-only for P2TR) */
  xOnlyPubKey: Buffer;
  /** scriptPubKey of the address */
  scriptPubKey: Buffer;
  /** The address */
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
  network: NetworkName = 'mainnet',
  scriptType: ScriptType = DEFAULT_SCRIPT_TYPE
): DerivedKeypair {
  const factory = getBip32Factory()!;
  const net = getNetwork(network);
  const root = factory.fromSeed(seed, net);
  const path = `${getAccountPath(accountIndex, network, scriptType)}/${branchIndex}/${addressIndex}`;
  const node = root.derivePath(path);
  const out = getHandler(scriptType).deriveOutput(node, net);

  return {
    node,
    scriptType,
    xOnlyPubKey: out.publicKey,
    scriptPubKey: out.scriptPubKey,
    address: out.address,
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
  const accountNode = root.derivePath(getAccountPath(accountIndex, network, 'p2tr'));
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

  const keyOrigin = `${fingerprint}/${getHandler('p2tr').purpose}'/${coinType}'/${accountIndex}'`;

  return {
    /** BIP386 receive descriptor: tr([origin]xpub/0/*) */
    receive: `tr([${keyOrigin}]${xpub}/0/*)`,
    /** BIP386 change descriptor: tr([origin]xpub/1/*) */
    change: `tr([${keyOrigin}]${xpub}/1/*)`,
    /** BIP389 multipath descriptor: tr([origin]xpub/<0;1>/*) */
    multipath: `tr([${keyOrigin}]${xpub}/<0;1>/*)`,
  };
}
