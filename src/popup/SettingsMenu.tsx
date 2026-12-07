import React, { useEffect, useRef, useState } from 'react';
import { storage } from '../utils/storage';

export default function SettingsMenu({ onLock, onReset, onAbout, onNewAddress, onRenameAddress }: {
  onLock: () => void;
  onReset: () => Promise<void> | void;
  onAbout: () => void;
  onNewAddress?: () => Promise<void> | void;
  onRenameAddress?: () => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [autoFinalize, setAutoFinalize] = useState<boolean>(false);
  const [autoBroadcastAfterSign, setAutoBroadcastAfterSign] = useState<boolean>(true);
  const [autoLockEnabled, setAutoLockEnabled] = useState<boolean>(true);
  const [preferredExplorer, setPreferredExplorer] = useState('mempool.space');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!ref.current) return;
      if (!ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const settings = (await storage.get<any>('settings')) || {};
        setAutoFinalize(!!settings.autoFinalizeOnBroadcast);
        setAutoBroadcastAfterSign(settings.autoBroadcastAfterSign !== false);
        setAutoLockEnabled(((settings.autoLockMinutes ?? 5) as number) > 0);

        // Load preferred block explorer
        try {
          const data = await chrome.storage.local.get('preferredExplorer');
          if (data?.preferredExplorer) setPreferredExplorer(data.preferredExplorer);
        } catch {}
      } catch {}
    })();
  }, [open]);

  async function toggleAutoFinalize() {
    const settings = (await storage.get<any>('settings')) || {};
    const next = !autoFinalize;
    settings.autoFinalizeOnBroadcast = next;
    await storage.set('settings', settings);
    setAutoFinalize(next);
  }

  async function toggleAutoBroadcastAfterSign() {
    const settings = (await storage.get<any>('settings')) || {};
    const next = !autoBroadcastAfterSign;
    settings.autoBroadcastAfterSign = next;
    await storage.set('settings', settings);
    setAutoBroadcastAfterSign(next);
  }

  async function toggleAutoLock() {
    const settings = (await storage.get<any>('settings')) || {};
    const next = !autoLockEnabled;
    settings.autoLockMinutes = next ? 5 : 0; // default to 5 minutes when enabled
    await storage.set('settings', settings);
    setAutoLockEnabled(next);
  }

  return (
    <div className="settings" ref={ref}>
      <button className="icon-btn" style={{ marginLeft: 8 }} aria-label="Settings" onClick={() => setOpen((o) => !o)}>
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
          <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.07.62-.07.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z"/>
        </svg>
      </button>
      {open && (
        <div className="menu" style={{ animation: 'slideDown 0.15s ease-out' }}>
          <div className="settings-section">Transaction</div>
          <div className="menu-item" onClick={async () => { await toggleAutoFinalize(); }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" readOnly checked={autoFinalize} />
              <span>Auto-finalize on broadcast</span>
            </label>
          </div>
          <div className="menu-item" onClick={async () => { await toggleAutoBroadcastAfterSign(); }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" readOnly checked={autoBroadcastAfterSign} />
              <span>Auto-broadcast after sign</span>
            </label>
          </div>
          <div className="menu-sep" />
          <div className="menu-item" onClick={async () => { await toggleAutoLock(); }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" readOnly checked={autoLockEnabled} />
              <span>Auto-lock after 5 minutes</span>
            </label>
          </div>
          <div className="menu-sep" />
          <div className="settings-section">Data Providers</div>
          <div className="menu-item" style={{ display: 'grid', gap: 6 }}>
            <label style={{ fontSize: 12, fontWeight: 500, opacity: 0.85 }}>Block Explorer</label>
            <select
              value={preferredExplorer}
              onChange={async (e) => {
                const val = e.target.value;
                setPreferredExplorer(val);
                try { await chrome.storage.local.set({ preferredExplorer: val }); } catch {}
              }}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg-secondary)', color: 'var(--fg-primary)', fontSize: 12 }}
            >
              <option value="mempool.space">mempool.space</option>
              <option value="blockstream.info">blockstream.info</option>
              <option value="blockchain.com">blockchain.com</option>
            </select>
            <div style={{ fontSize: 11, opacity: 0.6 }}>
              Used for transaction links. API calls use Blockstream (primary) with mempool.space fallback.
            </div>
          </div>
          <div className="menu-sep" />
          {/* Rare Sats Database / ProvenanceBuilder menu removed; rare sats are powered solely by Magic Eden now. */}
          <div className="settings-section">Wallet</div>
          {onNewAddress && (
            <button className="menu-item" onClick={async () => { setOpen(false); await onNewAddress(); }}>New address</button>
          )}
          {onRenameAddress && (
            <button className="menu-item" onClick={async () => { setOpen(false); await onRenameAddress(); }}>Rename address</button>
          )}
          {(onNewAddress || onRenameAddress) && <div className="menu-sep" />}
          <button className="menu-item" onClick={() => { setOpen(false); onLock(); }}>Lock</button>
          <button className="menu-item" onClick={async () => { setOpen(false); await onReset(); }}>Reset wallet</button>
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => { setOpen(false); onAbout(); }}>About</button>
        </div>
      )}
    </div>
  );
}
