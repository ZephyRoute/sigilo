import { useState } from "react";
import { REGISTRY, buildCircuitInput, formatDays, todayDays, type Holder } from "../lib/inputs";
import { proofToBytes, signalsToBytes, SIGNAL_NAMES } from "../lib/encode";
import { nullifierOf } from "../lib/poseidon2";
import { parseWitnessError } from "../lib/errors";
import { simulateCast, submitCast, type ElectionParams, type SimResult } from "../lib/chain";
import type { Deployment } from "../lib/config";
import { prove, type ProveResult } from "../lib/prove";
import { connectFreighter, signWithFreighter } from "../lib/wallet";
import { Badge, Mono, Section, short } from "./ui";

type Phase = "idle" | "proving" | "simulating" | "submitting";

export function Vote(props: {
  holder: Holder;
  params?: ElectionParams;
  dep: Deployment;
  tally?: number[];
  onTally: () => void;
}) {
  const { holder, params, dep } = props;
  const [choice, setChoice] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [proved, setProved] = useState<ProveResult | null>(null);
  const [sim, setSim] = useState<SimResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const busy = phase !== "idle";

  const reset = () => {
    setProved(null);
    setSim(null);
    setError(null);
    setTxHash(null);
  };

  async function generate() {
    if (!params) return;
    reset();
    setPhase("proving");
    try {
      const nullifier = nullifierOf(BigInt(holder.secret), params.election_id).toString();
      const input = buildCircuitInput(holder, REGISTRY.root, nullifier, {
        election_id: params.election_id,
        vote: BigInt(choice),
        min_birth_cutoff_days: BigInt(params.min_birth_cutoff_days),
        required_nationality: BigInt(params.required_nationality),
        today_days: BigInt(todayDays()),
      });
      const r = await prove(input);
      setProved(r);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const w = parseWitnessError(msg);
      setError(w ? `No proof can be made for this holder. The circuit refused: ${w.exact} (${w.constraint}).` : msg);
    } finally {
      setPhase("idle");
    }
  }

  async function simulateOnly() {
    if (!proved) return;
    setPhase("simulating");
    setError(null);
    try {
      setSim(await simulateCast(dep, account ?? undefined, proofToBytes(proved.proof), signalsToBytes(proved.publicSignals)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPhase("idle");
    }
  }

  async function connect() {
    setError(null);
    try {
      setAccount(await connectFreighter(dep.networkPassphrase));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function submit() {
    if (!proved || !account) return;
    setPhase("submitting");
    setError(null);
    try {
      const r = await submitCast(dep, account, proofToBytes(proved.proof), signalsToBytes(proved.publicSignals), (x) => signWithFreighter(x, account, dep.networkPassphrase));
      setTxHash(r.hash);
      props.onTally();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPhase("idle");
    }
  }

  const choices = params?.choices ?? 2;
  return (
    <Section
      id="vote"
      step={3}
      title="Vote"
      lede="Pick a choice. The proof is generated here, in your browser, with snarkjs. Your secret and birth date are never sent anywhere."
    >
      <fieldset className="choices" disabled={busy}>
        <legend>Choice</legend>
        {Array.from({ length: choices }, (_, i) => (
          <label key={i} className={`choice ${choice === i ? "is-on" : ""}`}>
            <input type="radio" name="choice" checked={choice === i} onChange={() => { setChoice(i); reset(); }} />
            <span>Option {i}</span>
            <small>tally {props.tally ? props.tally[i] : "…"}</small>
          </label>
        ))}
      </fieldset>

      <div className="actions">
        <button type="button" className="btn" onClick={generate} disabled={busy || !params}>
          {phase === "proving" ? "Proving…" : "Generate proof in browser"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={simulateOnly} disabled={busy || !proved}>
          {phase === "simulating" ? "Simulating…" : "Simulate cast_vote (read-only)"}
        </button>
        {account ? (
          <button type="button" className="btn btn--accent" onClick={submit} disabled={busy || !proved}>
            {phase === "submitting" ? "Waiting for wallet…" : "Sign and submit with Freighter"}
          </button>
        ) : (
          <button type="button" className="btn btn--ghost" onClick={connect} disabled={busy}>
            Connect Freighter
          </button>
        )}
      </div>
      <p className="muted" aria-live="polite">
        {account ? <>Connected as <Mono full={account}>{short(account, 6, 6)}</Mono>. </> : "Read-only mode: nothing is signed or paid. "}
        Simulation runs the same contract code against current ledger state.
      </p>

      <div aria-live="polite" className="results">
        {error && <p role="alert" className="hint hint--bad">{error}</p>}
        {proved && (
          <div className="result">
            <p>
              <Badge tone="ok">proof ready</Badge> in <strong>{(proved.ms / 1000).toFixed(2)} s</strong> (witness and Groth16 proving,
              {" "}locally verified: {proved.verifiedLocally ? "yes" : "no"}).
            </p>
            <details>
              <summary>Public signals sent with the proof</summary>
              <dl className="signals">
                {proved.publicSignals.map((s, i) => (
                  <div key={i}>
                    <dt>{i} {SIGNAL_NAMES[i]}</dt>
                    <dd>
                      <Mono full={s}>{short(s, 18, 8)}</Mono>
                      {i === 4 || i === 6 ? <small> ({formatDays(s)})</small> : null}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          </div>
        )}
        {sim && (
          <p className="result">
            {sim.ok ? (
              <>
                <Badge tone="ok">simulation accepted</Badge> the contract would record this vote
                {sim.instructions ? <>, using about {(sim.instructions / 1e6).toFixed(1)}M CPU instructions</> : null}.
              </>
            ) : (
              <>
                <Badge tone="bad">simulation rejected</Badge> <code>{sim.parsed.exact}</code> {sim.parsed.name}. {sim.parsed.plain}
              </>
            )}
          </p>
        )}
        {txHash && (
          <p className="result">
            <Badge tone="ok">vote recorded</Badge>{" "}
            <a href={`${dep.explorerBase}/tx/${txHash}`} rel="noreferrer noopener" target="_blank">
              transaction {short(txHash, 8, 8)}
            </a>
          </p>
        )}
      </div>

      <h3>Tally, read from the contract</h3>
      <div className="tally" role="group" aria-label="Tally per choice">
        {props.tally
          ? props.tally.map((n, i) => (
              <div key={i}>
                <span className="tally__n">{n}</span>
                <span className="tally__l">Option {i}</span>
              </div>
            ))
          : <p className="muted">reading…</p>}
        <button type="button" className="btn btn--ghost" onClick={props.onTally}>Refresh</button>
      </div>
    </Section>
  );
}
