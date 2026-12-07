/**
 * wallet/coinControl.ts — UTXO selection with Ordinal safety
 *
 * Implements safe coin selection that NEVER accidentally spends
 * inscription-bearing or rune-bearing UTXOs unless explicitly selected.
 *
 * Classification:
 * - cardinal:    pure BTC, safe to spend
 * - inscription: contains inscriptions — DO NOT SPEND unless explicitly selected
 * - rune:        contains rune balances — DO NOT SPEND unless explicitly selected
 * - rare-sat:    contains rare sats — DO NOT SPEND unless explicitly selected
 * - mixed:       multiple asset types — extra dangerous
 * - unknown:     not yet inspected — treat as potentially unsafe
 *
 * Spending policy:
 * - Default: only spend cardinals
 * - Advanced: allow manual UTXO selection with warnings
 * - Asset sends: asset UTXOs are pass-through at exact postage; fees from cardinals only
 */

import type { UtxoRecord, WalletState, CoinSelectionResult } from './types';
import { P2TR_DUST, P2TR_INPUT_VBYTES, P2TR_OUTPUT_VBYTES, TX_OVERHEAD_VBYTES } from '../utils/constants';

// ---------------------------------------------------------------------------
// UTXO safety classification
// ---------------------------------------------------------------------------

export type SpendSafety = 'safe' | 'warning' | 'dangerous';

export function getSpendSafety(utxo: UtxoRecord): SpendSafety {
  switch (utxo.classification) {
    case 'cardinal':
      return 'safe';
    case 'unknown':
      // Unknown UTXOs get a warning — they might contain assets we haven't inspected
      return 'warning';
    case 'inscription':
    case 'rune':
    case 'rare-sat':
    case 'mixed':
      return 'dangerous';
    default:
      return 'warning';
  }
}

export function getSpendWarning(utxo: UtxoRecord): string | null {
  switch (utxo.classification) {
    case 'cardinal':
      return null;
    case 'unknown':
      return 'This UTXO has not been fully inspected for assets. It may contain inscriptions or runes.';
    case 'inscription':
      return '⚠️ DANGER: This UTXO contains an inscription. Spending it will transfer or destroy the inscription!';
    case 'rune':
      return '⚠️ DANGER: This UTXO contains rune balance. Spending it will transfer or destroy the runes!';
    case 'rare-sat':
      return '⚠️ WARNING: This UTXO contains rare sats. Spending it may lose rare satoshis.';
    case 'mixed':
      return '⚠️ DANGER: This UTXO contains multiple asset types. Spending it is extremely risky!';
    default:
      return 'Unknown UTXO classification — proceed with caution.';
  }
}

// ---------------------------------------------------------------------------
// Safe coin selection (default: cardinals only)
// ---------------------------------------------------------------------------

export interface CoinSelectionOptions {
  /** Target amount in satoshis */
  targetAmount: number;
  /** Fee rate in sat/vbyte */
  feeRate: number;
  /** Whether to include an additional output for change */
  hasDestinationOutput?: boolean;
  /** Number of extra outputs (e.g., OP_RETURN) */
  extraOutputCount?: number;
  /** Allow spending unknown-classified UTXOs? (default: false) */
  allowUnknown?: boolean;
  /** Manually selected UTXO outpoints (overrides automatic selection) */
  manualSelection?: string[];
}

/**
 * Select UTXOs to cover a target amount + fees.
 *
 * Default safety: only selects cardinal UTXOs.
 * If manualSelection is provided, uses those exact UTXOs (user's responsibility).
 *
 * Algorithm: greedy (largest first) to minimize input count and fees.
 */
export function selectCoins(
  state: WalletState,
  options: CoinSelectionOptions
): CoinSelectionResult {
  const {
    targetAmount,
    feeRate,
    hasDestinationOutput = true,
    extraOutputCount = 0,
    allowUnknown = false,
    manualSelection,
  } = options;

  let candidates: UtxoRecord[];

  if (manualSelection && manualSelection.length > 0) {
    // Manual selection mode — user explicitly chose these UTXOs
    candidates = manualSelection
      .map((op) => state.utxos[op])
      .filter((u): u is UtxoRecord => !!u);
  } else {
    // Automatic safe selection — only cardinals (and optionally unknown)
    candidates = Object.values(state.utxos).filter((u) => {
      if (u.status !== 'unspent') return false;
      if (u.classification === 'cardinal') return true;
      if (allowUnknown && u.classification === 'unknown') return true;
      return false;
    });
    // Sort by value descending (greedy: prefer fewer large inputs)
    candidates.sort((a, b) => b.value - a.value);
  }

  const selected: UtxoRecord[] = [];
  let totalInput = 0;

  // Base output count: destination + change
  const baseOutputs = (hasDestinationOutput ? 1 : 0) + extraOutputCount;

  for (const utxo of candidates) {
    selected.push(utxo);
    totalInput += utxo.value;

    // Calculate fee with current selection
    const outputCount = baseOutputs + 1; // +1 for change
    const vsize = TX_OVERHEAD_VBYTES + selected.length * P2TR_INPUT_VBYTES + outputCount * P2TR_OUTPUT_VBYTES;
    const fee = Math.ceil(feeRate * vsize);
    const needed = targetAmount + fee;

    if (totalInput >= needed) {
      // We have enough
      const change = totalInput - targetAmount - fee;

      if (change > 0 && change < P2TR_DUST) {
        // Change is dust — donate to fees instead
        return {
          inputs: selected,
          totalInput,
          fee: fee + change,
          change: 0,
        };
      }

      // Recalculate with correct output count
      const finalOutputCount = change > 0 ? baseOutputs + 1 : baseOutputs;
      const finalVsize = TX_OVERHEAD_VBYTES + selected.length * P2TR_INPUT_VBYTES + finalOutputCount * P2TR_OUTPUT_VBYTES;
      const finalFee = Math.ceil(feeRate * finalVsize);
      const finalChange = totalInput - targetAmount - finalFee;

      if (finalChange < 0) {
        // Rounding changed the calculus; try adding another input
        continue;
      }

      if (finalChange > 0 && finalChange < P2TR_DUST) {
        return {
          inputs: selected,
          totalInput,
          fee: finalFee + finalChange,
          change: 0,
        };
      }

      return {
        inputs: selected,
        totalInput,
        fee: finalFee,
        change: Math.max(0, finalChange),
      };
    }
  }

  // Insufficient funds
  const vsize = TX_OVERHEAD_VBYTES + selected.length * P2TR_INPUT_VBYTES + (baseOutputs + 1) * P2TR_OUTPUT_VBYTES;
  const fee = Math.ceil(feeRate * vsize);
  throw new Error(
    `Insufficient spendable funds. Need ${targetAmount + fee} sats (${targetAmount} + ${fee} fee), ` +
    `have ${totalInput} sats across ${candidates.length} spendable UTXOs.`
  );
}

// ---------------------------------------------------------------------------
// Asset send coin selection (fee-only selection; asset UTXOs are inputs too)
// ---------------------------------------------------------------------------

/**
 * Select cardinal UTXOs to cover network fees for an asset send.
 * Asset UTXOs are NOT selected by this function — they are passed through
 * at exact postage by the caller.
 *
 * @param state Wallet state
 * @param assetInputCount Number of asset UTXO inputs
 * @param assetOutputCount Number of asset outputs (usually = assetInputCount)
 * @param feeRate sat/vbyte
 */
export function selectCoinsForFees(
  state: WalletState,
  assetInputCount: number,
  assetOutputCount: number,
  feeRate: number,
  excludeOutpoints?: Set<string>
): CoinSelectionResult {
  const candidates = Object.values(state.utxos)
    .filter((u) => {
      if (u.status !== 'unspent') return false;
      if (u.classification !== 'cardinal') return false;
      if (excludeOutpoints?.has(u.outpoint)) return false;
      return true;
    })
    .sort((a, b) => b.value - a.value);

  const selected: UtxoRecord[] = [];
  let totalInput = 0;

  for (const utxo of candidates) {
    selected.push(utxo);
    totalInput += utxo.value;

    // Total inputs = asset inputs + selected cardinal inputs
    const totalInputCount = assetInputCount + selected.length;
    // Total outputs = asset outputs + possible change
    const totalOutputCount = assetOutputCount + 1; // +1 for change
    const vsize = TX_OVERHEAD_VBYTES + totalInputCount * P2TR_INPUT_VBYTES + totalOutputCount * P2TR_OUTPUT_VBYTES;
    const fee = Math.ceil(feeRate * vsize);

    if (totalInput >= fee) {
      const change = totalInput - fee;
      if (change > 0 && change < P2TR_DUST) {
        return { inputs: selected, totalInput, fee: fee + change, change: 0 };
      }

      const finalOutputCount = change > 0 ? assetOutputCount + 1 : assetOutputCount;
      const finalVsize = TX_OVERHEAD_VBYTES + totalInputCount * P2TR_INPUT_VBYTES + finalOutputCount * P2TR_OUTPUT_VBYTES;
      const finalFee = Math.ceil(feeRate * finalVsize);
      const finalChange = totalInput - finalFee;

      if (finalChange > 0 && finalChange < P2TR_DUST) {
        return { inputs: selected, totalInput, fee: finalFee + finalChange, change: 0 };
      }

      return { inputs: selected, totalInput, fee: finalFee, change: Math.max(0, finalChange) };
    }
  }

  const vsize = TX_OVERHEAD_VBYTES + (assetInputCount + selected.length) * P2TR_INPUT_VBYTES + (assetOutputCount + 1) * P2TR_OUTPUT_VBYTES;
  const fee = Math.ceil(feeRate * vsize);
  throw new Error(
    `Insufficient cardinal UTXOs to cover fees. Need ${fee} sats, have ${totalInput} sats.`
  );
}

// ---------------------------------------------------------------------------
// Validation: check if a set of UTXOs is safe to spend
// ---------------------------------------------------------------------------

export interface SpendValidation {
  safe: boolean;
  warnings: string[];
  dangerousUtxos: Array<{ outpoint: string; classification: string; warning: string }>;
}

/**
 * Validate that a set of UTXOs is safe to spend.
 * Returns detailed warnings for any dangerous UTXOs.
 */
export function validateSpend(state: WalletState, outpoints: string[]): SpendValidation {
  const warnings: string[] = [];
  const dangerousUtxos: SpendValidation['dangerousUtxos'] = [];

  for (const outpoint of outpoints) {
    const utxo = state.utxos[outpoint];
    if (!utxo) {
      warnings.push(`UTXO ${outpoint} not found in wallet state`);
      continue;
    }

    const safety = getSpendSafety(utxo);
    const warning = getSpendWarning(utxo);

    if (safety === 'dangerous') {
      dangerousUtxos.push({
        outpoint,
        classification: utxo.classification,
        warning: warning || 'Dangerous UTXO',
      });
    } else if (safety === 'warning' && warning) {
      warnings.push(warning);
    }
  }

  return {
    safe: dangerousUtxos.length === 0 && warnings.length === 0,
    warnings,
    dangerousUtxos,
  };
}
