import React, { useState } from 'react';
import { encryptMnemonic } from '../utils/secureStorage';
import { storage } from '../utils/storage';
import { generateMnemonic } from '../utils/bitcoin';

export default function Onboarding({ onReady, onCancel }: { onReady: (payload: { mnemonic: string, passphrase?: string }) => void; onCancel?: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mnemonic, setMnemonic] = useState<string>('');
  const [passphrase, setPassphrase] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [ack, setAck] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = () => {
    const m = generateMnemonic();
    setMnemonic(m);
    setRevealed(true);
  };

  const handleSave = async () => {
    setError(null);
    if (!mnemonic) {
      setError('Generate your mnemonic first.');
      return;
    }
    if (password.length < 8) {
      setError('Use at least 8 characters for the password.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    if (!ack) {
      setError('Please confirm you have backed up the mnemonic.');
      return;
    }
    setSaving(true);
    try {
      const bundle = await encryptMnemonic(mnemonic, password);
      await storage.set('vault', bundle);
      if (passphrase) {
        const pbundle = await encryptMnemonic(passphrase, password);
        await storage.set('vault_passphrase', pbundle);
      } else {
        await storage.remove('vault_passphrase');
      }
      await storage.set('settings', { network: 'mainnet', derivation: 'bip86' });
      onReady({ mnemonic, passphrase: passphrase || undefined });
    } catch (e: any) {
      setError('Failed to save vault.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="brand" style={{ marginBottom: 12 }}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="3" y="3" width="18" height="18" rx="4" fill="#ff7a18"/>
          <path d="M8 8h8v8H8z" fill="#0d0e10"/>
        </svg>
        <div>
          <h2>Create New Wallet</h2>
          <div className="subtitle">Generate a secure mnemonic phrase</div>
        </div>
      </div>
      {!mnemonic ? (
        <div>
          <div className="card" style={{ padding: 12, marginBottom: 12, background: 'rgba(255, 122, 24, 0.1)', border: '1px solid rgba(255, 122, 24, 0.3)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <div style={{ fontSize: 18 }}>🔐</div>
              <div style={{ fontWeight: 600 }}>Secure Your Wallet</div>
            </div>
            <div style={{ fontSize: 13, opacity: 0.9 }}>
              You'll receive a 12-word mnemonic phrase. Write it down and store it safely - it's the only way to recover your wallet.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={handleCreate} style={{ flex: 1 }}>Generate Mnemonic</button>
            {onCancel && <button className="btn-secondary" onClick={onCancel}>Cancel</button>}
          </div>
        </div>
      ) : (
        <div>
          <div className="card" style={{ padding: 12, marginBottom: 12 }}>
            <div className="subtitle" style={{ marginBottom: 8 }}>Your Mnemonic Phrase</div>
            <div className="mono" style={{ 
              fontSize: 13, 
              padding: 12, 
              background: 'rgba(0,0,0,0.3)', 
              borderRadius: 8, 
              wordBreak: 'break-word',
              lineHeight: 1.6
            }}>
              {revealed ? mnemonic : '•••• •••• •••• •••• •••• •••• •••• •••• •••• •••• •••• ••••'}
            </div>
            <button 
              className="btn-secondary" 
              onClick={() => setRevealed(!revealed)} 
              style={{ marginTop: 10, width: '100%' }}
            >
              {revealed ? '👁️ Hide' : '👁️ Reveal'} Mnemonic
            </button>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span style={{ fontSize: 14 }}>I have backed up my mnemonic safely and understand I cannot recover it if lost</span>
          </label>
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        <input
          type="text"
          placeholder="BIP39 passphrase (optional)"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
        />
      </div>

      <div style={{ marginTop: 12 }}>
        <input
          type="password"
          placeholder="Set a password (min 8 chars)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <div style={{ marginTop: 12 }}>
        <input
          type="password"
          placeholder="Confirm password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button onClick={handleSave} disabled={!mnemonic || saving} style={{ flex: 1 }}>
          {saving ? 'Saving…' : 'Save and Continue'}
        </button>
        {onCancel && <button className="btn-secondary" onClick={onCancel}>Cancel</button>}
      </div>
      {error && <div style={{ color: 'var(--err)', marginTop: 8, padding: 10, background: 'rgba(231, 76, 60, 0.1)', borderRadius: 8, fontSize: 13 }}>{error}</div>}
    </div>
  );
}
