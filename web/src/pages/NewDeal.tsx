import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { StrKey } from "@stellar/stellar-sdk";
import { FEE_BPS, NETWORK, NGN_RATE, TOKENS, TokenSymbol } from "../lib/config";
import { createDeal } from "../lib/escrow";
import { formatNaira, toUnits } from "../lib/format";
import { rememberDeal } from "../lib/saved";
import { useWallet } from "../lib/wallet";

const DAY = 86_400;
const SEND_OPTIONS = [1, 2, 3, 5, 7];
const CHECK_OPTIONS = [1, 2, 3];

export default function NewDeal() {
  const navigate = useNavigate();
  const { address, connect } = useWallet();
  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("");
  const [sym, setSym] = useState<TokenSymbol>("USDC");
  const [sendDays, setSendDays] = useState(3);
  const [checkDays, setCheckDays] = useState(2);
  const [buyer, setBuyer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const naira = Number(price.replace(/[^\d.]/g, "")) || 0;
  const tokenAmount = sym === "USDC" ? Math.round((naira / NGN_RATE[sym]) * 100) / 100 : naira / NGN_RATE[sym];
  const youGet = naira * (1 - FEE_BPS / 10_000);
  const buyerInvalid = buyer.trim() !== "" && !StrKey.isValidEd25519PublicKey(buyer.trim());

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!title.trim()) return setError("Say what you're selling so the buyer knows what they're paying for.");
    if (tokenAmount <= 0) return setError("Enter the price in naira.");
    if (buyerInvalid) return setError("That buyer wallet address isn't valid. It starts with G and is 56 characters.");
    setBusy(true);
    try {
      const seller = address ?? (await connect());
      const { result: id } = await createDeal(seller, {
        buyer: buyer.trim() || undefined,
        token: TOKENS[sym].id,
        amount: toUnits(tokenAmount),
        title: title.trim(),
        shipWindow: sendDays * DAY,
        inspectWindow: checkDays * DAY,
      });
      rememberDeal({ id: String(id), title: title.trim(), role: "seller" });
      navigate(`/d/${id}?new=1`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <h1>New payment link</h1>

      <label className="field">
        <span>What are you selling?</span>
        <input
          value={title}
          maxLength={80}
          placeholder="Ankara gown, size 12"
          onChange={(e) => setTitle(e.target.value)}
          required
        />
      </label>

      <label className="field">
        <span>Price</span>
        <div className="naira-input">
          <span aria-hidden>₦</span>
          <input
            inputMode="decimal"
            value={price}
            placeholder="75,000"
            onChange={(e) => setPrice(e.target.value)}
            required
          />
        </div>
      </label>

      <fieldset className="field">
        <legend>Buyer pays in</legend>
        <div className="segmented">
          {(Object.keys(TOKENS) as TokenSymbol[]).map((s) => (
            <label key={s} className={sym === s ? "on" : ""}>
              <input type="radio" name="sym" value={s} checked={sym === s} onChange={() => setSym(s)} />
              {s}
              {s === "XLM" && NETWORK !== "mainnet" && <small>easiest for testing</small>}
            </label>
          ))}
        </div>
      </fieldset>

      {naira > 0 && (
        <p className="quote">
          Buyer pays about{" "}
          <strong>
            {tokenAmount.toLocaleString("en-NG", { maximumFractionDigits: sym === "USDC" ? 2 : 4 })} {sym}
          </strong>
          . You receive about <strong>{formatNaira(youGet)}</strong> after Asheli's {FEE_BPS / 100}% fee.
          <small> Naira figures use a rate of {formatNaira(NGN_RATE[sym])} per {sym}.</small>
        </p>
      )}

      <fieldset className="field">
        <legend>You'll send it within</legend>
        <div className="chips">
          {SEND_OPTIONS.map((d) => (
            <label key={d} className={sendDays === d ? "on" : ""}>
              <input type="radio" name="send" checked={sendDays === d} onChange={() => setSendDays(d)} />
              {d} {d === 1 ? "day" : "days"}
            </label>
          ))}
        </div>
        <small>If you don't mark it sent in time, the buyer can take their money back.</small>
      </fieldset>

      <fieldset className="field">
        <legend>Buyer has this long to check it</legend>
        <div className="chips">
          {CHECK_OPTIONS.map((d) => (
            <label key={d} className={checkDays === d ? "on" : ""}>
              <input type="radio" name="check" checked={checkDays === d} onChange={() => setCheckDays(d)} />
              {d} {d === 1 ? "day" : "days"}
            </label>
          ))}
        </div>
        <small>Counted from when you mark it sent. If they stay quiet, you can collect after this.</small>
      </fieldset>

      <details className="field">
        <summary>Only let one wallet pay</summary>
        <label className="field">
          <span>Buyer's wallet address</span>
          <input
            value={buyer}
            placeholder="G…"
            spellCheck={false}
            autoCapitalize="off"
            aria-invalid={buyerInvalid}
            onChange={(e) => setBuyer(e.target.value)}
          />
        </label>
        <small>Leave empty and whoever opens your link first and pays becomes the buyer.</small>
      </details>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <button className="btn btn--primary" disabled={busy}>
        {busy ? "Confirm in your wallet…" : address ? "Create payment link" : "Connect wallet and create link"}
      </button>
    </form>
  );
}
