import React, { useEffect, useRef, useState } from 'react';
import { storage } from '../utils/storage';
import { getVaultSettings, setVaultSettings, hasPasscode, setPasscode, verifyPasscode } from '../utils/vault';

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
  const [showProvenanceBuilder, setShowProvenanceBuilder] = useState<boolean>(false);
  // Vault settings state
  const [vaultEnabled, setVaultEnabled] = useState<boolean>(false);
  const [vaultRequire2FA, setVaultRequire2FA] = useState<boolean>(true);
  const [passSet, setPassSet] = useState<boolean>(false);
  const [settingPass, setSettingPass] = useState<boolean>(false);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass1, setNewPass1] = useState('');
  const [newPass2, setNewPass2] = useState('');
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
        // Load vault settings
        const vs = await getVaultSettings();
        setVaultEnabled(!!vs.enabled);
        setVaultRequire2FA(vs.require2FA !== false);
        setPassSet(await hasPasscode());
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

  // Vault handlers
  async function toggleVaultEnabled() {
    const vs = await getVaultSettings();
    const next = !vaultEnabled;
    await setVaultSettings({ ...vs, enabled: next });
    setVaultEnabled(next);
  }

  async function toggleVault2FA() {
    const vs = await getVaultSettings();
    const next = !vaultRequire2FA;
    await setVaultSettings({ ...vs, require2FA: next });
    setVaultRequire2FA(next);
  }

  async function handleSetPasscode() {
    if (newPass1.length < 4) { alert('Passcode must be at least 4 characters'); return; }
    if (newPass1 !== newPass2) { alert('Passcodes do not match'); return; }
    // If a passcode is already set, require verifying the current passcode first
    if (passSet) {
      const ok = await verifyPasscode(currentPass);
      if (!ok) { alert('Current passcode is incorrect'); return; }
    }
    await setPasscode(newPass1);
    setCurrentPass('');
    setNewPass1(''); setNewPass2(''); setSettingPass(false);
    setPassSet(true);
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
          {/* Vault settings */}
          <div className="menu-item" onClick={async () => { await toggleVaultEnabled(); }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" readOnly checked={vaultEnabled} />
              <span>Enable Vault</span>
            </label>
          </div>
          <div className="menu-item" onClick={async () => { await toggleVault2FA(); }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" readOnly checked={vaultRequire2FA} disabled={!vaultEnabled} />
              <span>Require 2-step auth for vaulted assets</span>
            </label>
          </div>
          <div className="menu-item">
            {!settingPass ? (
              <button className="btn-secondary" onClick={() => setSettingPass(true)} disabled={!vaultEnabled}>
                {passSet ? 'Change passcode' : 'Set passcode'}
              </button>
            ) : (
              <div className="col" style={{ gap: 6 }}>
                {passSet && (
                  <input type="password" placeholder="Current passcode" value={currentPass} onChange={(e) => setCurrentPass(e.target.value)} />
                )}
                <input type="password" placeholder="New passcode" value={newPass1} onChange={(e) => setNewPass1(e.target.value)} />
                <input type="password" placeholder="Confirm passcode" value={newPass2} onChange={(e) => setNewPass2(e.target.value)} />
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn-secondary" onClick={() => { setSettingPass(false); setNewPass1(''); setNewPass2(''); }}>Cancel</button>
                  <button className="badge-btn" onClick={handleSetPasscode} disabled={!newPass1 || newPass1 !== newPass2}>Save</button>
                </div>
              </div>
            )}
          </div>
          <div className="menu-sep" />
          <div className="menu-item" onClick={async () => { await toggleAutoLock(); }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" readOnly checked={autoLockEnabled} />
              <span>Auto-lock after 5 minutes</span>
            </label>
          </div>
          <div className="menu-sep" />
          {/* Rare Sats Database / ProvenanceBuilder menu removed; rare sats are powered solely by Magic Eden now. */}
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
