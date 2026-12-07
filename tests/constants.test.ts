/**
 * Tests for constants.ts — Bitcoin protocol constants
 *
 * Validates that constants are correct and internally consistent.
 */

import { P2TR_DUST, LEGACY_DUST, DEFAULT_POSTAGE, P2TR_INPUT_VBYTES, P2TR_OUTPUT_VBYTES, TX_OVERHEAD_VBYTES, SUSPICIOUS_UTXO_VALUES } from '../src/utils/constants';

describe('Bitcoin constants', () => {
  it('P2TR dust should be 330 sats', () => {
    expect(P2TR_DUST).toBe(330);
  });

  it('Legacy dust should be 546 sats', () => {
    expect(LEGACY_DUST).toBe(546);
  });

  it('Default postage should be 546 sats', () => {
    expect(DEFAULT_POSTAGE).toBe(546);
  });

  it('P2TR input vbytes should be ~58', () => {
    expect(P2TR_INPUT_VBYTES).toBe(58);
  });

  it('P2TR output vbytes should be ~43', () => {
    expect(P2TR_OUTPUT_VBYTES).toBe(43);
  });

  it('TX overhead vbytes should be ~10', () => {
    expect(TX_OVERHEAD_VBYTES).toBe(10);
  });

  it('SUSPICIOUS_UTXO_VALUES should include common asset values', () => {
    expect(SUSPICIOUS_UTXO_VALUES.has(330)).toBe(true);
    expect(SUSPICIOUS_UTXO_VALUES.has(546)).toBe(true);
    expect(SUSPICIOUS_UTXO_VALUES.has(1000)).toBe(true);
    expect(SUSPICIOUS_UTXO_VALUES.has(10000)).toBe(true);
  });

  it('SUSPICIOUS_UTXO_VALUES should not include normal BTC amounts', () => {
    expect(SUSPICIOUS_UTXO_VALUES.has(50000)).toBe(false);
    expect(SUSPICIOUS_UTXO_VALUES.has(100000)).toBe(false);
  });

  it('P2TR dust should be less than legacy dust', () => {
    expect(P2TR_DUST).toBeLessThan(LEGACY_DUST);
  });

  it('Fee estimation should be reasonable for a 1-in/1-out P2TR tx at 1 sat/vB', () => {
    const vsize = TX_OVERHEAD_VBYTES + 1 * P2TR_INPUT_VBYTES + 1 * P2TR_OUTPUT_VBYTES;
    const fee = Math.ceil(1 * vsize); // 1 sat/vB
    // Typical 1-in/1-out P2TR is ~111 vbytes → 111 sats at 1 sat/vB
    expect(vsize).toBe(111);
    expect(fee).toBe(111);
  });
});
