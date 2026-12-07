/**
 * memoryGuard.ts — In-memory protection utilities for sensitive data.
 *
 * JavaScript/TypeScript cannot truly prevent a determined attacker with heap
 * access, but we can raise the bar well above "plaintext string in React state":
 *
 *  1. XOR-mask secrets at rest so they never sit as readable strings in memory.
 *  2. Overwrite typed-array backing buffers on wipe (strings are immutable in
 *     JS, but our internal Uint8Arrays are not).
 *  3. Constant-time comparison to mitigate timing side-channels on hash checks.
 *  4. FinalizationRegistry auto-wipe if a SecureBox is GC'd without explicit wipe.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// ─── Low-level helpers ────────────────────────────────────────────────

/** Zero-fill a Uint8Array in place. */
export function wipeUint8Array(arr: Uint8Array): void {
  if (!arr || !arr.length) return;
  crypto.getRandomValues(arr as unknown as Uint8Array<ArrayBuffer>);   // overwrite with random first (anti-pattern detection)
  arr.fill(0);                   // then zero
}

/**
 * Best-effort wipe of a JS string's internal representation.
 *
 * Since JS strings are immutable, we cannot truly zero them.  However we can:
 *  • Assign the variable to a junk value (caller's responsibility)
 *  • Hint the engine by replacing refs
 *
 * This function returns a garbage string the caller should assign over their
 * secret variable.  For typed-array backed secrets use SecureBox instead.
 */
export function wipeString(length: number = 64): string {
  const junk = new Uint8Array(length);
  crypto.getRandomValues(junk);
  return String.fromCharCode(...Array.from(junk).map(b => 0x20 + (b % 95)));
}

/**
 * Constant-time equality check for two strings.
 * Both are encoded to bytes first so the comparison is byte-level.
 * Returns true iff they are equal.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const aBuf = encoder.encode(a);
  const bBuf = encoder.encode(b);
  if (aBuf.length !== bBuf.length) {
    // Still do a full scan to avoid leaking length via timing.
    let _dummy = 0;
    for (let i = 0; i < Math.max(aBuf.length, bBuf.length); i++) {
      _dummy |= (aBuf[i % aBuf.length] ?? 0) ^ (bBuf[i % bBuf.length] ?? 0);
    }
    return false;
  }
  let diff = 0;
  for (let i = 0; i < aBuf.length; i++) {
    diff |= aBuf[i] ^ bBuf[i];
  }
  return diff === 0;
}

// ─── SecureBox ────────────────────────────────────────────────────────

// Auto-wipe GC'd boxes (best-effort; not supported everywhere).
// FinalizationRegistry is ES2021+; declare locally to avoid bumping the TS target.
declare class FinalizationRegistry<T> {
  constructor(callback: (held: T) => void);
  register(target: object, held: T): void;
}

const _cleanupRegistry: FinalizationRegistry<{ data: Uint8Array; mask: Uint8Array }> | null =
  typeof FinalizationRegistry !== 'undefined'
    ? new FinalizationRegistry<{ data: Uint8Array; mask: Uint8Array }>(({ data, mask }) => { wipeUint8Array(data); wipeUint8Array(mask); })
    : null;

/**
 * SecureBox: holds a sensitive string XOR-masked in Uint8Array form.
 *
 * Usage:
 *   const box = SecureBox.from(mnemonic);
 *   // ... later ...
 *   const plain = box.expose();   // get the string back
 *   box.wipe();                    // zero internal buffers
 *
 * Internal storage: `data[i] = plain[i] ^ mask[i]`, where `mask` is random.
 * This means the cleartext never exists as a contiguous byte sequence inside
 * the box—only during `.expose()` calls, and the caller should use the result
 * immediately and avoid persisting it.
 */
export class SecureBox {
  private _data: Uint8Array;
  private _mask: Uint8Array;
  private _wiped = false;

  private constructor(plainBytes: Uint8Array) {
    this._mask = crypto.getRandomValues(new Uint8Array(plainBytes.length));
    this._data = new Uint8Array(plainBytes.length);
    for (let i = 0; i < plainBytes.length; i++) {
      this._data[i] = plainBytes[i] ^ this._mask[i];
    }
    // Wipe the caller's copy of plaintext bytes
    wipeUint8Array(plainBytes);

    // Register for auto-wipe on GC
    if (_cleanupRegistry) {
      _cleanupRegistry.register(this, { data: this._data, mask: this._mask });
    }
  }

  /** Create a SecureBox from a plaintext string. */
  static from(secret: string): SecureBox {
    const bytes = encoder.encode(secret);
    return new SecureBox(bytes);
  }

  /** Create a SecureBox from raw bytes (will wipe the input array). */
  static fromBytes(bytes: Uint8Array): SecureBox {
    return new SecureBox(bytes);
  }

  /** Recover the plaintext string.  Use immediately; avoid long-lived refs. */
  expose(): string {
    if (this._wiped) throw new Error('SecureBox: already wiped');
    const plain = new Uint8Array(this._data.length);
    for (let i = 0; i < this._data.length; i++) {
      plain[i] = this._data[i] ^ this._mask[i];
    }
    const str = decoder.decode(plain);
    wipeUint8Array(plain);
    return str;
  }

  /** Expose as raw bytes (caller takes ownership — must wipe when done). */
  exposeBytes(): Uint8Array {
    if (this._wiped) throw new Error('SecureBox: already wiped');
    const plain = new Uint8Array(this._data.length);
    for (let i = 0; i < this._data.length; i++) {
      plain[i] = this._data[i] ^ this._mask[i];
    }
    return plain;
  }

  /** Check if the box has been wiped. */
  get isWiped(): boolean { return this._wiped; }

  /** Byte-length of the contained secret. */
  get length(): number { return this._wiped ? 0 : this._data.length; }

  /** Irreversibly destroy the secret.  Safe to call multiple times. */
  wipe(): void {
    if (this._wiped) return;
    wipeUint8Array(this._data);
    wipeUint8Array(this._mask);
    this._wiped = true;
  }

  /**
   * Re-mask the internal data with a fresh random mask.
   * Useful if you suspect the current mask leaked (e.g., after a long time).
   */
  reMask(): void {
    if (this._wiped) return;
    const plain = new Uint8Array(this._data.length);
    for (let i = 0; i < this._data.length; i++) {
      plain[i] = this._data[i] ^ this._mask[i];
    }
    crypto.getRandomValues(this._mask as unknown as Uint8Array<ArrayBuffer>);
    for (let i = 0; i < this._data.length; i++) {
      this._data[i] = plain[i] ^ this._mask[i];
    }
    wipeUint8Array(plain);
  }
}
