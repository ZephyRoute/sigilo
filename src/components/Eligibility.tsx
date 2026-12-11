import { REGISTRY, type Holder } from "../lib/inputs";
import type { Deployment } from "../lib/config";
import { Badge, Mono, Section, short } from "./ui";

const hex = (dec: string) => BigInt(dec).toString(16).padStart(64, "0");

export function Eligibility(props: { holder: Holder; onChainRoot: string | null | undefined; rootCount?: number; dep: Deployment; loadError?: string }) {
  const local = REGISTRY.rootHex;
  const chain = props.onChainRoot;
  const state = chain === undefined ? "loading" : chain === null ? "none" : chain === local ? "match" : "mismatch";
  return (
    <Section
      id="eligibility"
      step={2}
      title="Eligibility."
      sub="One root for everyone."
      lede="The registrar publishes one Merkle root of all eligible credentials. The voter holds the path from their leaf to that root."
    >
      <dl className="fields fields--roots">
        <div className="fields__wide">
          <dt>Registrar root used by this page</dt>
          <dd>
            <Mono full={local}>{local}</Mono>
          </dd>
        </div>
        <div className="fields__wide">
          <dt>Root currently posted in the election contract{props.rootCount !== undefined ? ` (${props.rootCount} posted)` : ""}</dt>
          <dd>
            {chain ? <Mono full={chain}>{chain}</Mono> : <span>{state === "loading" ? "reading…" : "none posted yet"}</span>}{" "}
            {state === "match" && <Badge tone="ok">matches</Badge>}
            {state === "mismatch" && <Badge tone="bad">differs</Badge>}
            {state === "none" && <Badge tone="warn">registrar has not posted a root</Badge>}
          </dd>
        </div>
      </dl>
      {state === "mismatch" && (
        <p role="alert" className="hint hint--bad">
          The contract holds a different root, so proofs from this page will fail with UnknownRoot. The registrar must post{" "}
          <code>{short(local, 10, 6)}</code> with <code>set_root</code>, or this election uses a different registry.
        </p>
      )}
      {props.loadError && <p role="alert" className="hint hint--bad">Could not read the election: {props.loadError}</p>}
      <h3>Merkle path for {props.holder.name.split(" ")[0]}</h3>
      <p className="muted">
        Ten levels, so up to 1,024 credentials. Each level mixes the running hash with one sibling; the side says which one is left.
        Siblings are private inputs to the proof and are never sent on chain.
      </p>
      <div className="tablewrap" tabIndex={0} role="region" aria-label="Merkle path, scrollable">
        <table>
          <caption className="sr">Merkle path of the selected holder</caption>
          <thead>
            <tr>
              <th scope="col">Level</th>
              <th scope="col">Voter node is</th>
              <th scope="col">Sibling hash</th>
            </tr>
          </thead>
          <tbody>
            {props.holder.path_siblings.map((s, i) => (
              <tr key={i}>
                <th scope="row">{i}</th>
                <td>{props.holder.path_index[i] ? "right" : "left"}</td>
                <td>
                  <Mono full={hex(s)}>{short(hex(s), 14, 10)}</Mono>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
