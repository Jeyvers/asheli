import deployment from "../generated/deployment.json";

export type TokenSymbol = "USDC" | "XLM";

export const NETWORK = deployment.network;
export const NETWORK_PASSPHRASE = deployment.networkPassphrase;
export const RPC_URL = deployment.rpcUrl;
export const CONTRACT_ID = deployment.contractId;
export const SPEC = deployment.spec;
export const TOKENS = deployment.tokens as Record<TokenSymbol, { id: string; decimals: number }>;

/**
 * Naira per token, used only to show estimates. These are placeholders set from env:
 * wire a real rate feed before mainnet. The contract never sees naira, only token units.
 */
export const NGN_RATE: Record<TokenSymbol, number> = {
  USDC: Number(import.meta.env.VITE_NGN_PER_USDC ?? 1500),
  XLM: Number(import.meta.env.VITE_NGN_PER_XLM ?? 400),
};

export const FEE_BPS = 100;
export const SUPPORT_WHATSAPP: string | undefined = import.meta.env.VITE_SUPPORT_WHATSAPP;

export function tokenSymbol(id: string): TokenSymbol {
  return (Object.keys(TOKENS) as TokenSymbol[]).find((s) => TOKENS[s].id === id) ?? "USDC";
}

export const explorerTx = (hash: string) => `https://stellar.expert/explorer/${NETWORK}/tx/${hash}`;
export const explorerContract = `https://stellar.expert/explorer/${NETWORK}/contract/${CONTRACT_ID}`;
