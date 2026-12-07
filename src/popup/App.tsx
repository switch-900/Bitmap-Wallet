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
import { primeAssetCacheForUtxos } from '../utils/assetDb';
import { resolveOutpointInscriptionIds, fetchInscriptionContent } from '../utils/inscriptions';
import { fetchUtxos } from '../utils/api';
import BrandLogo from './components/BrandLogo';
import { ToastProvider } from './components/Toast';
import { wipeString } from '../utils/memoryGuard';
import { storeSessionSecrets, getSessionSecrets, clearSessionSecrets } from '../utils/sessionVault';
import { type WalletState, walletStore } from '../wallet';

export default function App() {
  return (
    <ToastProvider>
      <AppInner />
    </ToastProvider>
  );
}

function AppInner() {
  const [utxoData, setUtxoData] = useState<any[]>([]);
  const [address, setAddress] = useState<string>('');
  const [mnemonic, setMnemonic] = useState<string>('');
  const [hasVault, setHasVault] = useState<boolean>(false);
  const [loadingVault, setLoadingVault] = useState<boolean>(true);
  const [walletState, setWalletState] = useState<WalletState | null>(null);
  const [showAbout, setShowAbout] = useState<boolean>(false);
  const [currentProfile, setCurrentProfile] = useState<WalletProfile | null>(null);
  const [passphrase, setPassphrase] = useState<string | undefined>(undefined);
  const [showRestore, setShowRestore] = useState<boolean>(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(false);
  const [showSendBtc, setShowSendBtc] = useState<boolean>(false);
  const [showSendAsset, setShowSendAsset] = useState<boolean>(false);
  const [assetSelectionMode, setAssetSelectionMode] = useState<boolean>(false);
  const [selectedAssetKeys, setSelectedAssetKeys] = useState<string[]>([]);
  type AssetType = 'inscription' | 'bitmap' | 'rune' | 'unknown';
  const [selectedAssetMeta, setSelectedAssetMeta] = useState<Record<string, { assetType: AssetType; to?: string }>>({});
  const [showResetConfirm, setShowResetConfirm] = useState<boolean>(false);
  const [resetConfirmText, setResetConfirmText] = useState<string>('');

  // Approval route handling (must not shortcut hooks; only conditional rendering)
  const params = new URLSearchParams(window.location.search);
  const isApprove = params.get('approve') === '1';

  useEffect(() => {
    let mounted = true;
    (async () => {
      const bundle = await storage.get<string>('vault');
      if (!mounted) return;
      setHasVault(!!bundle);

      // Rehydrate from session vault if the popup was re-opened while still unlocked.
      // This is the key win: the mnemonic string only exists in JS for the
      // lifetime of this popup instance. When the popup closes, the JS context
      // is GC'd and the secret lives only in chrome.storage.session (C++ backing).
      try {
        const session = await getSessionSecrets();
        if (session && mounted) {
          setMnemonic(session.mnemonic);
          setPassphrase(session.passphrase);
        }
      } catch {}

      if (mounted) setLoadingVault(false);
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

  // Sync session vault when mnemonic changes.
  // On unlock: storeSessionSecrets was already called by the unlock handler,
  // so this is just a safety sync.  On lock: clearSessionSecrets is called
  // by the lock handler, and this effect also fires as a fallback.
  useEffect(() => {
    if (!mnemonic) {
      clearSessionSecrets().catch(() => {});
    }
    // Note: we intentionally do NOT store here on every mnemonic change.
    // Storing is done explicitly at unlock/onboard time to avoid redundant writes.
  }, [mnemonic]);

  // Auto-lock on inactivity (default 5 minutes; configurable via settings.autoLockMinutes)
  useEffect(() => {
    let timer: any = null;

    const doLock = () => {
      // Clear session vault first (C++ backing store)
      clearSessionSecrets().catch(() => {});
      // Overwrite sensitive strings with random garbage before clearing state.
      setMnemonic((prev) => { if (prev) wipeString(prev.length); return ''; });
      setPassphrase((prev) => { if (prev) wipeString(prev.length); return undefined; });
      setAddress('');
      setUtxoData([]);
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
    return (
      <div className="container full-center">
        <div className="loading-screen">
          <BrandLogo size={48} />
          <div className="loading-text">Loading wallet…</div>
        </div>
      </div>
    );
  }
  if (!mnemonic) {
    return (
      <div className="container full-center">
        <div className="section card page-container">
          {showOnboarding ? (
            <Onboarding
              onReady={async ({ mnemonic, passphrase }) => { await storeSessionSecrets({ mnemonic, passphrase: passphrase || undefined }); setMnemonic(mnemonic); setPassphrase(passphrase); setShowOnboarding(false); setShowRestore(false); }}
              onCancel={() => setShowOnboarding(false)}
            />
          ) : showRestore ? (
            <Restore
              onReady={async ({ mnemonic, passphrase }) => { await storeSessionSecrets({ mnemonic, passphrase: passphrase || undefined }); setMnemonic(mnemonic); setPassphrase(passphrase); setShowRestore(false); }}
              onCancel={() => { setShowRestore(false); }}
            />
          ) : hasVault ? (
            <Unlock
              hasVault={true}
              onUnlocked={async ({ mnemonic, passphrase }) => { await storeSessionSecrets({ mnemonic, passphrase: passphrase || undefined }); setMnemonic(mnemonic); setPassphrase(passphrase); setShowRestore(false); }}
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20, animation: 'slideUp 0.4s ease-out' }}>
              <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                <BrandLogo size={44} />
                <div>
                  <h2 style={{ margin: '0 0 6px 0', fontSize: 22 }}>BitmapWallet</h2>
                  <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13, lineHeight: 1.5 }}>Secure Taproot wallet for<br/>Ordinals, Bitmaps & more</p>
                </div>
              </div>
              <div style={{ display: 'grid', gap: 10 }}>
                <button 
                  onClick={() => setShowOnboarding(true)}
                  style={{ padding: '14px 20px', fontSize: 15 }}
                >
                  Create New Wallet
                </button>
                <button 
                  className="btn-secondary" 
                  onClick={() => setShowRestore(true)}
                  style={{ padding: '14px 20px', fontSize: 15 }}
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
              <BrandLogo size={26} />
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
                clearSessionSecrets().catch(() => {});
                setMnemonic((prev) => { if (prev) wipeString(prev.length); return ''; });
                setPassphrase((prev) => { if (prev) wipeString(prev.length); return undefined; });
                setAddress('');
                setUtxoData([]);
              }}
              onReset={async () => {
                setShowResetConfirm(true);
                setResetConfirmText('');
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
            onWalletStateChange={(ws: WalletState) => setWalletState(ws)}
            onLock={async () => {
              await clearSessionSecrets();
              setMnemonic((prev) => { if (prev) wipeString(prev.length); return ''; });
              setPassphrase((prev) => { if (prev) wipeString(prev.length); return undefined; });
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
        onSendAsset={() => { setAssetSelectionMode(true); setSelectedAssetKeys([]); setSelectedAssetMeta({}); }}
        selectionMode={assetSelectionMode}
        selectionCount={selectedAssetKeys.length}
        onCancelSelection={() => { setAssetSelectionMode(false); setSelectedAssetKeys([]); }}
        onContinueSelection={() => {
          if (!selectedAssetKeys.length) return;
          setShowSendAsset(true);
          setAssetSelectionMode(false);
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
          walletState={walletState}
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
          walletState={walletState}
          initialSelectedOutpoints={selectedAssetKeys}
          initialSelectedAssets={selectedAssetKeys.map(k => ({ outpoint: k, assetType: (selectedAssetMeta[k]?.assetType || 'inscription') as AssetType, to: selectedAssetMeta[k]?.to }))}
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
            <code>Local-only keys, password-encrypted storage</code>
            <div>APIs:</div>
            <code>Public mempool/ordinals endpoints</code>
          </div>
        </Modal>
      )}
      {showResetConfirm && (
        <Modal title="Reset Wallet" onClose={() => setShowResetConfirm(false)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ padding: 12, background: 'rgba(231, 76, 60, 0.15)', borderRadius: 8, border: '1px solid rgba(231, 76, 60, 0.4)' }}>
              <div style={{ fontWeight: 700, marginBottom: 4, color: 'var(--err)' }}>This action is irreversible!</div>
              <div style={{ fontSize: 13, opacity: 0.9 }}>
                This will permanently delete your encrypted vault and all wallet data. You will only be able to recover your funds if you have backed up your mnemonic phrase.
              </div>
            </div>
            <div style={{ fontSize: 13 }}>Type <strong>RESET</strong> to confirm:</div>
            <input
              type="text"
              placeholder="Type RESET"
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              autoFocus
              style={{ textAlign: 'center', fontSize: 15 }}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn-secondary"
                onClick={() => { setShowResetConfirm(false); setResetConfirmText(''); }}
                style={{ flex: 1 }}
              >
                Cancel
              </button>
              <button
                disabled={resetConfirmText !== 'RESET'}
                onClick={async () => {
                  await storage.remove('vault');
                  await storage.remove('vault_passphrase');
                  await storage.remove('walletSnapshot');
                  await storage.remove('profiles');
                  await clearSessionSecrets();
                  // Clear HD wallet caches
                  try { await walletStore.clearAll(); } catch {}
                  setMnemonic((prev) => { if (prev) wipeString(prev.length); return ''; });
                  setPassphrase((prev) => { if (prev) wipeString(prev.length); return undefined; });
                  setAddress('');
                  setUtxoData([]);
                  setHasVault(false);
                  setShowResetConfirm(false);
                  setResetConfirmText('');
                }}
                style={{
                  flex: 1,
                  background: resetConfirmText === 'RESET' ? 'var(--err)' : undefined,
                  opacity: resetConfirmText === 'RESET' ? 1 : 0.5
                }}
              >
                Reset Wallet
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
