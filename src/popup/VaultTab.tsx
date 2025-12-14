import React, { useEffect, useState } from 'react';
import { getVaultSettings, getVaultedAssets, setAssetVaulted, setVaultSettings, hasPasscode } from '../utils/vault';
import VaultAuthModal from './VaultAuthModal';

export default function VaultTab({ utxoData }: { utxoData: any[] }) {
  const [enabled, setEnabled] = useState(false);
  const [require2FA, setRequire2FA] = useState(true);
  const [assets, setAssets] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [pendingUnvault, setPendingUnvault] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const vs = await getVaultSettings();
      setEnabled(vs.enabled); setRequire2FA(vs.require2FA !== false);
      setAssets(await getVaultedAssets());
    })();
  }, []);

  async function toggleEnabled() {
    const next = !enabled; setEnabled(next);
    await setVaultSettings({ enabled: next, require2FA });
  }
  async function toggle2FA() {
    const next = !require2FA; setRequire2FA(next);
    await setVaultSettings({ enabled, require2FA: next });
  }
  async function requestUnvault(id: string) {
    // Ensure passcode exists
    if (!(await hasPasscode())) { alert('Set a vault passcode in Settings first.'); return; }
    setPendingUnvault(id);
    setAuthOpen(true);
  }
  async function onVerifiedUnvault() {
    if (!pendingUnvault) return;
    setBusy(true);
    try {
      await setAssetVaulted(pendingUnvault, false);
      setAssets(prev => prev.filter(x => x !== pendingUnvault));
    } finally {
      setBusy(false);
      setAuthOpen(false);
      setPendingUnvault(null);
    }
  }

  return (
    <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Vault Settings</h3>
        <span className="badge" style={{ fontSize: 12, padding: '3px 10px' }}>
          {assets.length} asset{assets.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="card" style={{ padding: 12, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={enabled} onChange={toggleEnabled} />
          <span style={{ fontSize: 14, fontWeight: 600 }}>Enable Vault</span>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', opacity: enabled ? 1 : 0.5 }}>
          <input type="checkbox" checked={require2FA} onChange={toggle2FA} disabled={!enabled} />
          <span style={{ fontSize: 14 }}>Require 2-step auth</span>
        </label>
      </div>
      <div className="subtitle" style={{ marginTop: 4 }}>Vaulted Assets</div>
      <div className="card" style={{ padding: 12, maxHeight: 280, overflowY: 'auto' }}>
        {assets.length === 0 ? (
          <div>
            <div className="row" style={{ alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <div style={{ fontSize: 18 }}>🔒</div>
              <div style={{ fontWeight: 600 }}>No vaulted assets</div>
            </div>
            <div style={{ fontSize: 13, opacity: 0.8 }}>
              Use the Vault checkbox in send lists or asset details to protect valuable items.
            </div>
          </div>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {assets.map(id => (
              <li key={id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <code className="mono" style={{ fontSize: 11, overflowWrap: 'anywhere', opacity: 0.9 }}>{id}</code>
                <button className="btn-secondary" style={{ flexShrink: 0, padding: '6px 12px', fontSize: 13 }} disabled={busy} onClick={() => requestUnvault(id)}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {authOpen && (
        <VaultAuthModal isOpen={authOpen} onCancel={() => { setAuthOpen(false); setPendingUnvault(null); }} onVerified={onVerifiedUnvault} />
      )}
    </div>
  );
}
