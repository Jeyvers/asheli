import { NGN_RATE, TokenSymbol } from "./config";

const UNIT = 10_000_000n; // both tokens use 7 decimals on Stellar

export function toUnits(amount: number): bigint {
  return BigInt(Math.round(amount * 1e7));
}

export function fromUnits(units: bigint): number {
  return Number(units / UNIT) + Number(units % UNIT) / 1e7;
}

const naira = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 });

export function formatNaira(n: number): string {
  return naira.format(n);
}

export function unitsToNaira(units: bigint, sym: TokenSymbol): number {
  return fromUnits(units) * NGN_RATE[sym];
}

export function formatToken(units: bigint, sym: TokenSymbol): string {
  const n = fromUnits(units);
  return `${n.toLocaleString("en-NG", { maximumFractionDigits: sym === "USDC" ? 2 : 4 })} ${sym}`;
}

export function shortAddress(a: string): string {
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}

/** "2 days 4 hours", "35 minutes", or "now" */
export function formatDuration(secs: number): string {
  if (secs <= 0) return "now";
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (d > 0) return h > 0 ? `${part(d, "day")} ${part(h, "hour")}` : part(d, "day");
  if (h > 0) return m > 0 ? `${part(h, "hour")} ${part(m, "minute")}` : part(h, "hour");
  return part(Math.max(m, 1), "minute");
}
