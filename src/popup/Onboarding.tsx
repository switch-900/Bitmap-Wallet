import React, { useState } from 'react';
import { encryptMnemonic } from '../utils/secureStorage';
import { storage } from '../utils/storage';
import { generateMnemonic } from '../utils/bitcoin';

export default function Onboarding({ onReady }: { onReady: (payload: { mnemonic: string, passphrase?: string }) => void }) {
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
      <h3>Set Up Wallet</h3>
      {!mnemonic ? (
        <button onClick={handleCreate}>Generate Mnemonic</button>
      ) : (
        <div>
          <div>
            <strong>Mnemonic:</strong>{' '}
            {revealed ? mnemonic : '•••• •••• •••• •••• •••• •••• •••• ••••'}
            <button onClick={() => setRevealed(!revealed)} style={{ marginLeft: 8 }}>
              {revealed ? 'Hide' : 'Reveal'}
            </button>
          </div>
          <label style={{ display: 'block', marginTop: 8 }}>
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have backed up my
            mnemonic safely.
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
      <div style={{ marginTop: 8 }}>
        <input
          type="password"
          placeholder="Confirm password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>

      <button onClick={handleSave} disabled={!mnemonic || saving} style={{ marginTop: 12 }}>
        {saving ? 'Saving…' : 'Save and Continue'}
      </button>
      {error && <div style={{ color: 'red', marginTop: 8 }}>{error}</div>}
    </div>
  );
}
