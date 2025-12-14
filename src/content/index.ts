/// <reference types="chrome" />
// Content script: injects the inpage provider and bridges messages between the page and the extension.
console.log('🔌 BitmapWallet content: starting inject');

// Track extension lifecycle
let extensionActive = true;

// Monitor for extension reload/disable
chrome.runtime.onMessage.addListener(() => {
  // If we can still receive messages, extension is active
  extensionActive = true;
});

(function inject() {
  try {
    // Inject main wallet provider
    const walletUrl = chrome.runtime.getURL('dist/inpage.js');
    const walletScript = document.createElement('script');
    walletScript.src = walletUrl;
    walletScript.async = false;
    (document.head || document.documentElement).appendChild(walletScript);
    walletScript.onload = () => walletScript.remove();
    console.log('🔌 BitmapWallet content: injected inpage provider', walletUrl);
    
    // Inject btcapi bridge
    const btcapiUrl = chrome.runtime.getURL('dist/btcapi.js');
    const btcapiScript = document.createElement('script');
    btcapiScript.src = btcapiUrl;
    btcapiScript.async = false;
    (document.head || document.documentElement).appendChild(btcapiScript);
    btcapiScript.onload = () => btcapiScript.remove();
    console.log('🔌 BitmapWallet content: injected btcapi bridge', btcapiUrl);
  } catch (e) {
    console.error('❌ BitmapWallet content: injection failed', e);
  }
})();

// Bridge page <-> background via window.postMessage and chrome.runtime messaging.
const PAGE_REQ = 'BITMAP_WALLET_REQUEST';
const PAGE_RES = 'BITMAP_WALLET_RESPONSE';
const PAGE_EVT = 'BITMAP_WALLET_EVENT';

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
    
    // Check if extension context is valid before attempting communication
    if (!isExtensionContextValid()) {
      console.error('❌ BitmapWallet: Extension context invalidated. Please reload the page.');
      extensionActive = false;
      window.postMessage({ 
        target: 'bitmapwallet', 
        type: PAGE_RES, 
        id, 
        error: { message: 'Extension context invalidated. Please reload the page.' } 
      }, '*');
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
          }, '*');
          return;
        }
        
        // If the background chooses to respond via tabs.sendMessage (async, decoupled),
        // this callback may be undefined. Only forward when we actually have a payload.
        if (response && (Object.prototype.hasOwnProperty.call(response, 'result') || Object.prototype.hasOwnProperty.call(response, 'error'))) {
          const message = { target: 'bitmapwallet', type: PAGE_RES, id, result: response.result, error: response.error };
          window.postMessage(message, '*');
        }
      });
    } catch (e: any) {
      // Extension context may be invalidated (e.g., extension reloaded). Surface a clear error to the page.
      window.postMessage({ 
        target: 'bitmapwallet', 
        type: PAGE_RES, 
        id, 
        error: { message: `Extension error: ${e.message || 'context invalidated'}` } 
      }, '*');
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
      }, '*');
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
          }, '*');
          return;
        }
        
        if (response) {
          window.postMessage({
            source: 'btcapi-content',
            requestId,
            success: response.success,
            data: response.data,
            error: response.error
          }, '*');
        }
      });
    } catch (e: any) {
      window.postMessage({
        source: 'btcapi-content',
        requestId,
        success: false,
        error: `Extension error: ${e.message || 'context invalidated'}`
      }, '*');
    }
  }
});

// Receive push events/responses from background and forward to page
chrome.runtime.onMessage.addListener((msg) => {
  // Handle bitmapwallet messages
  if (msg && msg.channel === 'bitmapwallet') {
    if (msg.type === PAGE_EVT) {
      window.postMessage({ target: 'bitmapwallet', type: PAGE_EVT, event: msg.event, data: msg.data }, '*');
    } else if (msg.type === PAGE_RES) {
      window.postMessage({ target: 'bitmapwallet', type: PAGE_RES, id: msg.id, result: msg.result, error: msg.error }, '*');
    }
  }
  
  // Handle btcapi block updates
  if (msg && msg.channel === 'btcapi' && msg.type === 'BLOCK_UPDATE') {
    window.postMessage({
      source: 'btcapi-content',
      type: 'BLOCK_UPDATE',
      network: msg.network,
      data: msg.data
    }, '*');
  }
});

export {};
