import React, { useState } from 'react';
import { encryptMnemonic } from '../utils/secureStorage';
import { storage } from '../utils/storage';

export default function Restore({ onReady, onCancel }: { onReady: (payload: { mnemonic: string, passphrase?: string }) => void, onCancel: () => void }) {
  const [mnemonic, setMnemonic] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [network, setNetwork] = useState<'mainnet' | 'testnet'>('mainnet');
  const [derivation, setDerivation] = useState<'bip86'>('bip86');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleRestore() {
    setError(null);
    const words = mnemonic.trim().split(/\s+/);
    if (words.length < 12) {
      setError('Please enter a valid mnemonic phrase.');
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
    setSaving(true);
    try {
      const m = mnemonic.trim();
      const bundle = await encryptMnemonic(m, password);
      await storage.set('vault', bundle);
      if (passphrase) {
        const pbundle = await encryptMnemonic(passphrase, password);
        await storage.set('vault_passphrase', pbundle);
      } else {
        await storage.remove('vault_passphrase');
      }
      await storage.set('settings', { network, derivation });
      onReady({ mnemonic: m, passphrase: passphrase || undefined });
    } catch (e: any) {
      setError('Failed to restore wallet.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="brand" style={{ marginBottom: 12 }}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="3" y="3" width="18" height="18" rx="4" fill="#ff7a18"/>
          <path d="M8 8h8v8H8z" fill="#0d0e10"/>
        </svg>
        <div>
          <h2>Restore Wallet</h2>
          <div className="subtitle">Paste mnemonic and set a new password</div>
        </div>
      </div>
      <textarea
        placeholder="Mnemonic phrase"
        rows={3}
        style={{ width: '100%', background: '#0e1013', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px' }}
        value={mnemonic}
        onChange={(e) => setMnemonic(e.target.value)}
      />
      <div className="mt-12">
        <input type="text" placeholder="BIP39 passphrase (optional)" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
      </div>
      <div className="mt-12 row" style={{ gap: 8 }}>
        <select className="select" value={network} onChange={(e) => setNetwork(e.target.value as any)}>
          <option value="mainnet">Mainnet</option>
          <option value="testnet">Testnet</option>
        </select>
        <select className="select" value={derivation} onChange={(e) => setDerivation(e.target.value as any)}>
          <option value="bip86">BIP86 (Taproot)</option>
        </select>
      </div>
      <div className="mt-12">
        <input type="password" placeholder="Set password (min 8 chars)" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="mt-8">
        <input type="password" placeholder="Confirm password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button onClick={handleRestore} disabled={saving} style={{ flex: 1 }}>{saving ? 'Restoring…' : 'Restore Wallet'}</button>
        <button className="btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
      {error && <div style={{ color: 'var(--err)', marginTop: 8, padding: 10, background: 'rgba(231, 76, 60, 0.1)', borderRadius: 8, fontSize: 13 }}>{error}</div>}
    </div>
  );
}
