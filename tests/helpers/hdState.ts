/**
 * Test helper: build an HD WalletState from the standard test mnemonic.
 */
import { deriveAddressRange, toAddressRecord } from '../../src/wallet/derivation';
import { createEmptyWalletState } from '../../src/wallet/types';
import type { AssetRecord, NetworkName, WalletState } from '../../src/wallet/types';

export const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

/** State with receive and change addresses 0..count-1 derived. */
export function buildState(seed: Buffer, network: NetworkName = 'mainnet', count = 8, accountIndex = 0): WalletState {
  const state = createEmptyWalletState(network, accountIndex);
  for (const branch of [0, 1] as const) {
    for (const d of deriveAddressRange(seed, accountIndex, branch, 0, count - 1, network)) {
      state.addresses[d.address] = toAddressRecord(d);
    }
  }
  state.meta.lastDerivedReceiveIndex = count - 1;
  state.meta.lastDerivedChangeIndex = count - 1;
  return state;
}

export function addressAt(state: WalletState, branch: 'receive' | 'change', index: number): string {
  const rec = Object.values(state.addresses).find(
    (a) => a.branch === branch && a.derivation.addressIndex === index
  );
  if (!rec) throw new Error(`no ${branch} address at ${index}`);
  return rec.address;
}

/** Mark receive addresses 0..index as used, as a sync would after funds arrive. */
export function markReceiveUsedThrough(state: WalletState, index: number): void {
  for (const rec of Object.values(state.addresses)) {
    if (rec.branch === 'receive' && rec.derivation.addressIndex <= index) rec.used = true;
  }
  state.meta.lastUsedReceiveIndex = index;
}

/** Put an inscription in a UTXO held by `address`. */
export function addInscription(
  state: WalletState,
  address: string,
  inscriptionId: string,
  opts: { vout?: number; contentType?: string } = {}
): string {
  const txid = inscriptionId.slice(0, 64);
  const vout = opts.vout ?? 0;
  const outpoint = `${txid}:${vout}`;
  state.utxos[outpoint] = {
    outpoint,
    txid,
    vout,
    address,
    value: 546,
    scriptPubKey: state.addresses[address]?.scriptPubKey ?? '',
    status: 'unspent',
    height: 800000,
    inspected: true,
    classification: 'inscription',
  };
  const asset: AssetRecord = state.assets[outpoint] ?? {
    outpoint,
    inscriptions: [],
    runes: [],
    rareSats: [],
    satRanges: [],
  };
  asset.inscriptions.push({ inscriptionId, contentType: opts.contentType ?? 'image/png' });
  state.assets[outpoint] = asset;
  return outpoint;
}
