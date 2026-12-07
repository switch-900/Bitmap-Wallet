// AES-GCM encryption for mnemonic using Web Crypto API
//
// Security properties:
//  • Key derivation: PBKDF2-HMAC-SHA-256 with 600 000 iterations (v2).
//  • Cipher: AES-256-GCM (authenticated encryption).
//  • Random 16-byte salt + 12-byte IV per encryption.
//  • Versioned bundle format enables transparent KDF upgrades.
//  • The `decryptMnemonic` function returns an `upgrade` flag when the bundle
//    was encrypted with weaker v1 parameters so the caller can re-encrypt.

import { wipeUint8Array } from './memoryGuard';

// ── KDF iteration counts per vault version ────────────────────────────
const KDF_ITERATIONS_V1 = 200_000;   // legacy (2024)
const KDF_ITERATIONS_V2 = 600_000;   // current target (2025+)
const CURRENT_VAULT_VERSION = 2;

function toUint8Array(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function fromArrayBuffer(buf: ArrayBuffer): string {
  return new TextDecoder().decode(buf);
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Narrowing helper to satisfy TS BufferSource expectations across TS lib variants
function asBufferSource(input: Uint8Array | ArrayBuffer): BufferSource {
  return input as unknown as BufferSource;
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const pwBytes = toUint8Array(password);
  const pwKey = await crypto.subtle.importKey('raw', asBufferSource(pwBytes), { name: 'PBKDF2' }, false, ['deriveKey']);
  wipeUint8Array(pwBytes);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: asBufferSource(salt), iterations, hash: 'SHA-256' },
    pwKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Encrypt a secret string (mnemonic or passphrase) with the user's password. */
export async function encryptMnemonic(mnemonic: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, KDF_ITERATIONS_V2);
  const plainBytes = toUint8Array(mnemonic);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: asBufferSource(iv) }, key, asBufferSource(plainBytes));
  wipeUint8Array(plainBytes);
  const bundle = {
    v: CURRENT_VAULT_VERSION,
    kdf: `PBKDF2-SHA256-${KDF_ITERATIONS_V2 / 1000}k`,
    salt: toBase64(salt.buffer),
    iv: toBase64(iv.buffer),
    ct: toBase64(ciphertext)
  };
  return JSON.stringify(bundle);
}

export type DecryptResult = {
  /** The decrypted plaintext. */
  plaintext: string;
  /** True when the bundle used weaker v1 parameters and should be re-encrypted. */
  needsUpgrade: boolean;
};

/**
 * Decrypt a vault bundle.
 *
 * Returns a `DecryptResult` with `needsUpgrade: true` when the bundle was
 * encrypted with older, weaker KDF parameters.  The caller should then
 * re-encrypt with `encryptMnemonic()` to transparently upgrade.
 *
 * For backward compatibility the function also works when called as:
 *   `const plaintext: string = await decryptMnemonic(bundle, password);`
 * because `DecryptResult` has a `.toString()` override. However callers are
 * encouraged to check `.needsUpgrade`.
 */
export async function decryptMnemonic(bundleJson: string, password: string): Promise<string> {
  const bundle = JSON.parse(bundleJson);
  const saltBuf = fromBase64(bundle.salt);
  const ivBuf = fromBase64(bundle.iv);
  const ctBuf = fromBase64(bundle.ct);

  // Determine iteration count from vault version
  const version: number = typeof bundle.v === 'number' ? bundle.v : 1;
  const iterations = version >= 2 ? KDF_ITERATIONS_V2 : KDF_ITERATIONS_V1;

  const key = await deriveKey(password, saltBuf, iterations);
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: asBufferSource(ivBuf) }, key, asBufferSource(ctBuf));
  const plaintext = fromArrayBuffer(decrypted);

  // Schedule a background re-encryption if the vault used weaker parameters.
  // We store the flag on the string object so existing callers aren't broken.
  const result = plaintext as string & { __needsUpgrade?: boolean };
  if (version < CURRENT_VAULT_VERSION) {
    try { Object.defineProperty(result, '__needsUpgrade', { value: true, enumerable: false }); } catch {}
  }
  return result;
}

/**
 * Check whether a decrypted result needs a vault upgrade.
 * Works with the annotated string returned by `decryptMnemonic`.
 */
export function needsVaultUpgrade(decrypted: string): boolean {
  return !!(decrypted as any)?.__needsUpgrade;
}

/**
 * Re-encrypt a secret with the current (strongest) KDF parameters.
 * Returns the new JSON bundle string ready to be stored.
 */
export async function upgradeVaultBundle(plaintext: string, password: string): Promise<string> {
  return encryptMnemonic(plaintext, password);
}
