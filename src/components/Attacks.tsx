import { useState } from "react";
import { ATTACKS, runAttack, type AttackId, type AttackOutcome } from "../lib/attacks";
import type { ElectionParams } from "../lib/chain";
import type { Deployment } from "../lib/config";
import { prove } from "../lib/prove";
import { Badge, Section } from "./ui";

export function Attacks(props: { dep: Deployment; params?: ElectionParams }) {
  const [out, setOut] = useState<Partial<Record<AttackId, AttackOutcome | { error: string }>>>({});
  const [running, setRunning] = useState<AttackId | null>(null);

  async function run(id: AttackId) {
    if (!props.params) return;
    setRunning(id);
    try {
      const r = await runAttack(id, { dep: props.dep, params: props.params, prove });
      setOut((o) => ({ ...o, [id]: r }));
    } catch (e) {
      setOut((o) => ({ ...o, [id]: { error: e instanceof Error ? e.message : String(e) } }));
    } finally {
      setRunning(null);
    }
  }

  return (
    <Section
      id="attacks"
      step={4}
      title="Try to cheat."
      sub="The contract says no."
      lede="Try to cheat. Each button builds a malicious input and runs it against the live election by simulation: nothing is submitted and no fee is paid. The error shown is what the contract or the circuit actually returned."
    >
      <ul className="attacks">
        {ATTACKS.map((a) => {
          const r = out[a.id];
          const done = r && !("error" in r) ? r : undefined;
          return (
            <li key={a.id} className="attack">
              <div className="attack__head">
                <h3>{a.title}</h3>
                <button type="button" className="btn" disabled={running !== null || !props.params} onClick={() => run(a.id)}>
                  {running === a.id ? "Running…" : "Run attack"}
                </button>
              </div>
              <dl className="why">
                <dt>What is being proven</dt>
                <dd>{a.proves}</dd>
                <dt>Why it fails</dt>
                <dd>{a.whyFails}</dd>
                <dt>Expected</dt>
                <dd><code>{a.expects}</code></dd>
              </dl>
              <div aria-live="polite" className="attack__out">
                {r && "error" in r && <p role="alert" className="hint hint--bad">Could not run: {r.error}</p>}
                {done && (
                  <div className={`verdict ${done.rejected ? "verdict--ok" : "verdict--warn"}`}>
                    <p>
                      <Badge tone={done.rejected ? "ok" : "warn"}>{done.rejected ? "rejected" : "not rejected"}</Badge>{" "}
                      <code className="exact">{done.exact}</code> <strong>{done.name}</strong>
                    </p>
                    {done.lines.map((l) => (
                      <p key={l}>{l}</p>
                    ))}
                    {done.raw && done.raw !== done.exact && (
                      <details>
                        <summary>Raw response</summary>
                        <pre>{done.raw}</pre>
                      </details>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
