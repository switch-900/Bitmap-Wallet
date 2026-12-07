/**
 * Refactor-safety tests for the address type abstraction (src/wallet/scriptTypes/).
 *
 * tests/fixtures/p2tr-golden.json was generated from the code as it was BEFORE
 * derivation.ts and hdSigner.ts were routed through the handler registry.
 * These tests assert the refactored code still produces exactly those bytes.
 */

import '../src/utils/ecc';
import * as bitcoin from 'bitcoinjs-lib';

import { mnemonicToSeed } from '../src/utils/bitcoin';
import {
  deriveAddress,
  deriveAddressRange,
  deriveKeypair,
  toAddressRecord,
  getAccountPath,
} from '../src/wallet/derivation';
import { signPsbtHd, previewSigning } from '../src/wallet/hdSigner';
import { createEmptyWalletState, normalizeAddressRecord } from '../src/wallet/types';
import type { AddressRecord } from '../src/wallet/types';
import { getHandler, findHandlerForScript, getAllHandlers } from '../src/wallet/scriptTypes';
import { walletStore } from '../src/wallet/walletStore';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const golden = require('./fixtures/p2tr-golden.json');

let seed: Buffer;
beforeAll(async () => {
  seed = await mnemonicToSeed(golden.mnemonic);
});

describe('refactor safety: derivation is byte-identical', () => {
  test('fixture covers both networks, two accounts and both branches', () => {
    expect(golden.addresses).toHaveLength(40);
  });

  test('deriveAddress matches every golden address, scriptPubKey, key and path', () => {
    for (const g of golden.addresses) {
      const d = deriveAddress(seed, g.account, g.branch, g.index, g.network);
      expect(d.address).toBe(g.address);
      expect(d.scriptPubKey.toString('hex')).toBe(g.scriptPubKey);
      expect(d.xOnlyPubKey.toString('hex')).toBe(g.xOnlyPubKey);
      expect(d.derivation.path).toBe(g.path);
      expect(d.scriptType).toBe('p2tr');
    }
  });

  test('deriveAddressRange and deriveKeypair agree with the golden values', () => {
    for (const network of ['mainnet', 'testnet'] as const) {
      for (const account of [0, 1]) {
        for (const branch of [0, 1] as const) {
          const want = golden.addresses.filter(
            (g: any) => g.network === network && g.account === account && g.branch === branch
          );
          const range = deriveAddressRange(seed, account, branch, 0, 4, network);
          expect(range.map((d) => d.address)).toEqual(want.map((g: any) => g.address));
          expect(range.map((d) => d.scriptPubKey.toString('hex'))).toEqual(want.map((g: any) => g.scriptPubKey));
          expect(range.map((d) => d.derivation.path)).toEqual(want.map((g: any) => g.path));

          const kp = deriveKeypair(seed, account, branch, 2, network);
          expect(kp.address).toBe(want[2].address);
          expect(kp.xOnlyPubKey.toString('hex')).toBe(want[2].xOnlyPubKey);
          expect(kp.derivation.path).toBe(want[2].path);
        }
      }
    }
  });

  test('account path uses the handler purpose (86 for P2TR)', () => {
    expect(getHandler('p2tr').purpose).toBe(86);
    expect(getAccountPath(0, 'mainnet')).toBe("m/86'/0'/0'");
    expect(getAccountPath(3, 'testnet', 'p2tr')).toBe("m/86'/1'/3'");
  });
});

describe('refactor safety: PSBT signing is byte-identical', () => {
  function buildAndSign() {
    const state = createEmptyWalletState('mainnet', 0);
    for (const b of [0, 1] as const) {
      for (const d of deriveAddressRange(seed, 0, b, 0, 4, 'mainnet')) {
        state.addresses[d.address] = toAddressRecord(d);
      }
    }
    const a = deriveAddress(seed, 0, 0, 3, 'mainnet');
    const c = deriveAddress(seed, 0, 1, 1, 'mainnet');
    const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
    psbt.addInput({ hash: '11'.repeat(32), index: 0, witnessUtxo: { script: a.scriptPubKey, value: 50000 } });
    psbt.addInput({ hash: '22'.repeat(32), index: 1, witnessUtxo: { script: c.scriptPubKey, value: 30000 } });
    psbt.addOutput({ address: deriveAddress(seed, 0, 0, 4, 'mainnet').address, value: 79000 });
    const preview = previewSigning(psbt, state);
    const res = signPsbtHd(psbt, seed, state, 'mainnet');
    return { psbt, res, preview, state };
  }

  test('signed PSBT and final transaction match the golden bytes', () => {
    // Schnorr signing mixes in random auxiliary data. The fixture was generated
    // with that randomness pinned to zero, so pin it the same way here.
    const spy = jest
      .spyOn(globalThis.crypto, 'getRandomValues')
      .mockImplementation((a: any) => a.fill(0));
    let out: ReturnType<typeof buildAndSign>;
    try {
      out = buildAndSign();
    } finally {
      spy.mockRestore();
    }

    expect(out.res.signed).toBe(golden.psbt.signed);
    expect(out.res.inputDetails).toEqual(golden.psbt.inputDetails);
    expect(out.preview.willSign).toBe(2);
    expect(out.psbt.toHex()).toBe(golden.psbt.signedPsbtHex);
    out.psbt.finalizeAllInputs();
    expect(out.psbt.extractTransaction().toHex()).toBe(golden.psbt.txHex);
  });

  test('a record with no scriptType still signs (treated as P2TR)', () => {
    const { state } = buildAndSign();
    for (const rec of Object.values(state.addresses)) delete (rec as any).scriptType;
    const a = deriveAddress(seed, 0, 0, 3, 'mainnet');
    const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
    psbt.addInput({ hash: '11'.repeat(32), index: 0, witnessUtxo: { script: a.scriptPubKey, value: 50000 } });
    psbt.addOutput({ address: a.address, value: 49000 });
    const res = signPsbtHd(psbt, seed, state, 'mainnet');
    expect(res.signed).toBe(1);
    expect(() => psbt.finalizeAllInputs()).not.toThrow();
  });

  test('non-P2TR inputs are still skipped with the same error', () => {
    const state = createEmptyWalletState('mainnet', 0);
    const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
    const p2wpkh = Buffer.concat([Buffer.from([0x00, 0x14]), Buffer.alloc(20, 7)]);
    psbt.addInput({ hash: '33'.repeat(32), index: 0, witnessUtxo: { script: p2wpkh, value: 1000 } });
    const res = signPsbtHd(psbt, seed, state, 'mainnet');
    expect(res.signed).toBe(0);
    expect(res.inputDetails[0]).toEqual({ index: 0, signed: false, ownedByWallet: false, error: 'Not a P2TR input' });
  });
});

describe('script type registry', () => {
  test('P2TR is the only registered type', () => {
    expect(getAllHandlers().map((h) => h.scriptType)).toEqual(['p2tr']);
    expect(getHandler('p2tr').messageScheme).toBe('bip322-p2tr');
  });

  test('unknown script type throws', () => {
    expect(() => getHandler('p2qrh' as any)).toThrow(/Unsupported script type/);
  });

  test('matchesScript recognises P2TR only', () => {
    const p2tr = Buffer.from(golden.addresses[0].scriptPubKey, 'hex');
    const p2wpkh = Buffer.concat([Buffer.from([0x00, 0x14]), Buffer.alloc(20, 7)]);
    const p2wsh = Buffer.concat([Buffer.from([0x00, 0x20]), Buffer.alloc(32, 7)]);
    expect(findHandlerForScript(p2tr)?.scriptType).toBe('p2tr');
    expect(findHandlerForScript(p2wpkh)).toBeNull();
    expect(findHandlerForScript(p2wsh)).toBeNull();
    expect(findHandlerForScript(undefined)).toBeNull();
  });
});

describe('cached AddressRecord without scriptType', () => {
  function legacyRecord(): AddressRecord {
    const rec: any = toAddressRecord(deriveAddress(seed, 0, 0, 0, 'mainnet'));
    delete rec.scriptType;
    return rec;
  }

  test('toAddressRecord writes scriptType for new records', () => {
    expect(toAddressRecord(deriveAddress(seed, 0, 0, 0, 'mainnet')).scriptType).toBe('p2tr');
  });

  test('normalizeAddressRecord fills in p2tr and changes nothing else', () => {
    const legacy = legacyRecord();
    const out = normalizeAddressRecord(legacy);
    expect(out).toEqual({ ...legacy, scriptType: 'p2tr' });
    expect((legacy as any).scriptType).toBeUndefined();
  });

  test('walletStore.load reads a legacy cached record as p2tr', async () => {
    const legacy = legacyRecord();
    const state = createEmptyWalletState('mainnet', 0);
    const key = 'hd_wallet_state:mainnet:0';
    const get = (globalThis as any).chrome.storage.local.get as jest.Mock;
    get.mockImplementationOnce((_keys: any, cb: any) =>
      cb({ [key]: { meta: state.meta, addresses: { [legacy.address]: legacy }, utxos: {} } })
    );
    const loaded = await walletStore.load('mainnet', 0);
    expect(loaded.addresses[legacy.address].scriptType).toBe('p2tr');
    expect(loaded.addresses[legacy.address].derivation).toEqual(legacy.derivation);
  });
});
