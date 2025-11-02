/// <reference types="chrome" />
// Content script: injects the inpage provider and bridges messages between the page and the extension.
console.log('BitmapWallet content: starting inject');

(function inject() {
  try {
    const url = chrome.runtime.getURL('dist/inpage.js');
    const script = document.createElement('script');
    script.src = url;
    script.async = false;
    (document.head || document.documentElement).appendChild(script);
    script.onload = () => script.remove();
    console.log('BitmapWallet content: injected inpage provider', url);
  } catch (e) {
    // no-op
  }
})();

// Bridge page <-> background via window.postMessage and chrome.runtime messaging.
const PAGE_REQ = 'BITMAP_WALLET_REQUEST';
const PAGE_RES = 'BITMAP_WALLET_RESPONSE';
const PAGE_EVT = 'BITMAP_WALLET_EVENT';

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.target !== 'bitmapwallet' || data.type !== PAGE_REQ) return;

  const { id, method, params } = data;
  try {
    chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: PAGE_REQ, id, method, params }, (response) => {
      // If the background chooses to respond via tabs.sendMessage (async, decoupled),
      // this callback may be undefined. Only forward when we actually have a payload.
      if (response && (Object.prototype.hasOwnProperty.call(response, 'result') || Object.prototype.hasOwnProperty.call(response, 'error'))) {
        const message = { target: 'bitmapwallet', type: PAGE_RES, id, result: response.result, error: response.error };
        window.postMessage(message, '*');
      }
    });
  } catch (e: any) {
    // Extension context may be invalidated (e.g., extension reloaded). Surface a clear error to the page.
    window.postMessage({ target: 'bitmapwallet', type: PAGE_RES, id, error: { message: 'ExtensionUnavailable: context invalidated' } }, '*');
  }
});

// Receive push events/responses from background and forward to page
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.channel !== 'bitmapwallet') return;
  if (msg.type === PAGE_EVT) {
    window.postMessage({ target: 'bitmapwallet', type: PAGE_EVT, event: msg.event, data: msg.data }, '*');
  } else if (msg.type === PAGE_RES) {
    window.postMessage({ target: 'bitmapwallet', type: PAGE_RES, id: msg.id, result: msg.result, error: msg.error }, '*');
  }
});

export {};
