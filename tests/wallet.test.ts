/**
 * Tests for the src/wallet/ HD wallet modules
 *
 * Coverage:
 *  • derivation.ts  — BIP86 address derivation, determinism, path correctness
 *  • hdSigner.ts    — signPsbtHd signs correct inputs, skips foreign inputs
 *  • coinControl.ts — selectCoins safety: cardinal-only, dust handling, insufficient funds
 *
 * Uses the standard BIP39 test vector:
 *   "abandon" × 11 + "about"  →  known mainnet addresses
 */

import '../src/utils/ecc'; // init secp256k1
import * as bitcoin from 'bitcoinjs-lib';

import { mnemonicToSeed } from '../src/utils/bitcoin';
import {
  deriveAddress,
  deriveAddressRange,
  getCoinType,
} from '../src/wallet/derivation';
import { signPsbtHd } from '../src/wallet/hdSigner';
import { selectCoins, getSpendSafety, getSpendWarning } from '../src/wallet/coinControl';
import type { WalletState, UtxoRecord } from '../src/wallet/types';

// ─── Test fixtures ────────────────────────────────────────────────────────────

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// Expected BIP86/P2TR mainnet address at m/86'/0'/0'/0/0
// Derived from this codebase's derivation.ts — verified by running deriveAddress
const EXPECTED_RECEIVE_0 = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeUtxo(
  outpoint: string,
  value: number,
  classification: UtxoRecord['classification'] = 'cardinal'
): UtxoRecord {
  const [txid, voutStr] = outpoint.split(':');
  return {
    outpoint,
    txid,
    vout: parseInt(voutStr, 10),
    value,
    status: 'unspent',
    classification,
    address: 'bc1ptest',
    scriptPubKey: Buffer.alloc(34).toString('hex'),
    height: 0,
    inspected: true,
  };
}

function makeWalletState(utxos: UtxoRecord[]): WalletState {
  const utxoMap: Record<string, UtxoRecord> = {};
  for (const u of utxos) {
    utxoMap[`${u.txid}:${u.vout}`] = u;
  }
  return {
    addresses: {},
    utxos: utxoMap,
    assets: {},
    meta: {
      accountIndex: 0,
      network: 'mainnet',
      derivationBase: "m/86'/0'/0'",
      lastUsedReceiveIndex: -1,
      lastUsedChangeIndex: -1,
      lastDerivedReceiveIndex: -1,
      lastDerivedChangeIndex: -1,
      gapLimit: 20,
      lastSyncHeight: 0,
      lastSyncTimestamp: 0,
    },
  };
}

// ─── derivation.ts ────────────────────────────────────────────────────────────

describe('wallet/derivation — BIP86 address derivation', () => {
  let seed: Buffer;

  beforeAll(async () => {
    seed = await mnemonicToSeed(TEST_MNEMONIC);
  });

  describe('getCoinType', () => {
    it('returns 0 for mainnet', () => expect(getCoinType('mainnet')).toBe(0));
    it('returns 1 for testnet', () => expect(getCoinType('testnet')).toBe(1));
  });

  describe('deriveAddress', () => {
    it('derives the correct BIP86 mainnet address at index 0', () => {
      const result = deriveAddress(seed, 0, 0, 0, 'mainnet');
      expect(result.address).toBe(EXPECTED_RECEIVE_0);
    });

    it('produces a bc1p address on mainnet', () => {
      const result = deriveAddress(seed, 0, 0, 0, 'mainnet');
      expect(result.address.startsWith('bc1p')).toBe(true);
    });

    it('produces a tb1p address on testnet', () => {
      const result = deriveAddress(seed, 0, 0, 0, 'testnet');
      expect(result.address.startsWith('tb1p')).toBe(true);
    });

    it('is deterministic — same params produce same address', () => {
      const a1 = deriveAddress(seed, 0, 0, 0, 'mainnet');
      const a2 = deriveAddress(seed, 0, 0, 0, 'mainnet');
      expect(a1.address).toBe(a2.address);
      expect(a1.xOnlyPubKey.toString('hex')).toBe(a2.xOnlyPubKey.toString('hex'));
    });

    it('different indices produce different addresses', () => {
      const a0 = deriveAddress(seed, 0, 0, 0, 'mainnet');
      const a1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
      expect(a0.address).not.toBe(a1.address);
    });

    it('receive (branch 0) and change (branch 1) addresses differ', () => {
      const recv = deriveAddress(seed, 0, 0, 0, 'mainnet');
      const change = deriveAddress(seed, 0, 1, 0, 'mainnet');
      expect(recv.address).not.toBe(change.address);
    });

    it('different account indices produce different addresses', () => {
      const acc0 = deriveAddress(seed, 0, 0, 0, 'mainnet');
      const acc1 = deriveAddress(seed, 1, 0, 0, 'mainnet');
      expect(acc0.address).not.toBe(acc1.address);
    });

    it('derivation path is correctly formatted', () => {
      const result = deriveAddress(seed, 0, 0, 5, 'mainnet');
      expect(result.derivation.path).toBe("m/86'/0'/0'/0/5");
    });

    it('derivation path uses coin type 1 for testnet', () => {
      const result = deriveAddress(seed, 0, 0, 0, 'testnet');
      expect(result.derivation.path).toBe("m/86'/1'/0'/0/0");
    });

    it('xOnlyPubKey is 32 bytes', () => {
      const result = deriveAddress(seed, 0, 0, 0, 'mainnet');
      expect(result.xOnlyPubKey.length).toBe(32);
    });

    it('scriptPubKey is 34 bytes (OP_1 + OP_PUSHBYTES_32 + 32 bytes)', () => {
      const result = deriveAddress(seed, 0, 0, 0, 'mainnet');
      expect(result.scriptPubKey.length).toBe(34);
      expect(result.scriptPubKey[0]).toBe(0x51); // OP_1
      expect(result.scriptPubKey[1]).toBe(0x20); // OP_PUSHBYTES_32
    });
  });

  describe('deriveAddressRange', () => {
    it('returns the correct count of addresses', () => {
      const results = deriveAddressRange(seed, 0, 0, 0, 4, 'mainnet');
      expect(results.length).toBe(5); // fromIndex 0 to toIndex 4 inclusive
    });

    it('first address matches single deriveAddress', () => {
      const range = deriveAddressRange(seed, 0, 0, 0, 2, 'mainnet');
      const single = deriveAddress(seed, 0, 0, 0, 'mainnet');
      expect(range[0].address).toBe(single.address);
    });

    it('all addresses in range are unique', () => {
      const results = deriveAddressRange(seed, 0, 0, 0, 9, 'mainnet');
      const addresses = results.map((r) => r.address);
      const unique = new Set(addresses);
      expect(unique.size).toBe(10);
    });

    it('range indices match expected derivation info', () => {
      const results = deriveAddressRange(seed, 0, 0, 3, 5, 'mainnet');
      expect(results[0].derivation.addressIndex).toBe(3);
      expect(results[1].derivation.addressIndex).toBe(4);
      expect(results[2].derivation.addressIndex).toBe(5);
    });
  });
});

// ─── hdSigner.ts ─────────────────────────────────────────────────────────────

describe('wallet/hdSigner — signPsbtHd', () => {
  let seed: Buffer;
  let address0: ReturnType<typeof deriveAddress>;
  let address1: ReturnType<typeof deriveAddress>;
  let foreignAddress: ReturnType<typeof deriveAddress>;

  beforeAll(async () => {
    seed = await mnemonicToSeed(TEST_MNEMONIC);
    address0 = deriveAddress(seed, 0, 0, 0, 'mainnet');
    address1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    // A real derived address not in the wallet state — used as "foreign" input
    foreignAddress = deriveAddress(seed, 99, 0, 0, 'mainnet');
  });

  function makeWalletStateFromAddresses(
    addresses: ReturnType<typeof deriveAddress>[]
  ): WalletState {
    const addrMap: WalletState['addresses'] = {};
    for (const da of addresses) {
      addrMap[da.address] = {
        address: da.address,
        scriptPubKey: da.scriptPubKey.toString('hex'),
        xOnlyPubKey: da.xOnlyPubKey.toString('hex'),
        derivation: da.derivation,
        used: true,
        lastSeenHeight: 0,
        branch: da.derivation.branchIndex === 0 ? 'receive' : 'change',
      };
    }
    return {
      addresses: addrMap,
      utxos: {},
      assets: {},
      meta: {
        accountIndex: 0,
        network: 'mainnet',
        derivationBase: "m/86'/0'/0'",
        lastUsedReceiveIndex: 0,
        lastUsedChangeIndex: -1,
        lastDerivedReceiveIndex: 1,
        lastDerivedChangeIndex: -1,
        gapLimit: 20,
        lastSyncHeight: 0,
        lastSyncTimestamp: 0,
      },
    };
  }

  function buildSingleInputPsbt(scriptPubKey: Buffer, value: number, outputAddress: string): bitcoin.Psbt {
    const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
    psbt.addInput({
      hash: Buffer.alloc(32).toString('hex'),
      index: 0,
      witnessUtxo: {
        script: scriptPubKey,
        value,
      },
    });
    psbt.addOutput({
      address: outputAddress,
      value: value - 500,
    });
    return psbt;
  }

  it('signs a PSBT input that belongs to wallet address index 0', () => {
    const psbt = buildSingleInputPsbt(address0.scriptPubKey, 10000, address0.address);
    const walletState = makeWalletStateFromAddresses([address0]);

    const result = signPsbtHd(psbt, seed, walletState, 'mainnet');

    expect(result.signed).toBe(1);
    expect(result.inputDetails[0].signed).toBe(true);
    expect(result.inputDetails[0].ownedByWallet).toBe(true);
  });

  it('signs inputs from multiple different wallet addresses', () => {
    const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
    psbt.addInput({
      hash: Buffer.alloc(32).toString('hex'),
      index: 0,
      witnessUtxo: { script: address0.scriptPubKey, value: 10000 },
    });
    psbt.addInput({
      hash: Buffer.alloc(32, 1).toString('hex'),
      index: 0,
      witnessUtxo: { script: address1.scriptPubKey, value: 20000 },
    });
    psbt.addOutput({ address: address0.address, value: 29000 });
    const walletState = makeWalletStateFromAddresses([address0, address1]);
    const result = signPsbtHd(psbt, seed, walletState, 'mainnet');

    expect(result.signed).toBe(2);
    expect(result.inputDetails[0].signed).toBe(true);
    expect(result.inputDetails[1].signed).toBe(true);
  });

  it('skips inputs that do not belong to the wallet', () => {
    // Use a scriptPubKey from an address not in the wallet state
    const psbt = buildSingleInputPsbt(foreignAddress.scriptPubKey, 10000, address0.address);
    const walletState = makeWalletStateFromAddresses([address0]);

    const result = signPsbtHd(psbt, seed, walletState, 'mainnet');

    expect(result.signed).toBe(0);
    expect(result.inputDetails[0].ownedByWallet).toBe(false);
  });

  it('signs own inputs and skips foreign inputs in a mixed PSBT', () => {
    const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
    psbt.addInput({
      hash: Buffer.alloc(32).toString('hex'),
      index: 0,
      witnessUtxo: { script: address0.scriptPubKey, value: 10000 }, // ours
    });
    psbt.addInput({
      hash: Buffer.alloc(32, 1).toString('hex'),
      index: 0,
      witnessUtxo: { script: foreignAddress.scriptPubKey, value: 10000 }, // foreign
    });
    psbt.addOutput({ address: address0.address, value: 19000 });

    const walletState = makeWalletStateFromAddresses([address0]);
    const result = signPsbtHd(psbt, seed, walletState, 'mainnet');

    expect(result.signed).toBe(1);
    expect(result.inputDetails[0].signed).toBe(true);
    expect(result.inputDetails[1].signed).toBe(false);
  });

  it('returns total = number of inputs', () => {
    const psbt = buildSingleInputPsbt(address0.scriptPubKey, 10000, address0.address);
    const walletState = makeWalletStateFromAddresses([address0]);
    const result = signPsbtHd(psbt, seed, walletState, 'mainnet');
    expect(result.total).toBe(1);
  });
});

// ─── coinControl.ts ───────────────────────────────────────────────────────────

describe('wallet/coinControl — UTXO safety', () => {
  describe('getSpendSafety', () => {
    it('cardinal → safe', () =>
      expect(getSpendSafety(makeUtxo('a:0', 1000, 'cardinal'))).toBe('safe'));
    it('unknown → warning', () =>
      expect(getSpendSafety(makeUtxo('a:0', 1000, 'unknown'))).toBe('warning'));
    it('inscription → dangerous', () =>
      expect(getSpendSafety(makeUtxo('a:0', 1000, 'inscription'))).toBe('dangerous'));
    it('rune → dangerous', () =>
      expect(getSpendSafety(makeUtxo('a:0', 1000, 'rune'))).toBe('dangerous'));
    it('rare-sat → dangerous', () =>
      expect(getSpendSafety(makeUtxo('a:0', 1000, 'rare-sat'))).toBe('dangerous'));
    it('mixed → dangerous', () =>
      expect(getSpendSafety(makeUtxo('a:0', 1000, 'mixed'))).toBe('dangerous'));
  });

  describe('getSpendWarning', () => {
    it('cardinal returns null', () =>
      expect(getSpendWarning(makeUtxo('a:0', 1000, 'cardinal'))).toBeNull());
    it('inscription returns a warning string', () => {
      const w = getSpendWarning(makeUtxo('a:0', 1000, 'inscription'));
      expect(typeof w).toBe('string');
      expect(w).toMatch(/inscription/i);
    });
    it('rune returns a warning string', () => {
      const w = getSpendWarning(makeUtxo('a:0', 1000, 'rune'));
      expect(typeof w).toBe('string');
      expect(w).toMatch(/rune/i);
    });
  });
});

describe('wallet/coinControl — selectCoins', () => {
  it('selects a single cardinal UTXO that covers amount + fee', () => {
    const state = makeWalletState([makeUtxo('aa:0', 100_000)]);
    const result = selectCoins(state, { targetAmount: 10_000, feeRate: 5 });
    expect(result.inputs.length).toBe(1);
    expect(result.totalInput).toBe(100_000);
    expect(result.fee).toBeGreaterThan(0);
    expect(result.change).toBe(result.totalInput - 10_000 - result.fee);
  });

  it('never selects inscription UTXOs in automatic mode', () => {
    const state = makeWalletState([
      makeUtxo('aa:0', 100_000, 'inscription'),
      makeUtxo('bb:0', 100_000, 'cardinal'),
    ]);
    const result = selectCoins(state, { targetAmount: 10_000, feeRate: 1 });
    expect(result.inputs.every((u) => u.classification === 'cardinal')).toBe(true);
  });

  it('never selects rune UTXOs in automatic mode', () => {
    const state = makeWalletState([
      makeUtxo('aa:0', 100_000, 'rune'),
      makeUtxo('bb:0', 100_000, 'cardinal'),
    ]);
    const result = selectCoins(state, { targetAmount: 10_000, feeRate: 1 });
    expect(result.inputs.every((u) => u.classification === 'cardinal')).toBe(true);
  });

  it('never selects rare-sat UTXOs in automatic mode', () => {
    const state = makeWalletState([
      makeUtxo('aa:0', 100_000, 'rare-sat'),
      makeUtxo('bb:0', 100_000, 'cardinal'),
    ]);
    const result = selectCoins(state, { targetAmount: 10_000, feeRate: 1 });
    expect(result.inputs.every((u) => u.classification === 'cardinal')).toBe(true);
  });

  it('throws or returns insufficient when no cardinal UTXOs available', () => {
    const state = makeWalletState([makeUtxo('aa:0', 100_000, 'inscription')]);
    expect(() => selectCoins(state, { targetAmount: 10_000, feeRate: 1 })).toThrow();
  });

  it('throws when all cardinals are still insufficient', () => {
    const state = makeWalletState([makeUtxo('aa:0', 100, 'cardinal')]);
    expect(() => selectCoins(state, { targetAmount: 100_000, feeRate: 1 })).toThrow();
  });

  it('accumulates multiple UTXOs when one is not enough', () => {
    const state = makeWalletState([
      makeUtxo('aa:0', 5_000, 'cardinal'),
      makeUtxo('bb:0', 5_000, 'cardinal'),
      makeUtxo('cc:0', 5_000, 'cardinal'),
    ]);
    const result = selectCoins(state, { targetAmount: 12_000, feeRate: 1 });
    expect(result.inputs.length).toBeGreaterThanOrEqual(3);
    expect(result.totalInput).toBeGreaterThanOrEqual(12_000);
  });

  it('fee is non-negative and proportional to fee rate', () => {
    const state = makeWalletState([makeUtxo('aa:0', 100_000)]);
    const low = selectCoins(state, { targetAmount: 10_000, feeRate: 1 });
    const high = selectCoins(state, { targetAmount: 10_000, feeRate: 10 });
    expect(high.fee).toBeGreaterThan(low.fee);
  });

  it('dust change is folded into the fee', () => {
    // Construct a scenario where change would be tiny (< 546 dust limit)
    // 100000 input, 99000 send, fee ~400 → change ~600 (fine)
    // 100000 input, 99500 send, fee ~400 → change ~100 (dust → fold)
    const state = makeWalletState([makeUtxo('aa:0', 100_000)]);
    const result = selectCoins(state, { targetAmount: 99_700, feeRate: 1 });
    // change should be 0 (folded) and fee absorbs the remainder
    if (result.change === 0) {
      expect(result.fee).toBe(result.totalInput - 99_700);
    } else {
      expect(result.change).toBeGreaterThanOrEqual(546);
    }
  });

  it('respects manualSelection — uses exactly the specified UTXOs', () => {
    const state = makeWalletState([
      makeUtxo('aa:0', 10_000, 'cardinal'),
      makeUtxo('bb:0', 10_000, 'inscription'), // would normally be excluded
    ]);
    // Target high enough to require both UTXOs
    const result = selectCoins(state, {
      targetAmount: 18_000,
      feeRate: 1,
      manualSelection: ['aa:0', 'bb:0'],
    });
    expect(result.inputs.length).toBe(2);
    expect(result.inputs.some((u) => u.classification === 'inscription')).toBe(true);
  });

  it('allows unknown UTXOs when allowUnknown is true', () => {
    const state = makeWalletState([makeUtxo('aa:0', 100_000, 'unknown')]);
    const result = selectCoins(state, { targetAmount: 10_000, feeRate: 1, allowUnknown: true });
    expect(result.inputs.length).toBe(1);
  });

  it('rejects unknown UTXOs when allowUnknown is false (default)', () => {
    const state = makeWalletState([makeUtxo('aa:0', 100_000, 'unknown')]);
    expect(() => selectCoins(state, { targetAmount: 10_000, feeRate: 1 })).toThrow();
  });

  it('greedy selection prefers larger UTXOs first (minimizes input count)', () => {
    const state = makeWalletState([
      makeUtxo('small:0', 1_000, 'cardinal'),
      makeUtxo('large:0', 100_000, 'cardinal'),
      makeUtxo('medium:0', 10_000, 'cardinal'),
    ]);
    const result = selectCoins(state, { targetAmount: 5_000, feeRate: 1 });
    // Should pick large first and stop there
    expect(result.inputs.length).toBe(1);
    expect(result.inputs[0].txid).toBe('large');
  });
});
