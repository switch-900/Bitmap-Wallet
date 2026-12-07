// Inpage script: runs in the webpage context and defines window.bitmapWallet

// Lightweight event emitter
class Emitter {
  private listeners: Record<string, Array<(...args: any[]) => void>> = {};
  on(evt: string, cb: (...args: any[]) => void) {
    (this.listeners[evt] ||= []).push(cb);
  }
  off(evt: string, cb: (...args: any[]) => void) {
    this.listeners[evt] = (this.listeners[evt] || []).filter((f) => f !== cb);
  }
  emit(evt: string, ...args: any[]) {
    (this.listeners[evt] || []).forEach((f) => f(...args));
  }
}

const PAGE_REQ = 'BITMAP_WALLET_REQUEST';
const PAGE_RES = 'BITMAP_WALLET_RESPONSE';
const PAGE_EVT = 'BITMAP_WALLET_EVENT';

let _id = 1;
function nextId() { return _id++; }

class BitmapWalletProvider {
  private emitter = new Emitter();
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  private isContextValid = true;
  private invalidationListenerAdded = false;

  constructor() {
    // Listen for extension context invalidation
    this.setupContextMonitoring();
    
    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.target !== 'bitmapwallet') return;
      
      if (data.type === PAGE_RES) {
        const { id, result, error } = data;
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        
        if (error) {
          const errorMsg = error.message || String(error);
          const err = new Error(errorMsg);
          // Preserve error name if present
          if (error.name) err.name = error.name;
          // Add helpful context for common errors
          if (errorMsg.includes('context invalidated')) {
            this.isContextValid = false;
            (err as any).code = 'CONTEXT_INVALIDATED';
            (err as any).userMessage = 'Extension was reloaded. Please refresh this page.';
          }
          pending.reject(err);
        } else {
          pending.resolve(result);
        }
      } else if (data.type === PAGE_EVT) {
        const { event: evt, data: payload } = data;
        this.emitter.emit(evt, payload);
      }
    });

    // announce availability
    (window as any).dispatchEvent(new Event('bitmapwallet#initialized'));
    try { console.log('🔌 BitmapWallet inpage: initialized provider'); } catch {}
  }

  private setupContextMonitoring() {
    // Detect when extension context becomes invalid
    if (!this.invalidationListenerAdded) {
      window.addEventListener('message', (event: MessageEvent) => {
        if (event.source !== window) return;
        const data = event.data;
        if (data && data.target === 'bitmapwallet' && data.type === PAGE_RES && data.error) {
          const errorMsg = data.error.message || '';
          if (errorMsg.includes('context invalidated') || errorMsg.includes('Extension error')) {
            this.isContextValid = false;
            // Fail all pending requests
            this.pending.forEach((pending, _id) => {
              pending.reject(new Error('Extension context lost. Please reload the page.'));
            });
            this.pending.clear();
            // Emit disconnection event
            this.emitter.emit('disconnect', { reason: 'context_invalidated' });
            // Show user-friendly notification
            this.showReloadNotification();
          }
        }
      });
      this.invalidationListenerAdded = true;
    }
  }

  private showReloadNotification() {
    try {
      // Only show once
      if ((window as any).__bitmapWalletReloadNotificationShown) return;
      (window as any).__bitmapWalletReloadNotificationShown = true;

      console.warn(
        '%c⚠️ BitmapWallet Extension Reloaded',
        'background: #ff7a18; color: white; padding: 8px 12px; border-radius: 4px; font-size: 14px; font-weight: bold;',
        '\n\nThe BitmapWallet extension was reloaded or updated.\nPlease refresh this page to restore wallet functionality.\n'
      );

      // Create toast notification if possible
      if (typeof document !== 'undefined' && document.body) {
        const toast = document.createElement('div');
        toast.style.cssText = `
          position: fixed;
          top: 20px;
          right: 20px;
          background: linear-gradient(135deg, #ff7a18 0%, #ff9a3c 100%);
          color: white;
          padding: 16px 20px;
          border-radius: 12px;
          box-shadow: 0 8px 24px rgba(255, 122, 24, 0.4);
          z-index: 999999;
          font-family: system-ui, -apple-system, sans-serif;
          font-size: 14px;
          font-weight: 600;
          max-width: 320px;
          animation: slideIn 0.3s ease-out;
        `;
        toast.innerHTML = `
          <div style="display: flex; align-items: center; gap: 12px;">
            <div style="font-size: 24px;">🔌</div>
            <div>
              <div style="font-weight: 700; margin-bottom: 4px;">BitmapWallet Updated</div>
              <div style="font-size: 12px; opacity: 0.95;">Please refresh this page to continue</div>
            </div>
          </div>
        `;
        
        // Add animation
        const style = document.createElement('style');
        style.textContent = `
          @keyframes slideIn {
            from { transform: translateX(400px); opacity: 0; }
            to { transform: translateX(0); opacity: 1; }
          }
        `;
        document.head.appendChild(style);
        document.body.appendChild(toast);

        // Auto-remove after 10 seconds
        setTimeout(() => {
          toast.style.transition = 'all 0.3s ease-out';
          toast.style.opacity = '0';
          toast.style.transform = 'translateX(400px)';
          setTimeout(() => toast.remove(), 300);
        }, 10000);
      }
    } catch {
      // Silent fail for notification
    }
  }

  // EIP-1193 like request interface
  request<T = any>(args: { method: string; params?: any }): Promise<T> {
    // Check if context is still valid
    if (!this.isContextValid) {
      return Promise.reject(new Error('Extension context is invalid. Please reload the page.'));
    }
    
    const id = nextId();
    const message = { target: 'bitmapwallet', type: PAGE_REQ, id, method: args.method, params: args.params };
    
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      
      // Post message to content script
      try {
        window.postMessage(message, '*');
      } catch (e: any) {
        this.pending.delete(id);
        reject(new Error(`Failed to send request: ${e.message}`));
        return;
      }
      
      // Timeout with better error message
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`Request timed out after 60s (method: ${args.method}). Extension may be unavailable.`));
        }
      }, 60_000);
    });
  }

  // Convenience helpers
  requestAccounts(): Promise<string[]> { return this.request({ method: 'requestAccounts' }); }
  getAddress(): Promise<string> { return this.request({ method: 'getAddress' }); }
  /** Request a fresh, never-before-used receive address (HD address rotation). */
  getNewAddress(): Promise<string> { return this.request({ method: 'getNewAddress' }); }
  /** Get the current payment address (for BTC sends). */
  getPaymentAddress(): Promise<string> { return this.request({ method: 'getPaymentAddress' }); }
  /** Get a separate address designated for receiving inscriptions/ordinals. */
  getOrdinalsAddress(): Promise<string> { return this.request({ method: 'getOrdinalsAddress' }); }
  /**
   * Public key of the address getAddress() returns (x-only hex for Taproot),
   * or of `address` if given. `address` must belong to this wallet.
   */
  getPublicKey(address?: string | { address?: string }): Promise<string> {
    const addr = typeof address === 'string' ? address : address?.address;
    return this.request({ method: 'getPublicKey', params: addr ? { address: addr } : undefined });
  }
  getAccounts(): Promise<string[]> { return this.request({ method: 'getAccounts' }); }
  getBalance(): Promise<number> { return this.request({ method: 'getBalance' }); }
  getNetwork(): Promise<{ chain: string; network: string }> { return this.request({ method: 'getNetwork' }); }
  /**
   * Sign a message. Returns a BIP-322 "simple" signature (base64).
   * - signMessage("text")                          signs with the address getAddress() returns
   * - signMessage("text", { address })             signs with another address of this wallet
   * - signMessage("text", "bip322-simple")         type string, for wallet-adapter compatibility
   * - signMessage({ message, address, type })      object form
   * Asking for type "ecdsa" is an error: Taproot addresses require BIP-322.
   */
  signMessage(
    msgOrOpts: string | { message?: string; msg?: string; address?: string; type?: string; protocol?: string },
    options?: string | { address?: string; type?: string; protocol?: string }
  ): Promise<string> {
    const first = typeof msgOrOpts === 'string' ? { message: msgOrOpts } : (msgOrOpts || {});
    const second = typeof options === 'string' ? { type: options } : (options || {});
    const message = first.message ?? (first as any).msg ?? '';
    const address = second.address ?? (first as any).address;
    const type = second.type ?? second.protocol ?? (first as any).type ?? (first as any).protocol;
    const params: { message: string; address?: string; type?: string } = { message };
    if (address !== undefined) params.address = address;
    if (type !== undefined) params.type = type;
    return this.request({ method: 'signMessage', params });
  }
  /**
   * Prove control of an inscription this wallet holds. The wallet builds the
   * message (origin, inscription, challenge, timestamp) and signs it with the
   * key of the address that currently holds the inscription.
   * `challenge`: 8-128 printable ASCII characters, chosen by the app (use a fresh random value).
   */
  proveAsset(args: { inscriptionId: string; challenge: string }): Promise<{
    inscriptionId: string;
    outpoint: string;
    address: string;
    scheme: string;
    message: string;
    signature: string;
  }> {
    return this.request({
      method: 'proveAsset',
      params: { inscriptionId: args?.inscriptionId, challenge: args?.challenge },
    });
  }
  // Sign a PSBT (accepts both hex and base64, returns same format as input)
  signPsbt(psbtHexOrBase64: string): Promise<string> { return this.request({ method: 'signPsbt', params: { psbt: psbtHexOrBase64 } }); }
  // One-shot: sign, finalize, and broadcast in a single approval (accepts both hex and base64)
  signAndPushPsbt(psbtHexOrBase64: string): Promise<{ txid: string; hex: string }> { return this.request({ method: 'signAndPushPsbt', params: { psbt: psbtHexOrBase64 } }); }
  // OKX-compatible: sign multiple PSBT hex strings, returns array of signed PSBT hex strings
  signPsbts(psbtHexs: string[], options?: any): Promise<string[]> { return this.request({ method: 'signPsbts', params: { psbtHexs, options } }); }
  // Broadcast a signed PSBT (accepts both hex and base64)
  pushPsbt(psbtHexOrBase64: string): Promise<{ txid: string; hex: string }> { return this.request({ method: 'pushPsbt', params: { psbt: psbtHexOrBase64 } }); }
  // OKX-compatible helper: accepts PSBT hex and forwards to the same RPC (background accepts hex or base64)
  pushPsbtHex(psbtHex: string): Promise<{ txid: string; hex: string }> { return this.request({ method: 'pushPsbt', params: { psbt: psbtHex } }); }
  async connect(scope: string[] = ['accounts']): Promise<boolean> { 
    try {
      return await this.request({ method: 'connect', params: { scope } });
    } catch (e: any) {
      // Provide user-friendly error for context invalidation
      if (e.code === 'CONTEXT_INVALIDATED' || e.message?.includes('context invalidated')) {
        throw new Error('Extension was reloaded. Please refresh this page and try again.');
      }
      throw e;
    }
  }
  pushTx(hex: string): Promise<{ txid: string }> { return this.request({ method: 'pushTx', params: { hex } }); }
  switchNetwork(network: 'mainnet'|'testnet'): Promise<boolean> { return this.request({ method: 'switchNetwork', params: { network } }); }
  // Disconnect current site (revokes approval for this origin)
  disconnect(): Promise<boolean> { return this.request({ method: 'disconnect' }); }
  // Switch active account/profile by id or accountIndex
  switchAccount(sel: { profileId?: string; accountIndex?: number } | string | number): Promise<boolean> {
    let params: any = {};
    if (typeof sel === 'string') params.profileId = sel;
    else if (typeof sel === 'number') params.accountIndex = sel;
    else params = sel || {};
    return this.request({ method: 'switchAccount', params });
  }
  buildSelfSend(address: string, amountSats = 1000, feerate = 1): Promise<string> {
    return this.request({ method: 'buildSelfSend', params: { address, amountSats, feerate } });
  }
  buildSend(toAddress: string, amountSats = 1000, feerate = 1): Promise<string> {
    return this.request({ method: 'buildSend', params: { toAddress, amountSats, feerate } });
  }

  // High-level send: builds, signs, and broadcasts in one call
  sendBitcoin(toAddress: string, amountSats: number, options?: { feerate?: number }): Promise<{ txid: string; hex: string }> {
    return this.request({ method: 'sendBitcoin', params: { toAddress, amountSats, feerate: options?.feerate ?? 1 } });
  }
  sendInscription(toAddress: string, inscriptionId: string, options?: { feerate?: number }): Promise<{ txid: string; hex: string }> {
    return this.request({ method: 'sendInscription', params: { toAddress, inscriptionId, feerate: options?.feerate ?? 1 } });
  }

  // Data helpers
  getUtxos(): Promise<Array<{ txid: string; vout: number; value: number }>> {
    return this.request({ method: 'getUtxos' });
  }
  getInscriptions(): Promise<Array<{ txid: string; vout: number; inscriptions: any[] }>> {
    return this.request({ method: 'getInscriptions' });
  }
  getSpendableUtxos(minValue = 1000): Promise<Array<{ txid: string; vout: number; value: number }>> {
    return this.request({ method: 'getSpendableUtxos', params: { minValue } });
  }

  // Asset/category helpers
  getBitmaps(): Promise<Array<{ txid: string; vout: number; inscriptionId: string; kind: 'bitmap'|'parcel'; bitmapNumber: number; parcelNumber?: number; imageUrl: string }>> {
    return this.request({ method: 'getBitmaps' });
  }
  getRunes(): Promise<Array<{ txid: string; vout: number; runes: Record<string, any> }>> {
    return this.request({ method: 'getRunes' });
  }
  summarizePsbt(psbt: string): Promise<{ outputs: Array<{ value: number; scriptHex: string }>; totalOut: number; totalIn?: number; fee?: number }> {
    return this.request({ method: 'summarizePsbt', params: { psbt } });
  }

  // Fee rate helper
  // Without target, returns the full recommended set: { fastestFee, halfHourFee, hourFee, economyFee, minimumFee }
  // With target ('fastest' | 'fast' | 'halfHour' | 'medium' | 'hour' | 'slow' | 'economy' | 'minimum' | 'min') returns a number (sat/vB)
  getFeeRate(target?: 'fastest' | 'fast' | 'halfHour' | 'medium' | 'hour' | 'slow' | 'economy' | 'minimum' | 'min'): Promise<any> {
    const params = target ? { target } : undefined;
    return this.request({ method: 'getFeeRate', params });
  }

  // Events: 'accountsChanged', 'networkChanged', 'disconnect'
  on(event: 'accountsChanged' | 'networkChanged' | 'disconnect', listener: (...args: any[]) => void) { this.emitter.on(event, listener); }
  removeListener(event: string, listener: (...args: any[]) => void) { this.emitter.off(event, listener); }
  
  // Check if provider is available
  isConnected(): boolean {
    return this.isContextValid;
  }
}

(function expose() {
  const w = window as any;
  if (w.bitmapWallet) return; // don't clobber existing
  const provider = new BitmapWalletProvider();
  Object.defineProperty(window, 'bitmapWallet', {
    value: provider,
    writable: false,
    configurable: false,
    enumerable: true,
  });
})();

export {};
