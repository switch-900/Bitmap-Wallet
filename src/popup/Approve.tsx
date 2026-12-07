import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as bitcoin from 'bitcoinjs-lib';
import '../utils/ecc'; // shared ECC init
import { storage } from '../utils/storage';
import { decryptMnemonic } from '../utils/secureStorage';
import { mnemonicToSeed, mnemonicToSeedWithPassphrase } from '../utils/bitcoin';
import { storeSessionSecrets, getSessionSecrets } from '../utils/sessionVault';
import { wipeString } from '../utils/memoryGuard';
import { signMatchingInputs, pickSigningNodeForPsbt, enrichInputsForSigning, detectInputTypeFromScript, pushPsbt as pushPsbtUtil } from '../utils/psbt';
import { checkUtxoForAssets } from '../utils/utxoFilter';
import PsbtSummary from './PsbtSummary';
import PsbtFriendlyView from './PsbtFriendlyView';
import { getTxExplorerUrl } from '../utils/api';
import { signPsbtHd, walletStore, validateSpend, resolveSigningAddress, signMessageForRecord, createAssetProof, type WalletState } from '../wallet';

/** Account index of the active profile (same rule the background script uses). */
async function getActiveAccountIndex(): Promise<number> {
  const profiles: Array<{ id: string; accountIndex: number }> = (await storage.get<any>('walletProfiles')) || [];
  const currentId = await storage.get<string>('currentProfileId');
  const profile = currentId ? profiles.find(p => p.id === currentId) : profiles[0];
  return profile?.accountIndex ?? 0;
}

/**
 * Inscription preview for the approval screen. Images load from the same
 * ordinals.com content URL the wallet's Ordinals tab already uses; anything
 * else (or a failed load) shows a neutral placeholder.
 */
function InscriptionThumb({ inscriptionId, contentType }: { inscriptionId: string; contentType?: string }) {
  const [failed, setFailed] = useState(false);
  const ct = String(contentType || '').toLowerCase();
  const isImage = ct.startsWith('image/') && !ct.includes('svg') && /^[0-9a-f]{64}i\d+$/.test(inscriptionId);
  const box: React.CSSProperties = {
    width: 56, height: 56, borderRadius: 8, flexShrink: 0, background: 'var(--bg-elev)',
    border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 10, color: 'var(--muted)', overflow: 'hidden',
  };
  if (!isImage || failed) return <div style={box}>{ct ? ct.split('/')[0] : 'asset'}</div>;
  return (
    <div style={box}>
      <img
        src={`https://ordinals.com/content/${inscriptionId}`}
        alt="Inscription preview"
        onError={() => setFailed(true)}
        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', imageRendering: 'pixelated' }}
      />
    </div>
  );
}

/** Who is asking, and which address (with its derivation path) will sign. */
function SignerDetails({ origin, address, derivationPath, addressLabel = 'Signing address' }: { origin: string; address?: string; derivationPath?: string; addressLabel?: string }) {
  const row: React.CSSProperties = { display: 'flex', gap: 8, fontSize: 11, marginTop: 4 };
  const label: React.CSSProperties = { color: 'var(--muted)', minWidth: 96, flexShrink: 0 };
  const value: React.CSSProperties = { overflowWrap: 'anywhere' };
  return (
    <div style={{ marginTop: 8 }}>
      <div style={row}><span style={label}>Requested by</span><code className="mono" style={value}>{origin}</code></div>
      <div style={row}><span style={label}>{addressLabel}</span><code className="mono" style={value}>{address || 'unknown'}</code></div>
      <div style={row}><span style={label}>Derivation path</span><code className="mono" style={value}>{derivationPath || 'unknown'}</code></div>
    </div>
  );
}

function useQuery() {
  return useMemo(() => new URLSearchParams(window.location.search), []);
}

export default function Approve() {
  const q = useQuery();
  const rid = Number(q.get('rid') || '0');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [req, setReq] = useState<{ id: number; origin: string; method: string; params?: any } | null>(null);
  const [password, setPassword] = useState('');
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState<string | undefined>(undefined);
  const [locked, setLocked] = useState<boolean>(true);
  const [psbtInfo, setPsbtInfo] = useState<null | { 
    outputs: Array<{ address?: string; value: number; scriptHex: string }>; 
    inputs?: Array<{ txid: string; vout: number; value?: number; scriptHex: string; address?: string }>; 
    totalOut: number; 
    totalIn?: number; 
    fee?: number; 
    vsize?: number;
    hasAssetRisk?: boolean;
    assetInputs?: Array<{ txid: string; vout: number; value: number; assets: any }>;
    assetOutputs?: Array<{ index: number; value: number; address?: string; isTaproot?: boolean }>;
    decoded?: any;
    ownAddresses?: string[];
  }>(null);
  const [signPreview, setSignPreview] = useState<null | {
    xOnlyHex: string;
    expectedAddress: string;
    willSign: number;
    total: number;
    perInput: Array<{ index: number; address?: string; match: boolean; type: string }>
  }>(null);
  const [successTxId, setSuccessTxId] = useState<string | null>(null);
  const [networkSettings, setNetworkSettings] = useState<'mainnet' | 'testnet'>('mainnet');
  const [explorerUrl, setExplorerUrl] = useState('');
  const [lockoutRemaining, setLockoutRemaining] = useState(0);
  const failedAttempts = useRef(0);
  const lockoutTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const startLockout = (durationMs: number) => {
    const until = Date.now() + durationMs;
    if (lockoutTimer.current) clearInterval(lockoutTimer.current);
    setLockoutRemaining(Math.ceil(durationMs / 1000));
    lockoutTimer.current = setInterval(() => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) {
        setLockoutRemaining(0);
        if (lockoutTimer.current) clearInterval(lockoutTimer.current);
        lockoutTimer.current = null;
      } else {
        setLockoutRemaining(left);
      }
    }, 500);
  };

  useEffect(() => {
    let alive = true;
    chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_GET_REQUEST', id: rid }, (resp) => {
      if (!alive) return;
      if (resp?.error) {
        setError(resp.error?.message || 'Request not found');
      } else {
        setReq(resp?.result || null);
      }
      setLoading(false);
    });
    return () => { alive = false; };
  }, [rid]);

  // Fetch network settings for mempool link
  useEffect(() => {
    (async () => {
      const settings = await storage.get<any>('settings') || {};
      setNetworkSettings(settings.network === 'testnet' ? 'testnet' : 'mainnet');
    })();
  }, []);

  // Resolve explorer URL when a transaction is successfully broadcast
  useEffect(() => {
    if (successTxId) {
      const isTestnet = networkSettings === 'testnet';
      getTxExplorerUrl(successTxId, isTestnet ? 'testnet' : 'mainnet').then(setExplorerUrl);
    }
  }, [successTxId, networkSettings]);

  async function tryUnlock() {
    if (lockoutRemaining > 0) return;
    try {
      const bundle = await storage.get<string>('vault');
      if (!bundle) { setError('Vault not found.'); return; }
      const m = await decryptMnemonic(bundle, password);
      let pf: string | undefined = undefined;
      const passBundle = await storage.get<string>('vault_passphrase');
      if (passBundle) {
        try { pf = await decryptMnemonic(passBundle, password); } catch {}
      }
      failedAttempts.current = 0;
      setMnemonic(m);
      setPassphrase(pf);
      setLocked(false);
      // Store to session vault so future approval popups can auto-unlock
      try { await storeSessionSecrets({ mnemonic: m, passphrase: pf }); } catch {}
      // Wipe password from state
      setPassword(wipeString(password.length));
      setPassword('');
    } catch {
      failedAttempts.current++;
      const MAX_ATTEMPTS = 5;
      const BASE_LOCKOUT_MS = 5_000;
      if (failedAttempts.current >= MAX_ATTEMPTS) {
        const lockMs = Math.min(BASE_LOCKOUT_MS * Math.pow(2, failedAttempts.current - MAX_ATTEMPTS), 300_000);
        startLockout(lockMs);
        setError(`Too many failed attempts. Try again in ${Math.ceil(lockMs / 1000)}s.`);
      } else {
        setError(`Invalid password. (${MAX_ATTEMPTS - failedAttempts.current} attempts remaining)`);
      }
    }
  }

  // Try to rehydrate from session vault (user already unlocked in main popup).
  // If successful, skip the password prompt entirely.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const session = await getSessionSecrets();
        if (session && alive) {
          setMnemonic(session.mnemonic);
          setPassphrase(session.passphrase);
          setLocked(false);
        }
      } catch {}
    })();
    return () => { alive = false; };
  }, []);

  // When PSBT is present, compute a summary via background (robust parsing), and flag asset risk
  useEffect(() => {
    (async () => {
      if (!req || (req.method !== 'signPsbt' && req.method !== 'signAndPushPsbt' && req.method !== 'signPsbts')) { setPsbtInfo(null); return; }
      try {
        const base64OrHex = (req.method === 'signPsbt' || req.method === 'signAndPushPsbt') ? req.params?.psbt : (Array.isArray(req.params?.psbtHexs) ? req.params.psbtHexs[0] : undefined);
        if (typeof base64OrHex !== 'string') return;
        // Get robust summary from background so popup doesn't rely on library internals
        await new Promise<void>((resolve) => {
          chrome.runtime.sendMessage(
            { channel: 'bitmapwallet', type: 'BITMAP_WALLET_SUMMARIZE_PSBT', psbt: base64OrHex },
            (resp) => {
              if (resp?.result) setPsbtInfo(resp.result);
              resolve();
            }
          );
        });

        // Asset risk check: Detect if assets are being SPENT AS FEES (not transferred safely)
        // BUT: Allow valid inscription patterns (reinscriptions, parent provenance, commits)
        try {
          const settings = (await storage.get<any>('settings')) || {};
          const network = settings.network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
          const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
          const isHex = /^[0-9a-fA-F]+$/.test(base64OrHex);
          const psbt = isHex ? bitcoin.Psbt.fromBuffer(Buffer.from(base64OrHex, 'hex'), { network }) : bitcoin.Psbt.fromBase64(base64OrHex, { network });
          let hasAssetRisk = false;
          let isInscriptionPattern = false;
          let inscriptionPatternReason = '';
          const assetInputs: Array<{ txid: string; vout: number; assets: any; value: number }> = [];
          const txInputs: any[] = (psbt as any).txInputs || [];
          
          // Check ALL inputs for ANY assets (inscriptions, runes, alkanes, rare sats)
          if (netName === 'mainnet') {
            await Promise.all(txInputs.map(async (ti, idx) => {
              try {
                const txid = Buffer.from(ti.hash).reverse().toString('hex');
                const vout = ti.index;
                const witnessUtxo = (psbt.data.inputs[idx] as any)?.witnessUtxo;
                const value = witnessUtxo ? witnessUtxo.value : 0;
                
                // Use comprehensive asset detection
                const analysis = await checkUtxoForAssets(txid, vout, value);
                if (analysis && (
                  analysis.hasInscriptions ||
                  analysis.hasRunes ||
                  analysis.hasAlkanes ||
                  analysis.hasRareSats
                )) {
                  assetInputs.push({ txid, vout, assets: analysis, value });
                }
              } catch {}
            }));

            // If we found asset inputs, check for valid inscription patterns
            if (assetInputs.length > 0) {
              const outputs = psbt.txOutputs;
              const assetOutputs: Array<{ index: number; value: number; address?: string; isTaproot?: boolean }> = [];
              const taprootOutputs: number[] = [];
              
              // Detect taproot (P2TR) outputs (likely inscription commits/reveals)
              for (let i = 0; i < outputs.length; i++) {
                const out = outputs[i];
                const isTaproot = out.script.length === 34 && out.script[0] === 0x51 && out.script[1] === 0x20;
                if (isTaproot) {
                  taprootOutputs.push(i);
                }
              }

              // Pattern 1: Taproot outputs present → likely inscription commit/reveal
              if (taprootOutputs.length > 0) {
                isInscriptionPattern = true;
                inscriptionPatternReason = `Taproot outputs detected (${taprootOutputs.length}) - likely inscription commit/reveal`;
              }

              // Pattern 2: Check for parent returns (output value+address matches input)
              const inputAddresses = new Set<string>();
              for (let idx = 0; idx < txInputs.length; idx++) {
                try {
                  const witnessUtxo = (psbt.data.inputs[idx] as any)?.witnessUtxo;
                  if (witnessUtxo?.script) {
                    const addr = bitcoin.address.fromOutputScript(witnessUtxo.script, network);
                    inputAddresses.add(addr);
                  }
                } catch {}
              }

              const parentReturns: Array<{ inputIdx: number; outputIdx: number; value: number; address: string }> = [];
              for (let i = 0; i < outputs.length; i++) {
                const out = outputs[i];
                try {
                  const addr = bitcoin.address.fromOutputScript(out.script, network);
                  // Check if this output returns to an input address with matching value
                  const matchingAssetInput = assetInputs.find(ai => ai.value === out.value);
                  if (matchingAssetInput && inputAddresses.has(addr)) {
                    parentReturns.push({ inputIdx: -1, outputIdx: i, value: out.value, address: addr });
                  }
                } catch {}
              }

              if (parentReturns.length > 0 && !isInscriptionPattern) {
                isInscriptionPattern = true;
                inscriptionPatternReason = `Parent provenance detected (${parentReturns.length} return outputs) - inscription consumed and returned`;
              }

              // Pattern 3: Look for outputs that match asset input values (postage preservation)
              for (let i = 0; i < outputs.length; i++) {
                const out = outputs[i];
                const outValue = out.value;
                const isTaproot = out.script.length === 34 && out.script[0] === 0x51 && out.script[1] === 0x20;
                
                // Check if this output value matches any asset input (likely asset transfer)
                const matchingAssetInput = assetInputs.find(ai => ai.value === outValue);
                if (matchingAssetInput) {
                  try {
                    const addr = bitcoin.address.fromOutputScript(out.script, network);
                    assetOutputs.push({ index: i, value: outValue, address: addr, isTaproot });
                  } catch {}
                }
              }

              // Pattern 4: Check for inscription script in witness data (OP_FALSE OP_IF "ord" ...)
              const hasInscriptionScript = (psbt.data.inputs || []).some((input: any) => {
                const witness = input.finalScriptWitness || input.tapScriptSig;
                if (!witness) return false;
                const witnessStr = Buffer.isBuffer(witness) ? witness.toString('hex') : JSON.stringify(witness);
                return witnessStr.includes('0063') || witnessStr.includes('6f7264'); // OP_FALSE OP_IF "ord"
              });

              if (hasInscriptionScript && !isInscriptionPattern) {
                isInscriptionPattern = true;
                inscriptionPatternReason = 'Inscription script detected in witness data';
              }

              // RISK: If asset inputs found but no matching outputs AND no inscription pattern → assets being spent as fees!
              if (assetOutputs.length === 0 && !isInscriptionPattern) {
                hasAssetRisk = true;
              }

              setPsbtInfo(prev => prev ? { 
                ...prev, 
                hasAssetRisk, 
                isInscriptionPattern,
                inscriptionPatternReason,
                assetInputs,
                assetOutputs 
              } : prev);
            } else {
              setPsbtInfo(prev => prev ? { ...prev, hasAssetRisk: false } : prev);
            }
          }
        } catch {}
      } catch {
        setPsbtInfo(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req]);

  // Inline debug preview: when unlocked and single PSBT, compute signer, expected address, and which inputs will be signed
  useEffect(() => {
    (async () => {
      try {
        if (!req || (req.method !== 'signPsbt' && req.method !== 'signAndPushPsbt')) { setSignPreview(null); return; }
        if (!mnemonic) { setSignPreview(null); return; }
        if (!psbtInfo) { setSignPreview(null); return; }
        const base64 = req.params?.psbt;
        if (typeof base64 !== 'string') { setSignPreview(null); return; }
        const settings = (await storage.get<any>('settings')) || {};
        const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
        const network = netName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
        const psbt = bitcoin.Psbt.fromBase64(base64, { network });
        // Enrich to ensure witnessUtxo.script is available for all inputs
        await enrichInputsForSigning(psbt, netName);

        // Pick signer across profiles
        const profiles = (await storage.get<any[]>('walletProfiles')) || [];
        const currentId = await storage.get<string>('currentProfileId');
        const primaryIndex = (profiles.find(p => p.id === currentId) || profiles[0] || { accountIndex: 0 }).accountIndex || 0;
  const fallbackScan = Array.from({ length: 11 }, (_, i) => i); // 0..10
  const candidateIndexes = Array.from(new Set([primaryIndex, ...profiles.map(p => p.accountIndex || 0), ...fallbackScan]));
        const seed = passphrase ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase) : await mnemonicToSeed(mnemonic);
        const pick = pickSigningNodeForPsbt(psbt, seed, netName, candidateIndexes);

        const xOnly = pick.node.publicKey.slice(1, 33);
        const p2tr = bitcoin.payments.p2tr({ internalPubkey: xOnly, network });
        const expectedScript = p2tr.output;
        const expectedAddress = p2tr.address || pick.expectedAddress;
        const inputsArr: any[] = (psbt as any).data?.inputs || [];
        let willSign = 0;
        const perInput: Array<{ index: number; address?: string; match: boolean; type: string }> = [];
        for (let i = 0; i < inputsArr.length; i++) {
          const ws: Buffer | undefined = inputsArr[i]?.witnessUtxo?.script;
          let addr: string | undefined = undefined;
          let type = 'unknown';
          if (ws) {
            try {
              addr = bitcoin.address.fromOutputScript(ws, network);
            } catch {}
            type = ws.length === 34 && ws[0] === 0x51 && ws[1] === 0x20 ? 'p2tr' : (ws.length === 22 && ws[0] === 0x00 && ws[1] === 0x14 ? 'p2wpkh' : (ws.length === 34 && ws[0] === 0x00 && ws[1] === 0x20 ? 'p2wsh' : 'unknown'));
          }
          const match = !!expectedScript && !!ws && ws.equals(expectedScript);
          if (match) willSign++;
          perInput.push({ index: i, address: addr, match, type });
        }
        setSignPreview({ xOnlyHex: Buffer.from(xOnly).toString('hex'), expectedAddress, willSign, total: inputsArr.length, perInput });
      } catch {
        setSignPreview(null);
      }
    })();
  }, [req, mnemonic, passphrase, psbtInfo]);

  async function handleApprove() {
    if (!req) return;
    const { method, params } = req;
    try {
      if (method === 'connect') {
        chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: true });
        window.close();
        return;
      }

  if (method === 'signPsbt' || method === 'signAndPushPsbt') {
        if (!mnemonic) { setLocked(true); setError('Unlock required.'); return; }
        const settings = (await storage.get<any>('settings')) || {};
        const network = settings.network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
        const psbtInput = params?.psbt;
        if (typeof psbtInput !== 'string') throw new Error('Missing psbt');
        
        // Detect format: hex or base64
        const isHex = /^[0-9a-fA-F]+$/.test(psbtInput);
        const inputFormat = isHex ? 'hex' : 'base64';
        const psbt = isHex 
          ? bitcoin.Psbt.fromBuffer(Buffer.from(psbtInput, 'hex'), { network })
          : bitcoin.Psbt.fromBase64(psbtInput, { network });
  // Ensure inputs are complete to allow matching and signing
  await enrichInputsForSigning(psbt, settings.network === 'testnet' ? 'testnet' : 'mainnet');
  // Fail fast on unsupported input types (non-P2TR) for now
  const types = ((psbt as any).data?.inputs || []).map((i: any) => detectInputTypeFromScript(i?.witnessUtxo?.script)).filter(Boolean);
  if (types.some((t: string) => t !== 'p2tr')) throw new Error('Unsupported input type: only Taproot key-path inputs are supported');

        // 2FA removed — proceed directly to signing

        // ── Inscription safety policy enforcement (P0) ──
        // Before signing, check if any PSBT inputs are inscription-bearing UTXOs
        try {
          const profiles0 = (await storage.get<any[]>('walletProfiles')) || [];
          const currentId0 = await storage.get<string>('currentProfileId');
          const pi0 = (profiles0.find(p => p.id === currentId0) || profiles0[0] || { accountIndex: 0 }).accountIndex || 0;
          const netName0 = settings.network === 'testnet' ? 'testnet' : 'mainnet';
          const ws0 = await walletStore.load(netName0 as any, pi0);
          if (ws0) {
            const tx0: any = (psbt as any).__CACHE?.__TX || (psbt as any).data?.globalMap?.unsignedTx;
            const txIns0: Array<{ hash: Buffer; index: number }> = tx0?.ins || tx0?.txInputs || [];
            const inputOutpoints = txIns0.map(tin => {
              const txid = Buffer.from(tin.hash).reverse().toString('hex');
              return `${txid}:${tin.index}`;
            });
            const spendCheck = validateSpend(ws0, inputOutpoints);
            if (!spendCheck.safe && spendCheck.dangerousUtxos.length > 0) {
              const inscriptionWarnings = spendCheck.dangerousUtxos.map(d => d.warning).join('\n');
              const userConfirmed = window.confirm(
                `⚠️ INSCRIPTION SAFETY WARNING\n\n` +
                `This transaction spends UTXOs that contain inscriptions or other assets:\n\n` +
                `${inscriptionWarnings}\n\n` +
                `Proceeding may DESTROY these assets. Continue anyway?`
              );
              if (!userConfirmed) {
                setError('Transaction cancelled: inscription safety check failed.');
                return;
              }
            }
          }
        } catch { /* Non-fatal: if wallet state is unavailable, proceed with UI-level warnings only */ }

        // Gather candidate account indexes: current profile, all profiles, and a tiny fallback scan 0..4
        const profiles = (await storage.get<any[]>('walletProfiles')) || [];
        const currentId = await storage.get<string>('currentProfileId');
        const primaryIndex = (profiles.find(p => p.id === currentId) || profiles[0] || { accountIndex: 0 }).accountIndex || 0;
  const fallbackScan2 = Array.from({ length: 11 }, (_, i) => i); // 0..10
  const profileIndexes = Array.from(new Set([primaryIndex, ...profiles.map(p => p.accountIndex || 0), ...fallbackScan2]));

        const seed = passphrase ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase) : await mnemonicToSeed(mnemonic);
        try {
        const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';

        // Try HD multi-address signing first
        try {
          const ws = await walletStore.load(netName, primaryIndex);
          if (ws && Object.keys(ws.addresses).length > 1) {
            const result = await signPsbtHd(psbt, seed, ws, netName);
            if (result.signed > 0) {
              if (method === 'signPsbt') {
                const signedResult = inputFormat === 'hex' ? psbt.toBuffer().toString('hex') : psbt.toBase64();
                let broadcastTxId: string | undefined = undefined;
                try {
                  const autoBroadcast = (settings.autoBroadcastAfterSign === true);
                  if (autoBroadcast) {
                    const unsignedCount = result.total - result.signed;
                    if (unsignedCount > 0) {
                      throw new Error(`Auto-broadcast requires all inputs signed: ${result.signed}/${result.total}. Disable in Settings or use signAndPushPsbt.`);
                    }
                    const res = await pushPsbtUtil(psbt, true);
                    broadcastTxId = res.txid;
                  }
                } catch { /* ignore broadcast errors here; still return signed PSBT */ }
                chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: signedResult });
                if (broadcastTxId) {
                  setSuccessTxId(broadcastTxId);
                  setTimeout(() => window.close(), 5000);
                } else {
                  window.close();
                }
                return;
              } else {
                // signAndPushPsbt
                const unsignedCount = result.total - result.signed;
                if (unsignedCount > 0) {
                  throw new Error(`This request requires signing all inputs before broadcast. Signed ${result.signed}/${result.total}.`);
                }
                const { txid, txHex } = await pushPsbtUtil(psbt, true);
                chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: { txid, hex: txHex } });
                setSuccessTxId(txid);
                setTimeout(() => window.close(), 5000);
                return;
              }
            }
          }
        } catch {}

        // Fallback: legacy single-account signing via pickSigningNodeForPsbt
        const pick = pickSigningNodeForPsbt(psbt, seed, netName, profileIndexes);
        // Partial signing: sign only inputs that match the chosen account's P2TR script
        const networkObj = netName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
        const xOnly = pick.node.publicKey.slice(1, 33);
        const expectedP2TR = bitcoin.payments.p2tr({ internalPubkey: xOnly, network: networkObj });
        const expectedScript = expectedP2TR.output;
        const { signed: signedCount, total, attempted, lastErrorMessage } = signMatchingInputs(psbt, pick.node, expectedScript);
        if (attempted === 0) {
          const expAddr = expectedP2TR.address || pick.expectedAddress;
          throw new Error(`No inputs match the selected account (expected address like ${expAddr}).`);
        }
        if (signedCount === 0) {
          const hint = lastErrorMessage ? ` Last error: ${lastErrorMessage}` : '';
          throw new Error(`Failed to sign ${attempted} matched input(s).${hint}`);
        }
        if (method === 'signPsbt') {
          // Optional auto-broadcast after sign (does not change return type)
          // Return in same format as received for compatibility
          const signedResult = inputFormat === 'hex' ? psbt.toBuffer().toString('hex') : psbt.toBase64();
          let broadcastTxId: string | undefined = undefined;
          try {
            const autoBroadcast = (settings.autoBroadcastAfterSign === true);
            if (autoBroadcast) {
              if (signedCount !== total) {
                throw new Error(`Auto-broadcast requires all inputs signed: ${signedCount}/${total}. Disable in Settings or use signAndPushPsbt.`);
              }
              const res = await pushPsbtUtil(psbt, true);
              broadcastTxId = res.txid;
            }
          } catch { /* ignore broadcast errors here; still return signed PSBT */ }
          chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: signedResult });
          if (broadcastTxId) {
            // Show success UI if auto-broadcast succeeded
            setSuccessTxId(broadcastTxId);
            setTimeout(() => window.close(), 5000);
          } else {
            window.close();
          }
          return;
        } else {
          // Require that all inputs in the PSBT are signed before broadcasting (simple finalize+broadcast)
          if (signedCount !== total) {
            throw new Error(`This request requires signing all inputs before broadcast. Signed ${signedCount}/${total}.`);
          }
          // Finalize and broadcast via util (autoFinalize=true)
          const { txid, txHex } = await (async () => {
            const res = await pushPsbtUtil(psbt, true);
            return { txid: res.txid, txHex: res.txHex };
          })();
          chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: { txid, hex: txHex } });
          // Show success UI with mempool link before closing
          setSuccessTxId(txid);
          setTimeout(() => window.close(), 5000); // Auto-close after 5 seconds
          return;
        }
        } finally { seed.fill(0); }
      }

      if (method === 'signPsbts') {
        if (!mnemonic) { setLocked(true); setError('Unlock required.'); return; }
        const settings = (await storage.get<any>('settings')) || {};
        const network = settings.network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
        const list: unknown = params?.psbtHexs;
        if (!Array.isArray(list) || list.some((s) => typeof s !== 'string')) throw new Error('psbtHexs must be string[]');
        const optionsArr: any[] = Array.isArray(params?.options) ? params.options : [];

        // 2FA removed — proceed directly to batch signing

  // Prepare profile candidates and seed for per-PSBT picking
  const profiles = (await storage.get<any[]>('walletProfiles')) || [];
  const currentId = await storage.get<string>('currentProfileId');
  const primaryIndex = (profiles.find(p => p.id === currentId) || profiles[0] || { accountIndex: 0 }).accountIndex || 0;
  const candidateIndexes = Array.from(new Set([primaryIndex, ...profiles.map(p => p.accountIndex || 0), 0, 1, 2, 3, 4]));
  const seed = passphrase ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase) : await mnemonicToSeed(mnemonic);
  try {
        const results: string[] = [];
        const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
        // Try to load HD wallet state for multi-address signing
        let ws: WalletState | null = null;
        try { ws = await walletStore.load(netName, primaryIndex); } catch {}
        const useHd = ws && Object.keys(ws.addresses).length > 1;

        for (let i = 0; i < list.length; i++) {
          const hex = list[i];
          const buf = Buffer.from(hex, 'hex');
          const psbt = bitcoin.Psbt.fromBuffer(buf, { network });
          await enrichInputsForSigning(psbt, netName);
          const types = ((psbt as any).data?.inputs || []).map((inpt: any) => detectInputTypeFromScript(inpt?.witnessUtxo?.script)).filter(Boolean);
          if (types.some((t: string) => t !== 'p2tr')) {
            // Return PSBT unchanged for unsupported input types
            results.push(psbt.toBuffer().toString('hex'));
            continue;
          }
          // Prefer HD multi-address signing, fallback to legacy single-account
          if (useHd && ws) {
            try { await signPsbtHd(psbt, seed, ws, netName); } catch {}
          } else {
            // Pick account per-PSBT and sign only matching inputs
            const pick = pickSigningNodeForPsbt(psbt, seed, netName, candidateIndexes);
            const xOnly = pick.node.publicKey.slice(1, 33);
            const expectedP2TR = bitcoin.payments.p2tr({ internalPubkey: xOnly, network });
            const expectedScript = expectedP2TR.output;
            try { signMatchingInputs(psbt, pick.node, expectedScript); } catch {}
          }
          const opts = optionsArr[i] || {};
          const autoFinalized = typeof opts.autoFinalized === 'boolean' ? opts.autoFinalized : true;
          if (autoFinalized) {
            try { psbt.finalizeAllInputs(); } catch {}
          }
          results.push(psbt.toBuffer().toString('hex'));
        }

        chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: results });
        window.close();
        return;
  } finally { seed.fill(0); }
      }

      if (method === 'signMessage') {
        if (!mnemonic) { setLocked(true); setError('Unlock required.'); return; }
        const rawMessage: unknown = params?.message ?? params?.msg;
        const message = typeof rawMessage === 'string' ? rawMessage : (typeof rawMessage === 'object' && rawMessage !== null ? (rawMessage as any).message ?? (rawMessage as any).msg ?? '' : String(rawMessage ?? ''));
        if (typeof message !== 'string' || !message.length) throw new Error('Missing message');
        const settings = (await storage.get<any>('settings')) || {};
        const seed = passphrase
          ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase)
          : await mnemonicToSeed(mnemonic);
        try {
          // BIP-322 simple, signed with the key of the address shown on this screen.
          const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
          const accountIndex = await getActiveAccountIndex();
          let ws: WalletState | null = null;
          try { ws = await walletStore.load(netName, accountIndex); } catch {}
          const address: unknown = params?.address;
          if (typeof address !== 'string' || !address) throw new Error('Missing signing address');
          // An address the app named must be a known HD address. The default address
          // may predate HD sync; signMessageForRecord then re-derives it and checks.
          const record = resolveSigningAddress(
            ws,
            params?.explicitAddress
              ? { requestedAddress: address }
              : { defaultAddress: address, accountIndex, network: netName }
          );
          const { signature } = signMessageForRecord(seed, record, message, netName);
          chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: signature });
          window.close();
          return;
        } finally { seed.fill(0); }
      }

      if (method === 'proveAsset') {
        if (!mnemonic) { setLocked(true); setError('Unlock required.'); return; }
        const settings = (await storage.get<any>('settings')) || {};
        const seed = passphrase
          ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase)
          : await mnemonicToSeed(mnemonic);
        try {
          const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
          let ws: WalletState | null = null;
          try { ws = await walletStore.load(netName, await getActiveAccountIndex()); } catch {}
          // Look the inscription up again and rebuild the message from the request's
          // origin, so what is signed never depends on text supplied in params.
          const proof = createAssetProof(
            seed,
            ws,
            { origin: req!.origin, inscriptionId: params?.inscriptionId, challenge: params?.challenge, issued: params?.issued },
            netName
          );
          // The screen showed params.message and params.address; sign nothing else.
          if (proof.message !== params?.message || proof.address !== params?.address) {
            throw new Error('The inscription moved while this request was open. Ask the app to try again.');
          }
          chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: proof });
          window.close();
          return;
        } finally { seed.fill(0); }
      }

      // other methods that don't need secret simply approve

      // Default: approve boolean
      chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: true });
      window.close();
    } catch (e: any) {
      const msg = e?.message || 'Approval failed';
      setError(msg);
      try {
        chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: false, error: { code: 4001, message: msg } });
      } catch {}
    }
  }

  function handleReject() {
    chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: false, error: { code: 4001, message: 'User rejected' } });
    window.close();
  }

  if (loading) return <div className="section">Loading…</div>;
  if (error) return <div className="section"><strong>Error:</strong> {error}</div>;
  if (!req) return <div className="section">No request.</div>;

  // Success UI for signAndPushPsbt
  if (successTxId) {
    const mempoolUrl = explorerUrl;
    
    return (
      <div className="section">
        <h2 style={{ color: '#4ade80', marginTop: 0 }}>Transaction Broadcast Successfully!</h2>
        <div className="card">
          <div className="kv">
            <div>Transaction ID:</div>
            <code className="mono" style={{ overflowWrap: 'anywhere', fontSize: '0.9em' }}>{successTxId}</code>
          </div>
          <div className="row mt-12" style={{ justifyContent: 'center' }}>
            <a 
              href={mempoolUrl} 
              target="_blank" 
              rel="noopener noreferrer"
              className="btn-primary"
              style={{ textDecoration: 'none', display: 'inline-block' }}
            >
              View on Mempool ↗
            </a>
          </div>
        </div>
        <div style={{ textAlign: 'center', marginTop: 16, opacity: 0.7, fontSize: '0.9em' }}>
          Window will close in 5 seconds...
        </div>
      </div>
    );
  }

  const { origin, method, params } = req;
  const multiCount = method === 'signPsbts' && Array.isArray(params?.psbtHexs) ? params.psbtHexs.length : undefined;

  return (
    <div className="section approve-root" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', gap: 8 }}>
      {/* Compact header */}
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'space-between',
        gap: 12,
        padding: '8px 12px',
        background: 'rgba(255, 122, 24, 0.05)',
        borderRadius: 8,
        borderLeft: '3px solid var(--accent)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="20" height="20" style={{ color: 'var(--accent)' }}>
            <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z"/>
          </svg>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>Approve Request</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'monospace' }}>{origin}</div>
          </div>
        </div>
        <span className="badge" style={{ fontSize: 11, padding: '3px 8px' }}>{method}</span>
      </div>

      {/* Request details - only show for connect or params */}
      {method === 'connect' && (
        <div style={{ 
          padding: '8px 12px', 
          background: 'var(--bg-elev)', 
          borderRadius: 6,
          fontSize: 12
        }}>
          <div style={{ color: 'var(--muted)', marginBottom: 4 }}>Permissions requested:</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginLeft: 12 }}>
            <div>• Read your public address</div>
            <div>• Read current network</div>
          </div>
        </div>
      )}
      {params && method !== 'connect' && method !== 'signPsbt' && method !== 'signAndPushPsbt' && method !== 'signPsbts' && method !== 'signMessage' && method !== 'proveAsset' && (
        <RawParamsToggle params={params} />
      )}

      {/* Message signing: distinct visual frame */}
      {method === 'signMessage' && params && (
        <div className="message-sign-card">
          <div className="message-sign-label">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
              <path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/>
            </svg>
            You are signing this message:
          </div>
          <pre className="mono message-sign-content">{typeof (params?.message ?? params?.msg) === 'object' ? JSON.stringify(params?.message ?? params?.msg, null, 2) : String(params?.message ?? params?.msg ?? '')}</pre>
          <SignerDetails origin={origin} address={params?.address} derivationPath={params?.derivationPath} />
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 8 }}>
            This is a plain text signature (BIP-322) — it does <strong>not</strong> authorize any transaction or transfer of funds.
          </div>
        </div>
      )}

      {/* Asset proof: which inscription, which address signs, and the exact text */}
      {method === 'proveAsset' && params && (
        <div className="message-sign-card">
          <div className="message-sign-label">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
              <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z"/>
            </svg>
            Prove you hold this inscription
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 8 }}>
            <InscriptionThumb inscriptionId={String(params.inscriptionId || '')} contentType={params.contentType} />
            <div style={{ minWidth: 0, fontSize: 11 }}>
              <div style={{ color: 'var(--muted)' }}>Inscription</div>
              <code className="mono" style={{ overflowWrap: 'anywhere' }}>{String(params.inscriptionId || '')}</code>
              {params.contentType && <div style={{ color: 'var(--muted)', marginTop: 2 }}>{String(params.contentType)}</div>}
            </div>
          </div>
          <SignerDetails origin={origin} address={params.address} derivationPath={params.derivationPath} addressLabel="Holding address" />
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 8 }}>Message to be signed:</div>
          <pre className="mono message-sign-content">{String(params.message || '')}</pre>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 8 }}>
            This tells <strong>{origin}</strong> that you control this inscription and the address holding it. It does <strong>not</strong> authorize any transaction or transfer.
          </div>
        </div>
      )}

        {(method === 'signPsbt' || method === 'signAndPushPsbt' || method === 'signPsbts') && psbtInfo && (
          <>
            {psbtInfo.hasAssetRisk && !(psbtInfo as any).isInscriptionPattern && (
              <div className="card mt-8" style={{ 
                backgroundColor: '#fef2f2', 
                border: '2px solid #ef4444',
                padding: '10px'
              }}>
                <div style={{ 
                  fontWeight: 'bold', 
                  fontSize: '13px', 
                  marginBottom: '6px',
                  color: '#991b1b',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <span>Asset Protection: Transaction Blocked</span>
                </div>
                <div style={{ fontSize: '11px', color: '#7f1d1d', lineHeight: '1.4' }}>
                  <div style={{ marginBottom: '6px' }}>
                    This transaction would <strong>destroy {psbtInfo.assetInputs?.length || 0} asset-bearing UTXO(s)</strong> as transaction fees.
                  </div>
                  <div style={{ 
                    backgroundColor: '#fee2e2',
                    padding: '6px',
                    borderRadius: '4px',
                    fontSize: '10px'
                  }}>
                    Assets must be transferred to outputs with matching postage values. This transaction has no matching outputs.
                  </div>
                </div>
              </div>
            )}

            {(psbtInfo as any).isInscriptionPattern && (
              <div className="card mt-8" style={{ 
                backgroundColor: '#fffbeb', 
                border: '2px solid #fbbf24',
                padding: '10px'
              }}>
                <div style={{ 
                  fontWeight: 'bold', 
                  fontSize: '13px', 
                  marginBottom: '6px',
                  color: '#92400e',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <span>Inscription Operation Detected</span>
                </div>
                <div style={{ fontSize: '11px', color: '#78350f', lineHeight: '1.4' }}>
                  <div style={{ marginBottom: '6px' }}>
                    <strong>Pattern:</strong> {(psbtInfo as any).inscriptionPatternReason}
                  </div>
                  <div style={{ marginBottom: '6px' }}>
                    <strong>Asset inputs:</strong> {psbtInfo.assetInputs?.length || 0}
                  </div>
                  <div style={{ 
                    backgroundColor: '#fef3c7',
                    padding: '6px',
                    borderRadius: '4px',
                    marginTop: '6px',
                    fontSize: '10px'
                  }}>
                    Inscription operations intentionally consume assets as inputs. Review the flow below carefully before approving.
                  </div>
                </div>
              </div>
            )}
            
            {!psbtInfo.hasAssetRisk && psbtInfo.assetInputs && psbtInfo.assetInputs.length > 0 && (
              <div className="card mt-8" style={{ 
                backgroundColor: (psbtInfo as any).isInscriptionPattern ? '#fff7ed' : '#eff6ff', 
                border: `2px solid ${(psbtInfo as any).isInscriptionPattern ? '#fdba74' : '#93c5fd'}`,
                padding: '12px'
              }}>
                <div style={{ 
                  fontWeight: 'bold', 
                  fontSize: '14px', 
                  marginBottom: '10px',
                  color: (psbtInfo as any).isInscriptionPattern ? '#9a3412' : '#1e40af',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  Asset Flow Tracking
                </div>
                
                {/* Compact Input → Output Flow */}
                <div style={{ display: 'grid', gap: '8px' }}>
                  {psbtInfo.assetInputs.map((ai, idx) => {
                    // Find matching output by value (postage preservation)
                    const matchingOutput = psbtInfo.assetOutputs?.find((ao: any) => ao.value === ai.value);
                    
                    return (
                      <div key={idx} style={{ 
                        backgroundColor: 'white',
                        border: '1px solid #e5e7eb',
                        borderRadius: '6px',
                        padding: '8px',
                        fontSize: '12px'
                      }}>
                        {/* Input */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                          <div style={{ 
                            backgroundColor: '#fee2e2', 
                            color: '#991b1b',
                            padding: '2px 6px',
                            borderRadius: '3px',
                            fontSize: '10px',
                            fontWeight: 'bold',
                            minWidth: '28px',
                            textAlign: 'center'
                          }}>
                            IN
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ 
                              fontFamily: 'monospace', 
                              fontSize: '10px',
                              color: '#6b7280',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}>
                              {ai.txid.slice(0, 12)}...:{ai.vout}
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px', marginTop: '3px' }}>
                              {ai.assets.hasInscriptions && <span style={{ backgroundColor: '#fed7aa', color: '#9a3412', padding: '1px 5px', borderRadius: '3px', fontSize: '10px', fontWeight: '600' }}>Inscription</span>}
                              {ai.assets.hasRunes && <span style={{ backgroundColor: '#ddd6fe', color: '#5b21b6', padding: '1px 5px', borderRadius: '3px', fontSize: '10px', fontWeight: '600' }}>Rune</span>}
                              {ai.assets.hasAlkanes && <span style={{ backgroundColor: '#d1fae5', color: '#065f46', padding: '1px 5px', borderRadius: '3px', fontSize: '10px', fontWeight: '600' }}>Alkane</span>}
                              {ai.assets.hasRareSats && <span style={{ backgroundColor: '#fbcfe8', color: '#9f1239', padding: '1px 5px', borderRadius: '3px', fontSize: '10px', fontWeight: '600' }}>Rare</span>}
                            </div>
                          </div>
                          <div style={{ 
                            fontFamily: 'monospace',
                            fontSize: '11px',
                            fontWeight: 'bold',
                            color: '#374151'
                          }}>
                            {ai.value}
                          </div>
                        </div>

                        {/* Flow Arrow */}
                        <div style={{ 
                          display: 'flex', 
                          alignItems: 'center',
                          justifyContent: 'center',
                          margin: '4px 0',
                          color: matchingOutput ? '#10b981' : '#f59e0b'
                        }}>
                          <div style={{ 
                            height: '1px', 
                            flex: 1, 
                            backgroundColor: matchingOutput ? '#10b981' : '#f59e0b',
                            opacity: 0.3
                          }} />
                          <span style={{ 
                            margin: '0 6px',
                            fontSize: '14px'
                          }}>
                            {matchingOutput ? '↓' : '!'}
                          </span>
                          <div style={{ 
                            height: '1px', 
                            flex: 1, 
                            backgroundColor: matchingOutput ? '#10b981' : '#f59e0b',
                            opacity: 0.3
                          }} />
                        </div>

                        {/* Output */}
                        {matchingOutput ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <div style={{ 
                              backgroundColor: '#dcfce7', 
                              color: '#166534',
                              padding: '2px 6px',
                              borderRadius: '3px',
                              fontSize: '10px',
                              fontWeight: 'bold',
                              minWidth: '28px',
                              textAlign: 'center'
                            }}>
                              OUT
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ 
                                fontFamily: 'monospace', 
                                fontSize: '10px',
                                color: '#6b7280',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}>
                                {matchingOutput.address 
                                  ? `${matchingOutput.address.slice(0, 16)}...${matchingOutput.address.slice(-8)}`
                                  : `Output #${matchingOutput.index}`}
                              </div>
                              {matchingOutput.isTaproot && (
                                <div style={{ fontSize: '9px', color: '#9333ea', marginTop: '2px' }}>
                                  Taproot {(psbtInfo as any).isInscriptionPattern && '(Inscription)'}
                                </div>
                              )}
                            </div>
                            <div style={{ 
                              fontFamily: 'monospace',
                              fontSize: '11px',
                              fontWeight: 'bold',
                              color: '#166534'
                            }}>
                              {matchingOutput.value}
                            </div>
                          </div>
                        ) : (
                          <div style={{ 
                            fontSize: '10px', 
                            color: '#d97706',
                            textAlign: 'center',
                            fontStyle: 'italic'
                          }}>
                            {(psbtInfo as any).isInscriptionPattern 
                              ? 'Consumed in inscription operation' 
                              : 'No matching output found'}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Summary Footer */}
                <div style={{ 
                  marginTop: '10px', 
                  paddingTop: '8px',
                  borderTop: '1px solid #e5e7eb',
                  fontSize: '11px',
                  color: (psbtInfo as any).isInscriptionPattern ? '#9a3412' : '#1e40af',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  {(psbtInfo as any).isInscriptionPattern ? (
                    <>
                      <span>{psbtInfo.assetInputs.length} asset input(s) → Inscription operation</span>
                    </>
                  ) : (
                    <>
                      <span>{psbtInfo.assetInputs.length} asset(s) transferred safely</span>
                    </>
                  )}
                </div>
              </div>
            )}
            
            <PsbtFriendlyView
              inputs={(psbtInfo as any).inputs}
              outputs={psbtInfo.outputs}
              totalIn={(psbtInfo as any).totalIn}
              totalOut={psbtInfo.totalOut}
              fee={(psbtInfo as any).fee}
              assetInputs={(psbtInfo as any).assetInputs}
              assetOutputs={(psbtInfo as any).assetOutputs}
              multiCount={multiCount}
              vsize={psbtInfo.vsize}
              walletAddresses={psbtInfo.ownAddresses ? new Set(psbtInfo.ownAddresses) : undefined}
            />

            <DetailsAccordion title="Advanced details">
              <PsbtSummary info={{ ...psbtInfo as any, walletAddresses: psbtInfo.ownAddresses ? new Set(psbtInfo.ownAddresses) : undefined }} multiCount={multiCount} />
            </DetailsAccordion>
          </>
        )}

        {(method === 'signPsbt' || method === 'signAndPushPsbt') && signPreview && (
          <div className="card mt-8" style={{ overflowX: 'hidden' }}>
            <div className="subtitle">Signing preview</div>
            <div className="kv">
              <div>Will sign:</div>
              <div>{signPreview.willSign} / {signPreview.total} inputs</div>
              <div>Signer key (x-only):</div>
              <code className="mono" style={{ overflowWrap: 'anywhere' }}>{signPreview.xOnlyHex}</code>
              <div>Expected address:</div>
              <code className="mono" style={{ overflowWrap: 'anywhere' }}>{signPreview.expectedAddress}</code>
            </div>
            <div className="mt-8" style={{ maxHeight: 180, overflowY: 'auto' }}>
              {signPreview.perInput.map((p) => (
                <div key={p.index} className="row" style={{ justifyContent: 'space-between', gap: 12 }}>
                  <div>Input #{p.index} ({p.type})</div>
                  <div className="mono" style={{ flex: 1, textAlign: 'right', overflowWrap: 'anywhere' }}>{p.address || 'n/a'}</div>
                  <div style={{ width: 72, textAlign: 'right', color: p.match ? 'green' : 'gray' }}>{p.match ? 'match' : 'skip'}</div>
                </div>
              ))}
            </div>
          </div>
        )}

      {/* Compact unlock section */}
      {((method === 'signPsbt' || method === 'signAndPushPsbt' || method === 'signPsbts' || method === 'signMessage' || method === 'proveAsset') && (!mnemonic)) || (method === 'connect' && locked) ? (
        <div style={{ 
          padding: '10px 12px',
          background: 'var(--bg-elev)',
          borderRadius: 8,
          border: '1px solid var(--border)'
        }}>
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            gap: 8,
            marginBottom: 8
          }}>
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="16" height="16" style={{ color: 'var(--muted)' }}>
              <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zM9 8V6c0-1.66 1.34-3 3-3s3 1.34 3 3v2H9z"/>
            </svg>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>Unlock required</span>
          </div>
          <input 
            type="password" 
            placeholder="Enter your password" 
            value={password} 
            onChange={(e) => setPassword(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && password && lockoutRemaining <= 0 && tryUnlock()}
            style={{ marginBottom: 8 }}
          />
          <button 
            className="btn-primary" 
            onClick={tryUnlock} 
            disabled={!password || lockoutRemaining > 0}
            style={{ width: '100%', padding: '8px' }}
          >
            {lockoutRemaining > 0 ? `Locked (${lockoutRemaining}s)` : 'Unlock'}
          </button>
        </div>
      ) : null}

      {/* Action buttons */}
      <div style={{ 
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: 8,
        marginTop: 8
      }}>
        <button
          className="btn-secondary"
          onClick={handleReject}
          style={{ padding: '10px' }}
        >
          Reject
        </button>
        <button
          className="btn-primary"
          onClick={handleApprove}
          disabled={
            ((method === 'signPsbt' || method === 'signAndPushPsbt' || method === 'signPsbts' || method === 'signMessage' || method === 'proveAsset') && !mnemonic) ||
            (method === 'signPsbt' && !!psbtInfo && psbtInfo.totalOut === 0) ||
            ((method === 'signPsbt' || method === 'signAndPushPsbt' || method === 'signPsbts') && psbtInfo?.hasAssetRisk && !(psbtInfo as any).isInscriptionPattern)
          }
          title={
            (method === 'signPsbt' && !!psbtInfo && psbtInfo.totalOut === 0) 
              ? 'Blocked: PSBT has no outputs (would burn all inputs as fee)' 
              : ((method === 'signPsbt' || method === 'signAndPushPsbt' || method === 'signPsbts') && psbtInfo?.hasAssetRisk && !(psbtInfo as any).isInscriptionPattern)
                ? 'BLOCKED: Assets would be spent as fees!'
                : ((psbtInfo as any)?.isInscriptionPattern)
                  ? 'WARNING: Inscription operation - review carefully'
                  : undefined
          }
          style={{
            padding: '10px',
            ...((psbtInfo as any)?.isInscriptionPattern 
              ? { backgroundColor: '#f59e0b', borderColor: '#d97706' } 
              : {})
          }}
        >
          {(psbtInfo as any)?.isInscriptionPattern ? 'Approve (Caution)' : 'Approve'}
        </button>
      </div>
    </div>
  );
}

function RawParamsToggle({ params }: { params: any }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div>Request:</div>
      <div className="card" style={{ display: 'grid', gap: 8 }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="subtitle" style={{ margin: 0 }}>Raw parameters</div>
          <button className="btn-secondary" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Show'}</button>
        </div>
        {open && (
          <div className="card" style={{ maxHeight: 240, overflowY: 'auto', overflowX: 'hidden' }}>
            <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0, overflowWrap: 'anywhere' }}>{JSON.stringify(params, null, 2)}</pre>
          </div>
        )}
      </div>
    </>
  );
}

function DetailsAccordion({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-8">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="subtitle" style={{ margin: 0 }}>{title}</div>
        <button className="btn-secondary" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Show'}</button>
      </div>
      {open && (
        <div className="mt-8">
          {children}
        </div>
      )}
    </div>
  );
}
