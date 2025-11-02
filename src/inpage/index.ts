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

  constructor() {
    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.target !== 'bitmapwallet') return;
      if (data.type === PAGE_RES) {
        const { id, result, error } = data;
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        if (error) pending.reject(new Error(error.message || String(error)));
        else pending.resolve(result);
      } else if (data.type === PAGE_EVT) {
        const { event: evt, data: payload } = data;
        this.emitter.emit(evt, payload);
      }
    });

    // announce availability
    (window as any).dispatchEvent(new Event('bitmapwallet#initialized'));
    try { console.log('BitmapWallet inpage: initialized provider'); } catch {}
  }

  // EIP-1193 like request interface
  request<T = any>(args: { method: string; params?: any }): Promise<T> {
    const id = nextId();
    const message = { target: 'bitmapwallet', type: PAGE_REQ, id, method: args.method, params: args.params };
    window.postMessage(message, '*');
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      // Optional timeout
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('Request timed out'));
        }
      }, 60_000);
    });
  }

  // Convenience helpers
  requestAccounts(): Promise<string[]> { return this.request({ method: 'requestAccounts' }); }
  getAddress(): Promise<string> { return this.request({ method: 'getAddress' }); }
  getPublicKey(): Promise<string> { return this.request({ method: 'getPublicKey' }); }
  getAccounts(): Promise<string[]> { return this.request({ method: 'getAccounts' }); }
  getBalance(): Promise<number> { return this.request({ method: 'getBalance' }); }
  getNetwork(): Promise<{ chain: string; network: string }> { return this.request({ method: 'getNetwork' }); }
  signMessage(message: string): Promise<string> { return this.request({ method: 'signMessage', params: { message } }); }
  signPsbt(psbtBase64: string): Promise<string> { return this.request({ method: 'signPsbt', params: { psbt: psbtBase64 } }); }
  // One-shot: sign, finalize, and broadcast in a single approval
  signAndPushPsbt(psbtBase64OrHex: string): Promise<{ txid: string; hex: string }> { return this.request({ method: 'signAndPushPsbt', params: { psbt: psbtBase64OrHex } }); }
  // OKX-compatible: sign multiple PSBT hex strings, returns array of signed PSBT hex strings
  signPsbts(psbtHexs: string[], options?: any): Promise<string[]> { return this.request({ method: 'signPsbts', params: { psbtHexs, options } }); }
  pushPsbt(psbtBase64: string): Promise<{ txid: string; hex: string }> { return this.request({ method: 'pushPsbt', params: { psbt: psbtBase64 } }); }
  // OKX-compatible helper: accepts PSBT hex and forwards to the same RPC (background accepts hex or base64)
  pushPsbtHex(psbtHex: string): Promise<{ txid: string; hex: string }> { return this.request({ method: 'pushPsbt', params: { psbt: psbtHex } }); }
  connect(scope: string[] = ['accounts']): Promise<boolean> { return this.request({ method: 'connect', params: { scope } }); }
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
  getRareSats(): Promise<Array<{ txid: string; vout: number; hasRareSats: boolean; rarities?: any }>> {
    return this.request({ method: 'getRareSats' });
  }
  getBitmaps(): Promise<Array<{ txid: string; vout: number; inscriptionId: string; kind: 'bitmap'|'parcel'; bitmapNumber: number; parcelNumber?: number; imageUrl: string }>> {
    return this.request({ method: 'getBitmaps' });
  }
  getAlkanes(): Promise<Array<{ txid: string; vout: number }>> {
    return this.request({ method: 'getAlkanes' });
  }
  getRunes(): Promise<Array<{ txid: string; vout: number; runes: Record<string, any> }>> {
    return this.request({ method: 'getRunes' });
  }
  summarizePsbt(psbt: string): Promise<{ outputs: Array<{ value: number; scriptHex: string }>; totalOut: number; totalIn?: number; fee?: number }> {
    return this.request({ method: 'summarizePsbt', params: { psbt } });
  }

  // Events: 'accountsChanged', 'networkChanged'
  on(event: 'accountsChanged' | 'networkChanged', listener: (...args: any[]) => void) { this.emitter.on(event, listener); }
  removeListener(event: string, listener: (...args: any[]) => void) { this.emitter.off(event, listener); }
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
