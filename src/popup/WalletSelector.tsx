import React, { useEffect, useRef, useState } from 'react';
import { WalletProfile, getProfiles, setCurrentProfile, addProfile, renameProfile } from '../utils/wallets';

export default function WalletSelector({ onChange }: { onChange: (profile: WalletProfile) => void }) {
  const [profiles, setProfiles] = useState<WalletProfile[]>([]);
  const [currentId, setCurrentId] = useState<string>('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    (async () => {
      const list = await getProfiles();
      setProfiles(list);
      if (list[0]) {
        setCurrentId(list[0].id);
        onChange(list[0]);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!ref.current) return;
      if (!ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  async function handleSelect(id: string) {
    setCurrentId(id);
    await setCurrentProfile(id);
    const p = profiles.find(x => x.id === id);
    if (p) onChange(p);
    setOpen(false);
  }

  async function handleAdd() {
    const name = prompt('Name for new wallet');
    if (!name) return;
    const p = await addProfile(name);
    const list = await getProfiles();
    setProfiles(list);
    setCurrentId(p.id);
    onChange(p);
  }

  async function handleRename() {
    const p = profiles.find(x => x.id === currentId);
    if (!p) return;
    const name = prompt('Rename wallet', p.name);
    if (!name) return;
    await renameProfile(p.id, name);
    const list = await getProfiles();
    setProfiles(list);
  }

  const current = profiles.find(p => p.id === currentId);

  return (
    <div className="settings" ref={ref}>
      <button className="btn-secondary" onClick={() => setOpen(o => !o)} aria-label="Select address">Addresses</button>
      {current && <span className="badge" style={{ marginLeft: 8 }}>{current.name}</span>}
      {open && (
        <div className="menu">
          {profiles.map(p => (
            <button className="menu-item" key={p.id} onClick={() => handleSelect(p.id)}>
              {p.name}
            </button>
          ))}
          <div className="menu-sep" />
          <button className="menu-item" onClick={handleAdd}>New address</button>
          <button className="menu-item" onClick={handleRename} disabled={!currentId}>Rename address</button>
        </div>
      )}
    </div>
  );
}
