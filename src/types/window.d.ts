export {}; // ensure this file is a module

declare global {
  interface BitmapWalletProvider {
    request<T = any>(args: { method: string; params?: any }): Promise<T>;
    connect(scope?: string[]): Promise<boolean>;
    requestAccounts(): Promise<string[]>;
    getAddress(): Promise<string>;
    getPublicKey(): Promise<string>;
    getAccounts(): Promise<string[]>;
    getBalance(): Promise<number>;
    getNetwork(): Promise<{ chain: string; network: 'mainnet' | 'testnet' }>;
    signMessage(message: string): Promise<string>;
    signPsbt(psbtBase64: string): Promise<string>;
    signPsbts(psbtHexs: string[], options?: any): Promise<string[]>;
    pushPsbt(psbtBase64: string): Promise<{ txid: string; hex: string }>;
    pushTx(rawHex: string): Promise<{ txid: string }>;
    switchNetwork(target: 'mainnet' | 'testnet'): Promise<boolean>;
    disconnect(): Promise<boolean>;
    switchAccount(sel: { profileId?: string; accountIndex?: number } | string | number): Promise<boolean>;
    getUtxos(): Promise<Array<{ txid: string; vout: number; value: number }>>;
    getInscriptions(): Promise<Array<{ txid: string; vout: number; inscriptions: any[] }>>;
    getRareSats(): Promise<Array<{ txid: string; vout: number; hasRareSats: boolean }>>;
    on(event: 'accountsChanged' | 'networkChanged', listener: (...args: any[]) => void): void;
    removeListener(event: string, listener: (...args: any[]) => void): void;
  }
  interface Window {
    bitmapWallet?: BitmapWalletProvider;
  }
}
