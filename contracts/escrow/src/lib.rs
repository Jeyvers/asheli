//! Asheli escrow contract.
//!
//! A seller (usually selling via Instagram or WhatsApp) opens a deal and shares
//! its link with a buyer. The buyer pays into this contract, and the money stays
//! locked here until one of these happens:
//!
//! * the buyer confirms delivery → seller is paid (minus the platform fee);
//! * the seller marked the item shipped and the buyer stayed silent for the whole
//!   inspection window → anyone can release payment to the seller;
//! * the seller never shipped within the shipping window → buyer can take a refund;
//! * the seller refunds voluntarily (e.g. out of stock);
//! * either side opened a dispute → the arbiter splits the money.
//!
//! Timers stop while a dispute is open, so neither side can run out the clock.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, BytesN, ContractExecutable, Env, String,
};

#[cfg(test)]
mod test;

/// Ledgers are ~5s, so ~17,280 per day.
const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

const BPS_DENOMINATOR: i128 = 10_000;
/// The platform fee can never be set above 5%.
pub const MAX_FEE_BPS: u32 = 500;

const HOUR: u64 = 3_600;
const DAY: u64 = 24 * HOUR;
pub const MIN_WINDOW: u64 = HOUR;
pub const MAX_SHIP_WINDOW: u64 = 30 * DAY;
pub const MAX_INSPECT_WINDOW: u64 = 14 * DAY;
pub const MAX_TITLE_LEN: u32 = 80;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    DealNotFound = 1,
    InvalidAmount = 2,
    InvalidWindow = 3,
    InvalidTitle = 4,
    TokenNotAllowed = 5,
    WrongStatus = 6,
    NotBuyer = 7,
    NotParty = 8,
    SellerCannotBuy = 9,
    TooEarly = 10,
    InvalidFee = 11,
    InvalidSplit = 12,
    DisputeWindowClosed = 13,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    /// Created by the seller, waiting for the buyer to pay.
    Open = 0,
    /// Buyer has paid; money is locked in the contract.
    Funded = 1,
    /// Seller says the item is on its way. The inspection clock is running.
    Shipped = 2,
    /// Seller has been paid.
    Completed = 3,
    /// Buyer has been refunded in full.
    Refunded = 4,
    /// A party raised a dispute; only the arbiter (or a conceding party) can settle it.
    Disputed = 5,
    /// Arbiter split the money.
    Resolved = 6,
    /// Seller withdrew the deal before anyone paid.
    Cancelled = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deal {
    pub id: u64,
    pub seller: Address,
    /// If set at creation only this address may pay; otherwise whoever pays becomes the buyer.
    pub buyer: Option<Address>,
    pub token: Address,
    pub amount: i128,
    /// Fee rate frozen at creation, so a later fee change never affects an existing deal.
    pub fee_bps: u32,
    pub title: String,
    /// Seconds the seller has, after payment, to mark the item shipped.
    pub ship_window: u64,
    /// Seconds the buyer has, after shipping, to confirm or dispute.
    pub inspect_window: u64,
    pub status: Status,
    pub created_at: u64,
    pub funded_at: u64,
    pub shipped_at: u64,
    pub closed_at: u64,
    pub disputed_by: Option<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub arbiter: Address,
    pub fee_to: Address,
    pub fee_bps: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    NextId,
    Token(Address),
    Deal(u64),
}

/// Emitted on every status change. Indexers and the web app can follow a deal from these.
#[contractevent(topics = ["deal"], data_format = "map")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DealUpdated {
    #[topic]
    pub id: u64,
    pub status: Status,
    pub to_seller: i128,
    pub to_buyer: i128,
    pub fee: i128,
}

#[contract]
pub struct Escrow;

#[contractimpl]
impl Escrow {
    pub fn __constructor(env: Env, admin: Address, arbiter: Address, fee_to: Address, fee_bps: u32) {
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, Error::InvalidFee);
        }
        let cfg = Config { admin, arbiter, fee_to, fee_bps };
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage().instance().set(&DataKey::NextId, &1u64);
    }

    // ---------------------------------------------------------------- seller

    /// Seller opens a deal. Pass `buyer` to lock the deal to one payer, or `None`
    /// so whoever opens the shared link and pays becomes the buyer.
    pub fn create_deal(
        env: Env,
        seller: Address,
        buyer: Option<Address>,
        token: Address,
        amount: i128,
        title: String,
        ship_window: u64,
        inspect_window: u64,
    ) -> u64 {
        seller.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        if title.len() == 0 || title.len() > MAX_TITLE_LEN {
            panic_with_error!(&env, Error::InvalidTitle);
        }
        if ship_window < MIN_WINDOW
            || ship_window > MAX_SHIP_WINDOW
            || inspect_window < MIN_WINDOW
            || inspect_window > MAX_INSPECT_WINDOW
        {
            panic_with_error!(&env, Error::InvalidWindow);
        }
        if !Self::is_token_allowed(env.clone(), token.clone()) {
            panic_with_error!(&env, Error::TokenNotAllowed);
        }
        if buyer.as_ref() == Some(&seller) {
            panic_with_error!(&env, Error::SellerCannotBuy);
        }

        let cfg = config(&env);
        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap();
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        bump_instance(&env);

        let deal = Deal {
            id,
            seller,
            buyer,
            token,
            amount,
            fee_bps: cfg.fee_bps,
            title,
            ship_window,
            inspect_window,
            status: Status::Open,
            created_at: now(&env),
            funded_at: 0,
            shipped_at: 0,
            closed_at: 0,
            disputed_by: None,
        };
        save(&env, &deal);
        emit(&env, &deal, 0, 0, 0);
        id
    }

    /// Seller withdraws a deal nobody has paid for yet.
    pub fn cancel(env: Env, id: u64) {
        let mut deal = load(&env, id);
        deal.seller.require_auth();
        expect_status(&env, &deal, &[Status::Open]);
        close(&env, &mut deal, Status::Cancelled, 0, 0, 0);
    }

    /// Seller says the item has left their hands. Starts the buyer's inspection clock.
    pub fn mark_shipped(env: Env, id: u64) {
        let mut deal = load(&env, id);
        deal.seller.require_auth();
        expect_status(&env, &deal, &[Status::Funded]);
        deal.status = Status::Shipped;
        deal.shipped_at = now(&env);
        save(&env, &deal);
        emit(&env, &deal, 0, 0, 0);
    }

    /// Seller sends the buyer's money back in full (out of stock, changed mind, or conceding a dispute).
    pub fn seller_refund(env: Env, id: u64) {
        let mut deal = load(&env, id);
        deal.seller.require_auth();
        expect_status(&env, &deal, &[Status::Funded, Status::Shipped, Status::Disputed]);
        refund_buyer(&env, &mut deal);
    }

    // ----------------------------------------------------------------- buyer

    /// Buyer pays. The money moves from the buyer into this contract and stays here.
    pub fn fund(env: Env, id: u64, buyer: Address) {
        buyer.require_auth();
        let mut deal = load(&env, id);
        expect_status(&env, &deal, &[Status::Open]);
        if buyer == deal.seller {
            panic_with_error!(&env, Error::SellerCannotBuy);
        }
        if let Some(expected) = &deal.buyer {
            if *expected != buyer {
                panic_with_error!(&env, Error::NotBuyer);
            }
        }
        token::Client::new(&env, &deal.token).transfer(
            &buyer,
            &env.current_contract_address(),
            &deal.amount,
        );
        deal.buyer = Some(buyer);
        deal.status = Status::Funded;
        deal.funded_at = now(&env);
        save(&env, &deal);
        emit(&env, &deal, 0, 0, 0);
    }

    /// Buyer has the item and is happy: pay the seller. Also how a buyer concedes a dispute.
    pub fn confirm_delivery(env: Env, id: u64) {
        let mut deal = load(&env, id);
        buyer_of(&env, &deal).require_auth();
        expect_status(&env, &deal, &[Status::Funded, Status::Shipped, Status::Disputed]);
        pay_seller(&env, &mut deal);
    }

    /// Seller never marked the item shipped within the shipping window: buyer takes the money back.
    pub fn refund_unshipped(env: Env, id: u64) {
        let mut deal = load(&env, id);
        buyer_of(&env, &deal).require_auth();
        expect_status(&env, &deal, &[Status::Funded]);
        if now(&env) <= deal.funded_at + deal.ship_window {
            panic_with_error!(&env, Error::TooEarly);
        }
        refund_buyer(&env, &mut deal);
    }

    // ------------------------------------------------------------ either side

    /// Buyer or seller freezes the deal for the arbiter. Stops all timers.
    pub fn open_dispute(env: Env, id: u64, by: Address) {
        by.require_auth();
        let mut deal = load(&env, id);
        expect_status(&env, &deal, &[Status::Funded, Status::Shipped]);
        if by != deal.seller && Some(&by) != deal.buyer.as_ref() {
            panic_with_error!(&env, Error::NotParty);
        }
        // A buyer cannot dispute after the inspection window closed: silence means acceptance.
        if deal.status == Status::Shipped && now(&env) > deal.shipped_at + deal.inspect_window {
            panic_with_error!(&env, Error::DisputeWindowClosed);
        }
        deal.status = Status::Disputed;
        deal.disputed_by = Some(by);
        save(&env, &deal);
        emit(&env, &deal, 0, 0, 0);
    }

    /// Anyone (usually the seller or a keeper bot) can release payment once the
    /// buyer let the inspection window pass without confirming or disputing.
    pub fn release_after_timeout(env: Env, id: u64) {
        let mut deal = load(&env, id);
        expect_status(&env, &deal, &[Status::Shipped]);
        if now(&env) <= deal.shipped_at + deal.inspect_window {
            panic_with_error!(&env, Error::TooEarly);
        }
        pay_seller(&env, &mut deal);
    }

    // --------------------------------------------------------------- arbiter

    /// Arbiter settles a dispute. `buyer_bps` is the buyer's share out of 10,000
    /// (10,000 = full refund, 0 = seller gets everything). Fee applies only to the seller's share.
    pub fn resolve(env: Env, id: u64, buyer_bps: u32) {
        let cfg = config(&env);
        cfg.arbiter.require_auth();
        let mut deal = load(&env, id);
        expect_status(&env, &deal, &[Status::Disputed]);
        if buyer_bps as i128 > BPS_DENOMINATOR {
            panic_with_error!(&env, Error::InvalidSplit);
        }
        let to_buyer = deal.amount * buyer_bps as i128 / BPS_DENOMINATOR;
        let seller_gross = deal.amount - to_buyer;
        let fee = seller_gross * deal.fee_bps as i128 / BPS_DENOMINATOR;
        let to_seller = seller_gross - fee;

        let tok = token::Client::new(&env, &deal.token);
        let me = env.current_contract_address();
        if to_buyer > 0 {
            tok.transfer(&me, &buyer_of(&env, &deal), &to_buyer);
        }
        if to_seller > 0 {
            tok.transfer(&me, &deal.seller, &to_seller);
        }
        if fee > 0 {
            tok.transfer(&me, &cfg.fee_to, &fee);
        }
        close(&env, &mut deal, Status::Resolved, to_seller, to_buyer, fee);
    }

    // ----------------------------------------------------------------- admin

    pub fn set_token(env: Env, token: Address, allowed: bool) {
        config(&env).admin.require_auth();
        let key = DataKey::Token(token);
        if allowed {
            env.storage().persistent().set(&key, &true);
            env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        } else {
            env.storage().persistent().remove(&key);
        }
    }

    /// Changes the fee for deals created from now on. Existing deals keep their rate.
    pub fn set_fee(env: Env, fee_bps: u32, fee_to: Address) {
        let mut cfg = config(&env);
        cfg.admin.require_auth();
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, Error::InvalidFee);
        }
        cfg.fee_bps = fee_bps;
        cfg.fee_to = fee_to;
        env.storage().instance().set(&DataKey::Config, &cfg);
    }

    pub fn set_arbiter(env: Env, arbiter: Address) {
        let mut cfg = config(&env);
        cfg.admin.require_auth();
        cfg.arbiter = arbiter;
        env.storage().instance().set(&DataKey::Config, &cfg);
    }

    pub fn set_admin(env: Env, admin: Address) {
        let mut cfg = config(&env);
        cfg.admin.require_auth();
        cfg.admin = admin;
        env.storage().instance().set(&DataKey::Config, &cfg);
    }

    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        config(&env).admin.require_auth();
        env.deployer().update_current_contract(ContractExecutable::Wasm(wasm_hash));
    }

    // ----------------------------------------------------------------- views

    pub fn get_deal(env: Env, id: u64) -> Deal {
        load(&env, id)
    }

    pub fn get_config(env: Env) -> Config {
        config(&env)
    }

    pub fn deal_count(env: Env) -> u64 {
        let next: u64 = env.storage().instance().get(&DataKey::NextId).unwrap();
        next - 1
    }

    pub fn is_token_allowed(env: Env, token: Address) -> bool {
        env.storage().persistent().has(&DataKey::Token(token))
    }
}

// -------------------------------------------------------------------- helpers

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn load(env: &Env, id: u64) -> Deal {
    match env.storage().persistent().get(&DataKey::Deal(id)) {
        Some(d) => d,
        None => panic_with_error!(env, Error::DealNotFound),
    }
}

fn save(env: &Env, deal: &Deal) {
    let key = DataKey::Deal(deal.id);
    env.storage().persistent().set(&key, deal);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    bump_instance(env);
}

fn expect_status(env: &Env, deal: &Deal, allowed: &[Status]) {
    if !allowed.contains(&deal.status) {
        panic_with_error!(env, Error::WrongStatus);
    }
}

fn buyer_of(env: &Env, deal: &Deal) -> Address {
    match &deal.buyer {
        Some(b) => b.clone(),
        None => panic_with_error!(env, Error::NotBuyer),
    }
}

fn emit(env: &Env, deal: &Deal, to_seller: i128, to_buyer: i128, fee: i128) {
    DealUpdated { id: deal.id, status: deal.status, to_seller, to_buyer, fee }.publish(env);
}

fn close(env: &Env, deal: &mut Deal, status: Status, to_seller: i128, to_buyer: i128, fee: i128) {
    deal.status = status;
    deal.closed_at = now(env);
    save(env, deal);
    emit(env, deal, to_seller, to_buyer, fee);
}

fn pay_seller(env: &Env, deal: &mut Deal) {
    let cfg = config(env);
    let fee = deal.amount * deal.fee_bps as i128 / BPS_DENOMINATOR;
    let to_seller = deal.amount - fee;
    let tok = token::Client::new(env, &deal.token);
    let me = env.current_contract_address();
    tok.transfer(&me, &deal.seller, &to_seller);
    if fee > 0 {
        tok.transfer(&me, &cfg.fee_to, &fee);
    }
    close(env, deal, Status::Completed, to_seller, 0, fee);
}

fn refund_buyer(env: &Env, deal: &mut Deal) {
    let buyer = buyer_of(env, deal);
    token::Client::new(env, &deal.token).transfer(&env.current_contract_address(), &buyer, &deal.amount);
    close(env, deal, Status::Refunded, 0, deal.amount, 0);
}
