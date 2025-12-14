/// <reference types="chrome" />
// Background script for BitmapWallet extension
import { storage } from './utils/storage';
import * as bitcoin from 'bitcoinjs-lib';
import { pushPsbt as pushPsbtUtil, buildSelfSendPsbt, buildSendPsbt } from './utils/psbt';
// Bitmap helpers
import { resolveOutpointInscriptionIds, fetchInscriptionContent, parseBitmapOrParcelContent } from './utils/inscriptions';
import { getInscriptionFromDb } from './utils/assetDb';
// Alkanes heuristic from tx hex
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { analyzeTransaction } from './utils/utxoFilter';
import { createRequest, awaitDecision, openApprovalWindow, getOriginFromSender, approveRequest, rejectRequest, getRequest } from './background/requestManager';

console.log('BitmapWallet background: starting service worker');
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
    const settings = (await storage.get<any>('settings')) || {};
    const net = settings.network === 'testnet' ? 'testnet' : 'mainnet';
    const base = net === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
    const res = await fetch(`${base}/api/address/${addr}/utxo`);
    if (!res.ok) throw new Error(`Failed to fetch UTXOs (${res.status})`);
    const utxos: Array<any> = await res.json();
    // Enrich with inscriptions info on mainnet only
    const enriched: Array<any> = [];
    for (const u of utxos) {
      if (net === 'mainnet') {
        try {
          const outpoint = `${u.txid}:${u.vout}`;
          const o = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
          if (o.ok) {
            const data = await o.json().catch(() => ({}));
            const inscriptions = Array.isArray(data?.inscriptions) ? data.inscriptions : [];
            enriched.push({ ...u, inscriptions });
            continue;
          }
        } catch {}
      }
      enriched.push({ ...u, inscriptions: [] });
    }
    await storage.set('walletSnapshot', { address: addr, network: net, updatedAt: Date.now(), utxos: enriched, reason });
    if (typeof lastBlockHeight === 'number') {
      await storage.set('lastBlockHeight', lastBlockHeight);
    }
  } catch {
    // ignore background refresh failures
  }
}

function connectBlocksWebSocket() {
  // Close existing
  try { blocksWs?.close(); } catch {}
  blocksWs = null;
  
  try {
    const ws = new WebSocket('wss://mempool.space/api/v1/ws');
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
    
    ws.onerror = (error) => {
      console.warn('[WebSocket] Connection error:', error);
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
      for (const ev of events) {
        try {
          chrome.tabs.sendMessage(t.id!, { channel: 'bitmapwallet', type: 'BITMAP_WALLET_EVENT', event: ev.event, data: ev.data });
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
        const result = await btcapi.handleBtcapiMessage(action, data, tabId);
        sendResponse({ success: true, data: result });
      } catch (error: any) {
        console.error('[btcapi] Error:', error);
        sendResponse({ success: false, error: error.message, stack: error.stack });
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

        // Build a friendly decoded object (avoid Buffer objects)
        const decoded = {
          tx: {
            version: tx?.version,
            locktime: tx?.locktime,
            inputs: inputs.map(({ txid, vout, value, scriptHex }) => ({ prevout: `${txid}:${vout}`, value, scriptHex })),
            outputs: outputs.map(o => ({ value: o.value, scriptHex: o.scriptHex, address: o.address })),
          },
        };
        sendResponse({ result: { outputs, totalOut, totalIn, fee, inputs, decoded } });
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
        chrome.tabs.sendMessage(tabId!, { channel: 'bitmapwallet', type: 'BITMAP_WALLET_RESPONSE', id: reqId, ...payload });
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
              const base = settings.network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
              const res = await fetch(`${base}/api/v1/fees/recommended`);
              if (!res.ok) throw new Error(`Failed to fetch fees (${res.status})`);
              const fees = await res.json();
              // Normalize keys to expected output
              const result = {
                fastestFee: Number(fees.fastestFee) || 0,
                halfHourFee: Number(fees.halfHourFee) || 0,
                hourFee: Number(fees.hourFee) || 0,
                economyFee: Number(fees.economyFee) || 0,
                minimumFee: Number(fees.minimumFee) || 0,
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
              } catch (e) {
                respond({ error: { code: 4001, message: 'User rejected the request.' } });
                return;
              }
            }
            const addr = await storage.get<string>('currentAddress');
            respond({ result: addr ? [addr] : [] });
            break;
          }
          case 'getAddress': {
            const addr = await storage.get<string>('currentAddress');
            respond({ result: addr || '' });
            break;
          }
          case 'getPublicKey': {
            const x = await storage.get<string>('currentXOnly');
            respond({ result: x || '' });
            break;
          }
          case 'getAccounts': {
            const map = (await storage.get<Record<string, string>>('profileAddresses')) || {};
            const list = Object.values(map);
            const curr = await storage.get<string>('currentAddress');
            const result = list.length ? list : (curr ? [curr] : []);
            respond({ result });
            break;
          }
          case 'getBalance': {
            try {
              const addr = await storage.get<string>('currentAddress');
              if (!addr) { respond({ result: 0 }); break; }
              const settings = (await storage.get<any>('settings')) || {};
              const base = settings.network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
              const res = await fetch(`${base}/api/address/${addr}/utxo`);
              if (!res.ok) throw new Error(`Failed to fetch UTXOs (${res.status})`);
              const utxos: Array<{ value: number; status?: { confirmed?: boolean } }> = await res.json();
              const confirmed = utxos.filter(u => u?.status?.confirmed);
              const sum = confirmed.reduce((n, u) => n + (u.value || 0), 0);
              respond({ result: sum });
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
            } catch (e) {
              respond({ error: { code: 4001, message: 'User rejected the request.' } });
            }
            break;
          }
          case 'signMessage': {
            const origin = getOriginFromSender(sender);
            const rid = createRequest(origin, 'signMessage', { message: params?.message });
            openApprovalWindow(rid);
            try {
              const sig = await awaitDecision<string>(rid);
              respond({ result: sig });
            } catch (e: any) {
              respond({ error: { code: 4001, message: e?.message || 'User rejected' } });
            }
            break;
          }
          case 'signPsbt': {
            const origin = getOriginFromSender(sender);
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
            try {
              const hex = params?.hex;
              if (typeof hex !== 'string') throw new Error('Missing hex');
              const settings = (await storage.get<any>('settings')) || {};
              const base = settings.network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
              const res = await fetch(`${base}/api/tx`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: hex });
              if (!res.ok) throw new Error(`Broadcast failed: ${res.status}`);
              const txid = await res.text();
              respond({ result: { txid } });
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
          case 'getUtxos': {
            try {
              const addr = await storage.get<string>('currentAddress');
              if (!addr) { respond({ result: [] }); break; }
              const settings = (await storage.get<any>('settings')) || {};
              const base = settings.network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
              const res = await fetch(`${base}/api/address/${addr}/utxo`);
              if (!res.ok) throw new Error(`Failed to fetch UTXOs (${res.status})`);
              const utxos = await res.json();
              respond({ result: utxos });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getUtxos failed' } });
            }
            break;
          }
          case 'getInscriptions': {
            try {
              const addr = await storage.get<string>('currentAddress');
              if (!addr) { respond({ result: [] }); break; }
              const settings = (await storage.get<any>('settings')) || {};
              const base = settings.network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
              const res = await fetch(`${base}/api/address/${addr}/utxo`);
              if (!res.ok) throw new Error(`Failed to fetch UTXOs (${res.status})`);
              const utxos: Array<{ txid: string; vout: number; value: number }> = await res.json();
              const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
              if (netName === 'testnet') {
                // ordinals.com doesn't serve testnet; return empty inscriptions array per UTXO
                const empty = utxos.map(u => ({ txid: u.txid, vout: u.vout, inscriptions: [] }));
                respond({ result: empty });
                break;
              }
              // Mainnet: query ordinals.com for each outpoint
              const results: Array<{ txid: string; vout: number; inscriptions: any[] }> = [];
              for (const u of utxos) {
                try {
                  const outpoint = `${u.txid}:${u.vout}`;
                  const o = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
                  if (!o.ok) { results.push({ txid: u.txid, vout: u.vout, inscriptions: [] }); continue; }
                  const data = await o.json().catch(() => ({}));
                  const ins = Array.isArray(data?.inscriptions) ? data.inscriptions : [];
                  results.push({ txid: u.txid, vout: u.vout, inscriptions: ins });
                } catch {
                  results.push({ txid: u.txid, vout: u.vout, inscriptions: [] });
                }
              }
              respond({ result: results });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getInscriptions failed' } });
            }
            break;
          }
          case 'getSpendableUtxos': {
            try {
              const addr = await storage.get<string>('currentAddress');
              if (!addr) { respond({ result: [] }); break; }
              const settings = (await storage.get<any>('settings')) || {};
              const base = settings.network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
              const res = await fetch(`${base}/api/address/${addr}/utxo`);
              if (!res.ok) throw new Error(`Failed to fetch UTXOs (${res.status})`);
              const utxos: Array<{ txid: string; vout: number; value: number }> = await res.json();
              const minValue: number = typeof params?.minValue === 'number' ? params.minValue : 1000;
              const suspicious = new Set([330, 546, 1000, 10000]);
              const netName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
              let results: Array<{ txid: string; vout: number; value: number }> = [];
              if (netName === 'testnet') {
                // Conservative: filter by value and exclude suspicious values on testnet
                results = utxos.filter(u => (u.value || 0) >= minValue && !suspicious.has(u.value || 0));
              } else {
                // Mainnet: exclude any UTXO that has inscriptions/runes reported by ordinals.com
                results = [];
                for (const u of utxos) {
                  try {
                    if ((u.value || 0) < minValue) continue;
                    if (suspicious.has(u.value || 0)) continue;
                    const outpoint = `${u.txid}:${u.vout}`;
                    const o = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
                    if (!o.ok) { results.push(u); continue; }
                    const data = await o.json().catch(() => ({}));
                    // Exclude if inscriptions, non-empty runes, or rare sats (sat_ranges with rarity != common)
                    let hasRare = false;
                    try {
                // We no longer compute local rarity here; Magic Eden API is the source of truth.
                // Keep compatibility by leaving hasRare false and rarities undefined in this code path.
                    } catch {}
                    // Normalize potential runes structures from ordinals.com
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
                    const hasAssets = (data?.inscriptions?.length) || hasRunes || hasRare;
                    if (!hasAssets) results.push(u);
                  } catch {
                    // If ordinals check fails, err on the side of excluding only if value is suspicious
                    if ((u.value || 0) >= minValue && !suspicious.has(u.value || 0)) results.push(u);
                  }
                }
              }
              respond({ result: results });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getSpendableUtxos failed' } });
            }
            break;
          }
          case 'getRunes': {
            try {
              const addr = await storage.get<string>('currentAddress');
              if (!addr) { respond({ result: [] }); break; }
              const settings = (await storage.get<any>('settings')) || {};
              const base = settings.network === 'testnet' ? 'https://mempool.space/testnet' : 'https://mempool.space';
              const utxosRes = await fetch(`${base}/api/address/${addr}/utxo`);
              if (!utxosRes.ok) throw new Error(`Failed to fetch UTXOs (${utxosRes.status})`);
              const utxos: Array<{ txid: string; vout: number; value?: number }> = await utxosRes.json();
              const results: Array<{ txid: string; vout: number; runes: Record<string, any> }> = [];
              if (settings.network === 'testnet') {
                // No ordinals testnet; return empty runes objects
                for (const u of utxos) results.push({ txid: u.txid, vout: u.vout, runes: {} });
              } else {
                for (const u of utxos) {
                  try {
                    const outpoint = `${u.txid}:${u.vout}`;
                    const resp = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
                    if (!resp.ok) { results.push({ txid: u.txid, vout: u.vout, runes: {} }); continue; }
                    const data = await resp.json().catch(() => ({}));
                    // Normalize various possible runes response shapes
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
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getRunes failed' } });
            }
            break;
          }
          case 'getRareSats': {
            try {
              const addr = await storage.get<string>('currentAddress');
              if (!addr) { respond({ result: [] }); break; }
              const settings = (await storage.get<any>('settings')) || {};
              if (settings.network === 'testnet') {
                // Magic Eden is mainnet-only; no rare sats on testnet
                respond({ result: [] });
                break;
              }

              const all: Array<{ txid: string; vout: number; hasRareSats: boolean; rareCategories?: string[] }> = [];
              let offset: string | undefined = undefined;

              while (true) {
                const url = new URL('https://api-mainnet.magiceden.dev/v2/ord/btc/raresats/wallet/utxos');
                url.searchParams.set('walletAddress', addr);
                url.searchParams.set('listed', 'false');
                url.searchParams.set('limit', '100');
                if (offset) url.searchParams.set('offset', offset);

                const res = await fetch(url.toString(), { headers: { accept: 'application/json' } });
                if (!res.ok) throw new Error(`Magic Eden raresats error: ${res.status}`);
                const data: any = await res.json();
                const utxos: any[] = data.utxos || data.data || [];
                for (const u of utxos) {
                  // Normalize to the wallet's UTXO key shape
                  all.push({
                    txid: u.txid || u.txId,
                    vout: typeof u.vout === 'number' ? u.vout : (u.outputIndex ?? 0),
                    hasRareSats: true,
                    rareCategories: Array.isArray(u.types) ? u.types : (Array.isArray(u.categories) ? u.categories : [])
                  });
                }

                offset = (data.nextOffset as string) || undefined;
                if (!offset) break;
              }

              respond({ result: all });
            } catch (e: any) {
              respond({ error: { code: -32000, message: e?.message || 'getRareSats failed' } });
            }
            break;
          }
          case 'getBitmaps': {
            try {
              const addr = await storage.get<string>('currentAddress');
              if (!addr) { respond({ result: [] }); break; }
              const settings = (await storage.get<any>('settings')) || {};
              if (settings.network === 'testnet') { respond({ result: [] }); break; }
              const base = 'https://mempool.space';
              const utxosRes = await fetch(`${base}/api/address/${addr}/utxo`);
              if (!utxosRes.ok) throw new Error(`Failed to fetch UTXOs (${utxosRes.status})`);
              const utxos: Array<{ txid: string; vout: number }> = await utxosRes.json();
              const results: Array<{ txid: string; vout: number; inscriptionId: string; kind: 'bitmap'|'parcel'; bitmapNumber: number; parcelNumber?: number; imageUrl: string }> = [];
              for (const u of utxos) {
                try {
                  const ids = await resolveOutpointInscriptionIds(u.txid, u.vout);
                  for (const insId of ids.slice(0, 3)) { // limit per UTXO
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
                      // Try using persisted bitmapInfo if content was served as an image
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
