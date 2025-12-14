import React from 'react';
import { isAssetVaulted, setAssetVaulted, hasPasscode } from '../utils/vault';
import VaultAuthModal from './VaultAuthModal';

function VaultBadge({ assetKey }: { assetKey: string }) {
  const [vaulted, setVaulted] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const v = await isAssetVaulted(assetKey);
        if (alive) setVaulted(v);
      } catch { if (alive) setVaulted(null); }
    })();
    return () => { alive = false; };
  }, [assetKey]);
  return (
    <span className={`vault-badge ${vaulted ? 'vaulted' : 'unvaulted'}`} title={vaulted ? 'Vaulted' : 'Unvaulted'}>
      {vaulted && (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden>
          <path d="M12 1a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V6a5 5 0 0 0-5-5zm-3 8V6a3 3 0 1 1 6 0v3H9z"/>
        </svg>
      )}
      {vaulted ? 'Vaulted' : 'Unvaulted'}
    </span>
  );
}

export default function AssetViewer({ utxoData }: { utxoData: any[] }) {
  // Batch selection to add to vault securely
  const [selectMode, setSelectMode] = React.useState(false);
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [authOpen, setAuthOpen] = React.useState(false);
  const [pendingAddKeys, setPendingAddKeys] = React.useState<string[]>([]);
  const [removeAuthOpen, setRemoveAuthOpen] = React.useState(false);
  const [pendingRemoveKey, setPendingRemoveKey] = React.useState<string | null>(null);

  const bitmaps = utxoData.filter(u => u.bitmaps);

  function toggleKey(key: string, v?: boolean) {
    setSelected(prev => ({ ...prev, [key]: v ?? !prev[key] }));
  }

  function startSelect() {
    setSelectMode(true);
    setSelected({});
  }

  function cancelSelect() {
    setSelectMode(false);
    setSelected({});
  }

  async function confirmAddToVault() {
    const keys = Object.entries(selected).filter(([_, v]) => v).map(([k]) => k);
    if (!keys.length) { setSelectMode(false); return; }
    if (!(await hasPasscode())) { alert('Set a vault passcode in Settings first.'); return; }
    setPendingAddKeys(keys);
    setAuthOpen(true);
  }

  async function onVerifiedAdd() {
    const keys = pendingAddKeys;
    for (const k of keys) {
      try { await setAssetVaulted(k, true); } catch {}
    }
    setAuthOpen(false);
    setPendingAddKeys([]);
    setSelectMode(false);
    setSelected({});
  }

  async function requestRemove(key: string) {
    if (!(await hasPasscode())) { alert('Set a vault passcode in Settings first.'); return; }
    setPendingRemoveKey(key);
    setRemoveAuthOpen(true);
  }

  async function onVerifiedRemove() {
    if (!pendingRemoveKey) return;
    try { await setAssetVaulted(pendingRemoveKey, false); } catch {}
    setPendingRemoveKey(null);
    setRemoveAuthOpen(false);
  }

  return (
    <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Asset Viewer</h3>
        <div className="row" style={{ alignItems: 'center', gap: 8 }}>
          <span className="badge" style={{ fontSize: 12, padding: '3px 10px' }}>
            {bitmaps.length} bitmap{bitmaps.length === 1 ? '' : 's'}
          </span>
          {!selectMode ? (
            <button className="btn-secondary" style={{ padding: '6px 12px', fontSize: 13 }} onClick={startSelect}>Add to Vault</button>
          ) : (
            <>
              <button className="btn-secondary" style={{ padding: '6px 12px', fontSize: 13 }} onClick={cancelSelect}>Cancel</button>
              <button style={{ padding: '6px 12px', fontSize: 13 }} onClick={confirmAddToVault}>Confirm</button>
            </>
          )}
        </div>
      </div>

      {bitmaps.length ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {bitmaps.map((u, i) => {
            const key = `${u.txid}:${u.vout}`;
            return (
              <div key={i} className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0, display: 'grid', gap: 4 }}>
                    <code className="mono" title={key} style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                      {u.txid?.slice(0,10)}…:{u.vout}
                    </code>
                    <span style={{ fontSize: 11, opacity: 0.8 }}>Bitmaps: {JSON.stringify(u.bitmaps)}</span>
                  </div>
                  <div className="row" style={{ gap: 8, alignItems: 'center', flexShrink: 0 }}>
                    {selectMode ? (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input type="checkbox" checked={!!selected[key]} onChange={() => toggleKey(key)} />
                        <span style={{ fontSize: 14 }}>Select</span>
                      </label>
                    ) : (
                      <RowVaultControls assetKey={key} onRemove={requestRemove} />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card" style={{ padding: 12 }}>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <div style={{ fontSize: 18 }}>🗺️</div>
            <div style={{ fontWeight: 600 }}>No bitmaps found</div>
          </div>
          <div style={{ marginTop: 6, fontSize: 13, opacity: 0.8 }}>
            Bitmap assets will appear here when they are detected in your wallet.
          </div>
        </div>
      )}

      {authOpen && (
        <VaultAuthModal isOpen={authOpen} onCancel={() => { setAuthOpen(false); setPendingAddKeys([]); }} onVerified={onVerifiedAdd} />
      )}
      {removeAuthOpen && (
        <VaultAuthModal isOpen={removeAuthOpen} onCancel={() => { setRemoveAuthOpen(false); setPendingRemoveKey(null); }} onVerified={onVerifiedRemove} />
      )}
    </div>
  );
}

function RowVaultControls({ assetKey, onRemove }: { assetKey: string; onRemove: (k: string) => Promise<void> | void }) {
  const [vaulted, setVaulted] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const v = await isAssetVaulted(assetKey);
        if (alive) setVaulted(v);
      } catch { if (alive) setVaulted(null); }
    })();
    return () => { alive = false; };
  }, [assetKey]);
  return (
    <>
      <VaultBadge assetKey={assetKey} />
      {vaulted ? (
        <button className="btn-secondary" onClick={() => onRemove(assetKey)}>Remove from Vault</button>
      ) : null}
    </>
  );
}
