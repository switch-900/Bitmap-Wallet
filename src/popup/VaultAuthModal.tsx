import React, { useEffect, useState } from 'react';
import { verifyPasscode } from '../utils/vault';

export default function VaultAuthModal({
  isOpen,
  onCancel,
  onVerified,
  title = 'Vault Passcode Required',
  description = 'Enter your vault passcode to continue',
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
      if (!code) throw new Error('Enter passcode');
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

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-header">
          <strong>{title}</strong>
          <button className="icon-btn" onClick={onCancel} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          <div className="col" style={{ gap: 8 }}>
            <div className="subtitle">{description}</div>
            <input
              type="password"
              placeholder="Enter passcode"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
            />
            {error && <div style={{ color: '#e74c3c' }}>{error}</div>}
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="badge-btn" onClick={handleVerify} disabled={!code || busy}>Verify & Continue</button>
        </div>
      </div>
    </div>
  );
}
