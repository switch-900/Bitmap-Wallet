// ============================================================================
// NEXUS BITCOIN PROXY — BRIDGE-POWERED POPUP HTML FUNCTIONS
// ============================================================================
// Both popups route all API requests through window.btcapi (the Bitmap Wallet
// extension bridge) instead of requiring a separate Nexus proxy server.
//
// The bridge is injected by the extension's content script into every page.
// Popup/channel windows resolve the bridge via:
//   1. window.btcapi           (if content script ran in this window)
//   2. window.opener?.btcapi   (inherited from the opener page)
//
// Changes from legacy proxy version:
//   ✅ All fetch() calls replaced with window.btcapi bridge methods
//   ✅ No external proxy server required — all traffic goes through extension
//   ✅ CORS handled by extension's background service worker
//   ✅ Both popups center on screen (resizeTo + moveTo)
//   ✅ Clear "Nexus Data Bridge" branding with lightning bolt icon
//   ✅ Channel popup: beforeunload warning, live request counter
//   ✅ Action popup: animated states (loading → success → error)
//   ✅ Consistent purple/dark theme
//   ✅ All original postMessage + storage functionality preserved
// ============================================================================


// ============================================================================
// PERSISTENT PROXY CHANNEL HTML
// ============================================================================

export function getProxyChannelHTML(): string {
  return `<!DOCTYPE html><html><head><title>⚡ Nexus Data Bridge</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
    background:linear-gradient(145deg,#0a0a12 0%,#1a0e2e 50%,#0a0a12 100%);
    display:flex;align-items:center;justify-content:center;
    min-height:100vh;color:#e0e0e0;overflow:hidden;
  }
  .bridge-container{
    background:linear-gradient(145deg,rgba(26,26,40,0.95),rgba(45,27,78,0.9));
    border:1px solid rgba(138,43,226,0.35);
    border-radius:16px;
    box-shadow:0 8px 40px rgba(138,43,226,0.25),0 0 1px rgba(138,43,226,0.5);
    padding:32px 28px;text-align:center;
    max-width:340px;width:90%;position:relative;
  }
  .bridge-icon{
    width:56px;height:56px;margin:0 auto 16px;
    border-radius:50%;
    background:linear-gradient(135deg,rgba(138,43,226,0.25),rgba(88,28,180,0.15));
    border:2px solid rgba(138,43,226,0.4);
    display:flex;align-items:center;justify-content:center;
    animation:pulse-glow 2.5s ease-in-out infinite;
  }
  .bridge-icon svg{width:28px;height:28px;fill:none;stroke:#b47aff;stroke-width:2}
  @keyframes pulse-glow{
    0%,100%{box-shadow:0 0 8px rgba(138,43,226,0.3)}
    50%{box-shadow:0 0 20px rgba(138,43,226,0.6)}
  }
  h1{font-size:17px;color:#fff;margin-bottom:6px;font-weight:600;letter-spacing:0.3px}
  .subtitle{color:#c4a8ff;font-size:13px;margin-bottom:16px;font-weight:500}
  .info-box{
    background:rgba(138,43,226,0.08);
    border:1px solid rgba(138,43,226,0.2);
    border-radius:10px;padding:14px 12px;margin-bottom:16px;text-align:left;
  }
  .info-box p{font-size:12.5px;color:#ccc;line-height:1.55;margin-bottom:8px}
  .info-box p:last-child{margin-bottom:0}
  .info-box .warning{color:#ffb347;font-weight:500}
  .status-bar{
    display:flex;align-items:center;gap:8px;
    padding:10px 14px;border-radius:8px;
    background:rgba(0,200,100,0.08);
    border:1px solid rgba(0,255,136,0.2);
    font-size:12px;color:#00ff88;
  }
  .status-bar.disconnected{
    background:rgba(255,50,50,0.08);
    border-color:rgba(255,107,107,0.2);
    color:#ff6b6b;
  }
  .status-dot{
    width:8px;height:8px;border-radius:50%;
    background:#00ff88;flex-shrink:0;
    animation:blink 1.8s ease-in-out infinite;
  }
  .status-bar.disconnected .status-dot{background:#ff6b6b}
  @keyframes blink{0%,100%{opacity:1}50%{opacity:0.3}}
  .req-counter{
    font-family:'Courier New',monospace;font-size:11px;
    color:#888;margin-top:12px;
  }
</style></head>
<body>
<div class="bridge-container">
  <div class="bridge-icon">
    <svg viewBox="0 0 24 24"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
  </div>
  <h1>Nexus Data Bridge</h1>
  <p class="subtitle">Onchain API Relay Active</p>
  <div class="info-box">
    <p>This window acts as a <strong style="color:#fff">data bridge</strong> between your onchain app and Bitcoin network APIs.</p>
    <p>All requests are routed through the <strong style="color:#fff">Bitmap Wallet extension</strong> — no external proxy needed.</p>
    <p class="warning">⚠️ Keep this window open — closing it will disconnect the app from live API data.</p>
  </div>
  <div class="status-bar" id="statusBar">
    <span class="status-dot"></span>
    <span id="statusText">Connected — listening for requests</span>
  </div>
  <div class="req-counter" id="counter">0 requests handled</div>
</div>

<script>
(function(){
  var reqCount = 0;
  var counterEl = document.getElementById('counter');
  var statusEl = document.getElementById('statusText');
  var statusBar = document.getElementById('statusBar');

  function updateCounter(){
    counterEl.textContent = reqCount + ' request' + (reqCount === 1 ? '' : 's') + ' handled';
  }

  // ── Resolve the btcapi bridge ──────────────────────────────────────────
  function getBtcapi() {
    if (window.btcapi) return window.btcapi;
    try { if (window.opener && window.opener.btcapi) return window.opener.btcapi; } catch(e){}
    return null;
  }

  var bridge = getBtcapi();
  if (!bridge) {
    statusBar.classList.add('disconnected');
    statusEl.textContent = 'Waiting for Bitmap Wallet bridge…';
    // Retry a few times — content script may inject slightly after load
    var retries = 0;
    var retryInterval = setInterval(function(){
      bridge = getBtcapi();
      retries++;
      if (bridge) {
        clearInterval(retryInterval);
        statusBar.classList.remove('disconnected');
        statusEl.textContent = 'Connected — listening for requests';
      } else if (retries > 20) {
        clearInterval(retryInterval);
        statusEl.textContent = 'Bridge unavailable — falling back to direct fetch';
      }
    }, 250);
  }

  // Center the window on screen
  try {
    var w = 380, h = 480;
    var left = Math.max(0, (screen.width - w) / 2);
    var top = Math.max(0, (screen.height - h) / 2);
    window.resizeTo(w, h);
    window.moveTo(left, top);
  } catch(e){}

  // Notify opener we are ready
  function notifyReady() {
    try {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({ type: 'NEXUS_CHANNEL_READY' }, '*');
      }
    } catch(e) {}
  }
  notifyReady();
  setTimeout(notifyReady, 150);
  setTimeout(notifyReady, 500);

  // Focus back to opener
  try { if (window.opener) window.opener.focus(); } catch(e){}

  // ── Handle incoming fetch requests ─────────────────────────────────────
  window.addEventListener('message', async function(event) {
    if (!event.data || event.data.type !== 'NEXUS_CHANNEL_FETCH') return;
    var id = event.data.id;
    var url = event.data.url;
    var opts = event.data.options || {};
    var source = event.source;
    var origin = event.origin;

    reqCount++;
    updateCounter();
    statusEl.textContent = 'Processing request #' + reqCount + '…';

    try {
      var currentBridge = getBtcapi();

      if (currentBridge && typeof currentBridge.fetch === 'function') {
        // ── Route through Bitmap Wallet bridge (CORS-free) ──────────
        var bridgeResult = await currentBridge.fetch(url, {
          method: opts.method || 'GET',
          headers: opts.headers || {},
          body: opts.body || null
        });

        statusEl.textContent = 'Connected — listening for requests';

        source.postMessage({
          type: 'NEXUS_CHANNEL_FETCH_RESULT',
          id: id,
          ok: bridgeResult.ok,
          status: bridgeResult.status,
          body: bridgeResult.body
        }, origin);
      } else {
        // ── Fallback: direct fetch (may hit CORS) ───────────────────
        var fetchOpts = { method: opts.method || 'GET' };
        if (opts.headers) fetchOpts.headers = opts.headers;
        if (opts.body) fetchOpts.body = opts.body;

        var res = await fetch(url, fetchOpts);
        var ct = (res.headers.get('content-type') || '').toLowerCase();
        var body;
        if (ct.indexOf('json') !== -1) {
          body = await res.json();
        } else {
          body = await res.text();
        }

        statusEl.textContent = 'Connected — listening for requests';

        source.postMessage({
          type: 'NEXUS_CHANNEL_FETCH_RESULT',
          id: id,
          ok: res.ok,
          status: res.status,
          body: body
        }, origin);
      }
    } catch(err) {
      statusEl.textContent = 'Connected — listening for requests';
      try {
        source.postMessage({
          type: 'NEXUS_CHANNEL_FETCH_RESULT',
          id: id,
          ok: false,
          status: 0,
          body: null,
          error: err.message || String(err)
        }, origin);
      } catch(e2) {}
    }
  });

  // Warn user before closing
  window.addEventListener('beforeunload', function(e){
    e.preventDefault();
    e.returnValue = 'The Nexus Data Bridge is still active. Closing this window will disconnect the onchain app from API data. Are you sure?';
    return e.returnValue;
  });
})();
</script></body></html>`;
}


// ============================================================================
// POPUP HTML INTERFACE
// ============================================================================

export function getProxyPopupHTML(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>⚡ Nexus Data Bridge</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
      background: linear-gradient(145deg, #0a0a12 0%, #1a0e2e 50%, #0a0a12 100%);
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 20px;
      color: #e0e0e0;
    }
    .container {
      background: linear-gradient(145deg, rgba(26,26,40,0.95), rgba(45,27,78,0.9));
      border: 1px solid rgba(138, 43, 226, 0.35);
      border-radius: 16px;
      box-shadow: 0 8px 40px rgba(138, 43, 226, 0.25), 0 0 1px rgba(138, 43, 226, 0.5);
      padding: 32px 28px;
      text-align: center;
      max-width: 380px;
      width: 100%;
    }
    .bridge-icon {
      width: 56px; height: 56px; margin: 0 auto 16px;
      border-radius: 50%;
      background: linear-gradient(135deg, rgba(138,43,226,0.25), rgba(88,28,180,0.15));
      border: 2px solid rgba(138,43,226,0.4);
      display: flex; align-items: center; justify-content: center;
    }
    .bridge-icon.active { animation: pulse-glow 2s ease-in-out infinite; }
    .bridge-icon svg { width: 28px; height: 28px; fill: none; stroke: #b47aff; stroke-width: 2; }
    .bridge-icon.success svg { stroke: #00ff88; }
    .bridge-icon.error svg { stroke: #ff6b6b; }
    @keyframes pulse-glow {
      0%,100% { box-shadow: 0 0 8px rgba(138,43,226,0.3); }
      50% { box-shadow: 0 0 24px rgba(138,43,226,0.6); }
    }
    .spinner-ring {
      position: absolute;
      width: 60px; height: 60px;
      border: 3px solid rgba(138,43,226,0.15);
      border-top: 3px solid #8a2be2;
      border-radius: 50%;
      animation: spin 1s linear infinite;
    }
    .icon-wrapper { position: relative; display: flex; align-items: center; justify-content: center; width: 60px; height: 60px; margin: 0 auto 16px; }
    @keyframes spin {
      0% { transform: rotate(0deg); }
      100% { transform: rotate(360deg); }
    }
    h1 {
      font-size: 18px;
      color: #ffffff;
      margin-bottom: 6px;
      font-weight: 600;
      letter-spacing: 0.3px;
    }
    .subtitle {
      color: #c4a8ff;
      font-size: 13px;
      margin-bottom: 16px;
      font-weight: 500;
    }
    .info-box {
      background: rgba(138,43,226,0.08);
      border: 1px solid rgba(138,43,226,0.2);
      border-radius: 10px; padding: 12px; margin-bottom: 16px; text-align: left;
    }
    .info-box p {
      font-size: 12.5px; color: #ccc; line-height: 1.5; margin-bottom: 6px;
    }
    .info-box p:last-child { margin-bottom: 0; }
    .info-box .warning { color: #ffb347; font-weight: 500; }
    p.action-status {
      color: #b8b8b8;
      font-size: 13px;
      margin-bottom: 10px;
      line-height: 1.5;
    }
    .status {
      margin-top: 16px;
      padding: 12px;
      border-radius: 8px;
      font-size: 12px;
      font-family: 'Courier New', monospace;
      display: none;
      border: 1px solid;
      text-align: left;
      word-break: break-all;
    }
    .status.success {
      background: rgba(0, 200, 100, 0.08);
      color: #00ff88;
      border-color: rgba(0, 255, 136, 0.25);
      display: block;
    }
    .status.error {
      background: rgba(255, 50, 50, 0.08);
      color: #ff6b6b;
      border-color: rgba(255, 107, 107, 0.25);
      display: block;
    }
    button {
      background: linear-gradient(135deg, #8a2be2 0%, #5f1ba3 100%);
      color: #ffffff;
      border: 1px solid rgba(138, 43, 226, 0.5);
      padding: 12px 28px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 600;
      margin-top: 16px;
      transition: all 0.3s ease;
      display: none;
    }
    button:hover {
      background: linear-gradient(135deg, #9d3ef5 0%, #7028c4 100%);
      box-shadow: 0 4px 16px rgba(138, 43, 226, 0.4);
      transform: translateY(-1px);
    }
    button.show {
      display: inline-block;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="icon-wrapper" id="iconWrapper">
      <div class="spinner-ring" id="spinner"></div>
      <div class="bridge-icon active" id="bridgeIcon">
        <svg viewBox="0 0 24 24" id="iconSvg"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
      </div>
    </div>
    <h1 id="title">Nexus Data Bridge</h1>
    <p class="subtitle" id="subtitle">Fetching API Data</p>
    <div class="info-box" id="infoBox">
      <p>This window bridges your onchain app to Bitcoin network APIs via the <strong style="color:#fff">Bitmap Wallet extension</strong>.</p>
      <p class="warning">⚠️ Please keep this open until the request completes — it will close automatically.</p>
    </div>
    <p class="action-status" id="message">Connecting...</p>
    <div id="status" class="status"></div>
    <button id="closeBtn" onclick="window.close()">Close</button>
  </div>

  <script>
    // Center this popup on screen
    try {
      var w = 420, h = 520;
      var left = Math.max(0, Math.round((screen.width - w) / 2));
      var top = Math.max(0, Math.round((screen.height - h) / 2));
      window.resizeTo(w, h);
      window.moveTo(left, top);
    } catch(e) {}

    // ── Resolve the btcapi bridge ──────────────────────────────────────────
    function getBtcapi() {
      if (window.btcapi) return window.btcapi;
      try { if (window.opener && window.opener.btcapi) return window.opener.btcapi; } catch(e){}
      return null;
    }

    // Retry bridge resolution (content script may inject after page load)
    function waitForBridge(maxMs) {
      return new Promise(function(resolve) {
        var b = getBtcapi();
        if (b) return resolve(b);
        var elapsed = 0;
        var iv = setInterval(function() {
          b = getBtcapi();
          elapsed += 100;
          if (b || elapsed >= maxMs) {
            clearInterval(iv);
            resolve(b || null);
          }
        }, 100);
      });
    }

    const params = new URLSearchParams(window.location.search);
    const requestId = params.get('requestId') || Date.now().toString();
    
    // Support BOTH URL params (legacy inscriptions) AND postMessage (modern apps)
    let action = params.get('action');
    let actionParams = {};
    let paramsReceived = false;
    
    // Parse action params from URL query string
    if (action) {
      console.log('✅ Action from URL params:', action);
      for (const [key, value] of params.entries()) {
        if (key !== 'action' && key !== 'requestId') {
          actionParams[key] = value;
        }
      }
      if (Object.keys(actionParams).length > 0) {
        console.log('✅ Action params from URL:', Object.keys(actionParams));
      }
      paramsReceived = true;
      setTimeout(() => executeAction(), 10);
    } else {
      console.log('🔍 No URL params, waiting for postMessage from opener...');
    }
    
    // Also listen for initialization message from opener (for modern apps)
    window.addEventListener('message', (event) => {
      if (event.data && event.data.source === 'react-devtools-content-script') return;
      console.log('📨 Received postMessage:', event.data);
      
      if (event.data.type === 'NEXUS_PROXY_INIT' && event.data.requestId === requestId) {
        action = event.data.action;
        actionParams = event.data.params || {};
        paramsReceived = true;
        console.log('✅ Received action:', action);
        console.log('✅ Received params keys:', Object.keys(actionParams));
        executeAction();
      }
    });
    
    // Request params from opener (only if not already from URL)
    if (!paramsReceived && window.opener) {
      console.log('📤 Requesting params from opener...');
      window.opener.postMessage({
        type: 'NEXUS_PROXY_REQUEST_PARAMS',
        requestId
      }, '*');
    } else if (!paramsReceived && !window.opener) {
      console.error('❌ No URL params and window.opener is null');
      action = 'error';
      executeAction();
    }
    
    const ui = {
      spinner: document.getElementById('spinner'),
      iconWrapper: document.getElementById('iconWrapper'),
      bridgeIcon: document.getElementById('bridgeIcon'),
      iconSvg: document.getElementById('iconSvg'),
      title: document.getElementById('title'),
      subtitle: document.getElementById('subtitle'),
      infoBox: document.getElementById('infoBox'),
      message: document.getElementById('message'),
      status: document.getElementById('status'),
      closeBtn: document.getElementById('closeBtn')
    };

    function setIconState(state) {
      ui.bridgeIcon.classList.remove('active', 'success', 'error');
      if (state === 'loading') {
        ui.bridgeIcon.classList.add('active');
        ui.spinner.style.display = 'block';
      } else if (state === 'success') {
        ui.bridgeIcon.classList.add('success');
        ui.spinner.style.display = 'none';
        ui.iconSvg.innerHTML = '<path d="M20 6L9 17l-5-5" stroke-linecap="round" stroke-linejoin="round"/>';
      } else if (state === 'error') {
        ui.bridgeIcon.classList.add('error');
        ui.spinner.style.display = 'none';
        ui.iconSvg.innerHTML = '<path d="M18 6L6 18M6 6l12 12" stroke-linecap="round" stroke-linejoin="round"/>';
      }
    }
    
    const normalizeUtxos = (list) => {
      if (!Array.isArray(list)) return [];
      return list.map(u => ({
        txid: u.txid,
        vout: u.vout,
        value: typeof u.value === 'number' ? u.value : 0,
        address: u.address,
        confirmed: !!(u.status && u.status.confirmed),
        block_height: u.status ? (u.status.block_height ?? null) : null,
        block_hash: u.status ? (u.status.block_hash ?? null) : null,
        block_time: u.status ? (u.status.block_time ?? null) : null,
      }));
    };

    const normalizeFees = (data) => ({
      fast: data.fast,
      medium: data.medium,
      slow: data.slow,
      isDefault: data.isDefault || false,
      provider: data.provider || null,
    });

    const normalizePush = (data) => ({
      txid: data.txid || null,
    });

    const buildPayload = ({ success, action, requestId, result, error }) => ({
      success,
      action,
      requestId,
      timestamp: new Date().toISOString(),
      result: success ? result : undefined,
      error: success ? undefined : (error && (error.message || String(error)))
    });

    const setSession = (key, value) => {
      try { sessionStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
    };
    const setLocal = (key, value) => {
      try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
    };
    
    async function executeAction() {
      try {
        console.log('🌐 Proxy Popup Action:', action);
        console.log('📋 Request ID:', requestId);
        
        if (!action || action === 'error') {
          console.error('❌ Cannot execute - action is:', action);
          throw new Error('Action not received from opener');
        }

        // Wait for the btcapi bridge (content script may inject after load)
        ui.message.textContent = 'Resolving Bitmap Wallet bridge…';
        const btcapi = await waitForBridge(3000);
        if (!btcapi) {
          throw new Error('Bitmap Wallet bridge not available. Is the extension installed?');
        }
        console.log('✅ btcapi bridge resolved');
        
        // Update UI based on action type
        setIconState('loading');
        ui.subtitle.textContent = {
          'utxo': 'Fetching UTXOs',
          'utxo-with-fees': 'Fetching UTXOs + Fees',
          'complete': 'Fetching Complete Data',
          'push': 'Broadcasting Transaction',
          'push-package': 'Broadcasting Package',
          'fees': 'Fetching Fee Estimates',
          'block': 'Loading Block Data',
          'address-txs': 'Fetching Transactions',
          'address-txs-mempool': 'Fetching Mempool Txs',
          'ordinals': 'Fetching Ordinals Data'
        }[action] || 'Processing Request';
        
        ui.message.textContent = 'Connecting to Bitcoin network via bridge...';
        
        // Small delay to let browser paint the UI
        await new Promise(resolve => setTimeout(resolve, 10));
        
        let result;
        let unifiedPayload;
        let storageNote = '';

        // ─── UTXO ────────────────────────────────────────────────────
        if (action === 'utxo') {
          const address = actionParams.address;
          if (!address) throw new Error('Missing address parameter');
          
          ui.message.textContent = 'Querying ' + address.substring(0, 20) + '…';
          
          const raw = await btcapi.utxo(address, actionParams.network || 'mainnet');
          const utxos = raw.utxos || raw;

          result = { action: 'utxo', address, data: normalizeUtxos(utxos) };
          unifiedPayload = buildPayload({ success: true, action: 'utxo', requestId, result });
          const storageKey = 'nexus_proxy_' + requestId;
          setSession(storageKey, unifiedPayload);
          storageNote = 'Stored in sessionStorage';

        // ─── UTXO + FEES ─────────────────────────────────────────────
        } else if (action === 'utxo-with-fees') {
          const address = actionParams.address;
          if (!address) throw new Error('Missing address parameter');
          
          ui.message.textContent = 'Decoding addresses…';
          
          const addresses = address.split(',').map(a => a.trim()).filter(Boolean);
          let displayAddr = addresses.length > 1 
            ? addresses.length + ' addresses' 
            : (addresses[0].length > 20 ? addresses[0].substring(0, 20) + '…' : addresses[0]);
          
          ui.message.textContent = 'Fetching ' + displayAddr + ' + fee rates…';

          const data = await btcapi.complete(address, actionParams.network || 'mainnet');
          
          if (data.error) {
            console.warn('[POPUP] API returned error:', data.error);
            ui.message.textContent = '⚠️ Using fallback (' + (data.error ? String(data.error).substring(0, 30) : 'Unknown error') + '…)';
          } else if (data.utxos && Array.isArray(data.utxos)) {
            ui.message.textContent = '✅ ' + data.utxos.length + ' UTXOs + fees (' + (data.fees?.isDefault ? 'defaults' : 'live') + ')';
          } else {
            ui.message.textContent = '⚠️ Unexpected response format';
          }
          
          result = { 
            action: 'utxo-with-fees',
            address,
            addresses: data.addresses || addresses,
            addressCount: data.addressCount || addresses.length,
            addressUtxoMap: data.addressUtxoMap || {},
            utxos: normalizeUtxos(data.utxos || []),
            fees: normalizeFees(data.fees || { fast: 25, medium: 15, slow: 5, isDefault: true }),
            providers: data.providers || { utxos: 'bridge', fees: 'bridge' },
            timestamp: data.timestamp,
            isDefault: data.fees?.isDefault || false,
            error: data.error
          };
          unifiedPayload = buildPayload({ success: true, action: 'utxo-with-fees', requestId, result });
          const storageKey = 'nexus_proxy_' + requestId;
          setSession(storageKey, unifiedPayload);
          storageNote = 'Stored in sessionStorage (UTXOs + Fees)';

        // ─── PUSH (broadcast tx) ─────────────────────────────────────
        } else if (action === 'push') {
          const txHex = actionParams.txHex;
          if (!txHex) throw new Error('Missing txHex parameter');
          
          ui.message.textContent = 'Broadcasting TX (' + txHex.length + ' chars)…';

          const data = await btcapi.push(txHex, actionParams.network || 'mainnet');

          result = { action: 'push', txid: data.txid || data };
          unifiedPayload = buildPayload({ success: true, action: 'push', requestId, result });
          const storageKey = 'nexus_proxy_' + requestId;
          setLocal(storageKey, unifiedPayload);
          storageNote = 'Stored in localStorage';

        // ─── FEES ────────────────────────────────────────────────────
        } else if (action === 'fees') {
          ui.message.textContent = 'Getting current network fees…';

          const data = await btcapi.feeEstimates(actionParams.network || 'mainnet');

          result = { action: 'fees', data: normalizeFees(data) };
          unifiedPayload = buildPayload({ success: true, action: 'fees', requestId, result });
          const storageKey = 'nexus_proxy_' + requestId;
          setLocal(storageKey, unifiedPayload);
          storageNote = 'Stored in localStorage';

        // ─── COMPLETE (raw UTXOs + fees) ─────────────────────────────
        } else if (action === 'complete') {
          const address = actionParams.address;
          if (!address) throw new Error('Missing address parameter');
          
          ui.message.textContent = 'Loading UTXOs and fee rates…';

          const data = await btcapi.complete(address, actionParams.network || 'mainnet');
          
          ui.message.textContent = '✅ ' + (data.utxos?.length || 0) + ' UTXOs + fees loaded';
          
          result = data;
          unifiedPayload = buildPayload({ success: true, action: 'complete', requestId, result });
          const storageKey = 'nexus_proxy_' + requestId;
          setLocal(storageKey, unifiedPayload);
          storageNote = 'Stored in localStorage (Raw UTXOs + Fees)';

        // ─── PUSH-PACKAGE (multi-tx broadcast) ───────────────────────
        } else if (action === 'push-package') {
          const transactions = actionParams.transactions;
          const waitMs = actionParams.waitMs || 3000;
          
          if (!transactions || !Array.isArray(transactions) || transactions.length < 2) {
            throw new Error('Package requires at least 2 transactions');
          }
          
          ui.message.textContent = 'Broadcasting ' + transactions.length + ' transactions…';

          const data = await btcapi.pushPackage(transactions, waitMs, actionParams.network || 'mainnet');
          
          if (!data.success) {
            throw new Error(data.error || 'Package broadcast failed');
          }
          
          ui.message.textContent = '✅ Commit: ' + (data.data.commit.txid || '').substring(0, 16) + '…';
          
          result = { 
            action: 'push-package',
            commit: data.data.commit,
            reveal: data.data.reveal,
            meta: data.meta
          };
          unifiedPayload = buildPayload({ success: true, action: 'push-package', requestId, result });
          const storageKey = 'nexus_proxy_' + requestId;
          setLocal(storageKey, unifiedPayload);
          storageNote = 'Stored in localStorage (Package broadcast)';

        // ─── BLOCK ───────────────────────────────────────────────────
        } else if (action === 'block') {
          const blockHash = actionParams.blockHash;
          if (!blockHash) throw new Error('Missing blockHash parameter');
          
          ui.message.textContent = 'Loading block ' + blockHash.substring(0, 16) + '…';

          const network = actionParams.network || 'mainnet';
          const [blockData, txsData] = await Promise.all([
            btcapi.block(blockHash, network),
            btcapi.blockTxs(blockHash, network)
          ]);

          const blockInfo = blockData.block || blockData;
          const allTxs = txsData.txs || txsData;
          
          ui.message.textContent = 'Processing ' + (Array.isArray(allTxs) ? allTxs.length : 0) + ' transactions…';
          
          const getSquareSize = (value) => {
            if (value / 100000000 === 0) return 1;
            if (value / 100000000 <= 0.01) return 1;
            if (value / 100000000 <= 0.1) return 2;
            if (value / 100000000 <= 1) return 3;
            if (value / 100000000 <= 10) return 4;
            if (value / 100000000 <= 100) return 5;
            if (value / 100000000 <= 1000) return 6;
            if (value / 100000000 <= 10000) return 7;
            if (value / 100000000 <= 100000) return 8;
            if (value / 100000000 <= 1000000) return 9;
            return 9;
          };
          
          const sizes = (Array.isArray(allTxs) ? allTxs : []).map(tx => {
            const totalValue = tx.vout ? tx.vout.reduce((sum, out) => sum + (out.value || 0), 0) : 0;
            return getSquareSize(totalValue);
          });
          
          ui.message.textContent = '✅ ' + sizes.length + ' transactions loaded';
          
          result = { 
            action: 'block',
            blockHash,
            block: blockInfo,
            txCount: sizes.length,
            sizes
          };
          unifiedPayload = buildPayload({ success: true, action: 'block', requestId, result });
          const storageKey = 'nexus_proxy_' + requestId;
          setLocal(storageKey, unifiedPayload);
          storageNote = 'Stored in localStorage (Block data)';

        // ─── ADDRESS-TXS ─────────────────────────────────────────────
        } else if (action === 'address-txs') {
          const address = actionParams.address;
          if (!address) throw new Error('Missing address parameter');
          const network = actionParams.network || 'mainnet';

          ui.message.textContent = 'Address: ' + address.substring(0, 20) + '…';

          const raw = await btcapi.addressTxs(address, network);
          const txs = raw.txs || raw;

          result = { action: 'address-txs', address, data: Array.isArray(txs) ? txs : [] };
          unifiedPayload = buildPayload({ success: true, action: 'address-txs', requestId, result });
          {
            const storageKey = 'nexus_proxy_' + requestId;
            setSession(storageKey, unifiedPayload);
            storageNote = 'Stored in sessionStorage (Address Txs)';
          }

        // ─── ADDRESS-TXS-MEMPOOL ─────────────────────────────────────
        } else if (action === 'address-txs-mempool') {
          const address = actionParams.address;
          if (!address) throw new Error('Missing address parameter');
          const network = actionParams.network || 'mainnet';

          ui.message.textContent = 'Address: ' + address.substring(0, 20) + '…';

          const raw = await btcapi.addressTxsMempool(address, network);
          const txs = raw.txs || raw;

          result = { action: 'address-txs-mempool', address, data: Array.isArray(txs) ? txs : [] };
          unifiedPayload = buildPayload({ success: true, action: 'address-txs-mempool', requestId, result });
          {
            const storageKey = 'nexus_proxy_' + requestId;
            setSession(storageKey, unifiedPayload);
            storageNote = 'Stored in sessionStorage (Mempool Txs)';
          }

        // ─── ORDINALS ────────────────────────────────────────────────
        } else if (action === 'ordinals') {
          const raw = actionParams.path || actionParams.url;
          if (!raw) throw new Error('Missing path parameter');

          let path = String(raw);
          try {
            if (path.startsWith('http://') || path.startsWith('https://')) {
              const u = new URL(path);
              path = u.pathname + (u.search || '');
            }
          } catch (e) {}
          if (!path.startsWith('/')) path = '/' + path;

          ui.message.textContent = 'Path: ' + (path.length > 42 ? (path.substring(0, 42) + '…') : path);

          // Route through the bridge's CORS-free fetch proxy
          const ordinalsUrl = 'https://ordinals.com' + path;
          const response = await btcapi.fetch(ordinalsUrl, { method: 'GET' });
          const contentType = (response.headers && response.headers['content-type']) || 'text/plain';
          const text = typeof response.body === 'string' ? response.body : JSON.stringify(response.body);

          result = {
            action: 'ordinals',
            path,
            ok: !!response.ok,
            status: response.status,
            contentType,
            text
          };
          unifiedPayload = buildPayload({ success: true, action: 'ordinals', requestId, result });
          const storageKey = 'nexus_proxy_' + requestId;
          setSession(storageKey, unifiedPayload);
          storageNote = 'Stored in sessionStorage (Ordinals fetch)';

        // ─── UNKNOWN ACTION ──────────────────────────────────────────
        } else {
          throw new Error('Unknown action: ' + action);
        }
        
        // ── Send result back to opener ─────────────────────────────────
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({
            type: 'NEXUS_PROXY_RESULT',
            ...unifiedPayload
          }, '*');
          console.log('✅ Success - Sent via postMessage');
        }
        
        setIconState('success');
        ui.title.textContent = 'Data Received';
        ui.subtitle.textContent = 'Closing automatically…';
        ui.infoBox.style.display = 'none';
        ui.message.textContent = '✅ Request complete — returning data to app';
        ui.status.style.display = 'block';
        ui.status.className = 'status success';
        ui.status.textContent = 'Request ID: ' + requestId + '\\nAction: ' + action + '\\n' + storageNote;
        
        const closeTimeout = setTimeout(() => {
          console.log('⏱️ Timeout - closing popup');
          window.close();
        }, 5000);
        
        window.addEventListener('message', (event) => {
          if (event.data.type === 'NEXUS_PROXY_ACK' && event.data.requestId === requestId) {
            console.log('✅ Received ACK from opener - closing popup');
            clearTimeout(closeTimeout);
            window.close();
          }
        });
        
      } catch (error) {
        console.error('❌ Error:', error);
        
        const storageKey = 'nexus_proxy_' + requestId;
        const unifiedError = buildPayload({ success: false, action, requestId, error });
        if (action === 'utxo') {
          setSession(storageKey, unifiedError);
        } else {
          setLocal(storageKey, unifiedError);
        }
        
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({ type: 'NEXUS_PROXY_RESULT', ...unifiedError }, '*');
        }
        
        setIconState('error');
        ui.title.textContent = 'Request Failed';
        ui.subtitle.textContent = 'Error occurred';
        ui.infoBox.style.display = 'none';
        ui.message.textContent = error.message;
        ui.status.style.display = 'block';
        ui.status.className = 'status error';
        ui.status.textContent = 'Error: ' + error.message;
        ui.closeBtn.className = 'show';
        ui.closeBtn.style.display = 'inline-block';
      }
    }
  </script>
</body>
</html>`;
}
