import { storage } from './storage';

// Keys for storage
const SETTINGS_KEY = 'vault:settings';
const VAULTED_KEY = 'vault:assets';
const PASS_HASH_KEY = 'vault:passHash';

export type VaultSettings = {
  enabled: boolean;
  require2FA: boolean;
};

const DEFAULT_SETTINGS: VaultSettings = { enabled: false, require2FA: true };

export async function getVaultSettings(): Promise<VaultSettings> {
  const s = (await storage.get<VaultSettings>(SETTINGS_KEY)) || DEFAULT_SETTINGS;
  return { enabled: !!s.enabled, require2FA: s.require2FA !== false };
}

export async function setVaultSettings(next: VaultSettings): Promise<void> {
  await storage.set(SETTINGS_KEY, { enabled: !!next.enabled, require2FA: !!next.require2FA });
}

export async function getVaultedAssets(): Promise<string[]> {
  const list = (await storage.get<string[]>(VAULTED_KEY)) || [];
  return Array.isArray(list) ? Array.from(new Set(list)) : [];
}

export async function isAssetVaulted(assetKey: string): Promise<boolean> {
  const list = await getVaultedAssets();
  return list.includes(assetKey);
}

export async function setAssetVaulted(assetKey: string, vaulted: boolean): Promise<void> {
  const list = await getVaultedAssets();
  const set = new Set(list);
  if (vaulted) set.add(assetKey); else set.delete(assetKey);
  await storage.set(VAULTED_KEY, Array.from(set));
}

// --- Passcode (simple 6+ char code, stored as SHA-256 hash) ---
async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder();
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(input));
  const b = new Uint8Array(buf);
  return Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');
}

export async function setPasscode(code: string): Promise<void> {
  if (!code || code.length < 4) throw new Error('Passcode must be at least 4 characters');
  const hash = await sha256Hex(code);
  await storage.set(PASS_HASH_KEY, hash);
}

export async function hasPasscode(): Promise<boolean> {
  const h = await storage.get<string>(PASS_HASH_KEY);
  return !!h;
}

export async function verifyPasscode(code: string): Promise<boolean> {
  const stored = await storage.get<string>(PASS_HASH_KEY);
  if (!stored) return false;
  const hash = await sha256Hex(code || '');
  return hash === stored;
}

// Helper to decide if action requires 2FA: vault enabled AND require2FA AND any asset vaulted
export async function actionRequires2FA(assetKeys: string[]): Promise<boolean> {
  const settings = await getVaultSettings();
  if (!settings.enabled || !settings.require2FA) return false;
  const list = await getVaultedAssets();
  const set = new Set(list);
  return assetKeys.some(k => set.has(k));
}
