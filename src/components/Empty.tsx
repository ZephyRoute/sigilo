import { Note } from "./ui";

export function NotConfigured(props: { state: "empty" | "invalid"; problems: string[] }) {
  return (
    <section className="panel" aria-labelledby="cfg-h" id="config">
      <h2 id="cfg-h">{props.state === "empty" ? "No election configured" : "Election configuration is invalid"}</h2>
      <ul>
        {props.problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p>
        Contract IDs are not built into the app because testnet resets invalidate them. Provide them in one of two ways, then
        reload.
      </p>
      <ol className="plain">
        <li>
          Copy <code>deployments.example.json</code> to <code>public/deployments.json</code> and fill in <code>election</code> and{" "}
          <code>verifier</code>.
        </li>
        <li>
          Or set <code>VITE_ELECTION_ID</code> and <code>VITE_VERIFIER_ID</code> (optionally <code>VITE_RPC_URL</code>,{" "}
          <code>VITE_NETWORK_PASSPHRASE</code>) in <code>.env.local</code>.
        </li>
      </ol>
      <Note title="Where do the IDs come from?">
        Run <code>bun run demo:testnet</code> (it prints both) or deploy with <code>npx ctg deploy</code> and follow{" "}
        <code>docs/deploy.md</code>. The proving files must come from the same <code>ctg zk build</code> as the deployed verifier
        key; see <code>docs/web.md</code>.
      </Note>
    </section>
  );
}
