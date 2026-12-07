/**
 * Shared ECC initialization — single source of truth.
 * bitcoinjs-lib requires initEccLib() to be called once before any Taproot operations.
 * Import this module wherever bitcoin operations are needed; the init is idempotent.
 */
import * as bitcoin from 'bitcoinjs-lib';
import * as ecc from '@bitcoinerlab/secp256k1';

bitcoin.initEccLib(ecc as any);

export { ecc };
