# vanity-taproot

Small CLI to brute-force vanity Taproot (P2TR) bech32m addresses.

## Build

```bash
cd tools/vanity-taproot
cargo build --release
```

## Run

Prefix match after `bc1p`/`tb1p`/`bcrt1p`:

```bash
cargo run --release -- --pattern dead --network bitcoin
```

Suffix match:

```bash
cargo run --release -- --pattern dead --suffix --network bitcoin
```

## Notes

- This generates random single-key Taproot addresses (not derived from an HD seed).
- Keep the printed secret/WIF private; anyone with it can spend funds.
- Vanity search cost grows exponentially with pattern length.
