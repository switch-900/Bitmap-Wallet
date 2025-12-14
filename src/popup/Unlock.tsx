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

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && password && !loading) {
      handleUnlock();
    }
  };

  return (
    <div>
      <div className="brand" style={{ marginBottom: 24, justifyContent: 'center' }}>
        <span className="brand-logo" aria-hidden>
         <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 13 14">
      <defs>
        <linearGradient id="innerFill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ff993b" />
          <stop offset="100%" stopColor="#ff7b19" />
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
          <button onClick={handleUnlock} disabled={!password || loading} style={{ padding: '12px 20px', fontSize: 15 }}>
            {loading ? (
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <span style={{ 
                  width: 14, 
                  height: 14, 
                  border: '2px solid currentColor', 
                  borderTopColor: 'transparent', 
                  borderRadius: '50%', 
                  animation: 'spin 0.6s linear infinite' 
                }}></span>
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
