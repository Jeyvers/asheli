import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { connectWallet, existingWallet } from "./escrow";

interface WalletState {
  address: string | null;
  connect: () => Promise<string>;
}

const Ctx = createContext<WalletState>({ address: null, connect: async () => "" });

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    existingWallet().then(setAddress);
  }, []);
  const connect = useCallback(async () => {
    const a = await connectWallet();
    setAddress(a);
    return a;
  }, []);
  return <Ctx.Provider value={{ address, connect }}>{children}</Ctx.Provider>;
}

export const useWallet = () => useContext(Ctx);
