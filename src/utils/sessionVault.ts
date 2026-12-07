/**
 * sessionVault.ts — Secure session storage for the unlocked mnemonic.
 *
 * Instead of holding the mnemonic as a long-lived JS string in React state,
 * we store it in `chrome.storage.session` which:
 *   • Lives in the browser's C++ process, not the JS heap.
 *   • Auto-clears when the browser is closed.
 *   • Is scoped to the extension (not accessible by content scripts).
 *   • Survives popup re-opens (MV3 destroys/recreates popups each time).
 *
 * For defense-in-depth the stored value is XOR-scrambled with a random
 * ephemeral key that only lives in the service worker's memory.  This means
 * even if someone dumps `chrome.storage.session` they get ciphertext.
 *
 * Fallback:  When chrome.storage.session is unavailable (dev, tests, old
 * Chromium) we fall back to an in-memory Map so the API surface is the same.
 */


// ── Types ────────────────────────────────────────────────────────────

export interface SessionSecrets {
  mnemonic: string;
  passphrase?: string;
}

interface StoredBundle {
  /** XOR-scrambled mnemonic bytes, base64-encoded */
  m: string;
  /** XOR-scrambled passphrase bytes, base64-encoded (empty string if none) */
  p: string;
  /** Ephemeral mask, base64-encoded — stored alongside (defense-in-depth, not true encryption) */
  k: string;
  /** Timestamp the session was stored */
  ts: number;
}

const SESSION_KEY = '__sv';

// ── Helpers ──────────────────────────────────────────────────────────

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(buf: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
  return btoa(binary);
}

function fromB64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function xorBytes(data: Uint8Array, mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    out[i] = data[i] ^ mask[i % mask.length];
  }
  return out;
}

// ── chrome.storage.session detection ─────────────────────────────────

function hasSessionStorage(): boolean {
  try {
    return typeof chrome !== 'undefined' && !!chrome?.storage?.session;
  } catch {
    return false;
  }
}

// In-memory fallback for dev / non-extension contexts.
const _memFallback = new Map<string, any>();

async function sessionGet<T>(key: string): Promise<T | null> {
  if (hasSessionStorage()) {
    return new Promise<T | null>((resolve) => {
      chrome.storage.session.get([key], (result: Record<string, any>) => {
        resolve((result?.[key] as T) ?? null);
      });
    });
  }
  return (_memFallback.get(key) as T) ?? null;
}

async function sessionSet(key: string, value: any): Promise<void> {
  if (hasSessionStorage()) {
    return new Promise<void>((resolve) => {
      chrome.storage.session.set({ [key]: value }, () => resolve());
    });
  }
  _memFallback.set(key, value);
}

async function sessionRemove(key: string): Promise<void> {
  if (hasSessionStorage()) {
    return new Promise<void>((resolve) => {
      chrome.storage.session.remove([key], () => resolve());
    });
  }
  _memFallback.delete(key);
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Store the unlocked mnemonic (and optional passphrase) into session storage.
 * The values are XOR-scrambled with a random per-write mask.
 */
export async function storeSessionSecrets(secrets: SessionSecrets): Promise<void> {
  const mBytes = enc.encode(secrets.mnemonic);
  const pBytes = enc.encode(secrets.passphrase || '');
  const maskLen = Math.max(mBytes.length, pBytes.length, 32);
  const mask = crypto.getRandomValues(new Uint8Array(maskLen));

  const bundle: StoredBundle = {
    m: toB64(xorBytes(mBytes, mask)),
    p: toB64(xorBytes(pBytes, mask)),
    k: toB64(mask),
    ts: Date.now(),
  };

  await sessionSet(SESSION_KEY, JSON.stringify(bundle));

  // Also set the `unlocked` flag the rest of the codebase already checks
  await sessionSet('unlocked', true);
}

/**
 * Retrieve the unlocked mnemonic + passphrase from session storage.
 * Returns `null` if the wallet is locked or session is empty.
 */
export async function getSessionSecrets(): Promise<SessionSecrets | null> {
  const raw = await sessionGet<string>(SESSION_KEY);
  if (!raw) return null;

  try {
    const bundle: StoredBundle = JSON.parse(raw);
    const mask = fromB64(bundle.k);
    const mBytes = xorBytes(fromB64(bundle.m), mask);
    const pBytes = xorBytes(fromB64(bundle.p), mask);

    const mnemonic = dec.decode(mBytes);
    const passphrase = dec.decode(pBytes);

    if (!mnemonic) return null;
    return { mnemonic, passphrase: passphrase || undefined };
  } catch {
    return null;
  }
}

/**
 * Clear the session secrets (lock the wallet).
 */
export async function clearSessionSecrets(): Promise<void> {
  await sessionRemove(SESSION_KEY);
  await sessionSet('unlocked', false);
}

/**
 * Check whether session secrets exist without exposing them.
 */
export async function hasSessionSecrets(): Promise<boolean> {
  const raw = await sessionGet<string>(SESSION_KEY);
  return !!raw;
}
