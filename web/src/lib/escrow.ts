import { contract } from "@stellar/stellar-sdk";
import * as freighter from "@stellar/freighter-api";
import { CONTRACT_ID, NETWORK_PASSPHRASE, RPC_URL, SPEC } from "./config";

export enum Status {
  Open = 0,
  Funded = 1,
  Shipped = 2,
  Completed = 3,
  Refunded = 4,
  Disputed = 5,
  Resolved = 6,
  Cancelled = 7,
}

export interface Deal {
  id: bigint;
  seller: string;
  buyer: string | null;
  token: string;
  amount: bigint;
  fee_bps: number;
  title: string;
  ship_window: bigint;
  inspect_window: bigint;
  status: Status;
  created_at: bigint;
  funded_at: bigint;
  shipped_at: bigint;
  closed_at: bigint;
  disputed_by: string | null;
}

const spec = new contract.Spec(SPEC);

/* eslint-disable @typescript-eslint/no-explicit-any */
type Methods = Record<string, (args?: any) => Promise<contract.AssembledTransaction<any>>>;

function client(publicKey?: string): Methods {
  return new contract.Client(spec, {
    contractId: CONTRACT_ID,
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    publicKey,
    signTransaction: async (xdr, opts) => {
      const res = await freighter.signTransaction(xdr, {
        networkPassphrase: NETWORK_PASSPHRASE,
        address: opts?.address ?? publicKey,
      });
      if (res.error) throw new Error(res.error.message ?? "Wallet refused to sign");
      return res;
    },
  }) as unknown as Methods;
}

// ------------------------------------------------------------------ wallet

export async function connectWallet(): Promise<string> {
  const { isConnected } = await freighter.isConnected();
  if (!isConnected) throw new FriendlyError("Install the Freighter wallet to continue.", "https://freighter.app");
  const res = await freighter.requestAccess();
  if (res.error || !res.address) throw new FriendlyError("Wallet connection was cancelled.");
  return res.address;
}

export async function existingWallet(): Promise<string | null> {
  try {
    const { isAllowed } = await freighter.isAllowed();
    if (!isAllowed) return null;
    const { address } = await freighter.getAddress();
    return address || null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------- reads

function normalise(raw: any): Deal {
  return {
    ...raw,
    buyer: raw.buyer ?? null,
    disputed_by: raw.disputed_by ?? null,
    status: Number(raw.status) as Status,
  };
}

export async function getDeal(id: bigint): Promise<Deal> {
  try {
    const tx = await client().get_deal({ id });
    return normalise(tx.result);
  } catch (e) {
    throw toFriendly(e);
  }
}

// ------------------------------------------------------------------ writes

export interface Sent<T = unknown> {
  result: T;
  hash?: string;
}

async function send<T>(who: string, method: string, args: Record<string, unknown>): Promise<Sent<T>> {
  try {
    const tx = await client(who)[method](args);
    const sent = await tx.signAndSend();
    return { result: sent.result as T, hash: sent.sendTransactionResponse?.hash };
  } catch (e) {
    throw toFriendly(e, method);
  }
}

export const createDeal = (
  seller: string,
  a: { buyer?: string; token: string; amount: bigint; title: string; shipWindow: number; inspectWindow: number },
) =>
  send<bigint>(seller, "create_deal", {
    seller,
    buyer: a.buyer || undefined,
    token: a.token,
    amount: a.amount,
    title: a.title,
    ship_window: BigInt(a.shipWindow),
    inspect_window: BigInt(a.inspectWindow),
  });

export const fund = (who: string, id: bigint) => send(who, "fund", { id, buyer: who });
export const markShipped = (who: string, id: bigint) => send(who, "mark_shipped", { id });
export const confirmDelivery = (who: string, id: bigint) => send(who, "confirm_delivery", { id });
export const refundUnshipped = (who: string, id: bigint) => send(who, "refund_unshipped", { id });
export const sellerRefund = (who: string, id: bigint) => send(who, "seller_refund", { id });
export const openDispute = (who: string, id: bigint) => send(who, "open_dispute", { id, by: who });
export const releaseAfterTimeout = (who: string, id: bigint) => send(who, "release_after_timeout", { id });
export const cancelDeal = (who: string, id: bigint) => send(who, "cancel", { id });

// ------------------------------------------------------------------ errors

export class FriendlyError extends Error {
  constructor(message: string, public link?: string) {
    super(message);
  }
}

const CONTRACT_ERRORS: Record<number, string> = {
  1: "This payment link doesn't exist. Check the link with the seller.",
  2: "Enter a price above zero.",
  3: "Pick a delivery and inspection time between 1 hour and 30 days.",
  4: "Give the item a name of up to 80 characters.",
  5: "That currency isn't accepted yet.",
  6: "This deal has moved on since you opened it. Refresh to see where it stands.",
  7: "This deal is reserved for a different buyer's wallet.",
  8: "Only the buyer or seller can report a problem on this deal.",
  9: "You can't pay into your own deal. Switch to the buyer's wallet.",
  10: "It's too early for that. Check the timer on the deal.",
  11: "Fee is out of range.",
  12: "Split is out of range.",
  13: "The inspection time has ended, so the seller can now be paid. Problems can't be reported any more.",
};

/** Methods that move tokens, where codes 10 and 13 may come from the token contract instead of ours. */
const PAYOUTS = new Set(["confirm_delivery", "release_after_timeout", "seller_refund", "refund_unshipped"]);

function toFriendly(e: unknown, method?: string): Error {
  if (e instanceof FriendlyError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  const code = Number(msg.match(/Error\(Contract, #(\d+)\)/)?.[1] ?? NaN);
  // Stellar asset contract: 10 = not enough balance, 13 = no trustline.
  if (method === "fund" && code === 10)
    return new FriendlyError("Your wallet doesn't have enough to cover this payment.");
  if (method === "fund" && code === 13)
    return new FriendlyError("Your wallet needs to accept this currency first. Add it in Freighter, then try again.");
  if (method && PAYOUTS.has(method) && code === 13)
    return new FriendlyError("The receiving wallet hasn't added this currency yet. Ask them to add it in Freighter; the money stays safely locked until then.");
  if (CONTRACT_ERRORS[code]) return new FriendlyError(CONTRACT_ERRORS[code]);
  if (/balance|insufficient|underfunded|resulting balance/i.test(msg))
    return new FriendlyError("Your wallet doesn't have enough to cover this payment and the network fee.");
  if (/not found|account.*does not exist|404/i.test(msg))
    return new FriendlyError("This wallet hasn't been activated on the network yet. Add some XLM to it first.");
  if (/declin|reject|cancel|denied/i.test(msg)) return new FriendlyError("You cancelled the request in your wallet.");
  console.error(e);
  return new FriendlyError("The network didn't accept that. Wait a moment and try again.");
}
