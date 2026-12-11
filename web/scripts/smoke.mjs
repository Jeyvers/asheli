// Testnet smoke test: drives a deal through the same contract client the web app uses,
// signing with local keys instead of Freighter.
// Usage: SELLER_SECRET=S... BUYER_SECRET=S... node scripts/smoke.mjs
import { contract, Keypair } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";

const dep = JSON.parse(readFileSync(new URL("../src/generated/deployment.json", import.meta.url)));
const spec = new contract.Spec(dep.spec);

function client(secret) {
  const kp = Keypair.fromSecret(secret);
  const signer = contract.basicNodeSigner(kp, dep.networkPassphrase);
  return {
    address: kp.publicKey(),
    c: new contract.Client(spec, {
      contractId: dep.contractId,
      networkPassphrase: dep.networkPassphrase,
      rpcUrl: dep.rpcUrl,
      publicKey: kp.publicKey(),
      signTransaction: signer.signTransaction,
    }),
  };
}

const seller = client(process.env.SELLER_SECRET);
const buyer = client(process.env.BUYER_SECRET);
const step = async (label, p) => {
  const sent = await (await p).signAndSend();
  console.log(`✓ ${label}`, sent.result ?? "");
  return sent.result;
};

const id = await step(
  "create_deal (open to any buyer)",
  seller.c.create_deal({
    seller: seller.address,
    buyer: undefined,
    token: dep.tokens.XLM.id,
    amount: 25_0000000n,
    title: "Smoke test: Ankara fabric, 6 yards",
    ship_window: 86_400n,
    inspect_window: 86_400n,
  }),
);
await step("fund", buyer.c.fund({ id, buyer: buyer.address }));
await step("open_dispute by buyer", buyer.c.open_dispute({ id, by: buyer.address }));
await step("seller_refund (seller concedes)", seller.c.seller_refund({ id }));

const read = await new contract.Client(spec, { contractId: dep.contractId, networkPassphrase: dep.networkPassphrase, rpcUrl: dep.rpcUrl }).get_deal({ id });
const d = read.result;
console.log(`deal ${d.id}: status=${d.status} buyer=${d.buyer} disputed_by=${d.disputed_by} amount=${d.amount}`);
if (Number(d.status) !== 4) throw new Error("expected Refunded (4)");
console.log("smoke test passed");
