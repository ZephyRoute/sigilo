// Hash routing, kept pure so it is unit tested.
/** `#audit` and `#audit/<contract id>` show the auditor page; every other hash is a section anchor of the voter page. */
export function parseRoute(hash: string): { view: "voter" | "audit"; contract?: string } {
  const m = /^#audit(?:\/([A-Z0-9]+))?\/?$/.exec(hash);
  return m ? { view: "audit", contract: m[1] } : { view: "voter" };
}
