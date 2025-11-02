# LaserEyes adapter for BitmapWallet

This shows how to wire LaserEyes `WalletProvider` to the `window.bitmapWallet` provider implemented by this extension, including OKX-compatible multi-PSBT signing.

```ts
import * as bitcoin from 'bitcoinjs-lib'

export class BitmapWalletLaserEyesProvider /* extends WalletProvider */ {
  // Inject stores via ctor in your app
  constructor(private stores: any) {}

  async connect(): Promise<boolean> {
    await (window as any).bitmapWallet.connect(['accounts'])
    const [addr] = await (window as any).bitmapWallet.requestAccounts()
    // set into your store as needed
    this.stores.$store.setKey('address', addr)
    // If you track pubkey, derive or request separately
    return true
  }

  async requestAccounts(): Promise<string[]> {
    return (window as any).bitmapWallet.requestAccounts()
  }

  async getNetwork(): Promise<'mainnet' | 'testnet'> {
    const n = await (window as any).bitmapWallet.getNetwork()
    return n?.network === 'testnet' ? 'testnet' : 'mainnet'
  }

  async signMessage(message: string): Promise<string> {
    return (window as any).bitmapWallet.signMessage(message)
  }

  async signPsbt(opts: { psbtHex?: string; psbtBase64?: string; autoFinalized?: boolean }) {
    let base64 = opts.psbtBase64
    if (!base64 && opts.psbtHex) {
      base64 = Buffer.from(opts.psbtHex, 'hex').toString('base64')
    }
    if (!base64) throw new Error('Provide psbtHex or psbtBase64')
    const signedB64 = await (window as any).bitmapWallet.signPsbt(base64)
    const signedHex = Buffer.from(signedB64, 'base64').toString('hex')
    // Optionally finalize client-side if required; the wallet may already finalize on push
    return { signedPsbtHex: signedHex, signedPsbtBase64: signedB64 }
  }

  async signPsbts(opts: { psbtHexs: string[]; options?: Array<{ autoFinalized?: boolean }> }): Promise<string[]> {
    // OKX-compatible: our provider exposes signPsbts(hex[])
    return (window as any).bitmapWallet.signPsbts(opts.psbtHexs, opts.options)
  }

  async pushPsbt(tx: string): Promise<string> {
    // Accepts psbt in base64 or hex; background recognizes both
    const res = await (window as any).bitmapWallet.pushPsbt(tx)
    return res.txid
  }
}
```

Notes:
- `signPsbts(psbtHexs[, options])` accepts an array of PSBT hex strings and returns an array of signed PSBT hex strings (OKX-style).
- `pushPsbt(psbt)` accepts either PSBT base64 or hex and returns `{ txid, hex }`.
- For single `signPsbt`, convert between hex/base64 as needed for your SDK.
