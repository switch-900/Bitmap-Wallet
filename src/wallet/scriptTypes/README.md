# Address types

Each address type the wallet supports is one **script type**: a branch family
of the HD tree with its own BIP43 purpose, its own way of turning a key into an
address, and its own way of signing. Taproot key-path (`p2tr`, BIP86) is the
only one today.

Nothing outside this directory calls type-specific code. `derivation.ts`,
`hdSigner.ts` and `messageSigning.ts` look the handler up with
`getHandler(scriptType)` and work through the `ScriptTypeHandler` interface
(`types.ts`):

| Member | What it does |
|:--|:--|
| `scriptType` | The id stored on every `AddressRecord` |
| `purpose` | First path level: `m/<purpose>'/<coin>'/<account>'/<branch>/<index>` |
| `deriveOutput(node, network)` | Address, scriptPubKey and public key for a BIP32 node |
| `matchesScript(script)` | Whether a scriptPubKey is an output of this type |
| `signPsbtInput(psbt, index, node)` | Sign one PSBT input with a derived node |
| `messageScheme` | Id of the message-signing scheme, returned to apps as `scheme` |

## Adding an address type

No new type should be added until its BIP is final and `bitcoinjs-lib` (or an
audited library) supports it. When that day comes:

1. **Name it.** Add the id to the `ScriptType` union in `../types.ts`, and its
   message scheme id to `MessageScheme` in `types.ts`.
2. **Write the handler.** Add `<type>.ts` here implementing `ScriptTypeHandler`.
   Use the purpose number from the type's derivation BIP. Keep the key hygiene
   of `p2tr.ts`: never store, log or serialise the node or anything derived
   from its private key.
3. **Register it.** Add it to `HANDLERS` in `index.ts`. TypeScript will refuse
   to compile until every `ScriptType` has a handler.
4. **Message signing.** Add a case for the new scheme to `signMessageForRecord`
   and `verifyMessageSignature` in `../messageSigning.ts`, with its signing
   module next to `../bip322.ts`. `proveAsset` then returns the new `scheme`
   for assets held at such addresses, with no further change.
5. **Derive and discover the new branch.** `deriveAddress`, `deriveAddressRange`
   and `deriveKeypair` already take a `scriptType` argument (default `'p2tr'`).
   What still assumes one type per account, and needs extending:
   - `addressDiscovery.ts` and `syncEngine.ts` scan only the default type. They
     need to scan each registered type's receive and change branches.
   - `WalletMeta` tracks one set of `lastUsed*`/`lastDerived*` indexes and one
     `derivationBase`. These need to become per script type.
   - `createEmptyWalletState` in `../types.ts` and the descriptor helpers in
     `derivation.ts` (`tr(...)`) are P2TR-specific.
   - Address pickers in `background.ts` (payment, ordinals, change) choose from
     all records by branch; decide which type new receive addresses use.
6. **Check the non-HD paths.** `src/utils/psbt/` and the send modals have their
   own P2TR checks (`detectInputTypeFromScript(...) === 'p2tr'`) for the legacy
   single-address flow. They ignore other types rather than break, but they will
   not sign them.
7. **Test.** Add the type's official vectors, extend
   `tests/scriptTypes.test.ts`, and keep `tests/fixtures/p2tr-golden.json`
   passing unchanged: adding a type must not move any existing address.

Cached `AddressRecord`s written before `scriptType` existed are read as
`'p2tr'` (`normalizeAddressRecord`), so existing wallets need no resync.
