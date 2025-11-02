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

  return (
    <div className="settings" ref={ref}>
      <button className="badge badge-btn" style={{ marginLeft: 8 }} aria-label="Settings" onClick={() => setOpen((o) => !o)}>Settings</button>
      {open && (
        <div className="menu">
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
          {onNewAddress && (
            <button className="menu-item" onClick={async () => { setOpen(false); await onNewAddress(); }}>New address</button>
          )}
          {onRenameAddress && (
            <button className="menu-item" onClick={async () => { setOpen(false); await onRenameAddress(); }}>Rename address</button>
          )}
          {(onNewAddress || onRenameAddress) && <div className="menu-sep" />}
          <button className="menu-item" onClick={() => { setOpen(false); onLock(); }}>Lock</button>
          <button className="menu-item" onClick={async () => { setOpen(false); await onReset(); }}>Reset (wipe vault)</button>
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => { setOpen(false); onAbout(); }}>About</button>
        </div>
      )}
    </div>
  );
}
