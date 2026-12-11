import { Link, Route, Routes } from "react-router-dom";
import { useWallet } from "./lib/wallet";
import { shortAddress } from "./lib/format";
import { NETWORK } from "./lib/config";
import Home from "./pages/Home";
import NewDeal from "./pages/NewDeal";
import DealPage from "./pages/Deal";

export default function App() {
  const { address, connect } = useWallet();
  return (
    <div className="shell">
      <header className="bar">
        <Link to="/" className="wordmark" aria-label="Asheli home">
          asheli
        </Link>
        {address ? (
          <span className="wallet-chip" title={address}>
            <span className="dot" aria-hidden /> {shortAddress(address)}
          </span>
        ) : (
          <button className="link-btn" onClick={() => connect().catch(() => {})}>
            Connect wallet
          </button>
        )}
      </header>
      {NETWORK !== "mainnet" && (
        <p className="testnet">Test network: no real money moves here.</p>
      )}
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/new" element={<NewDeal />} />
          <Route path="/d/:id" element={<DealPage />} />
          <Route path="*" element={<p className="empty">This page doesn't exist. <Link to="/">Go home</Link></p>} />
        </Routes>
      </main>
    </div>
  );
}
