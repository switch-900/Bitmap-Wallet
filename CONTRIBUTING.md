# Contributing

Thanks for helping improve BitmapWallet.

## Development Setup

- Node.js 18+ recommended

Commands:

- `npm install`
- `npm run build` (production build to `dist/`)
- `npm run build:watch` (development watch build)

## Loading the extension

1. Build: `npm run build`
2. In Chrome: `chrome://extensions` → enable Developer Mode
3. Click **Load unpacked** and select the **project root** folder (the one containing `manifest.json`)

## Pull Requests

- Keep changes focused and easy to review.
- Avoid committing build artifacts (`dist/`, `release/`).
- Do not add or log sensitive material (mnemonics, seeds, private keys, passcodes).
- If you change any RPC/provider method shape, update docs under `docs/`.

## Security

If you believe you found a vulnerability, see `SECURITY.md`.
