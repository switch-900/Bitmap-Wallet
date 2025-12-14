/**
 * BaseWalletProvider
 * Abstract base class for wallet providers
 */

export class BaseWalletProvider {
  constructor(name) {
    this.name = name;
    this.isConnected = false;
    this.address = null;
    this.walletInstance = null;
  }

  isInstalled() {
    throw new Error('isInstalled() must be implemented by subclass');
  }

  async connect(options) {
    throw new Error('connect() must be implemented by subclass');
  }

  async disconnect() {
    throw new Error('disconnect() must be implemented by subclass');
  }

  async request(method, params) {
    throw new Error('request() must be implemented by subclass');
  }

  async getAddress() {
    throw new Error('getAddress() must be implemented by subclass');
  }

  async getAccounts() {
    throw new Error('getAccounts() must be implemented by subclass');
  }

  async signPsbt(psbt, options) {
    throw new Error('signPsbt() must be implemented by subclass');
  }

  async signMessage(params) {
    throw new Error('signMessage() must be implemented by subclass');
  }
}

export default BaseWalletProvider;
