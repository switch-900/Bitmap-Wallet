# BitmapWallet

> **⚠️ WARNING: NOT READY FOR PRODUCTION - TESTING ONLY**  
> **DO NOT TRUST WITH REAL FUNDS. THIS IS EXPERIMENTAL SOFTWARE IN ACTIVE DEVELOPMENT.**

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
3. Load `dist/` as an unpacked extension in Chrome/Firefox
4. Open a demo page to test provider methods: `public/provider-demo.html`

## File Structure (abridged)
```
BitmapWallet/
├── public/
│   ├── provider-demo.html   # Single canonical demo for provider methods
│   └── manifest.json
├── src/
│   ├── background.ts
│   ├── popup/
│   │   ├── App.tsx
│   │   ├── WalletManager.tsx
│   │   ├── UtxoViewer.tsx
│   │   ├── AssetViewer.tsx
│   │   ├── TransactionBuilder.tsx
│   │   ├── WalletTabs.tsx
│   │   ├── OrdinalsTab.tsx
│   │   ├── RunesTab.tsx
│   │   ├── RareSatsTab.tsx
│   │   ├── AlkanesTab.tsx
│   │   ├── OtherOpsTab.tsx
│   │   └── SpendableTab.tsx
│   ├── utils/
│   │   ├── bitcoin.ts
│   │   ├── utxoFilter.js
│   │   └── api.ts
│   └── index.ts
├── package.json
├── tsconfig.json
└── README.md
```

## License
MIT

## Security
- Vault encryption: Mnemonic and optional BIP39 passphrase are encrypted locally using AES‑256‑GCM. Keys are derived from your password with PBKDF2‑SHA256 (200,000 iterations) and unique per‑vault salt and IV.
- Storage: Encrypted bundles are stored in `chrome.storage.local` (with localStorage fallback for non-extension contexts). The unlock state is tracked in `chrome.storage.session` only as a boolean flag.
- Memory handling: The mnemonic/passphrase exist only in component state while unlocked and are cleared on lock/reset and on auto-lock timeout.
- Auto-lock: Enabled by default (5 minutes). You can toggle it in Settings. This protects against unattended sessions, especially when the wallet is opened in a standalone window.
- Logging: Sensitive secrets are never logged. Please avoid adding any `console.log` of keys, seed, or mnemonics.
- Repo hygiene: Do not commit plaintext secrets. A local test file like `Teat wallt dets.txt` is ignored by `.gitignore`, but you should remove it from your machine if no longer needed.
