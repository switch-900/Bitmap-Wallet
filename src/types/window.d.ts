export {}; // ensure this file is a module

declare global {
  /** Message signature types. Output is always BIP-322 simple; 'ecdsa' is rejected. */
  type BitmapWalletSignatureType = 'bip322-simple' | 'bip322';

  interface BitmapWalletProvider {
    request<T = any>(args: { method: string; params?: any }): Promise<T>;
    connect(scope?: string[]): Promise<boolean>;
    requestAccounts(): Promise<string[]>;
    getAddress(): Promise<string>;
    /** Public key of the getAddress() address, or of `address` (must belong to this wallet). x-only hex for Taproot. */
    getPublicKey(address?: string): Promise<string>;
    getAccounts(): Promise<string[]>;
    getBalance(): Promise<number>;
    getNetwork(): Promise<{ chain: string; network: 'mainnet' | 'testnet' }>;
    /** Returns a BIP-322 "simple" signature (base64). Defaults to the getAddress() address. */
    signMessage(
      message: string | { message: string; address?: string; type?: BitmapWalletSignatureType },
      options?: BitmapWalletSignatureType | { address?: string; type?: BitmapWalletSignatureType }
    ): Promise<string>;
    signPsbt(psbtBase64: string): Promise<string>;
    signPsbts(psbtHexs: string[], options?: any): Promise<string[]>;
    pushPsbt(psbtBase64: string): Promise<{ txid: string; hex: string }>;
    pushTx(rawHex: string): Promise<{ txid: string }>;
    switchNetwork(target: 'mainnet' | 'testnet'): Promise<boolean>;
    disconnect(): Promise<boolean>;
    switchAccount(sel: { profileId?: string; accountIndex?: number } | string | number): Promise<boolean>;
    getUtxos(): Promise<Array<{ txid: string; vout: number; value: number }>>;
    getInscriptions(): Promise<Array<{ txid: string; vout: number; inscriptions: any[] }>>;
    on(event: 'accountsChanged' | 'networkChanged', listener: (...args: any[]) => void): void;
    removeListener(event: string, listener: (...args: any[]) => void): void;
  }
  interface Window {
    bitmapWallet?: BitmapWalletProvider;
  }
}
