import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { SUPPORT_WHATSAPP, explorerContract, explorerTx, tokenSymbol } from "../lib/config";
import * as escrow from "../lib/escrow";
import { Deal, FriendlyError, Status } from "../lib/escrow";
import { formatDuration, formatNaira, formatToken, shortAddress, unitsToNaira } from "../lib/format";
import { rememberDeal } from "../lib/saved";
import { useWallet } from "../lib/wallet";

type Role = "seller" | "buyer" | "would-be-buyer" | "viewer";

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const LOCK_LABEL: Record<Status, string> = {
  [Status.Open]: "Waiting for payment",
  [Status.Funded]: "Locked",
  [Status.Shipped]: "Locked",
  [Status.Disputed]: "Frozen for review",
  [Status.Completed]: "Paid to seller",
  [Status.Refunded]: "Returned to buyer",
  [Status.Resolved]: "Split by reviewer",
  [Status.Cancelled]: "Link cancelled",
};

const LOCK_TONE: Record<Status, string> = {
  [Status.Open]: "open",
  [Status.Funded]: "locked",
  [Status.Shipped]: "locked",
  [Status.Disputed]: "frozen",
  [Status.Completed]: "released",
  [Status.Refunded]: "returned",
  [Status.Resolved]: "returned",
  [Status.Cancelled]: "closed",
};

export default function DealPage() {
  const { id: idParam } = useParams();
  const [params] = useSearchParams();
  const { address, connect } = useWallet();
  const now = useNow();
  const [deal, setDeal] = useState<Deal | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<FriendlyError | null>(null);
  const [lastTx, setLastTx] = useState<{ label: string; hash?: string } | null>(null);

  const id = /^\d+$/.test(idParam ?? "") ? BigInt(idParam!) : null;

  const load = useCallback(async () => {
    if (id === null) return;
    try {
      const d = await escrow.getDeal(id);
      setDeal(d);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
    const t = setInterval(load, 20_000); // the other side may act while this page is open
    return () => clearInterval(t);
  }, [load]);

  const role: Role = !deal
    ? "viewer"
    : address === deal.seller
      ? "seller"
      : deal.buyer && address === deal.buyer
        ? "buyer"
        : deal.status === Status.Open && (!deal.buyer || !address)
          ? "would-be-buyer"
          : "viewer";

  useEffect(() => {
    if (deal) {
      rememberDeal({
        id: String(deal.id),
        title: deal.title,
        role: role === "seller" ? "seller" : role === "buyer" ? "buyer" : "viewer",
      });
    }
  }, [deal, role]);

  async function act(label: string, run: (who: string) => Promise<{ hash?: string }>) {
    setActionError(null);
    setBusy(label);
    try {
      const who = address ?? (await connect());
      const res = await run(who);
      setLastTx({ label, hash: res.hash });
      await load();
    } catch (e) {
      setActionError(e instanceof FriendlyError ? e : new FriendlyError((e as Error).message));
    } finally {
      setBusy(null);
    }
  }

  if (id === null) return <p className="empty">That isn't a deal number. <Link to="/">Go home</Link></p>;
  if (loadError && !deal)
    return (
      <div className="empty">
        <p>{loadError}</p>
        <button className="btn btn--quiet" onClick={load}>
          Try again
        </button>
      </div>
    );
  if (!deal) return <p className="empty" aria-busy>Opening deal #{String(id)}…</p>;

  const sym = tokenSymbol(deal.token);
  const naira = unitsToNaira(deal.amount, sym);
  const shipBy = Number(deal.funded_at + deal.ship_window);
  const checkBy = Number(deal.shipped_at + deal.inspect_window);
  const shipLate = deal.status === Status.Funded && now > shipBy;
  const checkOver = deal.status === Status.Shipped && now > checkBy;
  const disputedBySeller = deal.disputed_by === deal.seller;
  const tone = LOCK_TONE[deal.status];

  const act_ = (label: string, fn: (who: string, id: bigint) => Promise<{ hash?: string }>) => () =>
    act(label, (who) => fn(who, deal.id));

  return (
    <article className="deal">
      {params.get("new") && deal.status === Status.Open && role === "seller" && (
        <p className="notice">Your payment link is ready. Send it to your buyer.</p>
      )}

      <p className="deal__no">Deal #{String(deal.id)}</p>
      <h1 className="deal__title">{deal.title}</h1>

      <section className={`lock lock--${tone}`} aria-live="polite">
        <span className="lock__state">{LOCK_LABEL[deal.status]}</span>
        <span className="lock__amount">{formatNaira(naira)}</span>
        <span className="lock__for">{formatToken(deal.amount, sym)}</span>
        <span className="lock__holder">{holderLine(deal)}</span>
      </section>

      <Track deal={deal} now={now} />

      <section className="next" aria-labelledby="next-h">
        <h2 id="next-h" className="sr-only">
          What happens next
        </h2>
        <p className="next__text">{nextLine(deal, role, now)}</p>

        <div className="actions">
          {/* ---- Open ---- */}
          {deal.status === Status.Open && (role === "would-be-buyer" || role === "buyer") && (
            <button className="btn btn--primary" disabled={!!busy} onClick={act_("Paid", escrow.fund)}>
              {busy ? "Confirm in your wallet…" : `Pay ${formatNaira(naira)} into escrow`}
            </button>
          )}
          {deal.status === Status.Open && role === "seller" && <Share deal={deal} />}
          {deal.status === Status.Open && role === "seller" && (
            <Confirmable label="Cancel this link" busy={busy} onConfirm={act_("Link cancelled", escrow.cancelDeal)} />
          )}

          {/* ---- Funded ---- */}
          {deal.status === Status.Funded && role === "seller" && (
            <button className="btn btn--primary" disabled={!!busy} onClick={act_("Marked as sent", escrow.markShipped)}>
              I've sent it
            </button>
          )}
          {deal.status === Status.Funded && role === "buyer" && shipLate && (
            <button className="btn btn--primary" disabled={!!busy} onClick={act_("Refunded", escrow.refundUnshipped)}>
              Take my money back
            </button>
          )}

          {/* ---- Funded or Shipped, buyer ---- */}
          {(deal.status === Status.Funded || deal.status === Status.Shipped) && role === "buyer" && !checkOver && (
            <Confirmable
              label="I've received it. Pay the seller"
              confirmLabel="Tap again: the seller gets paid now"
              primary={deal.status === Status.Shipped}
              busy={busy}
              onConfirm={act_("Seller paid", escrow.confirmDelivery)}
            />
          )}

          {/* ---- Shipped, after the checking window: anyone may release ---- */}
          {checkOver && (
            <button
              className="btn btn--primary"
              disabled={!!busy}
              onClick={act_("Seller paid", escrow.releaseAfterTimeout)}
            >
              {role === "seller" ? "Collect my payment" : "Release payment to seller"}
            </button>
          )}

          {/* ---- Problems ---- */}
          {(deal.status === Status.Funded || (deal.status === Status.Shipped && !checkOver)) &&
            (role === "buyer" || role === "seller") && (
              <Confirmable
                label="Report a problem"
                confirmLabel="Tap again to freeze the money for review"
                busy={busy}
                onConfirm={act_("Problem reported", escrow.openDispute)}
              />
            )}
          {(deal.status === Status.Funded || deal.status === Status.Shipped || deal.status === Status.Disputed) &&
            role === "seller" && (
              <Confirmable
                label="Refund the buyer"
                confirmLabel="Tap again: the buyer gets everything back"
                busy={busy}
                onConfirm={act_("Refunded", escrow.sellerRefund)}
              />
            )}
          {deal.status === Status.Disputed && role === "buyer" && (
            <Confirmable
              label={disputedBySeller ? "Settle it: pay the seller" : "Withdraw my complaint and pay the seller"}
              confirmLabel="Tap again: the seller gets paid now"
              busy={busy}
              onConfirm={act_("Seller paid", escrow.confirmDelivery)}
            />
          )}
          {deal.status === Status.Disputed && SUPPORT_WHATSAPP && (role === "buyer" || role === "seller") && (
            <a
              className="btn btn--quiet"
              href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(`Deal #${deal.id}: `)}`}
              target="_blank"
              rel="noreferrer"
            >
              Send photos and chats to the reviewer
            </a>
          )}

          {role === "viewer" && !address && deal.status !== Status.Open && (
            <button className="btn btn--quiet" onClick={() => connect().catch(() => {})}>
              Connect wallet if this is your deal
            </button>
          )}
        </div>

        {busy && <p className="hint">Waiting for your wallet and the network…</p>}
        {actionError && (
          <p className="error" role="alert">
            {actionError.message}{" "}
            {actionError.link && (
              <a href={actionError.link} target="_blank" rel="noreferrer">
                Get it here
              </a>
            )}
          </p>
        )}
        {lastTx && !actionError && (
          <p className="ok-msg">
            {lastTx.label}.{" "}
            {lastTx.hash && (
              <a href={explorerTx(lastTx.hash)} target="_blank" rel="noreferrer">
                View on the Stellar network
              </a>
            )}
          </p>
        )}
      </section>

      <dl className="parties">
        <div>
          <dt>Seller</dt>
          <dd title={deal.seller}>
            {shortAddress(deal.seller)}
            {role === "seller" && " (you)"}
          </dd>
        </div>
        <div>
          <dt>Buyer</dt>
          <dd title={deal.buyer ?? undefined}>
            {deal.buyer ? shortAddress(deal.buyer) : "Whoever pays first"}
            {role === "buyer" && " (you)"}
          </dd>
        </div>
        <div>
          <dt>Fee</dt>
          <dd>{deal.fee_bps / 100}%, from the seller's payout only</dd>
        </div>
      </dl>

      <p className="fine">
        Naira amounts are estimates. The locked amount is {formatToken(deal.amount, sym)}.{" "}
        <a href={explorerContract} target="_blank" rel="noreferrer">
          Check the escrow contract yourself
        </a>
      </p>
    </article>
  );
}

// ---------------------------------------------------------------- pieces

function holderLine(d: Deal): string {
  switch (d.status) {
    case Status.Open:
      return "Nothing has been paid yet";
    case Status.Funded:
    case Status.Shipped:
      return "Held by the escrow contract. The seller can't touch it until the buyer confirms.";
    case Status.Disputed:
      return "Held by the escrow contract until a reviewer decides";
    case Status.Completed:
      return "Sent to the seller's wallet";
    case Status.Refunded:
      return "Sent back to the buyer's wallet";
    case Status.Resolved:
      return "Divided between buyer and seller";
    case Status.Cancelled:
      return "No money was involved";
  }
}

function nextLine(d: Deal, role: Role, now: number): string {
  const shipBy = Number(d.funded_at + d.ship_window);
  const checkBy = Number(d.shipped_at + d.inspect_window);
  const days = (s: bigint) => formatDuration(Number(s));
  switch (d.status) {
    case Status.Open:
      if (role === "seller") return "Share this link with your buyer. Nothing happens until they pay.";
      if (role === "would-be-buyer" || role === "buyer")
        return `When you pay, the money locks here. The seller has ${days(d.ship_window)} to send it, then you have ${days(d.inspect_window)} to check it.`;
      return "This deal is reserved for another buyer.";
    case Status.Funded:
      if (now > shipBy)
        return role === "buyer"
          ? "The seller didn't mark it sent in time. You can take your money back, or keep waiting."
          : role === "seller"
            ? "Your time to send has run out. Mark it sent now, or the buyer can take a refund."
            : "The seller's time to send has run out.";
      if (role === "seller")
        return `The buyer's money is locked. Send the item and tap "I've sent it" within ${formatDuration(shipBy - now)}.`;
      return `Paid. The seller has ${formatDuration(shipBy - now)} to send it.`;
    case Status.Shipped:
      if (now > checkBy) return "The checking time has ended without a complaint, so the seller can now be paid.";
      if (role === "buyer")
        return `The seller says it's on the way. Once it arrives and you're happy, confirm below. If you don't respond within ${formatDuration(checkBy - now)}, the seller gets paid.`;
      if (role === "seller")
        return `Marked sent. You'll be paid when the buyer confirms, or automatically claimable in ${formatDuration(checkBy - now)}.`;
      return "The item is on its way.";
    case Status.Disputed:
      return `A problem was reported by the ${d.disputed_by === d.seller ? "seller" : "buyer"}. The money is frozen and all timers have stopped until a reviewer decides, or one side settles.`;
    case Status.Completed:
      return "Done. The seller has been paid.";
    case Status.Refunded:
      return "Done. The buyer got their money back in full.";
    case Status.Resolved:
      return "Done. A reviewer divided the money between buyer and seller.";
    case Status.Cancelled:
      return "The seller cancelled this link before anyone paid.";
  }
}

function Track({ deal, now }: { deal: Deal; now: number }) {
  const s = deal.status;
  const paid = deal.funded_at > 0n;
  const sent = deal.shipped_at > 0n;
  const received = s === Status.Completed || s === Status.Resolved;
  const shipBy = Number(deal.funded_at + deal.ship_window);
  const checkBy = Number(deal.shipped_at + deal.inspect_window);
  const when = (t: bigint) =>
    new Date(Number(t) * 1000).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  const steps = [
    { label: "Paid", done: paid, note: paid ? when(deal.funded_at) : s === Status.Open ? "Waiting for buyer" : "" },
    {
      label: "Sent",
      done: sent,
      note: sent
        ? when(deal.shipped_at)
        : s === Status.Funded
          ? now > shipBy
            ? "Seller is late"
            : `Due in ${formatDuration(shipBy - now)}`
          : "",
    },
    {
      label: "Received",
      done: received,
      note: received
        ? when(deal.closed_at)
        : s === Status.Shipped
          ? now > checkBy
            ? "Checking time over"
            : `${formatDuration(checkBy - now)} to check`
          : "",
    },
  ];
  const ended = s === Status.Refunded || s === Status.Cancelled;

  return (
    <ol className={`track${ended ? " track--ended" : ""}`} aria-label="Deal progress">
      {steps.map((st, i) => (
        <li key={st.label} className={st.done ? "done" : ""} aria-current={!st.done && (i === 0 || steps[i - 1].done) ? "step" : undefined}>
          <span className="track__n" aria-hidden>
            {st.done ? "✓" : i + 1}
          </span>
          <span className="track__label">{st.label}</span>
          {st.note && <span className="track__note">{st.note}</span>}
        </li>
      ))}
    </ol>
  );
}

/** A button that needs a second tap, for actions that move money or freeze it. */
function Confirmable({
  label,
  confirmLabel = "Tap again to confirm",
  busy,
  primary,
  onConfirm,
}: {
  label: string;
  confirmLabel?: string;
  busy: string | null;
  primary?: boolean;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      className={`btn ${primary ? "btn--primary" : "btn--quiet"}${armed ? " btn--armed" : ""}`}
      disabled={!!busy}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
          timer.current = window.setTimeout(() => setArmed(false), 5000);
        }
      }}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}

function Share({ deal }: { deal: Deal }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/d/${deal.id}`;
  const text = `Pay for "${deal.title}" with Asheli. Your money stays locked until you confirm it arrived: ${url}`;
  const canShare = typeof navigator.share === "function";

  async function copy() {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }

  return (
    <div className="share">
      {canShare && (
        <button className="btn btn--primary" onClick={() => navigator.share({ text }).catch(() => {})}>
          Share payment link
        </button>
      )}
      <a
        className={`btn ${canShare ? "btn--quiet" : "btn--primary"}`}
        href={`https://wa.me/?text=${encodeURIComponent(text)}`}
        target="_blank"
        rel="noreferrer"
      >
        Send on WhatsApp
      </a>
      <button className="btn btn--quiet" onClick={copy}>
        {copied ? "Copied. Paste it in the Instagram DM" : "Copy link for Instagram"}
      </button>
    </div>
  );
}
