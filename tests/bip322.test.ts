/**
 * Tests for src/wallet/bip322.ts — BIP-322 simple signatures for P2TR.
 *
 * - Official BIP-322 test vectors that apply to P2TR
 *   (https://github.com/bitcoin/bips/blob/master/bip-0322.mediawiki#test-vectors)
 * - Sign/verify round trips
 * - Cross-check against bip322-js, an independent implementation (devDependency)
 * - Signatures are bound to one derived address
 */

import '../src/utils/ecc';
import { ecc } from '../src/utils/ecc';
import * as bip32 from 'bip32';
import * as bitcoin from 'bitcoinjs-lib';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const wif = require('wif');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Verifier, Signer } = require('bip322-js');

import { mnemonicToSeed } from '../src/utils/bitcoin';
import { deriveKeypair, deriveAddress } from '../src/wallet/derivation';
import {
  signBip322Simple,
  verifyBip322Simple,
  bip322MessageHash,
  buildToSpendTx,
  buildToSignTx,
} from '../src/wallet/bip322';

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// ─── Official vectors ────────────────────────────────────────────────────────

const VECTOR_WIF = 'L3VFeEujGtevx9w18HD1fhRbCH67Az2dpCymeRE1SoPK6XQtaN2k';
const VECTOR_P2TR_ADDRESS = 'bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3';
const VECTOR_P2WPKH_ADDRESS = 'bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l';
const VECTOR_HELLO_WORLD_SIG =
  'AUHd69PrJQEv+oKTfZ8l+WROBHuy9HKrbFCJu7U1iK2iiEy1vMU5EfMtjc+VSHM7aU0SDbak5IUZRVno2P5mjSafAQ==';

function vectorKeypair() {
  const { privateKey } = wif.decode(VECTOR_WIF);
  const node = (bip32 as any).BIP32Factory(ecc).fromPrivateKey(Buffer.from(privateKey), Buffer.alloc(32));
  return { node };
}

describe('BIP-322 official test vectors', () => {
  test('message hashes', () => {
    expect(bip322MessageHash('').toString('hex')).toBe(
      'c90c269c4f8fcbe6880f72a721ddfbf1914268a794cbb21cfafee13770ae19f1'
    );
    expect(bip322MessageHash('Hello World').toString('hex')).toBe(
      'f0eb03b1a75ac6d9847f55c624a99169b5dccba2a31f5b23bea77ba270de0a7a'
    );
  });

  test('to_spend and to_sign transaction ids (vectors given for the P2WPKH address)', () => {
    // The transaction-hash vectors use the P2WPKH address; the construction is
    // the same for every script type, so they validate our tx building too.
    const script = bitcoin.address.toOutputScript(VECTOR_P2WPKH_ADDRESS, bitcoin.networks.bitcoin);
    const spendEmpty = buildToSpendTx('', script);
    const spendHello = buildToSpendTx('Hello World', script);
    expect(spendEmpty.getId()).toBe('c5680aa69bb8d860bf82d4e9cd3504b55dde018de765a91bb566283c545a99a7');
    expect(spendHello.getId()).toBe('b79d196740ad5217771c1098fc4a4b51e0535c32236c71f1ea4d61a2d603352b');
    expect(buildToSignTx(spendEmpty).getId()).toBe('1e9654e951a5ba44c8604c4de6c67fd78a27e81dcadcfe1edf638ba3aaebaed6');
    expect(buildToSignTx(spendHello).getId()).toBe('88737ae86f2077145f93cc4b153ae9a1cb8d56afa511988c149c5c8c9d93bddf');
  });

  test('the vector private key maps to the vector P2TR address', () => {
    const kp = vectorKeypair();
    const xOnly = kp.node.publicKey.slice(1, 33);
    const { address } = bitcoin.payments.p2tr({ internalPubkey: xOnly, network: bitcoin.networks.bitcoin });
    expect(address).toBe(VECTOR_P2TR_ADDRESS);
  });

  test('verifies the official P2TR "Hello World" signature', () => {
    expect(verifyBip322Simple('Hello World', VECTOR_P2TR_ADDRESS, VECTOR_HELLO_WORLD_SIG)).toBe(true);
  });

  test('official signature fails for a different message or address', () => {
    expect(verifyBip322Simple('Hello World!', VECTOR_P2TR_ADDRESS, VECTOR_HELLO_WORLD_SIG)).toBe(false);
    expect(verifyBip322Simple('', VECTOR_P2TR_ADDRESS, VECTOR_HELLO_WORLD_SIG)).toBe(false);
    expect(verifyBip322Simple('Hello World', VECTOR_P2WPKH_ADDRESS, VECTOR_HELLO_WORLD_SIG)).toBe(false);
  });

  test('our signature with the vector key verifies against the vector address', () => {
    for (const msg of ['', 'Hello World']) {
      const sig = signBip322Simple(msg, vectorKeypair(), 'mainnet');
      expect(verifyBip322Simple(msg, VECTOR_P2TR_ADDRESS, sig)).toBe(true);
    }
  });
});

// ─── Round trips and address binding ─────────────────────────────────────────

describe('BIP-322 sign / verify with HD-derived keys', () => {
  let seed: Buffer;
  beforeAll(async () => {
    seed = await mnemonicToSeed(TEST_MNEMONIC);
  });

  const MESSAGES = ['', 'a', 'Hello World', 'multi\nline\nmessage', 'unicode ✓ ₿ 日本語', 'x'.repeat(5000)];

  test('round trip on mainnet and testnet, receive and change', () => {
    for (const network of ['mainnet', 'testnet'] as const) {
      for (const branch of [0, 1] as const) {
        const kp = deriveKeypair(seed, 0, branch, 2, network);
        for (const msg of MESSAGES) {
          const sig = signBip322Simple(msg, kp, network);
          expect(verifyBip322Simple(msg, kp.address, sig, network)).toBe(true);
        }
      }
    }
  });

  test('signature is a single 64-byte Schnorr signature witness (sighash DEFAULT)', () => {
    const kp = deriveKeypair(seed, 0, 0, 0, 'mainnet');
    const raw = Buffer.from(signBip322Simple('hi', kp, 'mainnet'), 'base64');
    expect(raw.length).toBe(66);
    expect(raw[0]).toBe(1); // one witness item
    expect(raw[1]).toBe(64); // 64 bytes
  });

  test('signature for index N verifies for N and fails for every other index', () => {
    const N = 3;
    const kp = deriveKeypair(seed, 0, 0, N, 'mainnet');
    const sig = signBip322Simple('bound to one address', kp, 'mainnet');
    for (const branch of [0, 1] as const) {
      for (let i = 0; i < 8; i++) {
        const addr = deriveAddress(seed, 0, branch, i, 'mainnet').address;
        const expected = branch === 0 && i === N;
        expect(verifyBip322Simple('bound to one address', addr, sig)).toBe(expected);
      }
    }
  });

  test('fails for a changed message, wrong network, or a different account', () => {
    const kp = deriveKeypair(seed, 0, 0, 1, 'mainnet');
    const sig = signBip322Simple('message', kp, 'mainnet');
    expect(verifyBip322Simple('message', kp.address, sig)).toBe(true);
    expect(verifyBip322Simple('Message', kp.address, sig)).toBe(false);
    expect(verifyBip322Simple('message ', kp.address, sig)).toBe(false);
    expect(verifyBip322Simple('message', kp.address, sig, 'testnet')).toBe(false);
    expect(verifyBip322Simple('message', deriveAddress(seed, 1, 0, 1, 'mainnet').address, sig)).toBe(false);
  });

  test('the untweaked internal key does not verify (old signMessage behaviour)', () => {
    // A Schnorr signature by the internal key, wrapped as a witness, must be rejected:
    // the address commits to the tweaked key.
    const kp = deriveKeypair(seed, 0, 0, 0, 'mainnet');
    const script = kp.scriptPubKey;
    const sighash = buildToSignTx(buildToSpendTx('m', script)).hashForWitnessV1(0, [script], [0], 0);
    const rawSig = Buffer.from(ecc.signSchnorr(sighash, kp.node.privateKey));
    const witness = Buffer.concat([Buffer.from([1, 64]), rawSig]).toString('base64');
    expect(verifyBip322Simple('m', kp.address, witness)).toBe(false);
  });

  test('malformed signatures return false and never throw', () => {
    const kp = deriveKeypair(seed, 0, 0, 0, 'mainnet');
    const good = Buffer.from(signBip322Simple('m', kp, 'mainnet'), 'base64');
    const flipped = Buffer.from(good);
    flipped[10] ^= 1;
    const bad: any[] = [
      '',
      'not base64 !!',
      'AAAA',
      flipped.toString('base64'),
      good.subarray(0, 40).toString('base64'), // truncated
      Buffer.concat([good, Buffer.from([0])]).toString('base64'), // trailing byte
      Buffer.concat([Buffer.from([2]), good.subarray(1), Buffer.from([1, 0x50])]).toString('base64'), // 2 items
      Buffer.concat([Buffer.from([1, 65]), good.subarray(2), Buffer.from([0x00])]).toString('base64'), // explicit 0x00
      Buffer.concat([Buffer.from([1, 65]), good.subarray(2), Buffer.from([0x83])]).toString('base64'), // other sighash
      good.toString('hex'), // the old hex format
      undefined,
      null,
      123,
    ];
    for (const sig of bad) {
      expect(verifyBip322Simple('m', kp.address, sig)).toBe(false);
    }
    expect(verifyBip322Simple('m', 'not-an-address', good.toString('base64'))).toBe(false);
    expect(verifyBip322Simple('m', '', good.toString('base64'))).toBe(false);
  });

  test('signing needs a private key', () => {
    const kp = deriveKeypair(seed, 0, 0, 0, 'mainnet');
    expect(() => signBip322Simple('m', { node: kp.node.neutered() }, 'mainnet')).toThrow(/Private key required/);
  });

  // ─── Independent implementation ────────────────────────────────────────────

  test('cross-check: bip322-js accepts our signatures', () => {
    for (const network of ['mainnet', 'testnet'] as const) {
      for (const [branch, index] of [[0, 0], [0, 5], [1, 2]] as const) {
        const kp = deriveKeypair(seed, 0, branch, index, network);
        for (const msg of ['', 'Hello World', 'unicode ✓ ₿', 'multi\nline']) {
          const sig = signBip322Simple(msg, kp, network);
          expect(Verifier.verifySignature(kp.address, msg, sig)).toBe(true);
        }
      }
    }
  });

  test('cross-check: bip322-js rejects our signature for another address or message', () => {
    const kp = deriveKeypair(seed, 0, 0, 4, 'mainnet');
    const other = deriveAddress(seed, 0, 0, 5, 'mainnet').address;
    const sig = signBip322Simple('proof', kp, 'mainnet');
    const check = (addr: string, msg: string) => {
      try { return Verifier.verifySignature(addr, msg, sig); } catch { return false; }
    };
    expect(check(kp.address, 'proof')).toBe(true);
    expect(check(other, 'proof')).toBe(false);
    expect(check(kp.address, 'proof2')).toBe(false);
  });

  test('cross-check: we accept signatures made by bip322-js', () => {
    const kp = deriveKeypair(seed, 0, 1, 3, 'mainnet');
    const wifKey = wif.encode(0x80, Buffer.from(kp.node.privateKey), true);
    for (const msg of ['', 'Hello World', 'signed elsewhere ✓']) {
      const sig: string = Signer.sign(wifKey, kp.address, msg);
      expect(verifyBip322Simple(msg, kp.address, sig)).toBe(true);
      expect(verifyBip322Simple(msg + '.', kp.address, sig)).toBe(false);
    }
    const sigVector: string = Signer.sign(VECTOR_WIF, VECTOR_P2TR_ADDRESS, 'Hello World');
    expect(verifyBip322Simple('Hello World', VECTOR_P2TR_ADDRESS, sigVector)).toBe(true);
  });
});
