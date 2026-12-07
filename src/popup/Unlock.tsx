import React, { useState, useRef } from 'react';
import { storage } from '../utils/storage';
import { decryptMnemonic, needsVaultUpgrade, upgradeVaultBundle } from '../utils/secureStorage';
import { wipeString } from '../utils/memoryGuard';
import BrandLogo from './components/BrandLogo';

const MAX_ATTEMPTS_BEFORE_LOCKOUT = 5;
const BASE_LOCKOUT_MS = 5_000; // 5 seconds, doubles each time
const LOCKOUT_STORAGE_KEY = '__lockout';

export default function Unlock({ onUnlocked, onNewAddress, onCreateNewWallet, onRestore, hasVault }: { onUnlocked: (payload: { mnemonic: string, passphrase?: string }) => void, onNewAddress: () => void, onCreateNewWallet: () => void, onRestore: () => void, hasVault: boolean }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [lockoutRemaining, setLockoutRemaining] = useState(0);
  const failedAttempts = useRef(0);
  const lockoutTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  // Restore lockout state from chrome.storage.session on mount so it survives popup close/reopen
  React.useEffect(() => {
    (async () => {
      try {
        if (typeof chrome !== 'undefined' && chrome?.storage?.session) {
          const data = await chrome.storage.session.get(LOCKOUT_STORAGE_KEY);
          const saved = data?.[LOCKOUT_STORAGE_KEY];
          if (saved && typeof saved === 'object') {
            const { attempts, lockoutUntil } = saved;
            if (typeof attempts === 'number') failedAttempts.current = attempts;
            if (typeof lockoutUntil === 'number' && lockoutUntil > Date.now()) {
              startLockout(lockoutUntil - Date.now());
            }
          }
        }
      } catch {}
    })();
  }, []);

  const startLockout = (durationMs: number) => {
    const until = Date.now() + durationMs;
    if (lockoutTimer.current) clearInterval(lockoutTimer.current);
    setLockoutRemaining(Math.ceil(durationMs / 1000));
    // Persist lockout state so it survives popup close/reopen
    try {
      if (typeof chrome !== 'undefined' && chrome?.storage?.session) {
        chrome.storage.session.set({ [LOCKOUT_STORAGE_KEY]: { attempts: failedAttempts.current, lockoutUntil: until } });
      }
    } catch {}
    lockoutTimer.current = setInterval(() => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) {
        setLockoutRemaining(0);
        if (lockoutTimer.current) clearInterval(lockoutTimer.current);
        lockoutTimer.current = null;
      } else {
        setLockoutRemaining(left);
      }
    }, 500);
  };

  const handleUnlock = async () => {
    if (lockoutRemaining > 0) return;
    setError(null);
    setLoading(true);
    try {
      const bundle = await storage.get<string>('vault');
      if (!bundle) {
        setError('No vault found.');
        return;
      }
      const m = await decryptMnemonic(bundle, password);
      const passBundle = await storage.get<string>('vault_passphrase');
      let pf: string | undefined;
      if (passBundle) {
        try { pf = await decryptMnemonic(passBundle, password); } catch { }
      }

      // ── Auto-upgrade vault to latest KDF if it used weaker params ──
      try {
        if (needsVaultUpgrade(m)) {
          const upgraded = await upgradeVaultBundle(m, password);
          await storage.set('vault', upgraded);
          if (pf) {
            const upgradedPf = await upgradeVaultBundle(pf, password);
            await storage.set('vault_passphrase', upgradedPf);
          }
          // Vault auto-upgraded to latest KDF parameters (silent in production)
        }
      } catch {
        // Non-fatal: vault still works, just not re-encrypted yet.
      }

      // ── Wipe password from React state immediately ──
      setPassword(wipeString(password.length));
      setPassword('');

      failedAttempts.current = 0;
      onUnlocked({ mnemonic: m, passphrase: pf });
    } catch {
      failedAttempts.current++;
      if (failedAttempts.current >= MAX_ATTEMPTS_BEFORE_LOCKOUT) {
        const lockMs = BASE_LOCKOUT_MS * Math.pow(2, failedAttempts.current - MAX_ATTEMPTS_BEFORE_LOCKOUT);
        const cappedMs = Math.min(lockMs, 300_000); // cap at 5 minutes
        startLockout(cappedMs);
        setError(`Too many failed attempts. Try again in ${Math.ceil(cappedMs / 1000)}s.`);
      } else {
        setError(`Invalid password or corrupted vault. (${MAX_ATTEMPTS_BEFORE_LOCKOUT - failedAttempts.current} attempts remaining)`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && password && !loading) {
      handleUnlock();
    }
  };

  return (
    <div style={{ animation: 'slideUp 0.3s ease-out' }}>
      <div className="brand" style={{ marginBottom: 24, justifyContent: 'center' }}>
        <span className="brand-logo" aria-hidden>
          <BrandLogo size={32} />
        </span>
        <div style={{ textAlign: 'center' }}>
          <h2 style={{ margin: '0 0 4px 0' }}>BitmapWallet</h2>
          <div className="subtitle">Taproot • Ordinals • Bitmaps</div>
        </div>
      </div>
      {hasVault ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ textAlign: 'center', marginBottom: 8 }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Welcome Back</div>
            <div style={{ fontSize: 13, opacity: 0.8 }}>Enter your password to unlock</div>
          </div>
          <input
            type="password"
            placeholder="Enter password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyPress={handleKeyPress}
            autoFocus
            style={{ textAlign: 'center', fontSize: 15 }}
          />
          {error && (
            <div style={{ 
              color: 'var(--err)', 
              padding: 10, 
              background: 'rgba(231, 76, 60, 0.1)', 
              borderRadius: 8, 
              fontSize: 13,
              textAlign: 'center'
            }}>
              {error}
            </div>
          )}
          <button onClick={handleUnlock} disabled={!password || loading || lockoutRemaining > 0} style={{ padding: '12px 20px', fontSize: 15, width: '100%' }}>
            {lockoutRemaining > 0 ? (
              `Locked (${lockoutRemaining}s)`
            ) : loading ? (
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <span className="spinner"></span>
                Unlocking…
              </span>
            ) : 'Unlock Wallet'}
          </button>
          
          {!showRecovery ? (
            <button 
              className="btn-secondary" 
              onClick={() => setShowRecovery(true)}
              style={{ padding: '10px 16px', fontSize: 14 }}
            >
              Need Help?
            </button>
          ) : (
            <div className="card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontWeight: 600, marginBottom: 4, textAlign: 'center' }}>Recovery Options</div>
              <button className="btn-secondary" onClick={onRestore} style={{ fontSize: 13 }}>
                Restore from Mnemonic
              </button>
              <button className="btn-secondary" onClick={onNewAddress} style={{ fontSize: 13 }}>
                Add New Address
              </button>
              <button className="btn-secondary" onClick={onCreateNewWallet} style={{ fontSize: 13 }}>
                Create New Wallet
              </button>
              <button 
                className="btn-secondary" 
                onClick={() => setShowRecovery(false)}
                style={{ marginTop: 4, fontSize: 13, opacity: 0.7 }}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <button onClick={onRestore}>Restore Wallet</button>
          <button className="btn-secondary" onClick={onCreateNewWallet}>Create New Wallet</button>
        </div>
      )}
    </div>
  );
}
