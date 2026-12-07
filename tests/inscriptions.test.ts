/**
 * Tests for inscriptions.ts — Inscription ID building and bitmap parsing
 *
 * Tests:
 *  • buildInscriptionId format
 *  • parseBitmapOrParcelContent — bitmap, parcel, and none patterns
 */

import { buildInscriptionId, parseBitmapOrParcelContent } from '../src/utils/inscriptions';

describe('inscriptions — ID building', () => {
  describe('buildInscriptionId', () => {
    it('should build an inscription ID with default index 0', () => {
      const txid = 'a'.repeat(64);
      const id = buildInscriptionId(txid);
      expect(id).toBe(`${'a'.repeat(64)}i0`);
    });

    it('should use vout as index when inscriptionIndex not provided', () => {
      const txid = 'b'.repeat(64);
      const id = buildInscriptionId(txid, 3);
      expect(id).toBe(`${'b'.repeat(64)}i3`);
    });

    it('should prefer inscriptionIndex over vout', () => {
      const txid = 'c'.repeat(64);
      const id = buildInscriptionId(txid, 1, 5);
      expect(id).toBe(`${'c'.repeat(64)}i5`);
    });

    it('should handle index 0 explicitly', () => {
      const txid = 'd'.repeat(64);
      const id = buildInscriptionId(txid, 0, 0);
      expect(id).toBe(`${'d'.repeat(64)}i0`);
    });
  });
});

describe('inscriptions — parseBitmapOrParcelContent', () => {
  describe('bitmap format', () => {
    it('should parse a simple bitmap number', () => {
      const result = parseBitmapOrParcelContent('100.bitmap');
      expect(result.kind).toBe('bitmap');
      if (result.kind === 'bitmap') {
        expect(result.bitmapNumber).toBe(100);
      }
    });

    it('should parse block 0', () => {
      const result = parseBitmapOrParcelContent('0.bitmap');
      expect(result.kind).toBe('bitmap');
      if (result.kind === 'bitmap') {
        expect(result.bitmapNumber).toBe(0);
      }
    });

    it('should parse large block numbers', () => {
      const result = parseBitmapOrParcelContent('840000.bitmap');
      expect(result.kind).toBe('bitmap');
      if (result.kind === 'bitmap') {
        expect(result.bitmapNumber).toBe(840000);
      }
    });

    it('should be case-insensitive', () => {
      const result = parseBitmapOrParcelContent('100.BITMAP');
      expect(result.kind).toBe('bitmap');
    });

    it('should trim whitespace', () => {
      const result = parseBitmapOrParcelContent('  100.bitmap  ');
      expect(result.kind).toBe('bitmap');
    });
  });

  describe('parcel format', () => {
    it('should parse a parcel with block number', () => {
      const result = parseBitmapOrParcelContent('5.100.bitmap');
      expect(result.kind).toBe('parcel');
      if (result.kind === 'parcel') {
        expect(result.parcelNumber).toBe(5);
        expect(result.bitmapNumber).toBe(100);
      }
    });

    it('should parse parcel 0', () => {
      const result = parseBitmapOrParcelContent('0.840000.bitmap');
      expect(result.kind).toBe('parcel');
      if (result.kind === 'parcel') {
        expect(result.parcelNumber).toBe(0);
        expect(result.bitmapNumber).toBe(840000);
      }
    });
  });

  describe('non-bitmap content', () => {
    it('should return none for empty string', () => {
      expect(parseBitmapOrParcelContent('').kind).toBe('none');
    });

    it('should return none for arbitrary text', () => {
      expect(parseBitmapOrParcelContent('hello world').kind).toBe('none');
    });

    it('should return none for JSON', () => {
      expect(parseBitmapOrParcelContent('{"p":"brc-20"}').kind).toBe('none');
    });

    it('should return none for invalid bitmap format', () => {
      expect(parseBitmapOrParcelContent('abc.bitmap').kind).toBe('none');
    });

    it('should return none for partial matches', () => {
      expect(parseBitmapOrParcelContent('100.bit').kind).toBe('none');
      expect(parseBitmapOrParcelContent('100.bitmaps').kind).toBe('none');
    });
  });
});
