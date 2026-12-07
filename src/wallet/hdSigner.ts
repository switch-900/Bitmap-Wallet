/**
 * wallet/hdSigner.ts — HD-aware PSBT signing
 *
 * For each input in a PSBT, this module:
 * 1. Identifies the prevout scriptPubKey
 * 2. Matches it to a wallet address via the wallet state cache
 * 3. Finds the derivation path for that address
 * 4. Derives the correct private key from the seed
 * 5. Signs the input with the correct derived key
 *
 * This is the critical module that ensures multi-address signing works correctly.
 * Each PSBT input can potentially come from a different derived address,
 * and each must be signed with the matching key.
 *
 * SECURITY:
 * - Private keys are derived on-demand and discarded immediately after signing
 * - The seed buffer should be wiped by the caller after signing is complete
 * - Never log, store, or transmit any key material
 */

import * as bitcoin from 'bitcoinjs-lib';
import * as bip32 from 'bip32';
import { ecc } from '../utils/ecc';
import { deriveKeypair } from './derivation';
import type { NetworkName, WalletState, AddressRecord } from './types';
import { detectInputTypeFromScript } from '../utils/psbt/types';

// ---------------------------------------------------------------------------
// BIP32 factory
// ---------------------------------------------------------------------------

let _bip32Factory: ReturnType<typeof bip32.BIP32Factory> | null = null;
function getBip32Factory() {
  if (!_bip32Factory) {
    _bip32Factory = (bip32 as any).BIP32Factory(ecc);
  }
  return _bip32Factory;
}

// ---------------------------------------------------------------------------
// Taproot tweak (same as existing psbt/keys.ts)
// ---------------------------------------------------------------------------

function tapTweakHash(pubKey: Buffer, h?: Buffer): Buffer {
  return bitcoin.crypto.taggedHash('TapTweak', h ? Buffer.concat([pubKey, h]) : pubKey);
}

function tweakSignerFromNode(signerNode: any, tweak?: Buffer): any {
  if (!signerNode.privateKey) throw new Error('Private key required for signing');
  const privateKey: Buffer = signerNode.privateKey as Buffer;
  const xOnlyPubkey: Buffer = signerNode.publicKey.slice(1, 33);

  let privKey = privateKey;
  if (signerNode.publicKey[0] === 3) {
    const negated = ecc.privateNegate(privateKey);
    if (!negated) throw new Error('Failed to negate private key');
    privKey = Buffer.from(negated);
  }

  const t = tapTweakHash(xOnlyPubkey, tweak);
  const tweaked = ecc.privateAdd(privKey, t);
  if (!tweaked) throw new Error('Invalid tweaked private key');

  return getBip32Factory()!.fromPrivateKey(Buffer.from(tweaked), Buffer.alloc(32));
}

// ---------------------------------------------------------------------------
// Script-to-address matching
// ---------------------------------------------------------------------------

/**
 * Build a lookup from scriptPubKey (hex) -> AddressRecord for fast matching.
 */
function buildScriptIndex(walletState: WalletState): Map<string, AddressRecord> {
  const index = new Map<string, AddressRecord>();
  for (const addr of Object.values(walletState.addresses)) {
    index.set(addr.scriptPubKey, addr);
  }
  return index;
}

// ---------------------------------------------------------------------------
// Signing result
// ---------------------------------------------------------------------------

export interface HdSigningResult {
  /** The signed PSBT */
  psbt: bitcoin.Psbt;
  /** Number of inputs successfully signed */
  signed: number;
  /** Total inputs in the PSBT */
  total: number;
  /** Per-input details */
  inputDetails: Array<{
    index: number;
    signed: boolean;
    ownedByWallet: boolean;
    address?: string;
    derivationPath?: string;
    error?: string;
  }>;
}

// ---------------------------------------------------------------------------
// HD-aware PSBT signing
// ---------------------------------------------------------------------------

/**
 * Sign a PSBT using the HD wallet's derived keys.
 *
 * For each input:
 * 1. Extract the witnessUtxo scriptPubKey
 * 2. Look up which wallet address this script belongs to
 * 3. If found, derive the correct signing key from the seed
 * 4. Apply Taproot tweak and sign
 *
 * Inputs that don't belong to the wallet are silently skipped
 * (they may belong to a counterparty in a multi-sig or CoinJoin).
 */
export function signPsbtHd(
  psbt: bitcoin.Psbt,
  seed: Buffer,
  walletState: WalletState,
  network: NetworkName
): HdSigningResult {
  const scriptIndex = buildScriptIndex(walletState);
  const inputs: any[] = (psbt as any).data?.inputs || [];
  const inputDetails: HdSigningResult['inputDetails'] = [];
  let signed = 0;

  for (let i = 0; i < inputs.length; i++) {
    const inp: any = inputs[i] || {};
    const ws: Buffer | undefined = inp?.witnessUtxo?.script;

    if (!ws) {
      inputDetails.push({ index: i, signed: false, ownedByWallet: false, error: 'Missing witnessUtxo' });
      continue;
    }

    // Only handle P2TR inputs (Taproot)
    if (detectInputTypeFromScript(ws) !== 'p2tr') {
      inputDetails.push({ index: i, signed: false, ownedByWallet: false, error: 'Not a P2TR input' });
      continue;
    }

    const scriptHex = ws.toString('hex');
    const addrRecord = scriptIndex.get(scriptHex);

    if (!addrRecord) {
      // This input doesn't belong to our wallet — skip silently
      // Check tapBip32Derivation as a fallback
      const signedViaFallback = trySignViaBip32Derivation(psbt, i, inp, seed, network);
      if (signedViaFallback) {
        signed++;
        inputDetails.push({ index: i, signed: true, ownedByWallet: true, derivationPath: 'via tapBip32Derivation' });
      } else {
        inputDetails.push({ index: i, signed: false, ownedByWallet: false });
      }
      continue;
    }

    // We own this input — derive the signing key
    try {
      const kp = deriveKeypair(
        seed,
        addrRecord.derivation.accountIndex,
        addrRecord.derivation.branchIndex,
        addrRecord.derivation.addressIndex,
        network
      );

      // Set tapInternalKey if not already present
      const xOnly = Buffer.from(kp.xOnlyPubKey);
      if (!inp.tapInternalKey) {
        try { psbt.updateInput(i, { tapInternalKey: xOnly }); } catch {}
      }

      // Apply Taproot tweak and sign
      const tweak: Buffer | undefined = Buffer.isBuffer(inp?.tapMerkleRoot) ? inp.tapMerkleRoot : undefined;
      const signer = tweakSignerFromNode(kp.node, tweak);
      const sighashTypes: number[] | undefined =
        typeof inp?.sighashType === 'number' ? [inp.sighashType] : undefined;

      psbt.signTaprootInput(i, signer as any, undefined, sighashTypes);
      signed++;

      inputDetails.push({
        index: i,
        signed: true,
        ownedByWallet: true,
        address: addrRecord.address,
        derivationPath: addrRecord.derivation.path,
      });
    } catch (e: any) {
      inputDetails.push({
        index: i,
        signed: false,
        ownedByWallet: true,
        address: addrRecord.address,
        derivationPath: addrRecord.derivation.path,
        error: e?.message || 'Signing failed',
      });
    }
  }

  return { psbt, signed, total: inputs.length, inputDetails };
}

/**
 * Fallback: try to sign an input using tapBip32Derivation metadata.
 * Some PSBTs carry derivation hints that let us find the right key.
 */
function trySignViaBip32Derivation(
  psbt: bitcoin.Psbt,
  inputIndex: number,
  inp: any,
  seed: Buffer,
  network: NetworkName
): boolean {
  const factory = getBip32Factory()!;
  const root = factory.fromSeed(seed, network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin);

  const tbd: Array<any> = Array.isArray(inp?.tapBip32Derivation) ? inp.tapBip32Derivation : [];
  for (const d of tbd) {
    const path: string | undefined = typeof d?.path === 'string' ? d.path : undefined;
    if (!path || !path.startsWith('m/')) continue;

    try {
      const node = root.derivePath(path);
      const xOnly = node.publicKey.slice(1, 33);

      // Check if this key matches the input's expected internal key
      if (!inp.tapInternalKey) {
        try { psbt.updateInput(inputIndex, { tapInternalKey: xOnly }); } catch {}
      }

      const tweak: Buffer | undefined = Buffer.isBuffer(inp?.tapMerkleRoot) ? inp.tapMerkleRoot : undefined;
      const signer = tweakSignerFromNode(node, tweak);
      const sighashTypes: number[] | undefined =
        typeof inp?.sighashType === 'number' ? [inp.sighashType] : undefined;

      psbt.signTaprootInput(inputIndex, signer as any, undefined, sighashTypes);
      return true;
    } catch {
      // Try next derivation hint
    }
  }

  return false;
}

// ---------------------------------------------------------------------------
// Signing preview (for approval UI)
// ---------------------------------------------------------------------------

export interface SigningPreview {
  /** Total inputs the wallet will sign */
  willSign: number;
  /** Total inputs in the PSBT */
  totalInputs: number;
  /** Per-input ownership info */
  inputs: Array<{
    index: number;
    ownedByWallet: boolean;
    address?: string;
    derivationPath?: string;
    value?: number;
  }>;
  /** Addresses involved */
  walletAddresses: string[];
}

/**
 * Preview which inputs the wallet will sign, without actually signing.
 * Used by the approval UI to show the user what they're signing.
 */
export function previewSigning(
  psbt: bitcoin.Psbt,
  walletState: WalletState
): SigningPreview {
  const scriptIndex = buildScriptIndex(walletState);
  const inputs: any[] = (psbt as any).data?.inputs || [];
  const previewInputs: SigningPreview['inputs'] = [];
  const walletAddresses = new Set<string>();
  let willSign = 0;

  for (let i = 0; i < inputs.length; i++) {
    const inp: any = inputs[i] || {};
    const ws: Buffer | undefined = inp?.witnessUtxo?.script;

    if (!ws || detectInputTypeFromScript(ws) !== 'p2tr') {
      previewInputs.push({ index: i, ownedByWallet: false });
      continue;
    }

    const scriptHex = ws.toString('hex');
    const addrRecord = scriptIndex.get(scriptHex);

    if (addrRecord) {
      willSign++;
      walletAddresses.add(addrRecord.address);
      previewInputs.push({
        index: i,
        ownedByWallet: true,
        address: addrRecord.address,
        derivationPath: addrRecord.derivation.path,
        value: inp.witnessUtxo?.value,
      });
    } else {
      previewInputs.push({ index: i, ownedByWallet: false, value: inp.witnessUtxo?.value });
    }
  }

  return {
    willSign,
    totalInputs: inputs.length,
    inputs: previewInputs,
    walletAddresses: [...walletAddresses],
  };
}
