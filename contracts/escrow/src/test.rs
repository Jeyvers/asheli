#![cfg(test)]
extern crate std;

use super::*;
use crate::Error;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env, String,
};

const PRICE: i128 = 50_000_0000000; // 50,000 units with 7 decimals
const SHIP: u64 = 3 * DAY;
const INSPECT: u64 = 2 * DAY;
const FEE_BPS: u32 = 100; // 1%

struct Setup<'a> {
    env: Env,
    escrow: EscrowClient<'a>,
    token: TokenClient<'a>,
    seller: Address,
    buyer: Address,
    arbiter: Address,
    fee_to: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);

    let admin = Address::generate(&env);
    let arbiter = Address::generate(&env);
    let fee_to = Address::generate(&env);
    let seller = Address::generate(&env);
    let buyer = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token = TokenClient::new(&env, &sac.address());
    StellarAssetClient::new(&env, &sac.address()).mint(&buyer, &(PRICE * 3));

    let id = env.register(Escrow, (&admin, &arbiter, &fee_to, FEE_BPS));
    let escrow = EscrowClient::new(&env, &id);
    escrow.set_token(&sac.address(), &true);

    Setup { env, escrow, token, seller, buyer, arbiter, fee_to }
}

fn new_deal(s: &Setup) -> u64 {
    s.escrow.create_deal(
        &s.seller,
        &None,
        &s.token.address,
        &PRICE,
        &String::from_str(&s.env, "Ankara gown, size 12"),
        &SHIP,
        &INSPECT,
    )
}

fn advance(env: &Env, secs: u64) {
    let t = env.ledger().timestamp();
    env.ledger().set_timestamp(t + secs);
}

fn fee() -> i128 {
    PRICE * FEE_BPS as i128 / 10_000
}

#[test]
fn happy_path_buyer_confirms() {
    let s = setup();
    let id = new_deal(&s);
    assert_eq!(id, 1);
    assert_eq!(s.escrow.get_deal(&id).status, Status::Open);

    s.escrow.fund(&id, &s.buyer);
    assert_eq!(s.token.balance(&s.escrow.address), PRICE);
    assert_eq!(s.token.balance(&s.buyer), PRICE * 2);
    let d = s.escrow.get_deal(&id);
    assert_eq!(d.status, Status::Funded);
    assert_eq!(d.buyer, Some(s.buyer.clone()));

    s.escrow.mark_shipped(&id);
    assert_eq!(s.escrow.get_deal(&id).status, Status::Shipped);

    s.escrow.confirm_delivery(&id);
    assert_eq!(s.escrow.get_deal(&id).status, Status::Completed);
    assert_eq!(s.token.balance(&s.seller), PRICE - fee());
    assert_eq!(s.token.balance(&s.fee_to), fee());
    assert_eq!(s.token.balance(&s.escrow.address), 0);
}

#[test]
fn seller_cannot_release_funds_early() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    s.escrow.mark_shipped(&id);
    advance(&s.env, INSPECT); // exactly at the edge: still too early
    assert_eq!(s.escrow.try_release_after_timeout(&id), Err(Ok(Error::TooEarly.into())));
    assert_eq!(s.token.balance(&s.escrow.address), PRICE);
}

#[test]
fn silent_buyer_releases_after_inspection_window() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    s.escrow.mark_shipped(&id);
    advance(&s.env, INSPECT + 1);
    s.escrow.release_after_timeout(&id);
    assert_eq!(s.escrow.get_deal(&id).status, Status::Completed);
    assert_eq!(s.token.balance(&s.seller), PRICE - fee());
}

#[test]
fn buyer_refunded_if_seller_never_ships() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    assert_eq!(s.escrow.try_refund_unshipped(&id), Err(Ok(Error::TooEarly.into())));
    advance(&s.env, SHIP + 1);
    s.escrow.refund_unshipped(&id);
    assert_eq!(s.escrow.get_deal(&id).status, Status::Refunded);
    assert_eq!(s.token.balance(&s.buyer), PRICE * 3);
    assert_eq!(s.token.balance(&s.fee_to), 0);
}

#[test]
fn cannot_refund_unshipped_after_shipping() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    s.escrow.mark_shipped(&id);
    advance(&s.env, SHIP + 1);
    assert_eq!(s.escrow.try_refund_unshipped(&id), Err(Ok(Error::WrongStatus.into())));
}

#[test]
fn seller_voluntary_refund() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    s.escrow.seller_refund(&id);
    assert_eq!(s.escrow.get_deal(&id).status, Status::Refunded);
    assert_eq!(s.token.balance(&s.buyer), PRICE * 3);
}

#[test]
fn dispute_freezes_timeout_and_arbiter_splits() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    s.escrow.mark_shipped(&id);
    s.escrow.open_dispute(&id, &s.buyer);
    let d = s.escrow.get_deal(&id);
    assert_eq!(d.status, Status::Disputed);
    assert_eq!(d.disputed_by, Some(s.buyer.clone()));

    // Timer no longer lets the seller grab the money.
    advance(&s.env, INSPECT + 1);
    assert_eq!(s.escrow.try_release_after_timeout(&id), Err(Ok(Error::WrongStatus.into())));

    // Arbiter: 30% back to buyer, 70% to seller less fee on that 70%.
    s.escrow.resolve(&id, &3_000);
    let to_buyer = PRICE * 3 / 10;
    let seller_gross = PRICE - to_buyer;
    let f = seller_gross * FEE_BPS as i128 / 10_000;
    assert_eq!(s.escrow.get_deal(&id).status, Status::Resolved);
    assert_eq!(s.token.balance(&s.buyer), PRICE * 2 + to_buyer);
    assert_eq!(s.token.balance(&s.seller), seller_gross - f);
    assert_eq!(s.token.balance(&s.fee_to), f);
    assert_eq!(s.token.balance(&s.escrow.address), 0);
    let _ = s.arbiter;
}

#[test]
fn buyer_can_concede_dispute() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    s.escrow.open_dispute(&id, &s.seller);
    s.escrow.confirm_delivery(&id);
    assert_eq!(s.escrow.get_deal(&id).status, Status::Completed);
}

#[test]
fn cannot_dispute_after_inspection_window() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    s.escrow.mark_shipped(&id);
    advance(&s.env, INSPECT + 1);
    assert_eq!(
        s.escrow.try_open_dispute(&id, &s.buyer),
        Err(Ok(Error::DisputeWindowClosed.into()))
    );
}

#[test]
fn outsider_cannot_dispute() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.fund(&id, &s.buyer);
    let stranger = Address::generate(&s.env);
    assert_eq!(s.escrow.try_open_dispute(&id, &stranger), Err(Ok(Error::NotParty.into())));
}

#[test]
fn reserved_buyer_only() {
    let s = setup();
    let other = Address::generate(&s.env);
    let id = s.escrow.create_deal(
        &s.seller,
        &Some(other.clone()),
        &s.token.address,
        &PRICE,
        &String::from_str(&s.env, "iPhone 13"),
        &SHIP,
        &INSPECT,
    );
    assert_eq!(s.escrow.try_fund(&id, &s.buyer), Err(Ok(Error::NotBuyer.into())));
}

#[test]
fn cannot_fund_twice_or_self_buy() {
    let s = setup();
    let id = new_deal(&s);
    assert_eq!(s.escrow.try_fund(&id, &s.seller), Err(Ok(Error::SellerCannotBuy.into())));
    s.escrow.fund(&id, &s.buyer);
    assert_eq!(s.escrow.try_fund(&id, &s.buyer), Err(Ok(Error::WrongStatus.into())));
}

#[test]
fn cancel_only_before_payment() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.cancel(&id);
    assert_eq!(s.escrow.get_deal(&id).status, Status::Cancelled);

    let id2 = new_deal(&s);
    s.escrow.fund(&id2, &s.buyer);
    assert_eq!(s.escrow.try_cancel(&id2), Err(Ok(Error::WrongStatus.into())));
}

#[test]
fn rejects_bad_input() {
    let s = setup();
    let title = String::from_str(&s.env, "Shoes");
    let t = &s.token.address;
    assert_eq!(
        s.escrow.try_create_deal(&s.seller, &None, t, &0, &title, &SHIP, &INSPECT),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(
        s.escrow.try_create_deal(&s.seller, &None, t, &PRICE, &title, &60, &INSPECT),
        Err(Ok(Error::InvalidWindow.into()))
    );
    assert_eq!(
        s.escrow.try_create_deal(&s.seller, &None, t, &PRICE, &String::from_str(&s.env, ""), &SHIP, &INSPECT),
        Err(Ok(Error::InvalidTitle.into()))
    );
    let junk = Address::generate(&s.env);
    assert_eq!(
        s.escrow.try_create_deal(&s.seller, &None, &junk, &PRICE, &title, &SHIP, &INSPECT),
        Err(Ok(Error::TokenNotAllowed.into()))
    );
}

#[test]
fn fee_change_does_not_touch_existing_deals() {
    let s = setup();
    let id = new_deal(&s);
    s.escrow.set_fee(&500, &s.fee_to);
    s.escrow.fund(&id, &s.buyer);
    s.escrow.confirm_delivery(&id);
    assert_eq!(s.token.balance(&s.fee_to), fee()); // still 1%
    assert_eq!(s.escrow.try_set_fee(&501, &s.fee_to), Err(Ok(Error::InvalidFee.into())));
}

#[test]
fn only_seller_can_ship() {
    // Check that marking shipped asks for the seller's signature and nobody else's.
    let s = setup();
    s.escrow.fund(&new_deal(&s), &s.buyer);
    s.escrow.mark_shipped(&1);
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.seller);
}
