import { storage } from './storage';

export type WalletProfile = {
  id: string; // uuid-like or incremental
  name: string;
  accountIndex: number;
};

const PROFILES_KEY = 'walletProfiles';
const CURRENT_KEY = 'currentProfileId';

function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback: crypto.getRandomValues
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function getProfiles(): Promise<WalletProfile[]> {
  const p = await storage.get<WalletProfile[]>(PROFILES_KEY);
  return Array.isArray(p) ? p : [];
}

export async function ensureDefaultProfile(): Promise<WalletProfile> {
  let profiles = await getProfiles();
  if (!profiles.length) {
    const main: WalletProfile = { id: uid(), name: 'Main', accountIndex: 0 };
    profiles = [main];
    await storage.set(PROFILES_KEY, profiles);
    await storage.set(CURRENT_KEY, main.id);
    return main;
  }
  const currentId = await storage.get<string>(CURRENT_KEY);
  const current = profiles.find(p => p.id === currentId) || profiles[0];
  if (!currentId) await storage.set(CURRENT_KEY, current.id);
  return current;
}

export async function setCurrentProfile(id: string) {
  await storage.set(CURRENT_KEY, id);
}

export async function getCurrentProfile(): Promise<WalletProfile> {
  const profiles = await getProfiles();
  const currentId = await storage.get<string>(CURRENT_KEY);
  return profiles.find(p => p.id === currentId) || profiles[0];
}

export async function addProfile(name: string): Promise<WalletProfile> {
  const profiles = await getProfiles();
  const maxIdx = profiles.reduce((m, p) => Math.max(m, p.accountIndex), -1);
  const profile: WalletProfile = { id: uid(), name, accountIndex: maxIdx + 1 };
  const updated = [...profiles, profile];
  await storage.set(PROFILES_KEY, updated);
  await storage.set(CURRENT_KEY, profile.id);
  return profile;
}

export async function renameProfile(id: string, name: string) {
  const profiles = await getProfiles();
  const updated = profiles.map(p => p.id === id ? { ...p, name } : p);
  await storage.set(PROFILES_KEY, updated);
}

export async function removeProfile(id: string) {
  const profiles = await getProfiles();
  const updated = profiles.filter(p => p.id !== id);
  await storage.set(PROFILES_KEY, updated);
  const currentId = await storage.get<string>(CURRENT_KEY);
  if (currentId === id && updated.length) {
    await storage.set(CURRENT_KEY, updated[0].id);
  }
}
