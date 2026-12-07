/**
 * Asset Send Module
 * 
 * Handles sending Bitcoin assets (inscriptions, rare sats, bitmaps, runes, alkanes) with strict safety rules:
 * 1. Assets keep their exact postage (never spend asset UTXOs for fees)
 * 2. Network fees come ONLY from spendable UTXOs
 * 3. Each asset UTXO becomes an input and output at destination with same value
 */

import * as bitcoin from 'bitcoinjs-lib';
import { fetchUtxosByNetwork } from '../api';
import { buildPsbt } from './core';
import { AssetToSend, NetworkName, SpendInput, SpendOutput, detectNetworkFromAddress } from './types';
import { checkUtxoForAssets } from '../utxoFilter';
import { P2TR_DUST, P2TR_INPUT_VBYTES, P2TR_OUTPUT_VBYTES, TX_OVERHEAD_VBYTES } from '../constants';

interface WalletStateForFees {
  utxos: Record<string, { txid: string; vout: number; value: number; address: string; status: string; classification: string }>;
}

// Build PSBT to send assets with strict protection rules
export async function buildAssetSendPsbt(
  changeAddress: string,
  assets: AssetToSend[],
  feerate = 1,
  network: NetworkName = 'mainnet',
  walletState?: WalletStateForFees | null,
): Promise<bitcoin.Psbt> {
  if (!assets.length) throw new Error('No assets to send');
  
  const inferred: NetworkName = detectNetworkFromAddress(changeAddress) || network;
  const netName: NetworkName = inferred;
  
  // Create a set of asset outpoints to exclude from fee payment
  const assetOutpoints = new Set(assets.map(a => `${a.txid}:${a.vout}`));

  // Find spendable UTXOs for paying fees — prefer HD wallet state (full address coverage)
  const spendables: Array<{ txid: string; vout: number; value: number }> = [];

  if (walletState && Object.keys(walletState.utxos).length > 0) {
    // HD path: use all cardinal UTXOs across every address
    for (const u of Object.values(walletState.utxos)) {
      if (u.status !== 'unspent') continue;
      if (u.classification !== 'cardinal') continue;
      if (assetOutpoints.has(`${u.txid}:${u.vout}`)) continue;
      spendables.push({ txid: u.txid, vout: u.vout, value: u.value });
    }
    // Prefer larger UTXOs first to minimise input count
    spendables.sort((a, b) => b.value - a.value);
  } else {
    // Legacy fallback: fetch UTXOs for the single change address
    const allUtxos = await fetchUtxosByNetwork(changeAddress, netName);
    const LIMIT = 30;
    for (const u of allUtxos.slice(0, LIMIT)) {
      const outpoint = `${u.txid}:${u.vout}`;
      if (assetOutpoints.has(outpoint)) continue;
      let hasAssets = false;
      try {
        if (netName === 'mainnet') {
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
  }
  
  if (!spendables.length) {
    throw new Error('No spendable UTXOs available to pay network fees. Asset UTXOs cannot be used for fees.');
  }
  
  const DUST = P2TR_DUST;
  const IN_VB = P2TR_INPUT_VBYTES; // P2TR input
  const OUT_VB = P2TR_OUTPUT_VBYTES; // P2TR output
  const BASE_VB = TX_OVERHEAD_VBYTES;
  
  // Calculate outputs: one per asset + potential change
  const assetOutputCount = assets.length;
  
  // Estimate fee: asset inputs + fee-paying inputs + asset outputs + change output
  // Start with just asset inputs in the calculation
  const baseInputCount = assets.length;
  let outputsCount = assetOutputCount + 1; // assets + potential change
  
  // Iteratively select spendable UTXOs to cover the fee
  const selectedSpendables: typeof spendables = [];
  let spendableSum = 0;
  let fee = 0;
  
  for (const u of spendables) {
    selectedSpendables.push(u);
    spendableSum += u.value;
    
    const totalInputs = baseInputCount + selectedSpendables.length;
    const vsize = BASE_VB + totalInputs * IN_VB + outputsCount * OUT_VB;
    fee = Math.ceil(feerate * vsize);
    
    if (spendableSum >= fee) break;
  }
  
  if (spendableSum < fee) {
    throw new Error(`Insufficient spendable funds for fees. Need ${fee} sats, have ${spendableSum} sats available.`);
  }
  
  // Calculate change from spendable UTXOs
  let change = spendableSum - fee;
  let finalOutputCount = assetOutputCount;
  
  if (change >= DUST) {
    finalOutputCount += 1; // add change output
  } else {
    // Dust change gets added to fee
    fee += change;
    change = 0;
  }
  
  // Re-calculate final fee with actual output count
  const totalInputs = assets.length + selectedSpendables.length;
  const vsizeFinal = BASE_VB + totalInputs * IN_VB + finalOutputCount * OUT_VB;
  const feeFinal = Math.ceil(feerate * vsizeFinal);
  change = spendableSum - feeFinal;
  
  if (change < 0) {
    throw new Error('Fee calculation error: insufficient funds after final adjustment');
  }
  
  if (change > 0 && change < DUST) {
    // Collapse dust into fee
    change = 0;
  }
  
  // Build inputs: assets first, then spendables
  const inputs: SpendInput[] = [
    ...assets.map(a => ({ txid: a.txid, vout: a.vout, value: a.value })),
    ...selectedSpendables.map(s => ({ txid: s.txid, vout: s.vout, value: s.value }))
  ];
  
  // Build outputs: assets to destinations with SAME postage, then change
  const outputs: SpendOutput[] = [
    ...assets.map(a => ({ address: a.destination, value: a.value })) // Critical: same postage!
  ];
  
  if (change > 0) {
    outputs.push({ address: changeAddress, value: change });
  }
  
  return await buildPsbt(inputs, outputs, { network: netName });
}

// Validate assets before sending
export function validateAssetsForSend(assets: AssetToSend[]): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  if (!assets.length) {
    errors.push('No assets selected');
  }
  
  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    
    if (!asset.txid || asset.txid.length !== 64) {
      errors.push(`Asset #${i + 1}: Invalid txid`);
    }
    
    if (typeof asset.vout !== 'number' || asset.vout < 0) {
      errors.push(`Asset #${i + 1}: Invalid vout`);
    }
    
    if (typeof asset.value !== 'number' || asset.value < 330) {
      errors.push(`Asset #${i + 1}: Postage must be at least 330 sats`);
    }
    
    if (!asset.destination || asset.destination.length < 20) {
      errors.push(`Asset #${i + 1}: Invalid destination address`);
    }
    
    if (!asset.assetType || !['inscription', 'rare-sat', 'bitmap', 'rune', 'alkane'].includes(asset.assetType)) {
      errors.push(`Asset #${i + 1}: Invalid asset type`);
    }
  }
  
  return { valid: errors.length === 0, errors };
}
