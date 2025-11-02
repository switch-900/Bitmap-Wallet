import React, { useState } from 'react';
import { storage } from '../utils/storage';
import { decryptMnemonic } from '../utils/secureStorage';

export default function Unlock({ onUnlocked, onNewAddress, onCreateNewWallet, onRestore, hasVault }: { onUnlocked: (payload: { mnemonic: string, passphrase?: string }) => void, onNewAddress: () => void, onCreateNewWallet: () => void, onRestore: () => void, hasVault: boolean }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);

  const handleUnlock = async () => {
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
      onUnlocked({ mnemonic: m, passphrase: pf });
    } catch (e: any) {
      setError('Invalid password or corrupted vault.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ textAlign: 'center' }}>
      <div className="brand" style={{ marginBottom: 20, justifyContent: 'center' }}>
        <span className="brand-logo" aria-hidden>
         <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 13 14">
      <defs>
        <linearGradient id="innerFill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#ff993b" />
          <stop offset="100%" stop-color="#ff7b19" />
        </linearGradient>
      </defs>

      <g>
        <rect x="0" y="0" width="4.5" height="4.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="5.2" y="0" width="6.5" height="6.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="0" y="5.2" width="4.5" height="4.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="5.2" y="7.2" width="3.5" height="3.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="9.2" y="7.2" width="2.5" height="2.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="0" y="10.4" width="2.5" height="2.5" rx="0.5" fill="url(#innerFill)" />
      </g>
    </svg>
        </span>
        <div>
          <h2>BitmapWallet</h2>
          <div className="subtitle">Taproot • Ordinals • Bitmaps</div>
        </div>
      </div>
      {hasVault ? (
        <>
          <input
            type="password"
            placeholder="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className="row mt-16" style={{ justifyContent: 'center' }}>
            <button onClick={handleUnlock} disabled={!password || loading}>
              {loading ? 'Unlocking…' : 'Unlock'}
            </button>
          </div>
          <div className="mt-16">
            <button className="btn-secondary" style={{ width: '100%' }} onClick={() => setShowRecovery((v) => !v)}>
              Forgot password?
            </button>
          </div>
          {showRecovery && (
            <div className="row mt-16" style={{ gap: 12, justifyContent: 'center' }}>
              <button onClick={onRestore}>Restore from mnemonic phrase</button>
              <button onClick={onNewAddress}>Create new address</button>
              <button onClick={onCreateNewWallet}>Create new wallet (new phrase)</button>
            </div>
          )}
          {error && <div style={{ color: 'red' }} className="mt-8">{error}</div>}
        </>
      ) : (
        <div className="col" style={{ gap: 12, alignItems: 'center' }}>
          <button onClick={onRestore}>Connect wallet (restore)</button>
          <button onClick={onCreateNewWallet}>Create new wallet (new phrase)</button>
        </div>
      )}
    </div>
  );
}
