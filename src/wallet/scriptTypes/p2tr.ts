/**
 * wallet/scriptTypes/p2tr.ts — Taproot key-path (BIP86) address type.
 *
 * SECURITY: the functions here receive BIP32 nodes that hold private keys.
 * They never store, log or serialise them.
 */

import * as bitcoin from 'bitcoinjs-lib';
import * as bip32 from 'bip32';
import { ecc } from '../../utils/ecc';
import type { DerivedOutput, ScriptTypeHandler } from './types';

let _bip32Factory: ReturnType<typeof bip32.BIP32Factory> | null = null;
function getBip32Factory() {
  if (!_bip32Factory) {
    _bip32Factory = (bip32 as any).BIP32Factory(ecc);
  }
  return _bip32Factory;
}

function tapTweakHash(pubKey: Buffer, h?: Buffer): Buffer {
  return bitcoin.crypto.taggedHash('TapTweak', h ? Buffer.concat([pubKey, h]) : pubKey);
}

/**
 * Turn a BIP32 node into a signer for the tweaked Taproot output key
 * (BIP341: negate for odd parity, then add the TapTweak hash).
 *
 * This is the only place the wallet tweaks a private key. PSBT signing and
 * BIP-322 message signing both use it.
 */
export function tweakSignerFromNode(signerNode: any, tweak?: Buffer): any {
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

export const p2trHandler: ScriptTypeHandler = {
  scriptType: 'p2tr',
  purpose: 86,
  messageScheme: 'bip322-p2tr',

  deriveOutput(node: any, network: bitcoin.Network): DerivedOutput {
    // Taproot uses the 32-byte x-only public key (drop the 0x02/0x03 prefix)
    const publicKey: Buffer = node.publicKey.slice(1, 33);
    const p2tr = bitcoin.payments.p2tr({ internalPubkey: publicKey, network });
    if (!p2tr.address || !p2tr.output) {
      throw new Error('Failed to derive P2TR output');
    }
    return { address: p2tr.address, scriptPubKey: p2tr.output, publicKey };
  },

  matchesScript(script: Buffer): boolean {
    // OP_1 (0x51) + push of a 32-byte x-only key
    return !!script && script.length === 34 && script[0] === 0x51 && script[1] === 0x20;
  },

  signPsbtInput(psbt: bitcoin.Psbt, inputIndex: number, node: any): void {
    const inp: any = (psbt as any).data?.inputs?.[inputIndex] || {};

    // Set tapInternalKey if not already present
    if (!inp.tapInternalKey) {
      const xOnly = Buffer.from(node.publicKey.slice(1, 33));
      try { psbt.updateInput(inputIndex, { tapInternalKey: xOnly }); } catch {}
    }

    // Apply the Taproot tweak and sign
    const tweak: Buffer | undefined = Buffer.isBuffer(inp?.tapMerkleRoot) ? inp.tapMerkleRoot : undefined;
    const signer = tweakSignerFromNode(node, tweak);
    const sighashTypes: number[] | undefined =
      typeof inp?.sighashType === 'number' ? [inp.sighashType] : undefined;

    psbt.signTaprootInput(inputIndex, signer as any, undefined, sighashTypes);
  },
};
