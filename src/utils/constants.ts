/**
 * Shared Bitcoin constants — single source of truth.
 * Avoids magic numbers scattered across the codebase.
 */

/** P2TR (Taproot) dust threshold in satoshis */
export const P2TR_DUST = 330;

/** Legacy output dust threshold in satoshis */
export const LEGACY_DUST = 546;

/** Default inscription/asset postage in satoshis */
export const DEFAULT_POSTAGE = 546;

/** Estimated vBytes per P2TR key-path input */
export const P2TR_INPUT_VBYTES = 58;

/** Estimated vBytes per P2TR output */
export const P2TR_OUTPUT_VBYTES = 43;

/** Estimated transaction overhead in vBytes */
export const TX_OVERHEAD_VBYTES = 10;

/** UTXO values commonly associated with inscriptions/assets — used as a safety heuristic */
export const SUSPICIOUS_UTXO_VALUES = new Set([330, 546, 1000, 10000]);
