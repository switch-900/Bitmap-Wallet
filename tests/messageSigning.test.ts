/**
 * Tests for signMessage and getPublicKey: which address signs, that the result
 * is a standard BIP-322 signature for exactly that address, and that the public
 * key returned belongs to the address getAddress returns.
 * (src/wallet/messageSigning.ts — the logic behind the provider method.)
 */

import '../src/utils/ecc';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Verifier } = require('bip322-js');

import * as bitcoin from 'bitcoinjs-lib';
import { mnemonicToSeed } from '../src/utils/bitcoin';
import { deriveAddress } from '../src/wallet/derivation';
import { verifyBip322Simple } from '../src/wallet/bip322';
import {
  ProviderError,
  getCurrentPaymentAddress,
  getPublicKeyForAddress,
  normalizeSignatureType,
  resolveSigningAddress,
  signMessageForRecord,
  verifyMessageSignature,
} from '../src/wallet/messageSigning';
import type { WalletState } from '../src/wallet/types';
import { TEST_MNEMONIC, addressAt, buildState, markReceiveUsedThrough } from './helpers/hdState';

let seed: Buffer;
let state: WalletState;

beforeAll(async () => {
  seed = await mnemonicToSeed(TEST_MNEMONIC);
});
beforeEach(() => {
  state = buildState(seed);
});

describe('signature type', () => {
  test('default and BIP-322 names are accepted', () => {
    for (const t of [undefined, null, '', 'bip322-simple', 'bip322', 'BIP322-Simple', ' bip322 ']) {
      expect(normalizeSignatureType(t)).toBe('bip322-simple');
    }
  });

  test('ecdsa is rejected with an explanation', () => {
    expect(() => normalizeSignatureType('ecdsa')).toThrow(/Taproot addresses require BIP-322/);
    expect(() => normalizeSignatureType('ECDSA')).toThrow(ProviderError);
  });

  test('unknown types are rejected', () => {
    expect(() => normalizeSignatureType('schnorr')).toThrow(/Unsupported signature type/);
    expect(() => normalizeSignatureType(1)).toThrow(/expected a string/);
  });
});

describe('resolving the signing address', () => {
  test('defaults to the address getAddress returns', () => {
    markReceiveUsedThrough(state, 2);
    const current = getCurrentPaymentAddress(state)!;
    expect(current).toBe(addressAt(state, 'receive', 2));
    const rec = resolveSigningAddress(state, { defaultAddress: current });
    expect(rec.address).toBe(current);
    expect(rec.derivation.path).toBe("m/86'/0'/0'/0/2");
  });

  test('an explicit wallet address is used, on either branch', () => {
    const recv = addressAt(state, 'receive', 5);
    const chg = addressAt(state, 'change', 3);
    expect(resolveSigningAddress(state, { requestedAddress: recv, defaultAddress: addressAt(state, 'receive', 0) }).derivation.path)
      .toBe("m/86'/0'/0'/0/5");
    expect(resolveSigningAddress(state, { requestedAddress: chg }).derivation.path).toBe("m/86'/0'/0'/1/3");
  });

  test('an address not in the wallet is rejected', () => {
    const foreign = deriveAddress(seed, 7, 0, 0, 'mainnet').address; // another account
    const beyond = deriveAddress(seed, 0, 0, 50, 'mainnet').address; // ours, but never derived into state
    for (const addr of [foreign, beyond, 'bc1pnotanaddress', 'constructor', '__proto__']) {
      expect(() => resolveSigningAddress(state, { requestedAddress: addr, defaultAddress: addressAt(state, 'receive', 0) }))
        .toThrow(/does not belong to this wallet/);
    }
    expect(() => resolveSigningAddress(state, { requestedAddress: 42 as any })).toThrow(/expected a string/);
  });

  test('an explicit address is rejected when there is no HD state', () => {
    const addr = deriveAddress(seed, 0, 0, 0, 'mainnet').address;
    expect(() => resolveSigningAddress(null, { requestedAddress: addr, defaultAddress: addr }))
      .toThrow(/does not belong to this wallet/);
  });

  test('no address at all is an error', () => {
    expect(() => resolveSigningAddress(state, {})).toThrow(/No address available/);
  });

  test('a cached record with no scriptType resolves as p2tr', () => {
    const addr = addressAt(state, 'receive', 1);
    delete (state.addresses[addr] as any).scriptType;
    expect(resolveSigningAddress(state, { requestedAddress: addr }).scriptType).toBe('p2tr');
  });
});

describe('signMessageForRecord', () => {
  test('default address: standard BIP-322 signature that matches getAddress', () => {
    markReceiveUsedThrough(state, 4);
    const current = getCurrentPaymentAddress(state)!;
    const rec = resolveSigningAddress(state, { defaultAddress: current });
    const out = signMessageForRecord(seed, rec, 'login to example.com', 'mainnet');

    expect(out.address).toBe(current);
    expect(out.scheme).toBe('bip322-p2tr');
    expect(out.derivationPath).toBe("m/86'/0'/0'/0/4");
    expect(verifyBip322Simple('login to example.com', current, out.signature)).toBe(true);
    expect(verifyMessageSignature(out.scheme, 'login to example.com', current, out.signature)).toBe(true);
    // independent verifier
    expect(Verifier.verifySignature(current, 'login to example.com', out.signature)).toBe(true);
    // not the address at 0/0, which the old implementation always used
    expect(verifyBip322Simple('login to example.com', addressAt(state, 'receive', 0), out.signature)).toBe(false);
  });

  test('signature for address index N verifies against N and no other index', () => {
    const N = 6;
    const rec = resolveSigningAddress(state, { requestedAddress: addressAt(state, 'receive', N) });
    const { signature } = signMessageForRecord(seed, rec, 'msg', 'mainnet');
    for (const branch of ['receive', 'change'] as const) {
      for (let i = 0; i < 8; i++) {
        expect(verifyBip322Simple('msg', addressAt(state, branch, i), signature)).toBe(branch === 'receive' && i === N);
      }
    }
  });

  test('change-branch address signs with its own key', () => {
    const addr = addressAt(state, 'change', 2);
    const { signature, address } = signMessageForRecord(seed, resolveSigningAddress(state, { requestedAddress: addr }), 'm', 'mainnet');
    expect(address).toBe(addr);
    expect(Verifier.verifySignature(addr, 'm', signature)).toBe(true);
  });

  test('testnet', () => {
    const tState = buildState(seed, 'testnet');
    const addr = addressAt(tState, 'receive', 1);
    expect(addr.startsWith('tb1p')).toBe(true);
    const { signature } = signMessageForRecord(seed, resolveSigningAddress(tState, { requestedAddress: addr }), 'm', 'testnet');
    expect(verifyBip322Simple('m', addr, signature, 'testnet')).toBe(true);
  });

  test('never-synced wallet: the default address signs via the legacy 0/0 record', () => {
    const addr = deriveAddress(seed, 0, 0, 0, 'mainnet').address;
    const rec = resolveSigningAddress(null, { defaultAddress: addr, accountIndex: 0, network: 'mainnet' });
    expect(rec.derivation.path).toBe("m/86'/0'/0'/0/0");
    const { signature } = signMessageForRecord(seed, rec, 'm', 'mainnet');
    expect(verifyBip322Simple('m', addr, signature)).toBe(true);
  });

  test('refuses to sign when the derived key does not produce the record address', () => {
    // default address that is not at 0/0 and not in any state
    const stray = deriveAddress(seed, 0, 0, 9, 'mainnet').address;
    const legacy = resolveSigningAddress(null, { defaultAddress: stray, accountIndex: 0, network: 'mainnet' });
    expect(() => signMessageForRecord(seed, legacy, 'm', 'mainnet')).toThrow(/does not belong to this wallet/);

    // tampered record: address of index 1 with the derivation of index 2
    const a1 = addressAt(state, 'receive', 1);
    const tampered = { ...state.addresses[a1], derivation: state.addresses[addressAt(state, 'receive', 2)].derivation };
    expect(() => signMessageForRecord(seed, tampered, 'm', 'mainnet')).toThrow(/does not belong to this wallet/);

    // wrong network for the record
    expect(() => signMessageForRecord(seed, state.addresses[a1], 'm', 'testnet')).toThrow(/does not belong to this wallet/);
  });

  test('message must be a string', () => {
    const rec = resolveSigningAddress(state, { requestedAddress: addressAt(state, 'receive', 0) });
    expect(() => signMessageForRecord(seed, rec, { a: 1 } as any, 'mainnet')).toThrow(/must be a string/);
  });

  test('unknown scheme does not verify', () => {
    expect(verifyMessageSignature('ecdsa', 'm', addressAt(state, 'receive', 0), 'AAAA')).toBe(false);
  });
});

describe('getPublicKey', () => {
  function addressOfKey(xOnlyHex: string, network = bitcoin.networks.bitcoin): string {
    return bitcoin.payments.p2tr({ internalPubkey: Buffer.from(xOnlyHex, 'hex'), network }).address!;
  }

  test('matches the address getAddress returns, before and after rotation', () => {
    let previousKey = '';
    for (const lastUsed of [0, 1, 3, 6]) {
      markReceiveUsedThrough(state, lastUsed); // funds arrived; the wallet rotated forward
      const current = getCurrentPaymentAddress(state)!;
      expect(current).toBe(addressAt(state, 'receive', lastUsed));

      const key = getPublicKeyForAddress(state, { defaultAddress: current });
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(addressOfKey(key)).toBe(current);
      expect(key).toBe(deriveAddress(seed, 0, 0, lastUsed, 'mainnet').xOnlyPubKey.toString('hex'));
      expect(key).not.toBe(previousKey);
      previousKey = key;
    }
  });

  test('a stale cached key is not returned after rotation', () => {
    const staleKey = deriveAddress(seed, 0, 0, 0, 'mainnet').xOnlyPubKey.toString('hex');
    markReceiveUsedThrough(state, 5);
    const current = getCurrentPaymentAddress(state)!;
    const key = getPublicKeyForAddress(state, { defaultAddress: current, legacyPublicKey: staleKey });
    expect(key).not.toBe(staleKey);
    expect(addressOfKey(key)).toBe(current);
  });

  test('when the ordinals address sits at lastUsedReceiveIndex, the key follows getAddress', () => {
    markReceiveUsedThrough(state, 3);
    const ordinals = addressAt(state, 'receive', 3);
    const current = getCurrentPaymentAddress(state, ordinals)!;
    expect(current).toBe(addressAt(state, 'receive', 2));
    expect(addressOfKey(getPublicKeyForAddress(state, { defaultAddress: current }))).toBe(current);
  });

  test('optional address param: wallet addresses work, others are rejected', () => {
    const chg = addressAt(state, 'change', 4);
    expect(addressOfKey(getPublicKeyForAddress(state, { requestedAddress: chg, defaultAddress: addressAt(state, 'receive', 0) })))
      .toBe(chg);
    const foreign = deriveAddress(seed, 7, 0, 0, 'mainnet').address;
    expect(() => getPublicKeyForAddress(state, { requestedAddress: foreign, defaultAddress: addressAt(state, 'receive', 0) }))
      .toThrow(/does not belong to this wallet/);
  });

  test('the key is the one that signs: signature verifies against the key\'s address', () => {
    markReceiveUsedThrough(state, 2);
    const current = getCurrentPaymentAddress(state)!;
    const key = getPublicKeyForAddress(state, { defaultAddress: current });
    const { signature } = signMessageForRecord(seed, resolveSigningAddress(state, { defaultAddress: current }), 'm', 'mainnet');
    expect(verifyBip322Simple('m', addressOfKey(key), signature)).toBe(true);
  });

  test('never-synced wallet: cached key is returned only if it matches the address', () => {
    const d0 = deriveAddress(seed, 0, 0, 0, 'mainnet');
    const k0 = d0.xOnlyPubKey.toString('hex');
    const other = deriveAddress(seed, 0, 0, 1, 'mainnet').xOnlyPubKey.toString('hex');
    expect(getPublicKeyForAddress(null, { defaultAddress: d0.address, legacyPublicKey: k0 })).toBe(k0);
    expect(getPublicKeyForAddress(null, { defaultAddress: d0.address, legacyPublicKey: other })).toBe('');
    expect(getPublicKeyForAddress(null, { defaultAddress: d0.address, legacyPublicKey: 'zz' })).toBe('');
    expect(getPublicKeyForAddress(null, { defaultAddress: d0.address })).toBe('');
  });
});
