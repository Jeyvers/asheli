import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { savedDeals } from "../lib/saved";

export default function Home() {
  const navigate = useNavigate();
  const [num, setNum] = useState("");
  const deals = savedDeals();

  function open(e: FormEvent) {
    e.preventDefault();
    const id = num.replace(/\D/g, "");
    if (id) navigate(`/d/${id}`);
  }

  return (
    <>
      <section className="hero">
        <h1>Your money waits until your parcel arrives.</h1>
        <p className="lede">
          Buying from someone on Instagram or WhatsApp? Pay into Asheli instead of their account. The seller can see the
          money is there, sends the item, and gets paid when you confirm it arrived.
        </p>

        <figure className="lock lock--sample" aria-label="Example of a locked payment">
          <span className="lock__state">Locked</span>
          <span className="lock__amount">₦75,000</span>
          <span className="lock__for">for Ankara gown, size 12</span>
          <span className="lock__holder">Held by the escrow contract, not the seller</span>
        </figure>

        <Link to="/new" className="btn btn--primary">
          Create a payment link
        </Link>
        <p className="hint">For sellers. Takes a minute, then share the link in your chat.</p>
      </section>

      <section className="steps" aria-labelledby="how">
        <h2 id="how">How a deal goes</h2>
        <ol>
          <li>
            <p>
              <strong>The seller makes a payment link</strong> and drops it in the DM or WhatsApp chat.
            </p>
          </li>
          <li>
            <p>
              <strong>The buyer pays.</strong> The money locks on the Stellar network. Nobody, not even Asheli, can
            spend it.
            </p>
          </li>
          <li>
            <p>
              <strong>The seller sends the item</strong> and marks it sent.
            </p>
          </li>
          <li>
            <p>
              <strong>The buyer confirms it arrived</strong> and the seller is paid immediately.
            </p>
          </li>
        </ol>
        <div className="fallbacks">
          <p>
            <strong>Seller never sends it?</strong> When their time runs out, the buyer takes the money back.
          </p>
          <p>
            <strong>Buyer goes quiet?</strong> Once the checking time ends, the seller can collect.
          </p>
          <p>
            <strong>Something wrong with the item?</strong> Either side can report a problem. The money freezes until
            an Asheli reviewer decides who gets what.
          </p>
        </div>
      </section>

      <section className="find">
        <h2>Got a deal number?</h2>
        <form onSubmit={open} className="row">
          <label className="sr-only" htmlFor="dealnum">
            Deal number
          </label>
          <input
            id="dealnum"
            inputMode="numeric"
            placeholder="e.g. 14"
            value={num}
            onChange={(e) => setNum(e.target.value)}
          />
          <button className="btn btn--quiet" type="submit">
            Open deal
          </button>
        </form>

        {deals.length > 0 && (
          <>
            <h2>Deals on this phone</h2>
            <ul className="saved">
              {deals.map((d) => (
                <li key={d.id}>
                  <Link to={`/d/${d.id}`}>
                    <span>{d.title}</span>
                    <span className="saved__meta">
                      #{d.id}, {d.role === "seller" ? "selling" : d.role === "buyer" ? "buying" : "viewed"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}
