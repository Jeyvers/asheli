// Deals this browser created or opened, so people can find them again. Not a source of truth:
// every deal page reads its state from the contract.
const KEY = "asheli.deals";

export interface SavedDeal {
  id: string;
  title: string;
  role: "seller" | "buyer" | "viewer";
}

export function savedDeals(): SavedDeal[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function rememberDeal(d: SavedDeal) {
  const rest = savedDeals().filter((x) => x.id !== d.id);
  const prev = savedDeals().find((x) => x.id === d.id);
  // Never downgrade a known role to "viewer".
  const role = d.role === "viewer" && prev ? prev.role : d.role;
  localStorage.setItem(KEY, JSON.stringify([{ ...d, role }, ...rest].slice(0, 30)));
}
