import React, { useEffect, useMemo, useState } from 'react';
import * as bitcoin from 'bitcoinjs-lib';
import * as ecc from '@bitcoinerlab/secp256k1';
import { storage } from '../utils/storage';
import { decryptMnemonic } from '../utils/secureStorage';
import { mnemonicToSeed, mnemonicToSeedWithPassphrase } from '../utils/bitcoin';
import { deriveTaprootKeypairFromSeed, signAllInputs, signMatchingInputs, pickSigningNodeForPsbt, enrichInputsForSigning, detectInputTypeFromScript, pushPsbt as pushPsbtUtil } from '../utils/psbt';
import { fetchOrdinals } from '../utils/api';
import PsbtSummary from './PsbtSummary';

bitcoin.initEccLib(ecc as any);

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
    hasAssetRisk?: boolean; 
    decoded?: any 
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

  async function tryUnlock() {
    try {
      const bundle = await storage.get<string>('vault');
      if (!bundle) { setError('Vault not found.'); return; }
      const m = await decryptMnemonic(bundle, password);
      let pf: string | undefined = undefined;
      const passBundle = await storage.get<string>('vault_passphrase');
      if (passBundle) {
        try { pf = await decryptMnemonic(passBundle, password); } catch {}
      }
      setMnemonic(m);
      setPassphrase(pf);
      setLocked(false);
      try {
        // @ts-ignore
        if (typeof chrome !== 'undefined' && chrome?.storage?.session) {
          chrome.storage.session.set({ unlocked: true });
        }
      } catch {}
    } catch {
      setError('Invalid password.');
    }
  }

  // Detect session-unlocked flag (informational), but still require mnemonic in this window
  useEffect(() => {
    let alive = true;
    try {
      // @ts-ignore
      if (typeof chrome !== 'undefined' && chrome?.storage?.session) {
        chrome.storage.session.get(['unlocked'], (res: any) => {
          if (!alive) return;
          if (res && res.unlocked) {
            // Do not auto-clear locked unless we actually have mnemonic; keep UI prompting for password
            // setLocked(false);
          }
        });
      }
    } catch {}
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

        // Asset risk check: query ordinals /r/utxo for a few inputs, warn if any inscription present
        try {
          const settings = (await storage.get<any>('settings')) || {};
          const network = settings.network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
          const isHex = /^[0-9a-fA-F]+$/.test(base64OrHex);
          const psbt = isHex ? bitcoin.Psbt.fromBuffer(Buffer.from(base64OrHex, 'hex'), { network }) : bitcoin.Psbt.fromBase64(base64OrHex, { network });
          let hasAssetRisk = false;
          const txInputs: any[] = (psbt as any).txInputs || [];
          await Promise.all(txInputs.slice(0, 6).map(async (ti) => {
            try {
              const txid = Buffer.from(ti.hash).reverse().toString('hex');
              const vout = ti.index;
              const outpoint = `${txid}:${vout}`;
              const o = await fetchOrdinals(outpoint);
              if (o && ((Array.isArray(o) && o.length) || (o?.inscriptions && o.inscriptions.length))) hasAssetRisk = true;
            } catch {}
          }));
          setPsbtInfo(prev => prev ? { ...prev, hasAssetRisk } : prev);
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
        const txInputs: Array<{ hash: Buffer; index: number }> = (psbt as any).txInputs || [];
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
        const base64 = params?.psbt;
        if (typeof base64 !== 'string') throw new Error('Missing psbt');
  const psbt = bitcoin.Psbt.fromBase64(base64, { network });
  // Ensure inputs are complete to allow matching and signing
  await enrichInputsForSigning(psbt, settings.network === 'testnet' ? 'testnet' : 'mainnet');
  // Fail fast on unsupported input types (non-P2TR) for now
  const types = ((psbt as any).data?.inputs || []).map((i: any) => detectInputTypeFromScript(i?.witnessUtxo?.script)).filter(Boolean);
  if (types.some((t: string) => t !== 'p2tr')) throw new Error('Unsupported input type: only Taproot key-path inputs are supported');

        // Gather candidate account indexes: current profile, all profiles, and a tiny fallback scan 0..4
        const profiles = (await storage.get<any[]>('walletProfiles')) || [];
        const currentId = await storage.get<string>('currentProfileId');
        const primaryIndex = (profiles.find(p => p.id === currentId) || profiles[0] || { accountIndex: 0 }).accountIndex || 0;
  const fallbackScan2 = Array.from({ length: 11 }, (_, i) => i); // 0..10
  const profileIndexes = Array.from(new Set([primaryIndex, ...profiles.map(p => p.accountIndex || 0), ...fallbackScan2]));

        const seed = passphrase ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase) : await mnemonicToSeed(mnemonic);
        const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
        const pick = pickSigningNodeForPsbt(psbt, seed, netName, profileIndexes);
        // Partial signing: sign only inputs that match the chosen account's P2TR script
        const networkObj = netName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
        const xOnly = pick.node.publicKey.slice(1, 33);
        const expectedP2TR = bitcoin.payments.p2tr({ internalPubkey: xOnly, network: networkObj });
        const expectedScript = expectedP2TR.output;
        const matchCount = ((psbt as any).data?.inputs || []).filter((i: any) => i?.witnessUtxo?.script && expectedScript && i.witnessUtxo.script.equals(expectedScript)).length;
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
          const signedBase64 = psbt.toBase64();
          let broadcastTxId: string | undefined = undefined;
          try {
            const autoBroadcast = (settings.autoBroadcastAfterSign !== false);
            if (autoBroadcast) {
              if (signedCount !== total) {
                throw new Error(`Auto-broadcast requires all inputs signed: ${signedCount}/${total}. Disable in Settings or use signAndPushPsbt.`);
              }
              const res = await pushPsbtUtil(psbt, true);
              broadcastTxId = res.txid;
            }
          } catch (e) { /* ignore broadcast errors here; still return signed PSBT */ }
          chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: signedBase64 });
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
      }

      if (method === 'signPsbts') {
        if (!mnemonic) { setLocked(true); setError('Unlock required.'); return; }
        const settings = (await storage.get<any>('settings')) || {};
        const network = settings.network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
        const list: unknown = params?.psbtHexs;
        if (!Array.isArray(list) || list.some((s) => typeof s !== 'string')) throw new Error('psbtHexs must be string[]');
        const optionsArr: any[] = Array.isArray(params?.options) ? params.options : [];

  // Prepare profile candidates and seed for per-PSBT picking
  const profiles = (await storage.get<any[]>('walletProfiles')) || [];
  const currentId = await storage.get<string>('currentProfileId');
  const primaryIndex = (profiles.find(p => p.id === currentId) || profiles[0] || { accountIndex: 0 }).accountIndex || 0;
  const candidateIndexes = Array.from(new Set([primaryIndex, ...profiles.map(p => p.accountIndex || 0), 0, 1, 2, 3, 4]));
  const seed = passphrase ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase) : await mnemonicToSeed(mnemonic);

        const results: string[] = [];
        for (let i = 0; i < list.length; i++) {
          const hex = list[i];
          const buf = Buffer.from(hex, 'hex');
          const psbt = bitcoin.Psbt.fromBuffer(buf, { network });
          const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
          await enrichInputsForSigning(psbt, netName);
          const types = ((psbt as any).data?.inputs || []).map((inpt: any) => detectInputTypeFromScript(inpt?.witnessUtxo?.script)).filter(Boolean);
          if (types.some((t: string) => t !== 'p2tr')) {
            // Return PSBT unchanged for unsupported input types
            results.push(psbt.toBuffer().toString('hex'));
            continue;
          }
          // Pick account per-PSBT and sign only matching inputs
          const pick = pickSigningNodeForPsbt(psbt, seed, netName, candidateIndexes);
          const xOnly = pick.node.publicKey.slice(1, 33);
          const expectedP2TR = bitcoin.payments.p2tr({ internalPubkey: xOnly, network });
          const expectedScript = expectedP2TR.output;
          try { signMatchingInputs(psbt, pick.node, expectedScript); } catch {}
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
      }

      if (method === 'signMessage') {
        if (!mnemonic) { setLocked(true); setError('Unlock required.'); return; }
        const message: unknown = params?.message ?? params?.msg;
        if (typeof message !== 'string' || !message.length) throw new Error('Missing message');
        const settings = (await storage.get<any>('settings')) || {};
        const seed = passphrase
          ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase)
          : await mnemonicToSeed(mnemonic);
        const accountIndex = (await storage.get<number>('accountIndex')) || 0;
  const { node } = deriveTaprootKeypairFromSeed(seed, accountIndex, settings.network === 'testnet' ? 'testnet' : 'mainnet');
        if (!node.privateKey) throw new Error('Missing private key');
        // Simple scheme: BIP340 Schnorr over sha256(message) with internal key (not BIP-322). Returns hex.
        const msgHash = bitcoin.crypto.sha256(Buffer.from(message, 'utf8'));
        const sig = ecc.signSchnorr(msgHash, node.privateKey);
        const hex = Buffer.from(sig).toString('hex');
        chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_APPROVAL_RESOLVE', id: rid, approved: true, result: hex });
        window.close();
        return;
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
    const isTestnet = networkSettings === 'testnet';
    const mempoolUrl = isTestnet
      ? `https://mempool.space/testnet/tx/${successTxId}`
      : `https://mempool.space/tx/${successTxId}`;
    
    return (
      <div className="section">
        <h2 style={{ color: '#4ade80', marginTop: 0 }}>✓ Transaction Broadcast Successfully!</h2>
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
      <h3>Approve Request</h3>
      <div className="kv mt-12">
        <div>Origin:</div>
        <code className="mono">{origin}</code>
        <div>Method:</div>
        <code className="mono">{method}</code>
        {method === 'connect' ? (
          <>
            <div>Request:</div>
            <div style={{ maxWidth: 320 }}>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                <li>Read your public address</li>
                <li>Read current network</li>
              </ul>
            </div>
          </>
        ) : params ? (
          <>
            <div>Params:</div>
            <div className="card" style={{ maxHeight: 220, overflowY: 'auto', overflowX: 'hidden' }}>
              <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0, overflowWrap: 'anywhere' }}>{JSON.stringify(params, null, 2)}</pre>
            </div>
          </>
        ) : null}
      </div>

        {(method === 'signPsbt' || method === 'signAndPushPsbt' || method === 'signPsbts') && psbtInfo && (
          <PsbtSummary info={psbtInfo as any} multiCount={multiCount} />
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
            <div className="mt-8" style={{ maxHeight: 160, overflowY: 'auto' }}>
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

      {(method === 'signPsbt' || method === 'signAndPushPsbt' || method === 'signPsbts' || method === 'signMessage') && (!mnemonic) && (
        <div className="mt-12">
          <div className="subtitle">Unlock required</div>
          <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="row mt-8">
            <button className="btn-primary" onClick={tryUnlock} disabled={!password}>Unlock</button>
          </div>
        </div>
      )}

      {method === 'connect' && locked && (
        <div className="mt-12">
          <div className="subtitle">Unlock to connect</div>
          <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="row mt-8">
            <button className="btn-primary" onClick={tryUnlock} disabled={!password}>Unlock</button>
          </div>
        </div>
      )}

      <div className="row mt-12" style={{ justifyContent: 'center', gap: 12 }}>
        <button
          className="btn-primary"
          onClick={handleApprove}
          disabled={
            ((method === 'signPsbt' || method === 'signAndPushPsbt' || method === 'signPsbts' || method === 'signMessage') && !mnemonic) ||
            (method === 'signPsbt' && !!psbtInfo && psbtInfo.totalOut === 0)
          }
          title={method === 'signPsbt' && !!psbtInfo && psbtInfo.totalOut === 0 ? 'Blocked: PSBT has no outputs (would burn all inputs as fee)' : undefined}
        >
          Approve
        </button>
        <button className="btn-secondary" onClick={handleReject}>Reject</button>
      </div>
    </div>
  );
}
