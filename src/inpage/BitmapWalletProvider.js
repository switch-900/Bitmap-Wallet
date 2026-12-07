/**
 * BitmapWalletProvider
 * Full feature support:
 * - Connection: connect(), disconnect(), getAccounts()
 * - Address: getAddress(), getPublicKey()
 * - Balance: getBalance(), getUtxos(), getSpendableUtxos()
 * - Network: getNetwork(), switchNetwork()
 * - Signing: signMessage(), proveAsset(), signPsbt(), signPsbts()
 * - Broadcasting: pushPsbt(), pushTx()
 * - Inscriptions: getInscriptions(), detectBitmaps()
 * - Runes: getRunes()
 * - Sending: sendBitcoin(), sendInscription()
 * - Fees: getFeeRate()
 * - Events: accountsChanged, networkChanged, disconnect
 * 
 * EIP-1193 compatible request({method, params}) interface
 */

import { BaseWalletProvider } from './01-base-provider.js';

/* ------------------------------------------------------------------ */
/*  Debug guard – only logs when the debug token is explicitly set     */
/* ------------------------------------------------------------------ */
const _debugToken = Object.freeze({ __nexusWalletDebugEnabled: true });
function debugLog(...args) {
  if (typeof window !== 'undefined' && window.__nexusWalletDebugEnabled === _debugToken.__nexusWalletDebugEnabled) {
    console.log('[BitmapWallet]', ...args);
  }
}
function debugWarn(...args) {
  if (typeof window !== 'undefined' && window.__nexusWalletDebugEnabled === _debugToken.__nexusWalletDebugEnabled) {
    console.warn('[BitmapWallet]', ...args);
  }
}

export class BitmapWalletProvider extends BaseWalletProvider {
  constructor() {
    super('BitmapWallet');

    // a minimal in-memory event registry
    this._events = new Map();

    // note: this.walletInstance is expected to be the inpage provider when available
    this.walletInstance = (typeof window !== 'undefined' && window.bitmapWallet) ? window.bitmapWallet : null;
    this.isConnected = !!this.walletInstance?.isConnected;

    // Guard: getAddress() may return a Promise – only cache if it's a plain string
    if (this.isConnected && this.walletInstance?.getAddress) {
      const result = this.walletInstance.getAddress();
      this.address = typeof result === 'string' ? result : null;
    } else {
      this.address = null;
    }
  }

  // Override isInstalled to check for BitmapWallet specifically
  isInstalled() {
    return typeof window !== 'undefined' && 
           window.bitmapWallet && 
           typeof window.bitmapWallet.request === 'function';
  }

  // Setup event listeners for wallet events
  setupEventListeners() {
    if (!this.walletInstance) return;

    // Listen for account changes
    if (typeof this.walletInstance.on === 'function') {
      this.walletInstance.on('accountsChanged', (accounts) => {
        if (accounts && accounts.length > 0) {
          this.address = accounts[0];
          this._emit('accountsChanged', { accounts, address: this.address });
        }
      });

      this.walletInstance.on('networkChanged', (network) => {
        this._emit('networkChanged', { network });
      });

      this.walletInstance.on('disconnect', () => {
        this.isConnected = false;
        this.address = null;
        this._emit('disconnect');
      });
    }
  }

  // Low-level EIP-1193 style request method
  async request(methodOrArgs, maybeParams) {
    // support both request({method, params}) and request(method, params)
    let method;
    let params;
    if (typeof methodOrArgs === 'object' && methodOrArgs !== null) {
      method = methodOrArgs.method;
      params = methodOrArgs.params;
    } else {
      method = methodOrArgs;
      params = maybeParams;
    }

    switch (method) {
      case 'connect':
        return await this.connect(params?.options);
      case 'disconnect':
        return await this.disconnect();
      case 'requestAccounts':
      case 'getAccounts':
        return await this.getAccounts();
      case 'getAddress':
        return await this.getAddress();
      case 'getBalance':
        return await this.getBalance(params);
      case 'getInscriptions':
        return await this.getInscriptions(params || {});
      case 'signMessage':
        return await this.signMessage(params, params?.options);
      case 'proveAsset':
        return await this.proveAsset(params);
      case 'signPsbt':
        return await this.signPsbt(params?.psbt || params);
      case 'signPsbts':
        return await this.signPsbts(params?.psbts || params);
      case 'pushPsbt':
        return await this.pushPsbt(params?.psbt || params);
      case 'pushTx':
        return await this.pushTx(params?.hex || params);
      case 'getUtxos':
        return await this.getUtxos(params?.address || params);
      case 'getFeeRate':
        return await this.getFeeRate();
      case 'getNetwork':
        return await this.getNetwork();
      case 'switchNetwork':
        return await this.switchNetwork(params?.network || params);
      case 'getSpendableUtxos':
        return await this.getSpendableUtxos(params?.address || params);
      case 'getRunes':
        return await this.getRunes(params?.address || params);
      case 'sendBitcoin':
        return await this.sendBitcoin(params?.toAddress, params?.satoshis, params?.options);
      case 'sendInscription':
        return await this.sendInscription(params?.address, params?.inscriptionId, params?.options);
      case 'detectBitmaps':
        return await this.detectBitmaps();
      default: {
        // Only forward explicitly allowed methods to prevent misuse
        const ALLOWED_PASSTHROUGH_METHODS = new Set([
          'getPublicKey', 'getUtxos', 'getSpendableUtxos', 'getFeeRate',
          'detectBitmaps', 'getRunes', 'getRareSats', 'getAccounts',
        ]);
        if (this.walletInstance && typeof this.walletInstance.request === 'function' && ALLOWED_PASSTHROUGH_METHODS.has(method)) {
          return await this.walletInstance.request({ method, params });
        }
        throw new Error(`Unsupported method: ${method}`);
      }
    }
  }

  async connect(options = {}) {
    debugLog('🔌 connect() called', { hasInstance: !!this.walletInstance });
    
    // Check if wallet is installed
    if (!this.walletInstance) {
      throw new Error('BitmapWallet not installed or not detected at window.bitmapWallet');
    }

    // Setup event listeners
    this.setupEventListeners();
    
    // If inpage provider exposes connect, use it
    if (typeof this.walletInstance.connect === 'function') {
      debugLog('🔌 Calling window.bitmapWallet.connect()...');
      const res = await this.walletInstance.connect(options);
      debugLog('✅ connect() result:', res);
      this.isConnected = true;
      
      // Try to get address
      try {
        this.address = await this.getAddress();
        debugLog('✅ Got address:', this.address);
      } catch (e) {
        debugWarn('⚠️ Could not get address after connect:', e);
      }

      // Return result with address field for dev-loader-simple
      return {
        ...res,
        address: this.address || res.address || res.accounts?.[0],
        connected: true
      };
    }

    // If inpage provider has requestAccounts (EIP-1193 pattern)
    if (typeof this.walletInstance.requestAccounts === 'function') {
      debugLog('🔌 Calling requestAccounts()...');
      const accounts = await this.walletInstance.requestAccounts();
      debugLog('✅ requestAccounts() result:', accounts);
      this.isConnected = true;
      this.address = Array.isArray(accounts) ? accounts[0] : accounts;
      return {
        address: this.address,
        accounts,
        connected: true
      };
    }

    // Fallback: assume already connected if wallet instance exists
    debugLog('⚠️ No connect() or requestAccounts() — assuming already connected');
    this.isConnected = true;
    
    // Try to get address
    try {
      this.address = await this.getAddress();
      debugLog('✅ Got address:', this.address);
    } catch (e) {
      debugWarn('⚠️ Could not get address:', e);
      throw new Error('BitmapWallet: Could not retrieve address. Wallet may not be connected.');
    }
    
    this._emit('connect', { address: this.address });
    return { 
      address: this.address,
      connected: true 
    };
  }

  async disconnect() {
    if (this.walletInstance?.disconnect) {
      const res = await this.walletInstance.disconnect();
      this.isConnected = false;
      this.address = null;
      this._emit('disconnect');
      return res;
    }
    this.isConnected = false;
    this.address = null;
    this._emit('disconnect');
    return { disconnected: true };
  }

  async getAccounts() {
    if (this.walletInstance?.getAccounts) return await this.walletInstance.getAccounts();
    if (this.address) return [this.address];
    return [];
  }

  async getAddress() {
    if (this.walletInstance?.getAddress) return await this.walletInstance.getAddress();
    return this.address;
  }

  async getPublicKey(address) {
    // Key of the getAddress() address, or of `address` (must belong to this wallet)
    if (this.walletInstance?.getPublicKey) return await this.walletInstance.getPublicKey(address);
    throw new Error('getPublicKey not available');
  }

  async getBalance() {
    if (this.walletInstance?.getBalance) return await this.walletInstance.getBalance();
    throw new Error('getBalance not available');
  }

  async getUtxos(address) {
    if (this.walletInstance?.getUtxos) return await this.walletInstance.getUtxos(address);
    throw new Error('getUtxos not available');
  }

  async getInscriptions({ offset = 0, limit = 100 } = {}) {
    if (this.walletInstance?.getInscriptions) return await this.walletInstance.getInscriptions({ offset, limit });
    return [];
  }

  async detectBitmaps() {
    if (this.walletInstance?.detectBitmaps) return await this.walletInstance.detectBitmaps();
    return [];
  }

  async signMessage(msgOrOpts, options) {
    // Accepts signMessage("string"), signMessage("string", { address, type }),
    // signMessage("string", "bip322-simple") and signMessage({ message, address, type }).
    // The result is always a BIP-322 simple signature (base64).
    if (this.walletInstance?.signMessage) return await this.walletInstance.signMessage(msgOrOpts, options);
    throw new Error('signMessage not available');
  }

  /**
   * Prove control of an inscription. Returns
   * { inscriptionId, outpoint, address, scheme, message, signature }.
   */
  async proveAsset({ inscriptionId, challenge } = {}) {
    if (this.walletInstance?.proveAsset) return await this.walletInstance.proveAsset({ inscriptionId, challenge });
    throw new Error('proveAsset not available');
  }

  _isHexString(s) {
    return typeof s === 'string' && /^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0;
  }

  _looksLikePsbtBase64(s) {
    // PSBT magic header is "psbt\xff" which base64-encodes to a string starting with "cHNidP8".
    return typeof s === 'string' && s.startsWith('cHNidP8');
  }

  _isMagicNumberError(err) {
    const msg = String(err?.message || err || '');
    return /magic\s*number/i.test(msg);
  }

  async _getBitcoinJs() {
    if (typeof window !== 'undefined' && window.bitcoin?.Psbt) return window.bitcoin;
    // BitcoinLib may be loaded by an async inscription loader
    if (typeof window !== 'undefined' && window.BitcoinLib?.Psbt) return window.BitcoinLib;
    // Wait briefly for async loader (up to 3 s)
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 100));
      if (typeof window !== 'undefined' && (window.bitcoin?.Psbt || window.BitcoinLib?.Psbt)) {
        return window.bitcoin?.Psbt ? window.bitcoin : window.BitcoinLib;
      }
    }
    throw new Error('bitcoinjs-lib not available — ensure it is loaded on the page');
  }

  async _convertPsbtString(psbtStr, toFormat /* 'hex' | 'base64' */) {
    const bitcoin = await this._getBitcoinJs();
    if (toFormat === 'base64') {
      if (this._looksLikePsbtBase64(psbtStr)) return psbtStr;
      if (this._isHexString(psbtStr)) {
        return bitcoin.Psbt.fromHex(psbtStr).toBase64();
      }
      // Best-effort: try base64 parse
      return bitcoin.Psbt.fromBase64(psbtStr).toBase64();
    }
    if (toFormat === 'hex') {
      if (this._isHexString(psbtStr)) return psbtStr;
      if (this._looksLikePsbtBase64(psbtStr)) {
        return bitcoin.Psbt.fromBase64(psbtStr).toHex();
      }
      // Best-effort: try hex parse
      return bitcoin.Psbt.fromHex(psbtStr).toHex();
    }
    return psbtStr;
  }

  async signPsbt(psbt, options = {}) {
    if (!psbt) throw new Error('psbt required');
    if (!this.walletInstance?.signPsbt) throw new Error('signPsbt not available');

    const original = psbt;
    const originalLooksHex = this._isHexString(original);
    const originalLooksB64 = this._looksLikePsbtBase64(original);
    const originalFormat = originalLooksHex ? 'hex' : (originalLooksB64 ? 'base64' : null);

    // Attempt 1: send as-is
    try {
      const res = await this.walletInstance.signPsbt(original, options);
      return res;
    } catch (err) {
      // If it's not a magic-number error, bubble it up.
      if (!this._isMagicNumberError(err)) throw err;

      // Attempt 2: flip encoding (hex <-> base64)
      const altFormat = originalLooksHex ? 'base64' : (originalLooksB64 ? 'hex' : 'base64');
      const altInput = await this._convertPsbtString(original, altFormat);
      const signedAlt = await this.walletInstance.signPsbt(altInput, options);

      // Return in original format when possible (our app commonly expects hex)
      if (typeof signedAlt === 'string' && originalFormat && originalFormat !== altFormat) {
        return await this._convertPsbtString(signedAlt, originalFormat);
      }
      return signedAlt;
    }
  }

  async signPsbts(psbts, options = {}) {
    if (!Array.isArray(psbts)) throw new Error('psbts must be an array');
    if (this.walletInstance?.signPsbts) {
      try {
        return await this.walletInstance.signPsbts(psbts, options);
      } catch (err) {
        // If the wallet rejects due to format, fall back to per-PSBT (with conversion)
        if (!this._isMagicNumberError(err)) throw err;
      }
    }
    // fallback: sign one-by-one (and let signPsbt handle format conversion)
    const results = [];
    for (let i = 0; i < psbts.length; i++) {
      results.push(await this.signPsbt(psbts[i], options));
    }
    return results;
  }

  async pushPsbt(psbt) {
    if (this.walletInstance?.pushPsbt) {
      // If PSBT is not a raw transaction (doesn't start with '02'), extract it
      let payload = psbt;
      if (typeof psbt === 'string' && !psbt.startsWith('02')) {
        try {
          // This is a PSBT hex/base64, need to extract the transaction
          const bitcoin = await this._getBitcoinJs();
          let psbtObj;
          if (this._isHexString(psbt)) {
            psbtObj = bitcoin.Psbt.fromHex(psbt);
          } else {
            psbtObj = bitcoin.Psbt.fromBase64(psbt);
          }
          payload = psbtObj.extractTransaction().toHex();
        } catch (e) {
          // If extraction fails, try to push as-is
          debugWarn('⚠️ Could not extract transaction from PSBT, pushing as-is:', e);
        }
      }
      return await this.walletInstance.pushPsbt(payload);
    }
    throw new Error('pushPsbt not available');
  }

  async pushTx(hex) {
    if (this.walletInstance?.pushTx) return await this.walletInstance.pushTx(hex);
    throw new Error('pushTx not available');
  }

  async getFeeRate() {
    if (this.walletInstance?.getFeeRate) return await this.walletInstance.getFeeRate();
    throw new Error('getFeeRate not available');
  }

  async getNetwork() {
    if (this.walletInstance?.getNetwork) return await this.walletInstance.getNetwork();
    // Fallback: assume mainnet
    return 'mainnet';
  }

  async switchNetwork(network) {
    if (this.walletInstance?.switchNetwork) {
      const result = await this.walletInstance.switchNetwork(network);
      this._emit('networkChanged', { network });
      return result;
    }
    throw new Error('switchNetwork not available');
  }

  async getSpendableUtxos(address) {
    if (this.walletInstance?.getSpendableUtxos) return await this.walletInstance.getSpendableUtxos(address);
    // Fallback: use getUtxos (caller must filter)
    if (this.walletInstance?.getUtxos) return await this.walletInstance.getUtxos(address);
    throw new Error('getSpendableUtxos not available');
  }

  async getRunes(address) {
    if (this.walletInstance?.getRunes) return await this.walletInstance.getRunes(address);
    return [];
  }

  async getRareSats(address) {
    if (this.walletInstance?.getRareSats) return await this.walletInstance.getRareSats(address);
    return [];
  }

  async sendBitcoin(toAddress, satoshis, options = {}) {
    this.requireConnected();
    BaseWalletProvider.validateSendParams(toAddress, satoshis);
    if (this.walletInstance?.sendBitcoin) return await this.walletInstance.sendBitcoin(toAddress, satoshis, options);
    throw new Error('sendBitcoin not available');
  }

  async sendInscription(address, inscriptionId, options = {}) {
    if (this.walletInstance?.sendInscription) return await this.walletInstance.sendInscription(address, inscriptionId, options);
    throw new Error('sendInscription not available');
  }

  // Simple event emitter helpers
  on(event, handler) {
    if (!this._events.has(event)) this._events.set(event, new Set());
    this._events.get(event).add(handler);
    return () => this._events.get(event).delete(handler);
  }

  _emit(event, data) {
    const handlers = this._events.get(event);
    if (!handlers) return;
    for (const h of handlers) {
      try { h(data); } catch (e) { debugWarn('event handler error', e); }
    }
  }
}

export default BitmapWalletProvider;
