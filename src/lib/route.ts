// Hash routing, kept pure so it is unit tested.
/** `#audit` and `#audit/<contract id>` show the auditor page, `#lab` the attack lab; every other hash is a section anchor of the voter page. */
export function parseRoute(hash: string): { view: "voter" | "audit" | "lab"; contract?: string } {
  if (/^#lab\/?$/.test(hash)) return { view: "lab" };
  const m = /^#audit(?:\/([A-Z0-9]+))?\/?$/.exec(hash);
  return m ? { view: "audit", contract: m[1] } : { view: "voter" };
}
