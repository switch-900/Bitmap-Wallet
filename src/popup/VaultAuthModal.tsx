import React, { useEffect, useState } from 'react';
import { verifyPasscode } from '../utils/vault';

export default function VaultAuthModal({
  isOpen,
  onCancel,
  onVerified,
  title = 'Vault Protection',
  description = 'This action involves vaulted assets. Enter your vault passcode to continue.',
}: {
  isOpen: boolean;
  onCancel: () => void;
  onVerified: () => Promise<void> | void;
  title?: string;
  description?: string;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) { setCode(''); setBusy(false); setError(null); }
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleVerify() {
    try {
      setBusy(true); setError(null);
      if (!code) throw new Error('Passcode required');
      const ok = await verifyPasscode(code);
      if (!ok) throw new Error('Invalid passcode');
      await onVerified();
      setCode('');
    } catch (e: any) {
      setError(e?.message || 'Verification failed');
    } finally {
      setBusy(false);
    }
  }

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && code && !busy) {
      handleVerify();
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }} style={{ animation: 'fadeIn 0.2s ease-out' }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={{ animation: 'slideUp 0.3s ease-out' }}>
        <div className="modal-header" style={{ borderBottom: '1px solid var(--border)', paddingBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 20 }}>🔒</div>
            <strong style={{ fontSize: 16 }}>{title}</strong>
          </div>
          <button className="icon-btn" onClick={onCancel} aria-label="Close" style={{ width: 32, height: 32 }}>×</button>
        </div>
        <div className="modal-body" style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 14, opacity: 0.9, lineHeight: 1.5 }}>{description}</div>
            <input
              type="password"
              placeholder="Enter vault passcode"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyPress={handleKeyPress}
              autoFocus
              style={{ fontSize: 15 }}
            />
            {error && (
              <div style={{ 
                color: 'var(--err)', 
                padding: 10, 
                background: 'rgba(231, 76, 60, 0.1)', 
                borderRadius: 8, 
                fontSize: 13 
              }}>
                {error}
              </div>
            )}
          </div>
        </div>
        <div className="modal-actions" style={{ borderTop: '1px solid var(--border)', paddingTop: 12, gap: 10 }}>
          <button className="btn-secondary" onClick={onCancel} disabled={busy} style={{ flex: 1 }}>Cancel</button>
          <button onClick={handleVerify} disabled={!code || busy} style={{ flex: 1 }}>
            {busy ? (
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <span style={{ 
                  width: 14, 
                  height: 14, 
                  border: '2px solid currentColor', 
                  borderTopColor: 'transparent', 
                  borderRadius: '50%', 
                  animation: 'spin 0.6s linear infinite' 
                }}></span>
                Verifying…
              </span>
            ) : 'Verify & Continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
