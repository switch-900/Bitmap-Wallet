/// <reference types="chrome" />
// Content script: injects the inpage provider and bridges messages between the page and the extension.

(function inject() {
  try {
    // Inject main wallet provider
    const walletUrl = chrome.runtime.getURL('dist/inpage.js');
    const walletScript = document.createElement('script');
    walletScript.src = walletUrl;
    walletScript.async = false;
    (document.head || document.documentElement).appendChild(walletScript);
    walletScript.onload = () => walletScript.remove();
    
    // Inject btcapi bridge
    const btcapiUrl = chrome.runtime.getURL('dist/btcapi.js');
    const btcapiScript = document.createElement('script');
    btcapiScript.src = btcapiUrl;
    btcapiScript.async = false;
    (document.head || document.documentElement).appendChild(btcapiScript);
    btcapiScript.onload = () => btcapiScript.remove();
  } catch (e) {
    console.error('❌ BitmapWallet content: injection failed', e);
  }
})();

// Bridge page <-> background via window.postMessage and chrome.runtime messaging.
const PAGE_REQ = 'BITMAP_WALLET_REQUEST';
const PAGE_RES = 'BITMAP_WALLET_RESPONSE';
const PAGE_EVT = 'BITMAP_WALLET_EVENT';

// ── Method allowlist (P1 security hardening) ──
// Only forward known wallet RPC methods to the background.
// Unknown methods are rejected at the content script boundary.
const ALLOWED_METHODS = new Set([
  'ping', 'connect', 'disconnect', 'requestAccounts', 'getAccounts',
  'getAddress', 'getPublicKey', 'getBalance', 'getNetwork',
  'getPaymentAddress', 'getOrdinalsAddress', 'getNewAddress',
  'signMessage', 'proveAsset', 'signPsbt', 'signAndPushPsbt', 'signPsbts',
  'pushPsbt', 'pushTx', 'getFeeRate', 'getInscriptions',
  'getBitmaps', 'getRunes', 'getUtxos', 'getSpendableUtxos',
  'switchNetwork', 'switchAccount', 'summarizePsbt',
  'buildSelfSend', 'buildSend', 'sendBitcoin', 'sendInscription',
]);

// ── Rate limiting (P1 security hardening) ──
// Limit messages per origin to prevent request flooding.
const MSG_RATE_LIMIT = 60; // max messages per window
const MSG_RATE_WINDOW_MS = 10_000; // 10-second window
const _msgTimestamps: number[] = [];
function isRateLimited(): boolean {
  const now = Date.now();
  // Prune old timestamps
  while (_msgTimestamps.length > 0 && now - _msgTimestamps[0] > MSG_RATE_WINDOW_MS) {
    _msgTimestamps.shift();
  }
  if (_msgTimestamps.length >= MSG_RATE_LIMIT) return true;
  _msgTimestamps.push(now);
  return false;
}

// ── Max payload size (P1 security hardening) ──
const MAX_PAYLOAD_BYTES = 512_000; // 512 KB

// Target origin for postMessage — use page origin instead of '*' to prevent
// cross-origin iframes from intercepting wallet responses.
const PAGE_ORIGIN = window.location.origin;

// Validate extension context is still active
function isExtensionContextValid(): boolean {
  try {
    return !!(chrome && chrome.runtime && chrome.runtime.id);
  } catch {
    return false;
  }
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  const data = event.data;
  
  // Handle bitmapwallet messages
  if (data && data.target === 'bitmapwallet' && data.type === PAGE_REQ) {
    const { id, method, params } = data;

    // Method allowlist check
    if (typeof method !== 'string' || !ALLOWED_METHODS.has(method)) {
      window.postMessage({ target: 'bitmapwallet', type: PAGE_RES, id, error: { code: -32601, message: `Method not allowed: ${method}` } }, PAGE_ORIGIN);
      return;
    }

    // Rate limiting check
    if (isRateLimited()) {
      window.postMessage({ target: 'bitmapwallet', type: PAGE_RES, id, error: { code: -32000, message: 'Rate limited. Too many requests.' } }, PAGE_ORIGIN);
      return;
    }

    // Payload size check
    try {
      if (JSON.stringify(params || null).length > MAX_PAYLOAD_BYTES) {
        window.postMessage({ target: 'bitmapwallet', type: PAGE_RES, id, error: { code: -32000, message: 'Payload too large.' } }, PAGE_ORIGIN);
        return;
      }
    } catch {}
    
    // Check if extension context is valid before attempting communication
    if (!isExtensionContextValid()) {
      console.error('❌ BitmapWallet: Extension context invalidated. Please reload the page.');
      window.postMessage({ 
        target: 'bitmapwallet', 
        type: PAGE_RES, 
        id, 
        error: { message: 'Extension context invalidated. Please reload the page.' } 
      }, PAGE_ORIGIN);
      return;
    }
    
    try {
      chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: PAGE_REQ, id, method, params }, (response) => {
        // Check for runtime errors
        if (chrome.runtime.lastError) {
          window.postMessage({ 
            target: 'bitmapwallet', 
            type: PAGE_RES, 
            id, 
            error: { message: chrome.runtime.lastError.message || 'Extension communication failed' } 
          }, PAGE_ORIGIN);
          return;
        }
        
        // If the background chooses to respond via tabs.sendMessage (async, decoupled),
        // this callback may be undefined. Only forward when we actually have a payload.
        if (response && (Object.prototype.hasOwnProperty.call(response, 'result') || Object.prototype.hasOwnProperty.call(response, 'error'))) {
          const message = { target: 'bitmapwallet', type: PAGE_RES, id, result: response.result, error: response.error };
          window.postMessage(message, PAGE_ORIGIN);
        }
      });
    } catch (e: any) {
      // Extension context may be invalidated (e.g., extension reloaded). Surface a clear error to the page.
      window.postMessage({ 
        target: 'bitmapwallet', 
        type: PAGE_RES, 
        id, 
        error: { message: `Extension error: ${e.message || 'context invalidated'}` } 
      }, PAGE_ORIGIN);
    }
  }
  
  // Handle btcapi messages
  if (data && data.source === 'btcapi-page') {
    const { requestId, action, data: payload } = data;
    
    // Check if extension context is valid
    if (!isExtensionContextValid()) {
      window.postMessage({
        source: 'btcapi-content',
        requestId,
        success: false,
        error: 'Extension context invalidated. Please reload the page.'
      }, PAGE_ORIGIN);
      return;
    }
    
    try {
      chrome.runtime.sendMessage({ channel: 'btcapi', action, data: payload }, (response) => {
        // Check for runtime errors
        if (chrome.runtime.lastError) {
          window.postMessage({
            source: 'btcapi-content',
            requestId,
            success: false,
            error: chrome.runtime.lastError.message || 'Extension communication failed'
          }, PAGE_ORIGIN);
          return;
        }
        
        if (response) {
          window.postMessage({
            source: 'btcapi-content',
            requestId,
            success: response.success,
            data: response.data,
            error: response.error
          }, PAGE_ORIGIN);
        }
      });
    } catch (e: any) {
      window.postMessage({
        source: 'btcapi-content',
        requestId,
        success: false,
        error: `Extension error: ${e.message || 'context invalidated'}`
      }, PAGE_ORIGIN);
    }
  }
});

// Receive push events/responses from background and forward to page
chrome.runtime.onMessage.addListener((msg) => {
  // Handle bitmapwallet messages
  if (msg && msg.channel === 'bitmapwallet') {
    if (msg.type === PAGE_EVT) {
      window.postMessage({ target: 'bitmapwallet', type: PAGE_EVT, event: msg.event, data: msg.data }, PAGE_ORIGIN);
    } else if (msg.type === PAGE_RES) {
      window.postMessage({ target: 'bitmapwallet', type: PAGE_RES, id: msg.id, result: msg.result, error: msg.error }, PAGE_ORIGIN);
    }
  }
  
  // Handle btcapi block updates
  if (msg && msg.channel === 'btcapi' && msg.type === 'BLOCK_UPDATE') {
    window.postMessage({
      source: 'btcapi-content',
      type: 'BLOCK_UPDATE',
      network: msg.network,
      data: msg.data
    }, PAGE_ORIGIN);
  }
});

export {};
