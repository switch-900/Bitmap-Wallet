import React, { useEffect, useState } from 'react';
import WalletManager from './WalletManager';
import WalletTabs from './WalletTabs';
import { storage } from '../utils/storage';
import Unlock from './Unlock';
import Onboarding from './Onboarding';
import SettingsMenu from './SettingsMenu';
import Modal from './Modal';
import { ensureDefaultProfile, WalletProfile, addProfile, getProfiles, renameProfile } from '../utils/wallets';
import Restore from './Restore';
import Approve from './Approve';
import BottomNav from './BottomNav';
import SendBtcModal from './SendBtcModal';
import SendAssetModal from './SendAssetModal';
import VaultAuthModal from './VaultAuthModal';
import { primeAssetCacheForUtxos } from '../utils/assetDb';
import { resolveOutpointInscriptionIds, fetchInscriptionContent } from '../utils/inscriptions';
import { fetchUtxos } from '../utils/api';

export default function App() {
  const [utxoData, setUtxoData] = useState<any[]>([]);
  const [address, setAddress] = useState<string>('');
  const [mnemonic, setMnemonic] = useState<string>('');
  const [hasVault, setHasVault] = useState<boolean>(false);
  const [loadingVault, setLoadingVault] = useState<boolean>(true);
  const [showAbout, setShowAbout] = useState<boolean>(false);
  const [currentProfile, setCurrentProfile] = useState<WalletProfile | null>(null);
  const [passphrase, setPassphrase] = useState<string | undefined>(undefined);
  const [showRestore, setShowRestore] = useState<boolean>(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(false);
  const [showSendBtc, setShowSendBtc] = useState<boolean>(false);
  const [showSendAsset, setShowSendAsset] = useState<boolean>(false);
  const [assetSelectionMode, setAssetSelectionMode] = useState<boolean>(false);
  const [selectionPurpose, setSelectionPurpose] = useState<'send' | 'vault' | null>(null);
  const [selectedAssetKeys, setSelectedAssetKeys] = useState<string[]>([]);
  type AssetType = 'inscription' | 'rare-sat' | 'bitmap' | 'rune' | 'alkane' | 'unknown';
  const [selectedAssetMeta, setSelectedAssetMeta] = useState<Record<string, { assetType: AssetType; to?: string }>>({});
  const [showVaultConfirm, setShowVaultConfirm] = useState<boolean>(false);
  const [vaultError, setVaultError] = useState<string | null>(null);

  // Approval route handling (must not shortcut hooks; only conditional rendering)
  const params = new URLSearchParams(window.location.search);
  const isApprove = params.get('approve') === '1';

  useEffect(() => {
    let mounted = true;
    (async () => {
      const bundle = await storage.get<string>('vault');
      if (!mounted) return;
      setHasVault(!!bundle);
      setLoadingVault(false);
      const profile = await ensureDefaultProfile();
      if (mounted) setCurrentProfile(profile);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // After unlocking/onboarding, ensure profiles exist and current profile is set
  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!mnemonic) return;
      const profile = await ensureDefaultProfile();
      if (mounted) setCurrentProfile(profile);
    })();
    return () => { mounted = false; };
  }, [mnemonic]);

  // Reflect unlocked state to chrome.storage.session for approval popups
  useEffect(() => {
    try {
      // @ts-ignore
      if (typeof chrome !== 'undefined' && chrome?.storage?.session) {
        chrome.storage.session.set({ unlocked: !!mnemonic });
      }
    } catch {}
  }, [mnemonic]);

  // Auto-lock on inactivity (default 5 minutes; configurable via settings.autoLockMinutes)
  useEffect(() => {
    let timer: any = null;
    let disposed = false;

    const doLock = () => {
      setMnemonic('');
      setPassphrase(undefined);
      setAddress('');
      setUtxoData([]);
      try {
        // @ts-ignore
        if (typeof chrome !== 'undefined' && chrome?.storage?.session) {
          chrome.storage.session.set({ unlocked: false });
        }
      } catch {}
    };

    const schedule = async () => {
      try {
        const settings = (await storage.get<any>('settings')) || {};
        const minutes = typeof settings.autoLockMinutes === 'number' ? settings.autoLockMinutes : 5;
        if (!mnemonic || minutes <= 0) return; // disabled or not unlocked
        if (timer) { clearTimeout(timer); timer = null; }
        timer = setTimeout(() => { doLock(); }, minutes * 60_000);
      } catch {}
    };

    const reset = () => {
      if (!mnemonic) return;
      if (timer) { clearTimeout(timer); timer = null; }
      schedule();
    };

    // Events considered as activity
    const events: (keyof DocumentEventMap)[] = ['mousemove', 'keydown', 'click', 'visibilitychange'];
    events.forEach((evt) => document.addEventListener(evt, reset));
    schedule();

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      events.forEach((evt) => document.removeEventListener(evt, reset));
    };
  }, [mnemonic]);

  // Pre-unlock warm-up: prime caches off-screen so previews are instant after unlocking
  // Hooks must not be called conditionally; guard inside the effect instead
  useEffect(() => {
    if (loadingVault || !!mnemonic) return; // only warm-up when locked and not loading
    let alive = true;
    (async () => {
      try {
        const addr = await storage.get<string>('currentAddress');
        if (!addr || !alive) return;
        const utxos = await fetchUtxos(addr).catch(() => [] as any[]);
        const simple = (utxos || []).slice(0, 40).map((u: any) => ({ txid: u.txid, vout: u.vout }));
        if (!simple.length || !alive) return;
        await primeAssetCacheForUtxos(
          simple,
          async (outpoint: string) => {
            const [txid, voutStr] = outpoint.split(':');
            const vout = Number(voutStr);
            return await resolveOutpointInscriptionIds(txid!, vout);
          },
          async (inscriptionId: string) => {
            const url = `https://ordinals.com/content/${inscriptionId}`;
            try {
              const res = await fetch(url, { method: 'HEAD' });
              return { contentType: res.headers.get('content-type') || undefined, contentLength: Number(res.headers.get('content-length') || '') || undefined };
            } catch {
              const res = await fetch(url, { method: 'GET' });
              return { contentType: res.headers.get('content-type') || undefined, contentLength: Number(res.headers.get('content-length') || '') || undefined };
            }
          },
          async (inscriptionId: string) => {
            // This will also render and persist PNG previews for bitmap/parcel text inscriptions in a DOM context
            const data = await fetchInscriptionContent(inscriptionId);
            const textSnippet = data.kind === 'text' ? (data.text || '').slice(0, 4000) : undefined;
            return { textSnippet };
          },
          {
            primeImages: true,
            maxInlineBytes: 1_000_000,
            fetchImageBlob: async (inscriptionId: string) => {
              const url = `https://ordinals.com/content/${inscriptionId}`;
              const res = await fetch(url);
              if (!res.ok) return undefined;
              const ct = res.headers.get('content-type') || '';
              if (!ct.startsWith('image/')) return undefined;
              return await res.blob();
            },
            generateThumb: async (blob: Blob) => {
              try {
                if (typeof document === 'undefined' || typeof Image === 'undefined') return undefined;
                const url = URL.createObjectURL(blob);
                try {
                  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                    const i = new Image();
                    i.onload = () => resolve(i);
                    i.onerror = reject;
                    i.src = url;
                  });
                  const maxDim = 256;
                  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
                  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
                  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
                  const canvas = document.createElement('canvas');
                  canvas.width = w; canvas.height = h;
                  const ctx = canvas.getContext('2d');
                  if (ctx) ctx.drawImage(img, 0, 0, w, h);
                  return canvas.toDataURL('image/webp', 0.85);
                } finally {
                  URL.revokeObjectURL(url);
                }
              } catch {
                return undefined;
              }
            }
          }
        );
      } catch {}
    })();
    return () => { alive = false; };
  }, [mnemonic, loadingVault, hasVault]);

  // Example: pass address and utxoData to WalletManager, fetch UTXOs, then pass to WalletTabs
  // Approval view takes precedence
  if (isApprove) {
    return (
      <div className="container full-center">
        <div className="section card page-container">
          <Approve />
        </div>
      </div>
    );
  }

  // Locked or Onboarding minimal views (no header/tabs)
  if (loadingVault) {
    return <div className="container full-center"><div>Loading…</div></div>;
  }
  if (!mnemonic) {
    return (
      <div className="container full-center">
        <div className="section card page-container">
          {showOnboarding ? (
            <Onboarding
              onReady={({ mnemonic, passphrase }) => { setMnemonic(mnemonic); setPassphrase(passphrase); setShowOnboarding(false); setShowRestore(false); }}
              onCancel={() => setShowOnboarding(false)}
            />
          ) : showRestore ? (
            <Restore
              onReady={({ mnemonic, passphrase }) => { setMnemonic(mnemonic); setPassphrase(passphrase); setShowRestore(false); }}
              onCancel={() => { setShowRestore(false); }}
            />
          ) : hasVault ? (
            <Unlock
              hasVault={true}
              onUnlocked={({ mnemonic, passphrase }) => { setMnemonic(mnemonic); setPassphrase(passphrase); setShowRestore(false); }}
              onNewAddress={async () => {
                const profiles = await getProfiles();
                const nextIdx = profiles.reduce((m, p) => Math.max(m, p.accountIndex), -1) + 1;
                await addProfile(`Address ${nextIdx + 1}`);
              }}
              onCreateNewWallet={async () => {
                await storage.remove('vault');
                setHasVault(false);
                setShowOnboarding(true);
              }}
              onRestore={() => setShowRestore(true)}
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ textAlign: 'center' }}>
                <h2 style={{ margin: '0 0 8px 0' }}>Welcome to BitmapWallet</h2>
                <p style={{ margin: 0, opacity: 0.8, fontSize: 14 }}>Get started by creating a new wallet or restoring an existing one</p>
              </div>
              <div style={{ display: 'grid', gap: 12 }}>
                <button 
                  onClick={() => setShowOnboarding(true)}
                  style={{ padding: '16px 20px', fontSize: 15 }}
                >
                  Create New Wallet
                </button>
                <button 
                  className="btn-secondary" 
                  onClick={() => setShowRestore(true)}
                  style={{ padding: '16px 20px', fontSize: 15 }}
                >
                  Restore Existing Wallet
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Unlocked app view
  return (
    <>
      <div className="container">
        <div className="header">
          <div className="brand">
            <span className="brand-logo" aria-hidden>
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 13 14">
      <defs>
        <linearGradient id="innerFill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#ff993b" />
          <stop offset="100%" stop-color="#ff7b19" />
        </linearGradient>
      </defs>

      <g>
        <rect x="0" y="0" width="4.5" height="4.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="5.2" y="0" width="6.5" height="6.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="0" y="5.2" width="4.5" height="4.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="5.2" y="7.2" width="3.5" height="3.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="9.2" y="7.2" width="2.5" height="2.5" rx="0.5" fill="url(#innerFill)" />
        <rect x="0" y="10.4" width="2.5" height="2.5" rx="0.5" fill="url(#innerFill)" />
      </g>
    </svg>
            </span>
            <div>
              <h2>BitmapWallet</h2>
              <div className="subtitle">Taproot • Ordinals • Bitmaps</div>
            </div>
          </div>
          <div className="row">
            {/* Open in Window button */}
            <button
              className="icon-btn"
              title="Open in window"
              onClick={() => {
                try {
                  // @ts-ignore
                  const url = typeof chrome !== 'undefined' && chrome?.runtime?.getURL
                    ? // @ts-ignore
                      chrome.runtime.getURL('public/App.html?window=1')
                    : 'public/App.html?window=1';
                  // Prefer chrome.windows.create to open a true popup window
                  // @ts-ignore
                  if (typeof chrome !== 'undefined' && chrome?.windows?.create) {
                    // @ts-ignore
                    chrome.windows.create({ url, type: 'popup', width: 960, height: 720 });
                  } else {
                    window.open(url, '_blank', 'noopener,noreferrer,width=960,height=720');
                  }
                } catch {
                  // Fallback if any issue occurs
                  window.open('public/App.html?window=1', '_blank', 'noopener,noreferrer,width=960,height=720');
                }
              }}
              aria-label="Open in window"
            >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="24" height="24" aria-hidden>
                <path d="M5 5h9a2 2 0 0 1 2 2v1h-2V7H5v12h11v-9h2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/>
                <path d="M14 5V3h7v7h-2V7.414l-6.293 6.293-1.414-1.414L17.586 6H14z"/>
              </svg>
            </button>
            <SettingsMenu
              onLock={() => {
                setMnemonic('');
                setPassphrase(undefined);
                setAddress('');
                setUtxoData([]);
                try { // @ts-ignore
                  if (typeof chrome !== 'undefined' && chrome?.storage?.session) { chrome.storage.session.set({ unlocked: false }); }
                } catch {}
              }}
              onReset={async () => {
                await storage.remove('vault');
                setMnemonic('');
                setPassphrase(undefined);
                setAddress('');
                setUtxoData([]);
                setHasVault(false);
                try { // @ts-ignore
                  if (typeof chrome !== 'undefined' && chrome?.storage?.session) { chrome.storage.session.set({ unlocked: false }); }
                } catch {}
              }}
              onAbout={() => setShowAbout(true)}
              onNewAddress={async () => {
                const profiles = await getProfiles();
                const nextIdx = profiles.reduce((m, p) => Math.max(m, p.accountIndex), -1) + 1;
                const p = await addProfile(`Address ${nextIdx + 1}`);
                setCurrentProfile(p);
              }}
              onRenameAddress={async () => {
                if (!currentProfile) return;
                const name = prompt('Rename address', currentProfile.name);
                if (!name) return;
                await renameProfile(currentProfile.id, name);
                setCurrentProfile({ ...currentProfile, name });
              }}
            />
          </div>
        </div>
        <div className="section card">
          <WalletManager
            setAddress={setAddress}
            address={address}
            setUtxoData={setUtxoData}
            mnemonic={mnemonic}
            passphrase={passphrase}
            accountIndex={currentProfile?.accountIndex ?? 0}
            onProfileChange={(p: WalletProfile) => setCurrentProfile(p)}
            onLock={async () => {
              setMnemonic('');
              setPassphrase(undefined);
              setAddress('');
              setUtxoData([]);
            }}
          />
        </div>
        <div className="section card">
          <WalletTabs
            utxoData={utxoData}
            assetSelectionMode={assetSelectionMode}
            selectedAssetKeys={selectedAssetKeys}
            onToggleAssetSelect={(outpoint?: string, assetType?: string) => {
              if (!outpoint) return;
              setSelectedAssetKeys(prev => prev.includes(outpoint) ? prev.filter(k => k !== outpoint) : [...prev, outpoint]);
              setSelectedAssetMeta(prev => {
                const next = { ...prev } as Record<string, { assetType: AssetType; to?: string }>;
                if (next[outpoint]) {
                  // toggle off -> remove meta
                  if (selectedAssetKeys.includes(outpoint)) {
                    delete next[outpoint];
                  }
                } else if (assetType) {
                  next[outpoint] = { assetType: (assetType as AssetType) };
                }
                return next;
              });
            }}
            onSetAssetDestination={(outpoint: string, to: string) => {
              setSelectedAssetMeta(prev => ({ ...prev, [outpoint]: { assetType: prev[outpoint]?.assetType || 'inscription', to } }));
            }}
          />
        </div>
      </div>
      {/* Bottom navigation for primary actions */}
      <BottomNav
        onSendBtc={() => setShowSendBtc(true)}
        onSendAsset={() => { setSelectionPurpose('send'); setAssetSelectionMode(true); setSelectedAssetKeys([]); setSelectedAssetMeta({}); }}
        onAddToVault={() => { setSelectionPurpose('vault'); setAssetSelectionMode(true); setSelectedAssetKeys([]); setSelectedAssetMeta({}); }}
        selectionMode={assetSelectionMode}
        selectionCount={selectedAssetKeys.length}
        onCancelSelection={() => { setAssetSelectionMode(false); setSelectedAssetKeys([]); setSelectionPurpose(null); }}
        onContinueSelection={() => {
          if (!selectedAssetKeys.length) return;
          setShowSendAsset(true);
          setAssetSelectionMode(false);
          setSelectionPurpose(null);
        }}
        selectionPurpose={selectionPurpose}
        onConfirmVaultSelection={async () => {
          try {
            setVaultError(null);
            if (!selectedAssetKeys.length) return;
            const { hasPasscode, setAssetVaulted } = await import('../utils/vault');
            if (!(await hasPasscode())) {
              alert('Set a vault passcode in Settings first.');
              return;
            }
            setShowVaultConfirm(true);
          } catch (e: any) {
            setVaultError(e?.message || 'Failed to prepare vault confirmation');
          }
        }}
      />
      {/* Modals */}
      {showSendBtc && (
        <SendBtcModal
          isOpen={showSendBtc}
          onClose={() => setShowSendBtc(false)}
          changeAddress={address}
          mnemonic={mnemonic}
          passphrase={passphrase}
          accountIndex={currentProfile?.accountIndex ?? 0}
        />
      )}
      {showSendAsset && (
        <SendAssetModal
          isOpen={showSendAsset}
          onClose={() => setShowSendAsset(false)}
          changeAddress={address}
          mnemonic={mnemonic}
          passphrase={passphrase}
          accountIndex={currentProfile?.accountIndex ?? 0}
          initialSelectedOutpoints={selectedAssetKeys}
          initialSelectedAssets={selectedAssetKeys.map(k => ({ outpoint: k, assetType: (selectedAssetMeta[k]?.assetType || 'inscription') as AssetType, to: selectedAssetMeta[k]?.to }))}
        />
      )}
      {showVaultConfirm && (
        <VaultAuthModal
          isOpen={showVaultConfirm}
          title="Confirm Add to Vault"
          onCancel={() => setShowVaultConfirm(false)}
          onVerified={async () => {
            try {
              const { setAssetVaulted } = await import('../utils/vault');
              for (const k of selectedAssetKeys) {
                try { await setAssetVaulted(k, true); } catch {}
              }
              setShowVaultConfirm(false);
              setAssetSelectionMode(false);
              setSelectionPurpose(null);
              setSelectedAssetKeys([]);
            } catch (e) {
              // best-effort; stay open on catastrophic error
            }
          }}
        />
      )}
      {/* Inscribe modal removed */}
      {showAbout && (
        <Modal title="About BitmapWallet" onClose={() => setShowAbout(false)}>
          <p>Lightweight Bitcoin wallet focused on Taproot, Ordinals, and Bitmaps.</p>
          <div className="kv mt-12">
            <div>Build:</div>
            <code>Browser extension (Manifest V3)</code>
            <div>Security:</div>
            <code>Local-only keys, password-encrypted vault</code>
            <div>APIs:</div>
            <code>Public mempool/ordinals endpoints</code>
          </div>
        </Modal>
      )}
    </>
  );
}
