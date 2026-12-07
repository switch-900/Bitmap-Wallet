import * as bitcoin from 'bitcoinjs-lib';
import { fetchUtxosByNetwork } from '../api';
import { buildPsbt } from './core';
import { NetworkName, SpendOutput, detectNetworkFromAddress } from './types';
import { checkUtxoForAssets } from '../utxoFilter';
import { P2TR_DUST, P2TR_INPUT_VBYTES, P2TR_OUTPUT_VBYTES, TX_OVERHEAD_VBYTES } from '../constants';

// Build a simple self-send PSBT: send `amountSats` back to `address` at `feerate` sats/vB.
export async function buildSelfSendPsbt(
  address: string,
  amountSats = 1000,
  feerate = 1,
  network: NetworkName = 'mainnet'
): Promise<bitcoin.Psbt> {
  // Prefer network inferred from the address to avoid prefix mismatches
  const inferred: NetworkName = detectNetworkFromAddress(address);
  const netName: NetworkName = inferred || network;
  const utxos = await fetchUtxosByNetwork(address, netName);
  // Filter ALL asset-bearing UTXOs: inscriptions, runes, alkanes, rare sats
  const spendables: Array<{ txid: string; vout: number; value: number }> = [];
  const LIMIT = 30;
  for (const u of utxos.slice(0, LIMIT)) {
    let hasAssets = false;
    try {
      if (netName === 'mainnet') {
        // Use comprehensive asset detection (inscriptions, runes, alkanes, rare sats)
        const analysis = await checkUtxoForAssets(u.txid, u.vout, u.value);
        if (analysis && (
          analysis.hasInscriptions ||
          analysis.hasRunes ||
          analysis.hasAlkanes ||
          analysis.hasRareSats
        )) {
          hasAssets = true;
        }
      }
    } catch {}
    if (!hasAssets) {
      spendables.push({ txid: u.txid, vout: u.vout, value: u.value });
    }
  }
  if (!spendables.length) throw new Error('No spendable UTXOs');

  const DUST = P2TR_DUST;
  const IN_VB = P2TR_INPUT_VBYTES;
  const OUT_VB = P2TR_OUTPUT_VBYTES;
  const BASE_VB = TX_OVERHEAD_VBYTES;

  // Greedy selection with iterative fee estimate
  const selected: typeof spendables = [];
  let sum = 0;
  let fee = 0;
  let outputsCount = 1; // at least the self-send output
  for (const u of spendables) {
    selected.push(u);
    sum += u.value;
    // Estimate with 2 outputs (send + potential change), adjust for dust later
    outputsCount = 2;
    const vsize = BASE_VB + selected.length * IN_VB + outputsCount * OUT_VB;
    fee = Math.ceil(feerate * vsize);
    if (sum >= amountSats + fee) break;
  }
  if (sum < amountSats + fee) throw new Error('Insufficient funds');

  let change = sum - amountSats - fee;
  let outs = 1;
  if (change < DUST) {
    // Add to fee if change would be dust; single output
    fee += Math.max(0, change);
    change = 0;
    outs = 1;
  } else {
    outs = 2;
  }
  // Re-estimate fee with final outputs count
  const vsizeFinal = BASE_VB + selected.length * IN_VB + outs * OUT_VB;
  const feeFinal = Math.ceil(feerate * vsizeFinal);
  change = sum - amountSats - feeFinal;
  if (change < 0) throw new Error('Fee estimate exceeded funds');
  if (change > 0 && change < DUST) {
    // Collapse dust change into fee
    change = 0;
  }

  const inputs = selected.map(s => ({ txid: s.txid, vout: s.vout, value: s.value }));
  const outputs: SpendOutput[] = [{ address, value: amountSats }];
  if (change > 0) outputs.push({ address, value: change });
  const psbt = await buildPsbt(inputs, outputs, { network: netName });
  return psbt;
}

// Build a send PSBT to a destination address, returning change to the provided changeAddress
export async function buildSendPsbt(
  changeAddress: string,
  toAddress: string,
  amountSats = 1000,
  feerate = 1,
  network: NetworkName = 'mainnet'
): Promise<bitcoin.Psbt> {
  const inferred: NetworkName = detectNetworkFromAddress(changeAddress) || network;
  const netName: NetworkName = inferred;
  const utxos = await fetchUtxosByNetwork(changeAddress, netName);
  // Filter ALL asset-bearing UTXOs: inscriptions, runes, alkanes, rare sats
  const spendables: Array<{ txid: string; vout: number; value: number }> = [];
  const LIMIT = 30;
  for (const u of utxos.slice(0, LIMIT)) {
    let hasAssets = false;
    try {
      if (netName === 'mainnet') {
        // Use comprehensive asset detection (inscriptions, runes, alkanes, rare sats)
        const analysis = await checkUtxoForAssets(u.txid, u.vout, u.value);
        if (analysis && (
          analysis.hasInscriptions ||
          analysis.hasRunes ||
          analysis.hasAlkanes ||
          analysis.hasRareSats
        )) {
          hasAssets = true;
        }
      }
    } catch {}
    if (!hasAssets) spendables.push({ txid: u.txid, vout: u.vout, value: u.value });
  }
  if (!spendables.length) throw new Error('No spendable UTXOs');

  const DUST = P2TR_DUST;
  const IN_VB = P2TR_INPUT_VBYTES;
  const OUT_VB = P2TR_OUTPUT_VBYTES;
  const BASE_VB = TX_OVERHEAD_VBYTES;

  const selected: typeof spendables = [];
  let sum = 0; let fee = 0; let outputsCount = 2; // dest + potential change
  for (const u of spendables) {
    selected.push(u);
    sum += u.value;
    const vsize = BASE_VB + selected.length * IN_VB + outputsCount * OUT_VB;
    fee = Math.ceil(feerate * vsize);
    if (sum >= amountSats + fee) break;
  }
  if (sum < amountSats + fee) throw new Error('Insufficient funds');

  let change = sum - amountSats - fee;
  let outs = 2;
  if (change <= DUST) {
    // Collapse dust change into fee
    fee += Math.max(0, change);
    change = 0;
    outs = 1;
  }
  const vsizeFinal = BASE_VB + selected.length * IN_VB + outs * OUT_VB;
  const feeFinal = Math.ceil(feerate * vsizeFinal);
  change = sum - amountSats - feeFinal;
  if (change < 0) throw new Error('Fee estimate exceeded funds');
  if (change > 0 && change < DUST) change = 0;

  const inputs = selected.map(s => ({ txid: s.txid, vout: s.vout, value: s.value }));
  const outputs: SpendOutput[] = [{ address: toAddress, value: amountSats }];
  if (change > 0) outputs.push({ address: changeAddress, value: change });
  return await buildPsbt(inputs, outputs, { network: netName });
}
