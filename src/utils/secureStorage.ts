// AES-GCM encryption for mnemonic using Web Crypto API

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

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const pwKey = await crypto.subtle.importKey('raw', asBufferSource(toUint8Array(password)), { name: 'PBKDF2' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: asBufferSource(salt), iterations: 200000, hash: 'SHA-256' },
    pwKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptMnemonic(mnemonic: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: asBufferSource(iv) }, key, asBufferSource(toUint8Array(mnemonic)));
  const bundle = {
    v: 1,
    kdf: 'PBKDF2-SHA256-200k',
    salt: toBase64(salt.buffer),
    iv: toBase64(iv.buffer),
    ct: toBase64(ciphertext)
  };
  return JSON.stringify(bundle);
}

export async function decryptMnemonic(bundleJson: string, password: string): Promise<string> {
  const bundle = JSON.parse(bundleJson);
  const saltBuf = fromBase64(bundle.salt);
  const ivBuf = fromBase64(bundle.iv);
  const ctBuf = fromBase64(bundle.ct);
  const key = await deriveKey(password, saltBuf);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: asBufferSource(ivBuf) }, key, asBufferSource(ctBuf));
  return fromArrayBuffer(plaintext);
}
