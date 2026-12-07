/**
 * Tests for memoryGuard.ts — Secure memory utilities
 *
 * Tests:
 *  • wipeUint8Array zeroes buffers
 *  • wipeString returns junk of correct length
 *  • constantTimeEqual correctness (equal, unequal, different lengths)
 *  • SecureBox: from/expose/wipe/reMask lifecycle
 *  • SecureBox: fromBytes
 *  • SecureBox: throws after wipe
 */

import { wipeUint8Array, wipeString, constantTimeEqual, SecureBox } from '../src/utils/memoryGuard';

describe('memoryGuard', () => {
  describe('wipeUint8Array', () => {
    it('should zero-fill an array', () => {
      const arr = new Uint8Array([1, 2, 3, 4, 5]);
      wipeUint8Array(arr);
      expect(arr.every(b => b === 0)).toBe(true);
    });

    it('should handle empty array without error', () => {
      const arr = new Uint8Array(0);
      expect(() => wipeUint8Array(arr)).not.toThrow();
    });

    it('should handle null/undefined gracefully', () => {
      expect(() => wipeUint8Array(null as any)).not.toThrow();
      expect(() => wipeUint8Array(undefined as any)).not.toThrow();
    });
  });

  describe('wipeString', () => {
    it('should return a string of the specified length', () => {
      const result = wipeString(32);
      expect(result.length).toBe(32);
    });

    it('should return default length (64) when no argument', () => {
      const result = wipeString();
      expect(result.length).toBe(64);
    });

    it('should return printable ASCII characters', () => {
      const result = wipeString(100);
      for (const ch of result) {
        const code = ch.charCodeAt(0);
        expect(code).toBeGreaterThanOrEqual(0x20);
        expect(code).toBeLessThan(0x7f);
      }
    });
  });

  describe('constantTimeEqual', () => {
    it('should return true for identical strings', () => {
      expect(constantTimeEqual('hello', 'hello')).toBe(true);
    });

    it('should return false for different strings of same length', () => {
      expect(constantTimeEqual('hello', 'hellp')).toBe(false);
    });

    it('should return false for strings of different lengths', () => {
      expect(constantTimeEqual('short', 'longer string')).toBe(false);
    });

    it('should return true for empty strings', () => {
      expect(constantTimeEqual('', '')).toBe(true);
    });

    it('should return false for empty vs non-empty', () => {
      expect(constantTimeEqual('', 'a')).toBe(false);
    });

    it('should handle Unicode strings', () => {
      expect(constantTimeEqual('🔐🔑', '🔐🔑')).toBe(true);
      expect(constantTimeEqual('🔐🔑', '🔐🔒')).toBe(false);
    });

    it('should handle hex hash strings (typical passcode comparison)', () => {
      const hash1 = 'a'.repeat(64);
      const hash2 = 'a'.repeat(63) + 'b';
      expect(constantTimeEqual(hash1, hash1)).toBe(true);
      expect(constantTimeEqual(hash1, hash2)).toBe(false);
    });
  });

  describe('SecureBox', () => {
    const SECRET = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

    it('should store and expose a secret correctly', () => {
      const box = SecureBox.from(SECRET);
      expect(box.expose()).toBe(SECRET);
      box.wipe();
    });

    it('should report correct length', () => {
      const box = SecureBox.from(SECRET);
      expect(box.length).toBe(new TextEncoder().encode(SECRET).length);
      box.wipe();
    });

    it('should throw after wipe when exposing', () => {
      const box = SecureBox.from(SECRET);
      box.wipe();
      expect(() => box.expose()).toThrow('already wiped');
    });

    it('should throw after wipe when exposing bytes', () => {
      const box = SecureBox.from(SECRET);
      box.wipe();
      expect(() => box.exposeBytes()).toThrow('already wiped');
    });

    it('should report isWiped correctly', () => {
      const box = SecureBox.from(SECRET);
      expect(box.isWiped).toBe(false);
      box.wipe();
      expect(box.isWiped).toBe(true);
    });

    it('should report length 0 after wipe', () => {
      const box = SecureBox.from(SECRET);
      box.wipe();
      expect(box.length).toBe(0);
    });

    it('should be safe to wipe multiple times', () => {
      const box = SecureBox.from(SECRET);
      box.wipe();
      expect(() => box.wipe()).not.toThrow();
    });

    it('should survive reMask and still expose correctly', () => {
      const box = SecureBox.from(SECRET);
      box.reMask();
      expect(box.expose()).toBe(SECRET);
      box.reMask();
      box.reMask();
      expect(box.expose()).toBe(SECRET);
      box.wipe();
    });

    it('should create from bytes and expose correctly', () => {
      const bytes = new TextEncoder().encode(SECRET);
      const box = SecureBox.fromBytes(bytes);
      expect(box.expose()).toBe(SECRET);
      // Input bytes should be wiped
      expect(bytes.every(b => b === 0)).toBe(true);
      box.wipe();
    });

    it('should return correct raw bytes via exposeBytes', () => {
      const original = new TextEncoder().encode(SECRET);
      const box = SecureBox.from(SECRET);
      const exposed = box.exposeBytes();
      expect(Buffer.from(exposed)).toEqual(Buffer.from(original));
      box.wipe();
    });

    it('should handle empty string', () => {
      const box = SecureBox.from('');
      expect(box.expose()).toBe('');
      expect(box.length).toBe(0);
      box.wipe();
    });

    it('should handle Unicode secrets', () => {
      const unicode = '日本語のシークレット 🔐';
      const box = SecureBox.from(unicode);
      expect(box.expose()).toBe(unicode);
      box.wipe();
    });
  });
});
