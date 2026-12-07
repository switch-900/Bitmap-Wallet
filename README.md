⚠️ WARNING: NOT READY FOR PRODUCTION - TESTING ONLY
DO NOT TRUST WITH REAL FUNDS. THIS IS EXPERIMENTAL SOFTWARE IN ACTIVE DEVELOPMENT. 

# BitmapWallet

> **Security notice:** This is experimental wallet software.
> Do not use with real funds unless you have reviewed the code and understand the risks.

A lightweight browser extension Bitcoin wallet for Taproot, Ordinals, Bitmaps, and more. No backend required—uses public APIs only.

## Features
- Create/import wallet (BIP39 mnemonic, Taproot address)
- Fetch and filter UTXOs using mempool.space and ordinals.com
- Display assets: inscriptions, runes, rare sats, bitmaps, parcels
- Sign and broadcast transactions
- Modular tabbed UI for asset types
 - Auto-lock on inactivity (configurable)

## Setup
1. `npm install`
2. `npm run build`
3. Load the **project root folder** (the one containing `manifest.json`) as an unpacked extension in Chrome.
4. (Optional) Open `public/provider-demo.html` to test provider methods.

## Packaging

- `npm run package` → creates `release/BitmapWallet.zip` containing `manifest.json`, `public/`, and `dist/`.

## File Structure (abridged)
```
BitmapWallet/
├── manifest.json
├── public/
│   ├── App.html
│   └── provider-demo.html
├── src/
│   ├── background.ts
│   ├── content/
│   ├── inpage/
│   ├── popup/
│   └── utils/
├── package.json
├── tsconfig.json
└── README.md
```

## License
MIT (see `LICENSE`)

## Security
- Vault encryption: Mnemonic and optional BIP39 passphrase are encrypted locally using AES‑256‑GCM. Keys are derived from your password with PBKDF2‑SHA256 (200,000 iterations) and unique per‑vault salt and IV.
- Storage: Encrypted bundles are stored in `chrome.storage.local`. `localStorage` fallback is intentionally restricted so vault keys cannot be persisted to arbitrary website origins.
- Memory handling: The mnemonic/passphrase exist only in component state while unlocked and are cleared on lock/reset and on auto-lock timeout.
- Auto-lock: Enabled by default (5 minutes). You can toggle it in Settings. This protects against unattended sessions, especially when the wallet is opened in a standalone window.
- Logging: Sensitive secrets are never logged. Please avoid adding any `console.log` of keys, seed, or mnemonics.
- Repo hygiene: Do not commit plaintext secrets or test mnemonics.
