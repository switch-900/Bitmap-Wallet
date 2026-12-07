/**
 * wallet/scriptTypes/types.ts — the contract every address type implements.
 *
 * An address type ("script type") is one branch family of the HD tree: it owns a
 * BIP43 purpose number, knows how to turn a derived BIP32 node into an address,
 * and knows how to sign for that address. Everything else in the wallet
 * (derivation, discovery, PSBT signing, message signing) goes through this
 * interface and never calls type-specific code directly.
 */

import type * as bitcoin from 'bitcoinjs-lib';
import type { ScriptType } from '../types';

/** Identifier of the message-signing scheme a script type uses. */
export type MessageScheme = 'bip322-p2tr';

/** What a script type derives from one BIP32 node. Contains no private data. */
export interface DerivedOutput {
  address: string;
  scriptPubKey: Buffer;
  /**
   * Public key in the type's native encoding
   * (P2TR: the 32-byte x-only internal key).
   */
  publicKey: Buffer;
}

export interface ScriptTypeHandler {
  /** The script type this handler implements. */
  readonly scriptType: ScriptType;
  /** BIP43 purpose: the first, hardened level of the derivation path. */
  readonly purpose: number;
  /** Scheme used when an address of this type signs a message. */
  readonly messageScheme: MessageScheme;

  /** Derive address, scriptPubKey and public key from a BIP32 node. */
  deriveOutput(node: any, network: bitcoin.Network): DerivedOutput;

  /** True if the scriptPubKey is an output of this type. */
  matchesScript(script: Buffer): boolean;

  /**
   * Sign one PSBT input with a derived node (which holds the private key).
   * Throws if the input cannot be signed. Must not retain the node.
   */
  signPsbtInput(psbt: bitcoin.Psbt, inputIndex: number, node: any): void;
}
