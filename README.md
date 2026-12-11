# Asheli

On-chain escrow for people buying and selling through Instagram and WhatsApp in Nigeria.
The buyer pays into a Stellar smart contract instead of the seller's account. The money
stays locked until the buyer confirms the item arrived.

```
contracts/escrow   Soroban contract (Rust): the escrow rules, with tests
web                Mobile-first web app (Vite + React): payment links and deal pages
scripts            Testnet deploy
```

## How a deal works

| Status | Who acts | What they can do |
|---|---|---|
| Open | seller | Share the link, or `cancel` |
| Open | buyer | `fund`: money moves into the contract |
| Funded | seller | `mark_shipped`, `seller_refund`, `open_dispute` |
| Funded | buyer | `confirm_delivery`, `open_dispute`; `refund_unshipped` after the shipping window |
| Shipped | buyer | `confirm_delivery` or `open_dispute` within the inspection window |
| Shipped | anyone | `release_after_timeout` once the inspection window passes with no complaint |
| Disputed | arbiter | `resolve(buyer_bps)` splits the money; timers are frozen |
| Disputed | either side | Concede: buyer `confirm_delivery`, seller `seller_refund` |

The fee (1% at deploy, capped at 5% in the contract) comes only out of what the seller receives,
and is frozen per deal at creation. Refunds carry no fee. Only allowlisted tokens are accepted
(USDC and XLM on testnet), so nobody can make a deal in a look-alike token.

## Run it

Requirements: Rust with the `wasm32v1-none` target, `stellar` CLI 30+, Node 20+ and pnpm.

```sh
cargo test                       # 16 contract tests
./scripts/deploy-testnet.sh      # build, deploy, allowlist tokens, write web/src/generated/deployment.json
cd web && pnpm install && pnpm dev
```

To use the app you need the [Freighter](https://freighter.app) wallet set to Testnet, with an
account funded by friendbot. Pick **XLM** when creating a deal to test without a USDC trustline.

`web/scripts/smoke.mjs` runs a deal on testnet through the same client the app uses:

```sh
SELLER_SECRET=S... BUYER_SECRET=S... node web/scripts/smoke.mjs
```

## Current testnet deployment

- Contract: `CBXKNGVWIUMVFSZRIIN7L3HKUGHDATV4DZ2QWX6Y7DPHQE75NDBLGZQ6`
- Admin, arbiter and fee recipient: the local `asheli-admin` key (one key, testnet only)

## Before mainnet

- **Wallet onboarding.** Most buyers won't install a browser-extension wallet. Look at passkey
  smart wallets or embedded wallets so a buyer can pay from a phone with no seed phrase.
- **Naira in and out.** Connect a Stellar anchor (SEP-24) that supports NGN, so buyers pay by bank
  transfer and sellers cash out to a Nigerian bank account.
- **Exchange rate.** `VITE_NGN_PER_USDC` is a fixed placeholder for on-screen estimates. Replace it
  with a live rate, and show the rate on the payment screen.
- **Arbiter key.** Move the arbiter and admin to separate multisig accounts, and build a review tool
  that collects photos and chat screenshots for disputes.
- **Seller payout trustline.** A USDC payout fails if the seller's wallet hasn't added USDC. The money
  stays locked and can be retried, but check for the trustline when a seller creates a link.
- **Keeper.** Run a small job that calls `release_after_timeout` for expired deals, so sellers
  don't have to come back to collect.
- **Notifications.** WhatsApp messages when a deal is paid, sent or disputed.
- **Security audit** of the contract.
- **Bundle size.** The app is about 220 KB gzipped, mostly the Stellar SDK. Code-split it for buyers
  on mobile data.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
