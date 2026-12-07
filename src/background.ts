/// <reference types="chrome" />
// Background script for BitmapWallet extension
import { storage } from './utils/storage';
import './utils/ecc';
import * as bitcoin from 'bitcoinjs-lib';
import { pushPsbt as pushPsbtUtil, buildSelfSendPsbt, buildSendPsbt } from './utils/psbt';
import { resolveOutpointInscriptionIds, fetchInscriptionContent, parseBitmapOrParcelContent } from './utils/inscriptions';
import { getInscriptionFromDb } from './utils/assetDb';
import { createRequest, awaitDecision, openApprovalWindow, getOriginFromSender, approveRequest, rejectRequest, getRequest } from './background/requestManager';
import { getAddressUtxosWithFallback, type NetworkName } from './background/providers/providerRouter';
import { SUSPICIOUS_UTXO_VALUES } from './utils/constants';
import {
  walletStore,
  getSpendableUtxos as hdGetSpendableUtxos,
  getAllInscriptions as hdGetAllInscriptions,
  calculateBalances as hdCalculateBalances,
  selectCoins,
  getCurrentPaymentAddress,
  resolveSigningAddress,
  normalizeSignatureType,
  getPublicKeyForAddress,
  prepareAssetProof,
  type WalletState,
} from './wallet';

console.log('BitmapWallet background: starting service worker');

/** Helper: build common provider settings from user settings. */
async function getProviderSettings(): Promise<{ network: NetworkName }> {
  const settings = (await storage.get<any>('settings')) || {};
  const net: NetworkName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
  return { network: net };
}

/**
 * Load the HD wallet state from the persisted cache.
 * Returns null if no cached state exists (wallet not yet synced).
 */
async function loadHdState(): Promise<WalletState | null> {
  try {
    const { network } = await getProviderSettings();
    const profileId = await storage.get<string>('currentProfileId');
    const profiles: Array<{ id: string; accountIndex: number }> = (await storage.get('walletProfiles')) || [];
    const profile = profileId ? profiles.find(p => p.id === profileId) : profiles[0];
    const accountIndex = profile?.accountIndex ?? 0;
    const state = await walletStore.load(network, accountIndex);
    // If the state has no addresses, it hasn't been synced yet
    if (!state || Object.keys(state.addresses).length === 0) return null;
    return state;
  } catch {
    return null;
  }
}

/**
 * The active account's HD state together with the address getAddress returns.
 * signMessage and getPublicKey default to this address.
 */
async function getActiveAddressContext(): Promise<{
  state: WalletState | null;
  address: string | null;
  accountIndex: number;
  network: NetworkName;
}> {
  const { network } = await getProviderSettings();
  const profileId = await storage.get<string>('currentProfileId');
  const profiles: Array<{ id: string; accountIndex: number }> = (await storage.get('walletProfiles')) || [];
  const profile = profileId ? profiles.find(p => p.id === profileId) : profiles[0];
  const accountIndex = profile?.accountIndex ?? 0;
  const state = await loadHdState();
  const currentOrd = await storage.get<string>('currentOrdinalsAddress');
  let address = state ? getCurrentPaymentAddress(state, currentOrd) : null;
  if (!address) address = await storage.get<string>('currentAddress');
  return { state, address: address || null, accountIndex, network };
}

/**
 * Get all fresh (unused) receive addresses from the HD state, sorted by
 * derivation index ascending. Helper used by payment + ordinals address pickers.
 */
function getUnusedReceiveAddresses(state: WalletState): Array<{ address: string; index: number }> {
  return Object.values(state.addresses)
    .filter(a => a.branch === 'receive' && !a.used)
    .sort((a, b) => a.derivation.addressIndex - b.derivation.addressIndex)
    .map(a => ({ address: a.address, index: a.derivation.addressIndex }));
}

/**
 * Get the next fresh (unused) receive address from the HD wallet state.
 * Used for receiving NEW payments (not for identifying current funding address).
 */
function getFreshReceiveFromState(state: WalletState, ordinalsAddress?: string | null): string | null {
  const unused = getUnusedReceiveAddresses(state);
  // Skip the ordinals-reserved address
  const filtered = ordinalsAddress ? unused.filter(a => a.address !== ordinalsAddress) : unused;
  const targetIndex = state.meta.lastUsedReceiveIndex + 1;
  const exact = filtered.find(a => a.index === targetIndex);
  return exact?.address ?? filtered[0]?.address ?? unused[0]?.address ?? null;
}

/**
 * Get a fresh receive address designated for receiving inscriptions/ordinals.
 * Uses the *next* unused receive address after the payment address so the
 * two never collide.
 */
function getFreshOrdinalsFromState(state: WalletState, paymentAddress?: string | null): string | null {
  const unused = getUnusedReceiveAddresses(state);
  // Skip the payment-reserved address
  const filtered = paymentAddress ? unused.filter(a => a.address !== paymentAddress) : unused;
  // Pick the lowest unused that isn't the payment address; prefer the one right after payment
  const paymentRecord = paymentAddress
    ? Object.values(state.addresses).find(a => a.address === paymentAddress)
    : null;
  if (paymentRecord) {
    const afterPayment = filtered.find(a => a.index > paymentRecord.derivation.addressIndex);
    if (afterPayment) return afterPayment.address;
  }
  return filtered[0]?.address ?? unused[0]?.address ?? null;
}

/**
 * Get the next fresh (unused) change address from the HD wallet state.
 */
function getFreshChangeFromState(state: WalletState): string | null {
  const targetIndex = state.meta.lastUsedChangeIndex + 1;
  const addrs = Object.values(state.addresses)
    .filter(a => a.branch === 'change' && !a.used)
    .sort((a, b) => a.derivation.addressIndex - b.derivation.addressIndex);
  const exact = addrs.find(a => a.derivation.addressIndex === targetIndex);
  return exact?.address ?? addrs[0]?.address ?? null;
}

/**
 * After a transaction is broadcast, rotate both payment and ordinals addresses
 * to the next fresh receive addresses so nothing is reused.
 */
async function rotateCurrentAddress(): Promise<void> {
  try {
    const hdState = await loadHdState();
    if (!hdState) return;
    // Only rotate payment address if the current one has been used on-chain
    const currentAddr = await storage.get<string>('currentAddress');
    const currentRec = currentAddr ? hdState.addresses[currentAddr] : null;
    const currentStillFresh = currentRec && currentRec.branch === 'receive' && !currentRec.used;
    if (!currentStillFresh) {
      const currentOrdinals = await storage.get<string>('currentOrdinalsAddress');
      const freshPayment = getFreshReceiveFromState(hdState, currentOrdinals);
      if (freshPayment) {
        await storage.set('currentAddress', freshPayment);
      }
    }
    // Only rotate ordinals address if the current one has been used on-chain
    const currentOrd = await storage.get<string>('currentOrdinalsAddress');
    const currentOrdRec = currentOrd ? hdState.addresses[currentOrd] : null;
    const ordStillFresh = currentOrdRec && currentOrdRec.branch === 'receive' && !currentOrdRec.used;
    if (!ordStillFresh) {
      const payAddr = await storage.get<string>('currentAddress');
      const freshOrdinals = getFreshOrdinalsFromState(hdState, payAddr);
      if (freshOrdinals) {
        await storage.set('currentOrdinalsAddress', freshOrdinals);
      }
    }
  } catch {
    // non-critical — don't fail the transaction
  }
}

chrome.runtime.onInstalled.addListener(() => {
  console.log('BitmapWallet extension installed.');
});

// --- Background block subscription and snapshot cache ---
let blocksWs: WebSocket | null = null;
let wsReconnectAttempts = 0;
const MAX_RECONNECT_DELAY = 60000; // 1 minute max
let lastBlockHeight: number | undefined = undefined;
let lastSnapshotAt = 0;
const MIN_SNAPSHOT_INTERVAL_MS = 5000; // throttle refreshes

async function refreshWalletSnapshot(reason: string = 'periodic') {
  try {
    const now = Date.now();
    if (now - lastSnapshotAt < MIN_SNAPSHOT_INTERVAL_MS) return;
    lastSnapshotAt = now;
    const addr = await storage.get<string>('currentAddress');
    if (!addr) return;
    const providerSettings = await getProviderSettings();
    const net = providerSettings.network;

    const utxos: Array<any> = await getAddressUtxosWithFallback(addr, providerSettings);

    // Enrich inscriptions lightly if provider didn't include them (avoid hammering ordinals.com)
    const enriched: Array<any> = [];
    const MAX_ENRICH = 40;
    let enrichedCount = 0;
    for (const u of utxos) {
      const hasInscriptions = Array.isArray((u as any)?.inscriptions) && (u as any).inscriptions.length > 0;
      if (net === 'mainnet' && !hasInscriptions && enrichedCount < MAX_ENRICH) {
        try {
          const outpoint = `${u.txid}:${u.vout}`;
          const o = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
          if (o.ok) {
            const data = await o.json().catch(() => ({}));
            const inscriptions = Array.isArray((data as any)?.inscriptions) ? (data as any).inscriptions : [];
            enriched.push({ ...u, inscriptions });
            enrichedCount++;
            continue;
          }
        } catch {
          // ignore per-utxo enrichment
        }
      }
      enriched.push({ ...u, inscriptions: Array.isArray((u as any)?.inscriptions) ? (u as any).inscriptions : [] });
    }
    await storage.set('walletSnapshot', { address: addr, network: net, updatedAt: Date.now(), utxos: enriched, reason });
    if (typeof lastBlockHeight === 'number') {
      await storage.set('lastBlockHeight', lastBlockHeight);
    }
  } catch {
    // ignore background refresh failures
  }
}

async function connectBlocksWebSocket() {
  // Close existing
  try { blocksWs?.close(); } catch {}
  blocksWs = null;
  
  // Prefer mempool.space WebSocket; Blockstream endpoint returns 404 and spams console.
  let network: NetworkName = 'mainnet';
  try {
    const providerSettings = await getProviderSettings();
    network = providerSettings.network;
  } catch {}

  const wsUrl = network === 'testnet'
    ? 'wss://mempool.space/testnet/api/v1/ws'
    : 'wss://mempool.space/api/v1/ws';
  
  try {
    const ws = new WebSocket(wsUrl);
    blocksWs = ws;
    
    ws.onopen = () => {
      wsReconnectAttempts = 0; // Reset on successful connection
      try { ws.send(JSON.stringify({ action: 'want', data: ['blocks'] })); } catch {}
    };
    
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        // Common message shapes include arrays of blocks or single block objects
        if (Array.isArray(msg) && msg.length && typeof msg[0]?.height === 'number') {
          lastBlockHeight = msg[0].height;
        } else if (typeof msg?.height === 'number') {
          lastBlockHeight = msg.height;
        }
      } catch {}
      // Throttled refresh on any block event
      refreshWalletSnapshot('block');
    };
    
    ws.onerror = () => {
      // Exponential backoff retry
      const delay = Math.min(1000 * Math.pow(2, wsReconnectAttempts), MAX_RECONNECT_DELAY);
      wsReconnectAttempts++;
      setTimeout(connectBlocksWebSocket, delay);
    };
    
    ws.onclose = (event) => {
      // Don't spam reconnects if network is suspended
      if (event.code === 1006) {
        // Abnormal closure - likely network issue, use longer delay
        const delay = Math.min(5000 * Math.pow(2, wsReconnectAttempts), MAX_RECONNECT_DELAY);
        wsReconnectAttempts++;
        setTimeout(connectBlocksWebSocket, delay);
      } else {
        // Normal closure or other codes - shorter delay
        const delay = Math.min(3000 * Math.pow(2, wsReconnectAttempts), MAX_RECONNECT_DELAY);
        wsReconnectAttempts++;
        setTimeout(connectBlocksWebSocket, delay);
      }
    };
  } catch (err) {
    console.warn('[WebSocket] Failed to create connection:', err);
    // Retry after backoff if constructor fails
    const delay = Math.min(5000 * Math.pow(2, wsReconnectAttempts), MAX_RECONNECT_DELAY);
    wsReconnectAttempts++;
    setTimeout(connectBlocksWebSocket, delay);
  }
}

// Kick off background tasks when service worker starts
connectBlocksWebSocket();
refreshWalletSnapshot('startup');
// Periodic keep-alive refresh to update snapshot even if WS misses
try { chrome.alarms.create('bitmapwallet-snapshot', { periodInMinutes: 5 }); } catch {}
chrome.alarms.onAlarm.addListener((a) => {
  if (a?.name === 'bitmapwallet-snapshot') refreshWalletSnapshot('alarm');
});

// Broadcast storage-driven changes (address/network) to content scripts as provider events
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  const events: Array<{ event: string; data: any }> = [];
  if (changes.currentAddress) {
    const addr = changes.currentAddress.newValue || '';
    events.push({ event: 'accountsChanged', data: addr ? [addr] : [] });
  }
  if (changes.settings) {
    try {
      const newVal = changes.settings.newValue || {};
      const network = newVal.network === 'testnet' ? 'testnet' : 'mainnet';
      events.push({ event: 'networkChanged', data: { chain: 'bitcoin', network } });
    } catch { /* ignore */ }
  }
  if (!events.length) return;
  chrome.tabs.query({}, (tabs) => {
    for (const t of tabs) {
      if (t.id == null) continue;
      for (const ev of events) {
        try {
          chrome.tabs.sendMessage(t.id, { channel: 'bitmapwallet', type: 'BITMAP_WALLET_EVENT', event: ev.event, data: ev.data }, () => {
            // Consume runtime.lastError to suppress "Receiving end does not exist"
            // for tabs that don't have the content script injected.
            void chrome.runtime.lastError;
          });
        } catch { /* ignore */ }
      }
    }
  });
});

import * as btcapi from './background/btcapi';

// Simple RPC handler for inpage provider requests
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || (msg.channel !== 'bitmapwallet' && msg.channel !== 'btcapi')) return;
  
  // Handle btcapi messages
  if (msg.channel === 'btcapi') {
    const { action, data } = msg;
    const tabId = sender.tab?.id;
    
    (async () => {
      try {
        // Sensitive actions require origin authorization
        const SENSITIVE_BTCAPI_ACTIONS = new Set([
          'push', 'broadcastTransaction', 'pushPackage',
          'inscribeBuild', 'inscribe/build',
        ]);
        if (SENSITIVE_BTCAPI_ACTIONS.has(action)) {
          const origin = getOriginFromSender(sender);
          const approved = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
          if (!approved[origin]) {
            sendResponse({ success: false, error: 'Unauthorized. Call connect() first.' });
            return;
          }
        }
        const result = await btcapi.handleBtcapiMessage(action, data, tabId);
        sendResponse({ success: true, data: result });
      } catch (error: any) {
        sendResponse({ success: false, error: error.message });
      }
    })();
    
    return true; // Keep message channel open for async response
  }
  
  // Original bitmapwallet handler continues below
  if (msg.channel !== 'bitmapwallet') return;

  // Popup-direct PSBT summarization (respond via sendResponse so popup can await)
  if (msg.type === 'BITMAP_WALLET_SUMMARIZE_PSBT') {
    (async () => {
      try {
        const payload = msg.psbt;
        if (typeof payload !== 'string') { sendResponse({ error: { code: -32602, message: 'Missing psbt' } }); return; }
        const settings = (await storage.get<any>('settings')) || {};
        const net = settings.network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
        const isHex = /^[0-9a-fA-F]+$/.test(payload);
        const psbt = isHex
          ? bitcoin.Psbt.fromBuffer(Buffer.from(payload, 'hex'), { network: net })
          : bitcoin.Psbt.fromBase64(payload, { network: net });
        const tx: any = (psbt as any).__CACHE?.__TX || (psbt as any).data?.globalMap?.unsignedTx;
        const outs: Array<{ script: Buffer; value: number }> = tx?.outs || tx?.txOutputs || [];
        const outputs = outs.map((o) => {
          const script: Buffer = (o as any).script || Buffer.alloc(0);
          let address: string | undefined;
          try { if (script.length) address = bitcoin.address.fromOutputScript(script, net); } catch {}
          return { value: (o as any).value, scriptHex: script.toString('hex'), address };
        });
        const totalOut = outputs.reduce((n, x) => n + (x.value || 0), 0);
        let totalIn: number | undefined = undefined;
        try {
          const ins = (psbt as any).data?.inputs || [];
          const vals = ins.map((i: any) => i?.witnessUtxo?.value).filter((v: any) => typeof v === 'number');
          if (vals.length === ins.length) totalIn = vals.reduce((a: number, b: number) => a + b, 0);
        } catch {}
        const fee = typeof totalIn === 'number' ? Math.max(0, totalIn - totalOut) : undefined;

        // Simplified inputs: pair tx inputs with psbt.data.inputs for value/script/address
        const txIns: Array<{ hash: Buffer; index: number; sequence?: number }> = tx?.ins || tx?.txInputs || [];
        const psbtIns: any[] = (psbt as any).data?.inputs || [];
        const inputs = txIns.map((tin, i) => {
          const txid = Buffer.from(tin.hash).reverse().toString('hex');
          const vout = tin.index;
          const wi = psbtIns[i]?.witnessUtxo;
          const val = typeof wi?.value === 'number' ? wi.value : undefined;
          const script: Buffer = wi?.script || Buffer.alloc(0);
          let address: string | undefined;
          try { if (script.length) address = bitcoin.address.fromOutputScript(script, net); } catch {}
          return { txid, vout, value: val, scriptHex: script.toString('hex'), address };
        });

        // Collect wallet's own addresses so the popup can label change outputs
        let ownAddresses: string[] = [];
        try {
          const hdState = await loadHdState();
          if (hdState) {
            ownAddresses = Object.values(hdState.addresses).map(a => a.address);
          }
        } catch {}

        // Compute vsize estimate for fee-rate display
        let vsize: number | undefined;
        try {
          // Estimate: each P2TR input ≈ 57.5 vB, each output ≈ 43 vB, overhead ≈ 10.5 vB
          vsize = Math.ceil(10.5 + inputs.length * 57.5 + outputs.length * 43);
        } catch {}

        // Build a friendly decoded object (avoid Buffer objects)
        const decoded = {
          tx: {
            version: tx?.version,
            locktime: tx?.locktime,
            inputs: inputs.map(({ txid, vout, value, scriptHex }) => ({ prevout: `${txid}:${vout}`, value, scriptHex })),
            outputs: outputs.map(o => ({ value: o.value, scriptHex: o.scriptHex, address: o.address })),
          },
        };
        sendResponse({ result: { outputs, totalOut, totalIn, fee, inputs, decoded, ownAddresses, vsize } });
      } catch (e: any) {
        sendResponse({ error: { code: -32000, message: e?.message || 'summarizePsbt failed' } });
      }
    })();
    return true; // keep message channel open for async sendResponse
  }

  // Popup approval UI fetches request details by id
  if (msg.type === 'BITMAP_WALLET_GET_REQUEST') {
    const rid = Number(msg.id || 0);
    const r = getRequest(rid);
    if (!r) { sendResponse({ error: { message: 'Request not found' } }); return; }
    sendResponse({ result: { id: r.id, origin: r.origin, method: r.method, params: r.params } });
    return;
  }

  if (msg.type === 'BITMAP_WALLET_REQUEST') {
    const { method, params } = msg;
    const reqId = msg.id as number;
    const tabId = sender.tab?.id;
    // Some callers (popup/options) don't have a tab; reply via sendResponse in that case.
    const useDirectResponse = (tabId == null);
    const respond = (payload: { result?: any; error?: any }) => {
      if (useDirectResponse) {
        try { sendResponse(payload); } catch { /* no-op */ }
      } else {
        chrome.tabs.sendMessage(tabId!, { channel: 'bitmapwallet', type: 'BITMAP_WALLET_RESPONSE', id: reqId, ...payload }, () => {
          // Consume runtime.lastError to suppress "Receiving end does not exist" when
          // the tab has navigated away or closed before the response arrived.
          void chrome.runtime.lastError;
        });
        // Close the sendResponse message channel so Chrome doesn't log
        // "message channel closed before a response was received".
        // Send a bare ack (no result/error) so the content-script callback ignores it.
        try { sendResponse({ _ack: true } as any); } catch { /* port already closed */ }
      }
    };

    (async () => {
      try {
        switch (method) {
          case 'ping': {
            respond({ result: 'pong' });
            break;
          }
          case 'getFeeRate': {
            try {
              const settings = (await storage.get<any>('settings')) || {};
              const network = settings.network === 'testnet' ? 'testnet' : 'mainnet';
              const feeData = await btcapi.getFeeRates(network);
              // Normalize keys to expected output
              const result = {
                fastestFee: Number(feeData.fastestFee) || 0,
                halfHourFee: Number(feeData.halfHourFee) || 0,
                hourFee: Number(feeData.hourFee) || 0,
                economyFee: Number(feeData.economyFee) || 0,
                minimumFee: Number(feeData.minimumFee) || 0,
              };
              const target: string | undefined = params?.target && String(params.target);
              if (target) {
                const t = target.toLowerCase();
                const map: Record<string, number> = {
                  'fastest': result.fastestFee,
                  'fast': result.fastestFee,
                  'halfhour': result.halfHourFee,
                  'half': result.halfHourFee,
                  'medium': result.halfHourFee,
                  'hour': result.hourFee,
                  'slow': result.hourFee,
                  'economy': result.economyFee,
                  'minimum': result.minimumFee,
                  'min': result.minimumFee,
                };
                const val = map[t];
                if (typeof val === 'number') { respond({ result: val }); }
                else { respond({ result }); }
              } else {
                respond({ result });
              }
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getFeeRate failed' } });
            }
            break;
          }
          case 'requestAccounts': {
            const origin = getOriginFromSender(sender);
            const approved = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!approved[origin]) {
              const rid = createRequest(origin, 'connect', { scope: ['accounts'] });
              openApprovalWindow(rid);
              try {
                await awaitDecision(rid);
                approved[origin] = true;
                await storage.set('approvedOrigins', approved);
              } catch {
                respond({ error: { code: 4001, message: 'User rejected the request.' } });
                return;
              }
            }
            // Use HD-derived current payment address (holds funds), fallback to cached
            const hdStateRA = await loadHdState();
            const currentOrdRA = await storage.get<string>('currentOrdinalsAddress');
            let addrRA = hdStateRA ? getCurrentPaymentAddress(hdStateRA, currentOrdRA) : null;
            if (!addrRA) addrRA = await storage.get<string>('currentAddress');
            respond({ result: addrRA ? [addrRA] : [] });
            break;
          }
          case 'getAddress': {
            const origin = getOriginFromSender(sender);
            const approved = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approved[origin]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            // Return the address that currently holds funds (lastUsedReceiveIndex),
            // NOT a fresh unused one. Apps query UTXOs at this address.
            const hdStateAddr = await loadHdState();
            const currentOrd = await storage.get<string>('currentOrdinalsAddress');
            let addr = hdStateAddr ? getCurrentPaymentAddress(hdStateAddr, currentOrd) : null;
            if (!addr) addr = await storage.get<string>('currentAddress');
            respond({ result: addr || '' });
            break;
          }
          case 'getPaymentAddress': {
            // Return the address that currently holds funds (for UTXO queries + signing)
            const originPA = getOriginFromSender(sender);
            const approvedPA = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedPA[originPA]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            const hdStatePA = await loadHdState();
            const currentOrdPA = await storage.get<string>('currentOrdinalsAddress');
            let addrPA = hdStatePA ? getCurrentPaymentAddress(hdStatePA, currentOrdPA) : null;
            if (!addrPA) addrPA = await storage.get<string>('currentAddress');
            respond({ result: addrPA || '' });
            break;
          }
          case 'getOrdinalsAddress': {
            // Return a fresh address designated for receiving inscriptions/ordinals
            const originOA = getOriginFromSender(sender);
            const approvedOA = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedOA[originOA]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            const hdStateOA = await loadHdState();
            if (hdStateOA) {
              // Return the stored ordinals address if it's still a valid unused receive address;
              // only rotate when it has been used on-chain or doesn't exist yet.
              const existingOrd = await storage.get<string>('currentOrdinalsAddress');
              const existingOrdRec = existingOrd ? hdStateOA.addresses[existingOrd] : null;
              const ordStillFresh = existingOrdRec && existingOrdRec.branch === 'receive' && !existingOrdRec.used;
              if (ordStillFresh) {
                respond({ result: existingOrd! });
              } else {
                const currentPay = await storage.get<string>('currentAddress');
                let ordAddr = getFreshOrdinalsFromState(hdStateOA, currentPay);
                if (ordAddr) {
                  await storage.set('currentOrdinalsAddress', ordAddr);
                  respond({ result: ordAddr });
                } else {
                  respond({ result: currentPay || '' });
                }
              }
            } else {
              const fallback = await storage.get<string>('currentOrdinalsAddress')
                || await storage.get<string>('currentAddress');
              respond({ result: fallback || '' });
            }
            break;
          }
          case 'getNewAddress': {
            // Return a fresh unused receive-branch address.
            // DApps call this to get a new address for receiving payments.
            const originNA = getOriginFromSender(sender);
            const approvedNA = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedNA[originNA]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            const hdStateNA = await loadHdState();
            if (!hdStateNA) {
              respond({ error: { code: -32000, message: 'HD wallet not synced. Use getAddress() as fallback.' } });
              break;
            }
            // Return a fresh receive address (branch 0) that hasn't been used on-chain.
            // Skip the current payment and ordinals addresses so they don't collide.
            const currentOrdNA = await storage.get<string>('currentOrdinalsAddress');
            const freshNA = getFreshReceiveFromState(hdStateNA, currentOrdNA);
            if (!freshNA) {
              const fallbackAddr = await storage.get<string>('currentAddress');
              respond({ result: fallbackAddr || '' });
              break;
            }
            // Mark this address as used so the next call returns a different one
            const freshNARecord = hdStateNA.addresses[freshNA];
            if (freshNARecord) {
              freshNARecord.used = true;
              if (freshNARecord.derivation.addressIndex > hdStateNA.meta.lastUsedReceiveIndex) {
                hdStateNA.meta.lastUsedReceiveIndex = freshNARecord.derivation.addressIndex;
              }
              try { await walletStore.saveMeta(hdStateNA); } catch { /* best-effort */ }
            }
            respond({ result: freshNA });
            break;
          }
          case 'getPublicKey': {
            const origin = getOriginFromSender(sender);
            const approved = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approved[origin]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            // Public key of the address getAddress returns (or of params.address,
            // which must belong to this wallet). x-only internal key for P2TR.
            try {
              const active = await getActiveAddressContext();
              if (!active.address && !params?.address) { respond({ result: '' }); break; }
              const x = getPublicKeyForAddress(active.state, {
                requestedAddress: params?.address,
                defaultAddress: active.address,
                accountIndex: active.accountIndex,
                network: active.network,
                legacyPublicKey: await storage.get<string>('currentXOnly'),
              });
              respond({ result: x });
            } catch (e: any) {
              respond({ error: { code: e?.code ?? -32000, message: e?.message || 'getPublicKey failed' } });
            }
            break;
          }
          case 'getAccounts': {
            const origin = getOriginFromSender(sender);
            const approved = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approved[origin]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            const map = (await storage.get<Record<string, string>>('profileAddresses')) || {};
            const list = Object.values(map);
            const curr = await storage.get<string>('currentAddress');
            const result = list.length ? list : (curr ? [curr] : []);
            respond({ result });
            break;
          }
          case 'getBalance': {
            try {
              // HD-aware: read from wallet state cache for full multi-address balance
              const hdState = await loadHdState();
              if (hdState) {
                const balances = hdCalculateBalances(hdState.utxos);
                // If caller requests detailed balances, return object; otherwise return spendable total
                if (params?.detailed) {
                  respond({ result: balances });
                } else {
                  respond({ result: balances.confirmed + balances.pending });
                }
              } else {
                // Fallback: no HD state yet, query single address
                const addr = await storage.get<string>('currentAddress');
                if (!addr) { respond({ result: 0 }); break; }
                const providerSettings = await getProviderSettings();
                const utxos: Array<{ value: number; status?: { confirmed?: boolean } }> = await getAddressUtxosWithFallback(addr, providerSettings) as any;
                const confirmed = utxos.filter(u => u?.status?.confirmed);
                const sum = confirmed.reduce((n, u) => n + (u.value || 0), 0);
                respond({ result: sum });
              }
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getBalance failed' } });
            }
            break;
          }
          case 'getNetwork': {
            const settings = (await storage.get<any>('settings')) || {};
            const network = settings.network === 'testnet' ? 'testnet' : 'mainnet';
            respond({ result: { chain: 'bitcoin', network } });
            break;
          }
          case 'connect': {
            const origin = getOriginFromSender(sender);
            const approved = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (approved[origin]) { respond({ result: true }); return; }
            const rid = createRequest(origin, 'connect', { scope: params?.scope || ['accounts'] });
            openApprovalWindow(rid);
            try {
              await awaitDecision(rid);
              approved[origin] = true;
              await storage.set('approvedOrigins', approved);
              respond({ result: true });
            } catch {
              respond({ error: { code: 4001, message: 'User rejected the request.' } });
            }
            break;
          }
          case 'signMessage': {
            const origin = getOriginFromSender(sender);
            const approvedSM = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedSM[origin]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            // Normalize: accept string or { message } object
            const rawMsg = params?.message ?? params?.msg ?? params;
            const msgString = typeof rawMsg === 'string' ? rawMsg : (rawMsg?.message ?? rawMsg?.msg ?? String(rawMsg));
            // Output is always BIP-322 simple. Resolve the signing address before
            // asking the user, so a bad type or a foreign address fails without a popup.
            let signRecord;
            try {
              normalizeSignatureType(params?.type ?? params?.protocol);
              const active = await getActiveAddressContext();
              signRecord = resolveSigningAddress(active.state, {
                requestedAddress: params?.address,
                defaultAddress: active.address,
                accountIndex: active.accountIndex,
                network: active.network,
              });
            } catch (e: any) {
              respond({ error: { code: e?.code ?? -32000, message: e?.message || 'signMessage failed' } });
              break;
            }
            const rid = createRequest(origin, 'signMessage', {
              message: msgString,
              address: signRecord.address,
              derivationPath: signRecord.derivation.path,
              // true when the caller named the address; the popup then requires an HD state record
              explicitAddress: !!params?.address,
            });
            openApprovalWindow(rid);
            try {
              const sig = await awaitDecision<string>(rid);
              respond({ result: sig });
            } catch (e: any) {
              respond({ error: { code: 4001, message: e?.message || 'User rejected' } });
            }
            break;
          }
          case 'proveAsset': {
            // Prove control of an inscription: sign a wallet-built message with the
            // key of whichever derived address currently holds it.
            const originPA2 = getOriginFromSender(sender);
            const approvedPA2 = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedPA2[originPA2]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            let prepared;
            try {
              // Cached HD state only: no network lookups. Fails here, before any
              // approval window, if the params are malformed or the asset is not held.
              prepared = prepareAssetProof(await loadHdState(), {
                origin: originPA2,
                inscriptionId: params?.inscriptionId,
                challenge: params?.challenge,
                issued: new Date().toISOString(),
              });
            } catch (e: any) {
              respond({ error: { code: e?.code ?? -32000, message: e?.message || 'proveAsset failed' } });
              break;
            }
            const ridPA2 = createRequest(originPA2, 'proveAsset', prepared);
            openApprovalWindow(ridPA2);
            try {
              const proof = await awaitDecision<any>(ridPA2);
              respond({ result: proof });
            } catch (e: any) {
              respond({ error: { code: 4001, message: e?.message || 'User rejected' } });
            }
            break;
          }
          case 'signPsbt': {
            const origin = getOriginFromSender(sender);
            const approvedSP = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedSP[origin]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            const rid = createRequest(origin, 'signPsbt', { psbt: params?.psbt });
            openApprovalWindow(rid);
            try {
              const signed = await awaitDecision<string>(rid);
              respond({ result: signed });
            } catch (e: any) {
              respond({ error: { code: 4001, message: e?.message || 'User rejected' } });
            }
            break;
          }
          case 'signAndPushPsbt': {
            const origin = getOriginFromSender(sender);
            const approvedSAP = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedSAP[origin]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            const rid = createRequest(origin, 'signAndPushPsbt', { psbt: params?.psbt });
            openApprovalWindow(rid);
            try {
              const result = await awaitDecision<{ txid: string; hex: string }>(rid);
              respond({ result });
            } catch (e: any) {
              respond({ error: { code: 4001, message: e?.message || 'User rejected' } });
            }
            break;
          }
          case 'signPsbts': {
            const origin = getOriginFromSender(sender);
            const approvedSPs = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedSPs[origin]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            const rid = createRequest(origin, 'signPsbts', { psbtHexs: params?.psbtHexs, options: params?.options });
            openApprovalWindow(rid);
            try {
              const signedArray = await awaitDecision<string[]>(rid);
              respond({ result: signedArray });
            } catch (e: any) {
              respond({ error: { code: 4001, message: e?.message || 'User rejected' } });
            }
            break;
          }
          case 'pushPsbt': {
            // Require origin authorization for broadcasting
            const originPP = getOriginFromSender(sender);
            const approvedPP = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedPP[originPP]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            try {
              const payload = params?.psbt;
              if (typeof payload !== 'string') throw new Error('Missing psbt');
              const settings = (await storage.get<any>('settings')) || {};
              const net = settings.network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
              // Default to auto-finalize unless explicitly disabled in settings
              const autoFinalize = (settings.autoFinalizeOnBroadcast !== false);
              let psbt: bitcoin.Psbt;
              const isHex = /^[0-9a-fA-F]+$/.test(payload);
              if (isHex) {
                const buf = Buffer.from(payload, 'hex');
                psbt = bitcoin.Psbt.fromBuffer(buf, { network: net });
              } else {
                psbt = bitcoin.Psbt.fromBase64(payload, { network: net });
              }
              const { txid, txHex } = await pushPsbtUtil(psbt, autoFinalize);
              respond({ result: { txid, hex: txHex } });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'pushPsbt failed' } });
            }
            break;
          }
          case 'pushTx': {
            // Require origin authorization for broadcasting
            const originPT = getOriginFromSender(sender);
            const approvedPT = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedPT[originPT]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            try {
              const hex = params?.hex;
              if (typeof hex !== 'string') throw new Error('Missing hex');
              const settings = (await storage.get<any>('settings')) || {};
              const network = settings.network === 'testnet' ? 'testnet' : 'mainnet';
              const pushResult = await btcapi.push(hex, network);
              respond({ result: { txid: pushResult.txid } });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'pushTx failed' } });
            }
            break;
          }
          case 'buildSelfSend': {
            try {
              const addr: string = params?.address;
              if (typeof addr !== 'string' || !addr) throw new Error('Missing address');
              const amountSats: number = typeof params?.amountSats === 'number' ? params.amountSats : 1000;
              const feerate: number = typeof params?.feerate === 'number' ? params.feerate : 1;
              const settings = (await storage.get<any>('settings')) || {};
              const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
              const psbt = await buildSelfSendPsbt(addr, amountSats, feerate, netName);
              respond({ result: psbt.toBase64() });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'buildSelfSend failed' } });
            }
            break;
          }
          case 'buildSend': {
            try {
              const toAddress: string = params?.toAddress;
              const amountSats: number = typeof params?.amountSats === 'number' ? params.amountSats : 0;
              const feerate: number = typeof params?.feerate === 'number' ? params.feerate : 1;
              if (!toAddress) throw new Error('Missing toAddress');
              if (!amountSats || amountSats <= 0) throw new Error('Invalid amountSats');
              const from = await storage.get<string>('currentAddress');
              if (!from) throw new Error('No current address');
              const settings = (await storage.get<any>('settings')) || {};
              const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
              const psbt = await buildSendPsbt(from, toAddress, amountSats, feerate, netName);
              respond({ result: psbt.toBase64() });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'buildSend failed' } });
            }
            break;
          }
          case 'sendBitcoin': {
            // High-level send: build PSBT → approve → sign → broadcast
            const originSB = getOriginFromSender(sender);
            const approvedSB = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedSB[originSB]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            try {
              const toAddress: string = params?.toAddress;
              const amountSats: number = typeof params?.amountSats === 'number' ? params.amountSats : 0;
              const feerate: number = typeof params?.feerate === 'number' ? params.feerate : 1;
              if (!toAddress) throw new Error('Missing toAddress');
              if (!amountSats || amountSats <= 0) throw new Error('Invalid amountSats');
              const settings = (await storage.get<any>('settings')) || {};
              const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
              // Build unsigned PSBT using HD coin selection or single-address fallback
              const hdState = await loadHdState();
              let psbt: bitcoin.Psbt;
              if (hdState) {
                const net = netName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
                psbt = new bitcoin.Psbt({ network: net });
                const sel = selectCoins(hdState, { targetAmount: amountSats, feeRate: feerate });
                for (const inp of sel.inputs) {
                  const utxo = hdState.utxos[`${inp.txid}:${inp.vout}`];
                  if (!utxo) throw new Error('UTXO lookup failed');
                  const script = Buffer.from(bitcoin.address.toOutputScript(utxo.address, net));
                  psbt.addInput({ hash: inp.txid, index: inp.vout, witnessUtxo: { script, value: utxo.value } });
                }
                psbt.addOutput({ address: toAddress, value: amountSats });
                if (sel.change > 0) {
                  // Change goes to a fresh (unused) change address — never reuse
                  const changeAddr = getFreshChangeFromState(hdState) || Object.values(hdState.addresses)[0]?.address;
                  if (changeAddr) psbt.addOutput({ address: changeAddr, value: sel.change });
                }
              } else {
                const from = await storage.get<string>('currentAddress');
                if (!from) throw new Error('No wallet address');
                psbt = await buildSendPsbt(from, toAddress, amountSats, feerate, netName);
              }
              // Route through approval
              const rid = createRequest(originSB, 'sendBitcoin', { psbt: psbt.toBase64(), toAddress, amountSats });
              openApprovalWindow(rid);
              const result = await awaitDecision<{ txid: string; hex: string }>(rid);
              // Rotate the current receive address after successful send
              await rotateCurrentAddress();
              respond({ result });
            } catch (e: any) {
              const code = e?.message?.includes('rejected') ? 4001 : -32000;
              respond({ error: { code, message: e?.message || 'sendBitcoin failed' } });
            }
            break;
          }
          case 'sendInscription': {
            // High-level inscription transfer: build PSBT → approve → sign → broadcast
            const originSI = getOriginFromSender(sender);
            const approvedSI = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (!useDirectResponse && !approvedSI[originSI]) {
              respond({ error: { code: 4100, message: 'Unauthorized. Call connect() first.' } });
              break;
            }
            try {
              const toAddress: string = params?.toAddress;
              const inscriptionId: string = params?.inscriptionId;
              const feerate: number = typeof params?.feerate === 'number' ? params.feerate : 1;
              if (!toAddress) throw new Error('Missing toAddress');
              if (!inscriptionId) throw new Error('Missing inscriptionId');
              const settings = (await storage.get<any>('settings')) || {};
              const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
              const net = netName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
              // Find the UTXO holding this inscription
              const hdState = await loadHdState();
              let inscriptionUtxo: { txid: string; vout: number; value: number; address: string } | null = null;
              if (hdState) {
                for (const [outpoint, assetRec] of Object.entries(hdState.assets)) {
                  if (assetRec.inscriptions.some((i: any) => i.inscriptionId === inscriptionId)) {
                    const utxo = hdState.utxos[outpoint];
                    if (utxo) { inscriptionUtxo = { txid: utxo.txid, vout: utxo.vout, value: utxo.value, address: utxo.address }; break; }
                  }
                }
              }
              if (!inscriptionUtxo) throw new Error('Inscription not found in wallet');
              const psbt = new bitcoin.Psbt({ network: net });
              // Add inscription UTXO as first input
              const inscScript = Buffer.from(bitcoin.address.toOutputScript(inscriptionUtxo.address, net));
              psbt.addInput({ hash: inscriptionUtxo.txid, index: inscriptionUtxo.vout, witnessUtxo: { script: inscScript, value: inscriptionUtxo.value } });
              // Inscription output: send inscription value to recipient (at least 546 sats)
              const inscOutputValue = Math.max(inscriptionUtxo.value, 546);
              psbt.addOutput({ address: toAddress, value: inscOutputValue });
              // Add fee funding from cardinal UTXOs
              if (hdState) {
                const feeEstimate = Math.ceil((68 + 43 * 2 + 11) * feerate); // approx 1-in 2-out P2TR
                const extraNeeded = Math.max(0, feeEstimate - (inscriptionUtxo.value - inscOutputValue));
                if (extraNeeded > 0) {
                  const sel = selectCoins(hdState, { targetAmount: extraNeeded, feeRate: feerate, hasDestinationOutput: false, extraOutputCount: 1 });
                  for (const inp of sel.inputs) {
                    const utxo = hdState.utxos[`${inp.txid}:${inp.vout}`];
                    if (!utxo) continue;
                    const sc = Buffer.from(bitcoin.address.toOutputScript(utxo.address, net));
                    psbt.addInput({ hash: inp.txid, index: inp.vout, witnessUtxo: { script: sc, value: utxo.value } });
                  }
                  if (sel.change > 0) {
                    // Change goes to a fresh (unused) change address — never reuse
                    const changeAddr = getFreshChangeFromState(hdState) || Object.values(hdState.addresses)[0]?.address;
                    if (changeAddr) psbt.addOutput({ address: changeAddr, value: sel.change });
                  }
                }
              }
              // Route through approval
              const rid = createRequest(originSI, 'sendInscription', { psbt: psbt.toBase64(), toAddress, inscriptionId });
              openApprovalWindow(rid);
              const result = await awaitDecision<{ txid: string; hex: string }>(rid);
              // Rotate the current receive address after successful send
              await rotateCurrentAddress();
              respond({ result });
            } catch (e: any) {
              const code = e?.message?.includes('rejected') ? 4001 : -32000;
              respond({ error: { code, message: e?.message || 'sendInscription failed' } });
            }
            break;
          }
          case 'summarizePsbt': {
            try {
              const payload = params?.psbt;
              if (typeof payload !== 'string') throw new Error('Missing psbt');
              const settings = (await storage.get<any>('settings')) || {};
              const net = settings.network === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
              // Accept base64 or hex
              const isHex = /^[0-9a-fA-F]+$/.test(payload);
              const psbt = isHex ? bitcoin.Psbt.fromBuffer(Buffer.from(payload, 'hex'), { network: net }) : bitcoin.Psbt.fromBase64(payload, { network: net });
              const tx: any = (psbt as any).__CACHE?.__TX || (psbt as any).data?.globalMap?.unsignedTx;
              const outs: Array<{ script: Buffer; value: number }> = tx?.outs || tx?.txOutputs || [];
              const outputs = outs.map((o) => {
                const script: Buffer = o.script || Buffer.alloc(0);
                let address: string | undefined;
                try { if (script.length) address = bitcoin.address.fromOutputScript(script, net); } catch {}
                return { value: o.value, scriptHex: script.toString('hex'), address };
              });
              const totalOut = outputs.reduce((n, x) => n + (x.value || 0), 0);
              let totalIn: number | undefined = undefined;
              try {
                const ins = (psbt as any).data?.inputs || [];
                const vals = ins.map((i: any) => i?.witnessUtxo?.value).filter((v: any) => typeof v === 'number');
                if (vals.length === ins.length) totalIn = vals.reduce((a: number, b: number) => a + b, 0);
              } catch {}
              const fee = typeof totalIn === 'number' ? Math.max(0, totalIn - totalOut) : undefined;
              respond({ result: { outputs, totalOut, totalIn, fee } });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'summarizePsbt failed' } });
            }
            break;
          }
          case 'getTransaction': {
            try {
              const txid = params?.txid as string;
              if (!txid) { respond({ error: { code: -32602, message: 'Missing txid' } }); break; }
              const network = params?.network || (await storage.get<any>('settings'))?.network || 'mainnet';
              const result = await btcapi.getTransaction(txid, network);
              respond({ result });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getTransaction failed' } });
            }
            break;
          }
          case 'getTransactionHex': {
            try {
              const txid = params?.txid as string;
              if (!txid) { respond({ error: { code: -32602, message: 'Missing txid' } }); break; }
              const network = params?.network || (await storage.get<any>('settings'))?.network || 'mainnet';
              const result = await btcapi.getTransactionHex(txid, network);
              respond({ result });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getTransactionHex failed' } });
            }
            break;
          }
          case 'broadcastTransaction': {
            try {
              const txHex = params?.txHex as string;
              if (!txHex) { respond({ error: { code: -32602, message: 'Missing txHex' } }); break; }
              const network = params?.network || (await storage.get<any>('settings'))?.network || 'mainnet';
              const result = await btcapi.broadcastTransaction(txHex, network);
              respond({ result });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'broadcastTransaction failed' } });
            }
            break;
          }
          case 'getUtxos': {
            try {
              // HD-aware: return all UTXOs across all addresses
              const hdState = await loadHdState();
              if (hdState) {
                const allUtxos = Object.values(hdState.utxos).map(u => ({
                  txid: u.txid,
                  vout: u.vout,
                  value: u.value,
                  address: u.address,
                  status: u.status,
                  classification: u.classification,
                }));
                respond({ result: allUtxos });
              } else {
                // Fallback: single address query
                const addr = (params?.address as string) || await storage.get<string>('currentAddress');
                if (!addr) { respond({ result: [] }); break; }
                const providerSettings = await getProviderSettings();
                const utxos = await getAddressUtxosWithFallback(addr, providerSettings);
                respond({ result: utxos });
              }
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getUtxos failed' } });
            }
            break;
          }
          case 'getInscriptions': {
            try {
              // HD-aware: return all inscriptions across all addresses
              const hdState = await loadHdState();
              if (hdState) {
                const inscriptions = hdGetAllInscriptions(hdState);
                respond({ result: inscriptions });
              } else {
                // Fallback: single address scan via ordinals.com
                const addr = (params?.address as string) || await storage.get<string>('currentAddress');
                if (!addr) { respond({ result: [] }); break; }
                const providerSettings = await getProviderSettings();
                const netName = providerSettings.network;
                const utxos: Array<any> = await getAddressUtxosWithFallback(addr, providerSettings);

                if (netName === 'testnet') {
                  const empty = utxos.map(u => ({ txid: u.txid, vout: u.vout, inscriptions: [] }));
                  respond({ result: empty });
                  break;
                }
                const results: Array<{ txid: string; vout: number; inscriptions: any[] }> = [];
                const MAX_ORD_FETCH = 60;
                let ordFetched = 0;
                for (const u of utxos) {
                  if (Array.isArray((u as any)?.inscriptions) && (u as any).inscriptions.length) {
                    results.push({ txid: u.txid, vout: u.vout, inscriptions: (u as any).inscriptions });
                    continue;
                  }
                  if (ordFetched >= MAX_ORD_FETCH) {
                    results.push({ txid: u.txid, vout: u.vout, inscriptions: [] });
                    continue;
                  }
                  try {
                    const outpoint = `${u.txid}:${u.vout}`;
                    const o = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
                    if (!o.ok) { results.push({ txid: u.txid, vout: u.vout, inscriptions: [] }); continue; }
                    const data = await o.json().catch(() => ({}));
                    const ins = Array.isArray(data?.inscriptions) ? data.inscriptions : [];
                    results.push({ txid: u.txid, vout: u.vout, inscriptions: ins });
                    ordFetched++;
                  } catch {
                    results.push({ txid: u.txid, vout: u.vout, inscriptions: [] });
                  }
                }
                respond({ result: results });
              }
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getInscriptions failed' } });
            }
            break;
          }
          case 'getSpendableUtxos': {
            try {
              // HD-aware: return all spendable (cardinal) UTXOs across all addresses
              const hdState = await loadHdState();
              if (hdState) {
                const spendable = hdGetSpendableUtxos(hdState);
                const minValue: number = typeof params?.minValue === 'number' ? params.minValue : 0;
                const results = spendable
                  .filter(u => u.value >= minValue)
                  .map(u => ({
                    txid: u.txid,
                    vout: u.vout,
                    value: u.value,
                    address: u.address,
                    classification: u.classification,
                  }));
                respond({ result: results });
              } else {
                // Fallback: single address scan
                const addr = await storage.get<string>('currentAddress');
                if (!addr) { respond({ result: [] }); break; }
                const providerSettings = await getProviderSettings();
                const netName = providerSettings.network;
                const utxos: Array<any> = await getAddressUtxosWithFallback(addr, providerSettings);
                const minValue: number = typeof params?.minValue === 'number' ? params.minValue : 1000;
                const suspicious = SUSPICIOUS_UTXO_VALUES;
                let results: Array<{ txid: string; vout: number; value: number }> = [];
                if (netName === 'testnet') {
                  results = utxos.filter(u => (u.value || 0) >= minValue && !suspicious.has(u.value || 0));
                } else {
                  const MAX_ORD_FETCH = 80;
                  let ordFetched = 0;
                  for (const u of utxos) {
                    try {
                      if ((u.value || 0) < minValue) continue;
                      if (suspicious.has(u.value || 0)) continue;
                      const hasProviderInscriptions = Array.isArray((u as any)?.inscriptions) && (u as any).inscriptions.length > 0;
                      const hasProviderRunes = (u as any)?.runes && typeof (u as any).runes === 'object' && Object.keys((u as any).runes).length > 0;
                      if (hasProviderInscriptions || hasProviderRunes) continue;
                      if (ordFetched >= MAX_ORD_FETCH) { results.push(u); continue; }
                      const outpoint = `${u.txid}:${u.vout}`;
                      const o = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
                      if (!o.ok) { results.push(u); continue; }
                      const data = await o.json().catch(() => ({}));
                      const normRunes = (() => {
                        const r = (data as any)?.runes;
                        if (!r) return {} as Record<string, any>;
                        if (Array.isArray(r)) {
                          const out: Record<string, any> = {};
                          for (const it of r) {
                            const key = (it?.rune || it?.id || it?.name || '').toString();
                            let amt: any = it?.amount ?? it?.balance ?? it?.spaced ?? it?.value;
                            if (typeof amt === 'string') amt = amt.replace(/[^0-9]/g, '');
                            if (key) out[key] = amt ?? 0;
                          }
                          return out;
                        }
                        if (typeof r === 'object') {
                          if (r.balances && typeof r.balances === 'object') return r.balances as Record<string, any>;
                          return r as Record<string, any>;
                        }
                        return {} as Record<string, any>;
                      })();
                      const hasRunes = normRunes && Object.keys(normRunes).length > 0;
                      const hasAssets = (data?.inscriptions?.length) || hasRunes;
                      if (!hasAssets) results.push(u);
                      ordFetched++;
                    } catch {
                      if ((u.value || 0) >= minValue && !suspicious.has(u.value || 0)) results.push(u);
                    }
                  }
                }
                respond({ result: results });
              }
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getSpendableUtxos failed' } });
            }
            break;
          }
          case 'getRunes': {
            try {
              // HD-aware: return all runes across all addresses
              const hdState = await loadHdState();
              if (hdState) {
                const results: Array<{ txid: string; vout: number; address: string; runes: Record<string, any> }> = [];
                for (const [outpoint, assetRecord] of Object.entries(hdState.assets)) {
                  if (assetRecord.runes.length === 0) continue;
                  const utxo = hdState.utxos[outpoint];
                  if (!utxo) continue;
                  const runesObj: Record<string, any> = {};
                  for (const r of assetRecord.runes) {
                    runesObj[r.runeId] = { name: r.runeName, amount: r.amount, symbol: r.symbol };
                  }
                  results.push({ txid: utxo.txid, vout: utxo.vout, address: utxo.address, runes: runesObj });
                }
                respond({ result: results });
              } else {
                // Fallback: single address scan
                const addr = await storage.get<string>('currentAddress');
                if (!addr) { respond({ result: [] }); break; }
                const providerSettings = await getProviderSettings();
                const utxos: Array<any> = await getAddressUtxosWithFallback(addr, providerSettings);
                const results: Array<{ txid: string; vout: number; runes: Record<string, any> }> = [];
                if (providerSettings.network === 'testnet') {
                  for (const u of utxos) results.push({ txid: u.txid, vout: u.vout, runes: {} });
                } else {
                  for (const u of utxos) {
                    try {
                      if ((u as any)?.runes && typeof (u as any).runes === 'object' && Object.keys((u as any).runes).length > 0) {
                        results.push({ txid: u.txid, vout: u.vout, runes: (u as any).runes });
                        continue;
                      }
                      const outpoint = `${u.txid}:${u.vout}`;
                      const resp = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
                      if (!resp.ok) { results.push({ txid: u.txid, vout: u.vout, runes: {} }); continue; }
                      const data = await resp.json().catch(() => ({}));
                      const runes = (() => {
                        const r = (data as any)?.runes;
                        if (!r) return {} as Record<string, any>;
                        if (Array.isArray(r)) {
                          const out: Record<string, any> = {};
                          for (const it of r) {
                            const key = (it?.rune || it?.id || it?.name || '').toString();
                            let amt: any = it?.amount ?? it?.balance ?? it?.spaced ?? it?.value;
                            if (typeof amt === 'string') amt = amt.replace(/[^0-9]/g, '');
                            if (key) out[key] = amt ?? 0;
                          }
                          return out;
                        }
                        if (typeof r === 'object') {
                          if (r.balances && typeof r.balances === 'object') return r.balances as Record<string, any>;
                          return r as Record<string, any>;
                        }
                        return {} as Record<string, any>;
                      })();
                      results.push({ txid: u.txid, vout: u.vout, runes });
                    } catch {
                      results.push({ txid: u.txid, vout: u.vout, runes: {} });
                    }
                  }
                }
                respond({ result: results });
              }
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getRunes failed' } });
            }
            break;
          }
          case 'getBitmaps': {
            try {
              // HD-aware: return all bitmaps/parcels across all addresses
              const hdState = await loadHdState();
              if (hdState) {
                const results: Array<{ txid: string; vout: number; address: string; inscriptionId: string; kind: 'bitmap'|'parcel'; bitmapNumber: number; parcelNumber?: number; imageUrl: string }> = [];
                for (const [outpoint, assetRecord] of Object.entries(hdState.assets)) {
                  if (!assetRecord.inscriptions || assetRecord.inscriptions.length === 0) continue;
                  const utxo = hdState.utxos[outpoint];
                  if (!utxo) continue;
                  for (const ins of assetRecord.inscriptions) {
                    // Check if inscription has bitmap/parcel info
                    const rec = await getInscriptionFromDb(ins.inscriptionId).catch(() => undefined);
                    const info: any = rec?.bitmapInfo;
                    if (info?.kind === 'bitmap') {
                      results.push({ txid: utxo.txid, vout: utxo.vout, address: utxo.address, inscriptionId: ins.inscriptionId, kind: 'bitmap', bitmapNumber: info.bitmapNumber, imageUrl: '' });
                    } else if (info?.kind === 'parcel') {
                      results.push({ txid: utxo.txid, vout: utxo.vout, address: utxo.address, inscriptionId: ins.inscriptionId, kind: 'parcel', bitmapNumber: info.bitmapNumber, parcelNumber: info.parcelNumber, imageUrl: '' });
                    } else {
                      // Try fetching content to detect bitmap
                      try {
                        const content = await fetchInscriptionContent(ins.inscriptionId);
                        if (content?.kind === 'text' && content.text) {
                          const parsed = parseBitmapOrParcelContent(content.text);
                          if (parsed.kind === 'bitmap') {
                            results.push({ txid: utxo.txid, vout: utxo.vout, address: utxo.address, inscriptionId: ins.inscriptionId, kind: 'bitmap', bitmapNumber: parsed.bitmapNumber, imageUrl: '' });
                          } else if (parsed.kind === 'parcel') {
                            results.push({ txid: utxo.txid, vout: utxo.vout, address: utxo.address, inscriptionId: ins.inscriptionId, kind: 'parcel', bitmapNumber: parsed.bitmapNumber, parcelNumber: parsed.parcelNumber, imageUrl: '' });
                          }
                        }
                      } catch { /* skip */ }
                    }
                  }
                }
                respond({ result: results });
              } else {
                // Fallback: single address scan
                const addr = await storage.get<string>('currentAddress');
                if (!addr) { respond({ result: [] }); break; }
                const providerSettings = await getProviderSettings();
                if (providerSettings.network === 'testnet') { respond({ result: [] }); break; }
                const utxos: Array<{ txid: string; vout: number }> = await getAddressUtxosWithFallback(addr, providerSettings) as any;
                const results: Array<{ txid: string; vout: number; inscriptionId: string; kind: 'bitmap'|'parcel'; bitmapNumber: number; parcelNumber?: number; imageUrl: string }> = [];
                for (const u of utxos) {
                  try {
                    const ids = await resolveOutpointInscriptionIds(u.txid, u.vout);
                    for (const insId of ids.slice(0, 3)) {
                      const content = await fetchInscriptionContent(insId);
                      if (content?.kind === 'text' && content.text) {
                        const parsed = parseBitmapOrParcelContent(content.text);
                        if (parsed.kind === 'bitmap') {
                          results.push({ txid: u.txid, vout: u.vout, inscriptionId: insId, kind: 'bitmap', bitmapNumber: parsed.bitmapNumber, imageUrl: '' });
                          break;
                        }
                        if (parsed.kind === 'parcel') {
                          results.push({ txid: u.txid, vout: u.vout, inscriptionId: insId, kind: 'parcel', bitmapNumber: parsed.bitmapNumber, parcelNumber: parsed.parcelNumber, imageUrl: '' });
                          break;
                        }
                      } else {
                        const rec = await getInscriptionFromDb(insId).catch(() => undefined);
                        const info: any = rec?.bitmapInfo;
                        if (info?.kind === 'bitmap') {
                          results.push({ txid: u.txid, vout: u.vout, inscriptionId: insId, kind: 'bitmap', bitmapNumber: info.bitmapNumber, imageUrl: '' });
                          break;
                        }
                        if (info?.kind === 'parcel') {
                          results.push({ txid: u.txid, vout: u.vout, inscriptionId: insId, kind: 'parcel', bitmapNumber: info.bitmapNumber, parcelNumber: info.parcelNumber, imageUrl: '' });
                          break;
                        }
                      }
                    }
                  } catch { /* ignore per-UTXO errors */ }
                }
                respond({ result: results });
              }
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getBitmaps failed' } });
            }
            break;
          }
          case 'switchNetwork': {
            const origin = getOriginFromSender(sender);
            const rid = createRequest(origin, 'switchNetwork', { network: params?.network });
            openApprovalWindow(rid);
            try {
              await awaitDecision(rid);
              const n = params?.network === 'testnet' ? 'testnet' : 'mainnet';
              const settings = (await storage.get<any>('settings')) || {};
              settings.network = n;
              await storage.set('settings', settings);
              respond({ result: true });
            } catch (e: any) {
              respond({ error: { code: 4001, message: e?.message || 'User rejected' } });
            }
            break;
          }
          case 'disconnect': {
            // Revoke this origin's approval and notify the requesting tab with accountsChanged []
            const origin = getOriginFromSender(sender);
            const approved = (await storage.get<Record<string, boolean>>('approvedOrigins')) || {};
            if (approved[origin]) {
              delete approved[origin];
              await storage.set('approvedOrigins', approved);
            }
            // Emit a one-off accountsChanged event to this tab for immediate UX feedback (only for tab contexts)
            try { if (!useDirectResponse && tabId != null) chrome.tabs.sendMessage(tabId, { channel: 'bitmapwallet', type: 'BITMAP_WALLET_EVENT', event: 'accountsChanged', data: [] }); } catch {}
            respond({ result: true });
            break;
          }
          case 'switchAccount': {
            try {
              const p: any = params || {};
              const wantId: string | undefined = typeof p.profileId === 'string' ? p.profileId : undefined;
              const wantIndex: number | undefined = typeof p.accountIndex === 'number' ? p.accountIndex : undefined;
              // Obtain known profiles and derived address map
              const profiles: Array<{ id: string; name?: string; accountIndex: number }> = (await storage.get('walletProfiles')) || [];
              const addrMap: Record<string, string> = (await storage.get('profileAddresses')) || {};

              // Select profile by id or by accountIndex; fall back to first profile
              let sel: { id: string; accountIndex: number } | null = null;
              if (wantId) sel = profiles.find(pf => pf.id === wantId) || null;
              if (!sel && typeof wantIndex === 'number') sel = profiles.find(pf => pf.accountIndex === wantIndex) || null;
              if (!sel && profiles.length) sel = profiles[0];
              if (!sel) throw new Error('No profiles available to switch');

              const nextAddr = addrMap[sel.id];
              if (!nextAddr) throw new Error('Selected profile address not available; unlock wallet first');

              // Persist selection; storage change will broadcast accountsChanged automatically
              await storage.set('currentProfileId', sel.id);
              await storage.set('currentAddress', nextAddr);

              respond({ result: true });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'switchAccount failed' } });
            }
            break;
          }
          default: {
            respond({ error: { code: -32601, message: `Method not found: ${method}` } });
            break;
          }
        }
      } catch (e: any) {
        respond({ error: { code: -32000, message: e?.message || 'Internal error' } });
      }
    })();
    // We may respond asynchronously via sendResponse (popup) or tabs.sendMessage (content script)
    return true;
  }

  // Approval resolution from popup UI
  if (msg.type === 'BITMAP_WALLET_APPROVAL_RESOLVE') {
    const rid = msg.id as number;
    if (!rid) return;
    if (msg.approved) {
      approveRequest(rid, msg.result);
    } else {
      rejectRequest(rid, msg.error || { code: 4001, message: 'User rejected' });
    }
  }
});

export {};
