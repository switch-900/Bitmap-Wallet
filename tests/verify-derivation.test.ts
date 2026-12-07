/**
 * Tests for the vanity address issue: verifying that on unlock, the wallet
 * never shows the identity address (index 0) as the default receive address.
 *
 * Root cause: Index 0 is often a vanity/identity address. When the cache has it
 * with used=false, the storedStillFresh check passes and the wallet keeps
 * showing it. The fix always skips index 0 in the init effect and sync callback.
 */
import * as bip39 from 'bip39';
import { deriveAddress, deriveFreshReceiveAddress, toAddressRecord } from '../src/wallet/derivation';
import type { WalletState, AddressRecord } from '../src/wallet/types';
import { createEmptyWalletState } from '../src/wallet/types';

const MNEMONIC = 'float dignity involve gospel fantasy void success ahead struggle zebra library word';
const VANITY = 'bc1pqm635uyk8tq4j6pdaekvwsv5ryfykn0zd0lfcsnc9upd05z05pls2evfuk';

describe('Vanity address derivation verification', () => {
  let seed: Buffer;

  beforeAll(() => {
    seed = bip39.mnemonicToSeedSync(MNEMONIC);
  });

  test('index 0 matches the vanity address', () => {
    const addr0 = deriveAddress(seed, 0, 0, 0, 'mainnet');
    expect(addr0.address).toBe(VANITY);
  });

  test('index 1 address is different from vanity', () => {
    const addr1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    expect(addr1.address).not.toBe(VANITY);
  });

  test('deriveFreshReceiveAddress with lastUsedIndex=-1 produces index 0', () => {
    const fresh = deriveFreshReceiveAddress(seed, 0, -1, 'mainnet');
    expect(fresh.derivation.addressIndex).toBe(0);
    expect(fresh.address).toBe(VANITY);
  });

  test('deriveFreshReceiveAddress with lastUsedIndex=0 produces index 1', () => {
    const fresh = deriveFreshReceiveAddress(seed, 0, 0, 'mainnet');
    expect(fresh.derivation.addressIndex).toBe(1);
    expect(fresh.address).not.toBe(VANITY);
  });
});

/**
 * Simulate the mnemonic init logic from WalletManager.tsx to verify that
 * the address rotation works correctly in various scenarios.
 */
function simulateMnemonicInit(
  seed: Buffer,
  accountIndex: number,
  net: 'mainnet' | 'testnet',
  cached: WalletState,
  storedAddr: string | null,
): string {
  const storedRec = storedAddr ? cached.addresses[storedAddr] : null;

  // Build a set of addresses that have UTXOs in the cached state.
  const addressesWithUtxos = new Set(
    Object.values(cached.utxos).map((u: any) => u.address)
  );
  const storedHasUtxos = storedAddr ? addressesWithUtxos.has(storedAddr) : false;
  const storedStillFresh = storedRec && storedRec.branch === 'receive' && !storedRec.used && !storedHasUtxos;

  // Identity address = index 0. Always skip it for privacy.
  const identityAddr = deriveFreshReceiveAddress(seed, accountIndex, -1, net);
  const storedIsIdentity = storedAddr === identityAddr.address;

  let initialAddr: string;
  if (storedStillFresh && !storedIsIdentity) {
    initialAddr = storedAddr!;
  } else {
    // Walk forward past used addresses, the identity address, AND addresses with UTXOs
    let candidateIndex = cached.meta.lastUsedReceiveIndex;
    let freshAddr = deriveFreshReceiveAddress(seed, accountIndex, candidateIndex, net);
    while (
      cached.addresses[freshAddr.address]?.used ||
      freshAddr.address === identityAddr.address ||
      addressesWithUtxos.has(freshAddr.address)
    ) {
      candidateIndex = freshAddr.derivation.addressIndex;
      freshAddr = deriveFreshReceiveAddress(seed, accountIndex, candidateIndex, net);
    }
    initialAddr = freshAddr.address;
  }
  return initialAddr;
}

describe('Mnemonic init address selection (simulated)', () => {
  let seed: Buffer;

  beforeAll(() => {
    seed = bip39.mnemonicToSeedSync(MNEMONIC);
  });

  test('empty cache + vanity stored → skips vanity, shows index 1', () => {
    // This is the critical scenario: fresh wallet state, vanity address stored
    const cached = createEmptyWalletState('mainnet', 0);
    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, VANITY);

    expect(result).not.toBe(VANITY);
    // Should be index 1
    const index1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    expect(result).toBe(index1.address);
  });

  test('cache with vanity at index 0 used=true → shows index 1', () => {
    // Cache properly shows vanity is used
    const cached = createEmptyWalletState('mainnet', 0);
    cached.meta.lastUsedReceiveIndex = 0;
    const vanityDerived = deriveAddress(seed, 0, 0, 0, 'mainnet');
    cached.addresses[VANITY] = { ...toAddressRecord(vanityDerived), used: true };
    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, VANITY);

    expect(result).not.toBe(VANITY);
    const index1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    expect(result).toBe(index1.address);
  });

  test('cache with vanity at index 0 used=false → skips vanity (identity address)', () => {
    // Cache has the vanity address with used=false. Previously this kept the vanity
    // because storedStillFresh was true. NOW we always skip the identity address.
    const cached = createEmptyWalletState('mainnet', 0);
    const vanityDerived = deriveAddress(seed, 0, 0, 0, 'mainnet');
    cached.addresses[VANITY] = { ...toAddressRecord(vanityDerived), used: false };
    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, VANITY);
    // Must NOT return the vanity even though cache says unused
    expect(result).not.toBe(VANITY);
    const index1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    expect(result).toBe(index1.address);
  });

  test('stored address not in cache at all → skips identity, shows index 1', () => {
    // Some random stored address that's not in the HD tree at all
    const cached = createEmptyWalletState('mainnet', 0);
    const fakeAddr = 'bc1pfakeaddressnotinhdtree000000000000000000000000000000000';
    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, fakeAddr);

    // Index 0 is the identity address, always skipped → should be index 1
    const index1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    expect(result).toBe(index1.address);
  });

  test('stored=null (first ever unlock) → shows index 1 (skips identity)', () => {
    const cached = createEmptyWalletState('mainnet', 0);
    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, null);

    // Index 0 is the identity address, always skipped
    const index1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    expect(result).toBe(index1.address);
  });

  test('after sync: lastUsedReceiveIndex=0 → shows index 1 regardless of stored', () => {
    const cached = createEmptyWalletState('mainnet', 0);
    cached.meta.lastUsedReceiveIndex = 0;
    const vanityDerived = deriveAddress(seed, 0, 0, 0, 'mainnet');
    cached.addresses[VANITY] = { ...toAddressRecord(vanityDerived), used: true };

    // Even with vanity still in storage, the derivation from lastUsedReceiveIndex=0
    // produces index 1, which is different from vanity → no loop needed
    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, VANITY);
    expect(result).not.toBe(VANITY);
  });

  test('multiple used addresses: skips all of them', () => {
    const cached = createEmptyWalletState('mainnet', 0);
    cached.meta.lastUsedReceiveIndex = 2;
    // Mark indices 0, 1, 2 as used
    for (let i = 0; i <= 2; i++) {
      const d = deriveAddress(seed, 0, 0, i, 'mainnet');
      cached.addresses[d.address] = { ...toAddressRecord(d), used: true };
    }

    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, VANITY);
    const index3 = deriveAddress(seed, 0, 0, 3, 'mainnet');
    expect(result).toBe(index3.address);
  });

  test('stored address is a valid fresh HD address → keeps it', () => {
    const cached = createEmptyWalletState('mainnet', 0);
    cached.meta.lastUsedReceiveIndex = 0;
    // Index 0 used, index 1 fresh
    const d0 = deriveAddress(seed, 0, 0, 0, 'mainnet');
    cached.addresses[d0.address] = { ...toAddressRecord(d0), used: true };
    const d1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    cached.addresses[d1.address] = { ...toAddressRecord(d1), used: false };

    // If the stored address is index 1 (fresh), it should be kept
    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, d1.address);
    expect(result).toBe(d1.address);
  });
});

// Helper to create a fake UTXO record for testing
function fakeUtxo(address: string, txid: string = 'aabbccdd', vout: number = 0, value: number = 10000) {
  const outpoint = `${txid}:${vout}`;
  return {
    [outpoint]: {
      outpoint,
      txid,
      vout,
      address,
      value,
      scriptPubKey: '5120' + '00'.repeat(32),
      status: 'confirmed' as const,
      height: 800000,
      inspected: false,
      classification: 'cardinal' as const,
    },
  };
}

describe('Address rotation based on UTXOs (used detection)', () => {
  let seed: Buffer;

  beforeAll(() => {
    seed = bip39.mnemonicToSeedSync(MNEMONIC);
  });

  test('stored address with UTXOs treated as used → rotates to next', () => {
    // Cache says used=false but there are UTXOs at the address → should rotate
    const cached = createEmptyWalletState('mainnet', 0);
    const d1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    cached.addresses[d1.address] = { ...toAddressRecord(d1), used: false };
    // Add a UTXO at index 1's address
    cached.utxos = fakeUtxo(d1.address);

    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, d1.address);
    // Should NOT keep index 1 because it has UTXOs
    expect(result).not.toBe(d1.address);
    // Should advance to index 2
    const d2 = deriveAddress(seed, 0, 0, 2, 'mainnet');
    expect(result).toBe(d2.address);
  });

  test('while loop skips addresses with UTXOs even if used=false', () => {
    // Index 0 is identity (always skipped)
    // Index 1 has UTXOs but used=false in cache
    // Should advance to index 2
    const cached = createEmptyWalletState('mainnet', 0);
    const d1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    cached.addresses[d1.address] = { ...toAddressRecord(d1), used: false };
    cached.utxos = fakeUtxo(d1.address);

    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, null);
    expect(result).not.toBe(VANITY);
    expect(result).not.toBe(d1.address);
    const d2 = deriveAddress(seed, 0, 0, 2, 'mainnet');
    expect(result).toBe(d2.address);
  });

  test('multiple addresses with UTXOs → skips all of them', () => {
    const cached = createEmptyWalletState('mainnet', 0);
    // Index 0 = identity, index 1 and 2 have UTXOs
    const d1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    const d2 = deriveAddress(seed, 0, 0, 2, 'mainnet');
    cached.addresses[d1.address] = { ...toAddressRecord(d1), used: false };
    cached.addresses[d2.address] = { ...toAddressRecord(d2), used: false };
    cached.utxos = {
      ...fakeUtxo(d1.address, 'tx1111'),
      ...fakeUtxo(d2.address, 'tx2222'),
    };

    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, null);
    const d3 = deriveAddress(seed, 0, 0, 3, 'mainnet');
    expect(result).toBe(d3.address);
  });

  test('address with no UTXOs and used=false is fresh → kept', () => {
    const cached = createEmptyWalletState('mainnet', 0);
    cached.meta.lastUsedReceiveIndex = 0;
    const d0 = deriveAddress(seed, 0, 0, 0, 'mainnet');
    const d1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    cached.addresses[d0.address] = { ...toAddressRecord(d0), used: true };
    cached.addresses[d1.address] = { ...toAddressRecord(d1), used: false };
    // No UTXOs at index 1

    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, d1.address);
    // Index 1 is genuinely fresh → keep it
    expect(result).toBe(d1.address);
  });

  test('identity address with UTXOs → still skipped', () => {
    const cached = createEmptyWalletState('mainnet', 0);
    cached.utxos = fakeUtxo(VANITY);

    const result = simulateMnemonicInit(seed, 0, 'mainnet', cached, VANITY);
    expect(result).not.toBe(VANITY);
    const d1 = deriveAddress(seed, 0, 0, 1, 'mainnet');
    expect(result).toBe(d1.address);
  });
});
