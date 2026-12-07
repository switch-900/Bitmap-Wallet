/**
 * wallet/bip322.ts — BIP-322 "simple" message signatures for P2TR key-path addresses
 *
 * BIP-322 proves control of an address by signing a virtual transaction:
 *
 *   to_spend: one output paying 0 sats to the address's scriptPubKey, with the
 *             tagged message hash committed in its input's scriptSig
 *   to_sign:  spends that output to a single OP_RETURN output
 *
 * The "simple" signature is the witness stack of to_sign's input, serialised
 * and base64-encoded. Any standard BIP-322 verifier accepts it.
 *
 * Pure functions: no chrome.*, no storage, no network.
 *
 * SECURITY: signBip322Simple receives a node holding a private key. It is used
 * for the one signature and not retained. Callers discard the keypair afterwards.
 */

import * as bitcoin from 'bitcoinjs-lib';
import { ecc } from '../utils/ecc';
import { getNetwork } from './derivation';
import { p2trHandler } from './scriptTypes/p2tr';
import type { NetworkName } from './types';

const MESSAGE_TAG = 'BIP0322-signed-message';
const SIGHASH_DEFAULT = bitcoin.Transaction.SIGHASH_DEFAULT; // 0x00
const SIGHASH_ALL = bitcoin.Transaction.SIGHASH_ALL; // 0x01
const OP_RETURN_SCRIPT = Buffer.from([bitcoin.opcodes.OP_RETURN]);

function toBytes(message: string | Buffer): Buffer {
  return Buffer.isBuffer(message) ? message : Buffer.from(message, 'utf8');
}

/** BIP-322 message hash: tagged SHA-256 with tag "BIP0322-signed-message". */
export function bip322MessageHash(message: string | Buffer): Buffer {
  // bitcoinjs-lib's taggedHash only knows the BIP340/341 tags, so build it here:
  // SHA256(SHA256(tag) || SHA256(tag) || message)
  const tagHash = bitcoin.crypto.sha256(Buffer.from(MESSAGE_TAG, 'utf8'));
  return bitcoin.crypto.sha256(Buffer.concat([tagHash, tagHash, toBytes(message)]));
}

/** The virtual to_spend transaction for a message and a scriptPubKey. */
export function buildToSpendTx(message: string | Buffer, scriptPubKey: Buffer): bitcoin.Transaction {
  const tx = new bitcoin.Transaction();
  tx.version = 0;
  tx.locktime = 0;
  const scriptSig = bitcoin.script.compile([bitcoin.opcodes.OP_0, bip322MessageHash(message)]);
  tx.addInput(Buffer.alloc(32, 0), 0xffffffff, 0, scriptSig);
  tx.addOutput(scriptPubKey, 0);
  return tx;
}

/** The virtual to_sign transaction (without witness) spending to_spend. */
export function buildToSignTx(toSpend: bitcoin.Transaction): bitcoin.Transaction {
  const tx = new bitcoin.Transaction();
  tx.version = 0;
  tx.locktime = 0;
  tx.addInput(toSpend.getHash(), 0, 0);
  tx.addOutput(OP_RETURN_SCRIPT, 0);
  return tx;
}

// --- witness stack (de)serialisation ---------------------------------------

function readVarInt(buf: Buffer, offset: number): { value: number; size: number } {
  if (offset >= buf.length) throw new Error('Truncated witness');
  const first = buf[offset];
  if (first < 0xfd) return { value: first, size: 1 };
  if (first === 0xfd) {
    if (offset + 3 > buf.length) throw new Error('Truncated witness');
    return { value: buf.readUInt16LE(offset + 1), size: 3 };
  }
  if (first === 0xfe) {
    if (offset + 5 > buf.length) throw new Error('Truncated witness');
    return { value: buf.readUInt32LE(offset + 1), size: 5 };
  }
  throw new Error('Witness item too large');
}

function decodeWitnessStack(buf: Buffer): Buffer[] {
  let offset = 0;
  const count = readVarInt(buf, offset);
  offset += count.size;
  const items: Buffer[] = [];
  for (let i = 0; i < count.value; i++) {
    const len = readVarInt(buf, offset);
    offset += len.size;
    if (offset + len.value > buf.length) throw new Error('Truncated witness');
    items.push(buf.subarray(offset, offset + len.value));
    offset += len.value;
  }
  if (offset !== buf.length) throw new Error('Trailing bytes after witness');
  return items;
}

function isCanonicalBase64(s: string): boolean {
  return /^[A-Za-z0-9+/]*={0,2}$/.test(s) && s.length % 4 === 0 && s.length > 0;
}

// --- sign --------------------------------------------------------------------

/**
 * Create a BIP-322 simple signature for the P2TR key-path address of a keypair.
 *
 * @param message - the message (UTF-8 string, or raw bytes)
 * @param keypair - a derived keypair (`deriveKeypair`); only `node` is used
 * @param network - network of the address
 * @returns base64 of the serialised witness stack
 */
export function signBip322Simple(
  message: string | Buffer,
  keypair: { node: any },
  network: NetworkName = 'mainnet'
): string {
  if (!keypair?.node?.privateKey) throw new Error('Private key required for signing');
  const net = getNetwork(network);
  const out = p2trHandler.deriveOutput(keypair.node, net);

  const toSpend = buildToSpendTx(message, out.scriptPubKey);

  const psbt = new bitcoin.Psbt({ network: net });
  psbt.setVersion(0);
  psbt.setLocktime(0);
  psbt.addInput({
    hash: toSpend.getHash(),
    index: 0,
    sequence: 0,
    witnessUtxo: { script: out.scriptPubKey, value: 0 },
    tapInternalKey: out.publicKey,
  });
  psbt.addOutput({ script: OP_RETURN_SCRIPT, value: 0 });

  // Same tweak-and-sign path as transaction inputs (scriptTypes/p2tr.ts)
  p2trHandler.signPsbtInput(psbt, 0, keypair.node);
  psbt.finalizeInput(0);

  const witness: Buffer | undefined = (psbt as any).data.inputs[0].finalScriptWitness;
  if (!witness) throw new Error('BIP-322 signing produced no witness');
  return Buffer.from(witness).toString('base64');
}

// --- verify ------------------------------------------------------------------

/**
 * Verify a BIP-322 simple signature against a P2TR address.
 *
 * Accepts key-path spends only (a single-signature witness) with sighash
 * DEFAULT or ALL. Returns false for anything else, including malformed input
 * and addresses that are not P2TR on the given network. Never throws.
 */
export function verifyBip322Simple(
  message: string | Buffer,
  address: string,
  signature: string,
  network: NetworkName = 'mainnet'
): boolean {
  try {
    if (typeof address !== 'string' || typeof signature !== 'string') return false;
    if (typeof message !== 'string' && !Buffer.isBuffer(message)) return false;
    if (!isCanonicalBase64(signature)) return false;

    const scriptPubKey = bitcoin.address.toOutputScript(address, getNetwork(network));
    if (!p2trHandler.matchesScript(scriptPubKey)) return false;
    const outputKey = scriptPubKey.subarray(2, 34);

    const stack = decodeWitnessStack(Buffer.from(signature, 'base64'));
    if (stack.length !== 1) return false; // key-path spend: exactly one signature

    const sig = stack[0];
    let hashType: number;
    if (sig.length === 64) {
      hashType = SIGHASH_DEFAULT;
    } else if (sig.length === 65) {
      hashType = sig[64];
      if (hashType !== SIGHASH_ALL) return false; // explicit 0x00 is invalid; others not allowed
    } else {
      return false;
    }

    const toSign = buildToSignTx(buildToSpendTx(message, scriptPubKey));
    const sighash = toSign.hashForWitnessV1(0, [scriptPubKey], [0], hashType);
    return ecc.verifySchnorr(sighash, outputKey, sig.subarray(0, 64));
  } catch {
    return false;
  }
}
