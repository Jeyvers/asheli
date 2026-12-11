# Contributing to Asheli

Thanks for helping. Asheli is an escrow contract on Stellar (Soroban) plus a mobile-first web app.

## Picking up an issue

1. Comment on the issue to ask for it, and wait to be assigned before starting.
2. Each issue lists acceptance criteria and the files involved. Ask in the issue if anything is unclear.
3. Keep one pull request per issue, and link it with `Closes #<number>`.

## Setup

Requirements: Rust with the `wasm32v1-none` target, `stellar` CLI 30+, Node 20+ and pnpm.

```sh
cargo test                  # contract tests
cd web && pnpm install
pnpm dev                    # runs against the current testnet deployment
```

You need the [Freighter](https://freighter.app) wallet on Testnet with a friendbot-funded account.

## Before opening a pull request

- Contract changes: `cargo test` passes, and new behaviour has a test in `contracts/escrow/src/test.rs`.
- Web changes: `pnpm exec tsc --noEmit` and `pnpm build` pass. Check the page at phone width.
- Don't commit secrets, `.env` files or build output.
- Describe what changed and how you tested it. Add a screenshot for UI changes.

## Layout

```
contracts/escrow/src/lib.rs    contract
contracts/escrow/src/test.rs   contract tests
web/src/pages                  Home, NewDeal, Deal screens
web/src/lib                    contract client, wallet, config
scripts/deploy-testnet.sh      testnet deploy
web/scripts/smoke.mjs          end-to-end testnet check
```
