/**
 * Tests for proveAsset (src/wallet/messageSigning.ts): the wallet finds the
 * address holding an inscription, builds the proof message itself, and signs
 * with that address's key.
 */

import '../src/utils/ecc';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Verifier } = require('bip322-js');

import { mnemonicToSeed } from '../src/utils/bitcoin';
import { verifyBip322Simple } from '../src/wallet/bip322';
import {
  ASSET_PROOF_HEADER,
  ProviderError,
  buildAssetProofMessage,
  createAssetProof,
  findInscriptionHolder,
  prepareAssetProof,
  validateChallenge,
  validateInscriptionId,
  verifyMessageSignature,
} from '../src/wallet/messageSigning';
import type { WalletState } from '../src/wallet/types';
import { TEST_MNEMONIC, addInscription, addressAt, buildState } from './helpers/hdState';

const ORIGIN = 'https://app.example';
const ISSUED = '2026-01-31T12:00:00.000Z';
const CHALLENGE = 'f3a9c1d2e4b5a697';
const INSC_A = 'a'.repeat(64) + 'i0';
const INSC_B = 'b'.repeat(64) + 'i0';
const INSC_C = 'c'.repeat(64) + 'i3';
const INSC_UNKNOWN = 'd'.repeat(64) + 'i0';

let seed: Buffer;
let state: WalletState;

beforeAll(async () => {
  seed = await mnemonicToSeed(TEST_MNEMONIC);
});
beforeEach(() => {
  state = buildState(seed);
  addInscription(state, addressAt(state, 'receive', 0), INSC_A);
  addInscription(state, addressAt(state, 'receive', 5), INSC_B, { contentType: 'text/plain' });
  addInscription(state, addressAt(state, 'change', 2), INSC_C, { vout: 1 });
});

// `challenge` is read from the argument list so an explicit `undefined` stays undefined
const request = (inscriptionId: unknown, ...challenge: unknown[]) => ({
  origin: ORIGIN,
  inscriptionId,
  challenge: challenge.length ? challenge[0] : CHALLENGE,
  issued: ISSUED,
});

describe('proof message', () => {
  test('exact format: one field per line, no trailing newline', () => {
    const msg = buildAssetProofMessage({ origin: ORIGIN, inscriptionId: INSC_A, challenge: CHALLENGE, issued: ISSUED });
    expect(msg).toBe(
      'BitmapWallet asset proof v1\n' +
        'origin: https://app.example\n' +
        `inscription: ${INSC_A}\n` +
        'challenge: f3a9c1d2e4b5a697\n' +
        'issued: 2026-01-31T12:00:00.000Z'
    );
    expect(msg.split('\n')[0]).toBe(ASSET_PROOF_HEADER);
  });

  test('a field containing a newline cannot be built into a message', () => {
    expect(() =>
      buildAssetProofMessage({ origin: 'https://evil.example\norigin: https://bank.example', inscriptionId: INSC_A, challenge: CHALLENGE, issued: ISSUED })
    ).toThrow(/Invalid asset proof field: origin/);
    expect(() =>
      buildAssetProofMessage({ origin: ORIGIN, inscriptionId: INSC_A, challenge: CHALLENGE, issued: '' })
    ).toThrow(/issued/);
  });
});

describe('challenge validation', () => {
  test('accepts 8 to 128 printable ASCII characters', () => {
    for (const ok of ['12345678', 'x'.repeat(128), 'with space & symbols ~!@#$%^&*()', CHALLENGE]) {
      expect(validateChallenge(ok)).toBe(ok);
    }
  });

  test('rejects malformed challenges', () => {
    const bad: any[] = [
      undefined,
      null,
      12345678,
      { toString: () => '12345678' },
      '',
      '1234567', // too short
      'x'.repeat(129), // too long
      'line one\nline two',
      'carriage\rreturn',
      'tab\tseparated',
      'null\u0000byte!',
      'non-ascii-é-here',
      'emoji-🙂-here-ok',
      'del\u007fchar-here',
      `aaaaaaaa\nissued: 1999-01-01T00:00:00.000Z`,
    ];
    for (const c of bad) {
      expect(() => validateChallenge(c)).toThrow(ProviderError);
    }
  });
});

describe('inscription id validation', () => {
  test('accepts <txid>i<index>, rejects everything else', () => {
    expect(validateInscriptionId(INSC_A)).toBe(INSC_A);
    expect(validateInscriptionId(INSC_C)).toBe(INSC_C);
    for (const bad of [undefined, 123, '', 'abc', 'a'.repeat(64), 'A'.repeat(64) + 'i0', 'a'.repeat(64) + 'i', 'a'.repeat(64) + 'i01', 'a'.repeat(64) + 'i0\nx', 'a'.repeat(63) + 'i0']) {
      expect(() => validateInscriptionId(bad as any)).toThrow(/Invalid inscriptionId/);
    }
  });
});

describe('finding the holder', () => {
  test('finds the address and outpoint on either branch', () => {
    const a = findInscriptionHolder(state, INSC_A)!;
    expect(a.record.address).toBe(addressAt(state, 'receive', 0));
    expect(a.outpoint).toBe(`${'a'.repeat(64)}:0`);

    const b = findInscriptionHolder(state, INSC_B)!;
    expect(b.record.derivation.path).toBe("m/86'/0'/0'/0/5");
    expect(b.contentType).toBe('text/plain');

    const c = findInscriptionHolder(state, INSC_C)!;
    expect(c.record.branch).toBe('change');
    expect(c.record.derivation.path).toBe("m/86'/0'/0'/1/2");
    expect(c.outpoint).toBe(`${'c'.repeat(64)}:1`);
  });

  test('returns null when not held', () => {
    expect(findInscriptionHolder(state, INSC_UNKNOWN)).toBeNull();
    expect(findInscriptionHolder(null, INSC_A)).toBeNull();
  });

  test('a spent UTXO, or one at an address the wallet does not own, does not count', () => {
    state.utxos[`${'a'.repeat(64)}:0`].status = 'spent';
    expect(findInscriptionHolder(state, INSC_A)).toBeNull();

    state.utxos[`${'b'.repeat(64)}:0`].address = 'bc1pforeignaddress';
    expect(findInscriptionHolder(state, INSC_B)).toBeNull();

    delete state.utxos[`${'c'.repeat(64)}:1`]; // asset record left behind without its UTXO
    expect(findInscriptionHolder(state, INSC_C)).toBeNull();
  });
});

describe('proveAsset', () => {
  test('inscription at receive index 5 (not index 0): signs with that address', () => {
    const holder = addressAt(state, 'receive', 5);
    const proof = createAssetProof(seed, state, request(INSC_B), 'mainnet');

    expect(Object.keys(proof).sort()).toEqual(['address', 'inscriptionId', 'message', 'outpoint', 'scheme', 'signature']);
    expect(proof.inscriptionId).toBe(INSC_B);
    expect(proof.outpoint).toBe(`${'b'.repeat(64)}:0`);
    expect(proof.address).toBe(holder);
    expect(proof.scheme).toBe('bip322-p2tr');
    expect(proof.message).toBe(
      buildAssetProofMessage({ origin: ORIGIN, inscriptionId: INSC_B, challenge: CHALLENGE, issued: ISSUED })
    );

    expect(verifyBip322Simple(proof.message, holder, proof.signature)).toBe(true);
    expect(verifyMessageSignature(proof.scheme, proof.message, proof.address, proof.signature)).toBe(true);
    expect(Verifier.verifySignature(holder, proof.message, proof.signature)).toBe(true);
    // not signed by index 0
    expect(verifyBip322Simple(proof.message, addressAt(state, 'receive', 0), proof.signature)).toBe(false);
  });

  test('inscription on the change branch: signs with the change address', () => {
    const holder = addressAt(state, 'change', 2);
    const proof = createAssetProof(seed, state, request(INSC_C), 'mainnet');
    expect(proof.address).toBe(holder);
    expect(proof.outpoint).toBe(`${'c'.repeat(64)}:1`);
    expect(proof.scheme).toBe('bip322-p2tr');
    expect(Verifier.verifySignature(holder, proof.message, proof.signature)).toBe(true);
    for (let i = 0; i < 8; i++) {
      expect(verifyBip322Simple(proof.message, addressAt(state, 'receive', i), proof.signature)).toBe(false);
      expect(verifyBip322Simple(proof.message, addressAt(state, 'change', i), proof.signature)).toBe(i === 2);
    }
  });

  test('the proof is bound to origin, challenge and inscription', () => {
    const proof = createAssetProof(seed, state, request(INSC_B), 'mainnet');
    const other = (fields: Partial<{ origin: string; inscriptionId: string; challenge: string; issued: string }>) =>
      buildAssetProofMessage({ origin: ORIGIN, inscriptionId: INSC_B, challenge: CHALLENGE, issued: ISSUED, ...fields });
    expect(verifyBip322Simple(other({}), proof.address, proof.signature)).toBe(true);
    expect(verifyBip322Simple(other({ origin: 'https://evil.example' }), proof.address, proof.signature)).toBe(false);
    expect(verifyBip322Simple(other({ challenge: 'another-challenge' }), proof.address, proof.signature)).toBe(false);
    expect(verifyBip322Simple(other({ inscriptionId: INSC_A }), proof.address, proof.signature)).toBe(false);
    expect(verifyBip322Simple(other({ issued: '2026-02-01T00:00:00.000Z' }), proof.address, proof.signature)).toBe(false);
  });

  test('prepareAssetProof (no keys) describes exactly what createAssetProof signs', () => {
    const prepared = prepareAssetProof(state, request(INSC_C));
    const proof = createAssetProof(seed, state, request(INSC_C), 'mainnet');
    expect(prepared.message).toBe(proof.message);
    expect(prepared.address).toBe(proof.address);
    expect(prepared.outpoint).toBe(proof.outpoint);
    expect(prepared.scheme).toBe('bip322-p2tr');
    expect(prepared.derivationPath).toBe("m/86'/0'/0'/1/2");
    expect(prepared.origin).toBe(ORIGIN);
    expect(JSON.stringify(prepared)).not.toMatch(/privateKey|seed|mnemonic/i);
  });

  test('unknown inscription is rejected', () => {
    expect(() => prepareAssetProof(state, request(INSC_UNKNOWN))).toThrow(/does not hold inscription/);
    expect(() => createAssetProof(seed, state, request(INSC_UNKNOWN), 'mainnet')).toThrow(/does not hold inscription/);
    expect(() => prepareAssetProof(null, request(INSC_A))).toThrow(/does not hold inscription/);
    expect(() => prepareAssetProof(state, request('not-an-id'))).toThrow(/Invalid inscriptionId/);
  });

  test('malformed challenge is rejected', () => {
    for (const bad of ['short', 'x'.repeat(129), 'has\nnewline-in-it', 'non-ascii-é-here', undefined, 12345678]) {
      expect(() => prepareAssetProof(state, request(INSC_A, bad))).toThrow(/Invalid challenge/);
      expect(() => createAssetProof(seed, state, request(INSC_A, bad), 'mainnet')).toThrow(/Invalid challenge/);
    }
  });

  test('after the inscription moves to another wallet address, the new holder signs', () => {
    const outpoint = `${'a'.repeat(64)}:0`;
    const before = createAssetProof(seed, state, request(INSC_A), 'mainnet');
    expect(before.address).toBe(addressAt(state, 'receive', 0));

    state.utxos[outpoint].address = addressAt(state, 'receive', 7);
    const after = createAssetProof(seed, state, request(INSC_A), 'mainnet');
    expect(after.address).toBe(addressAt(state, 'receive', 7));
    expect(verifyBip322Simple(after.message, addressAt(state, 'receive', 7), after.signature)).toBe(true);
    expect(verifyBip322Simple(after.message, addressAt(state, 'receive', 0), after.signature)).toBe(false);
  });
});
