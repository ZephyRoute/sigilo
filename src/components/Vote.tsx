import { useState } from "react";
import { REGISTRY, buildCircuitInput, formatDays, type Holder } from "../lib/inputs";
import { proofToBytes, signalsToBytes, SIGNAL_NAMES } from "../lib/encode";
import { nullifierOf } from "../lib/poseidon2";
import { explainChainError, parseWitnessError } from "../lib/errors";
import { simulateCast, submitCast, type ElectionParams, type SimResult } from "../lib/chain";
import type { Deployment } from "../lib/config";
import { currentDay } from "../lib/ledgerDay";
import { prove, type ProveResult } from "../lib/prove";
import { submitAnonymously } from "../lib/anon";
import { connectFreighter, signWithFreighter } from "../lib/wallet";
import { Badge, Mono, Note, Section, short } from "./ui";

type Phase = "idle" | "proving" | "simulating" | "funding" | "submitting";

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
  const [sentFrom, setSentFrom] = useState<{ account: string; anonymous: boolean } | null>(null);
  const [useWallet, setUseWallet] = useState(false);
  const busy = phase !== "idle";

  const reset = () => {
    setProved(null);
    setSim(null);
    setError(null);
    setTxHash(null);
    setSentFrom(null);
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
        today_days: BigInt((await currentDay(dep)).days),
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
      // The read-only source keeps the wallet address away from the RPC node unless the voter chose the wallet path.
      setSim(await simulateCast(dep, useWallet && account ? account : undefined, proofToBytes(proved.proof), signalsToBytes(proved.publicSignals)));
    } catch (e) {
      setError(explainChainError(e instanceof Error ? e.message : String(e)));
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

  async function submitAnon() {
    if (!proved) return;
    setPhase("funding");
    setError(null);
    try {
      const r = await submitAnonymously(dep, proofToBytes(proved.proof), signalsToBytes(proved.publicSignals), {
        onStage: (st) => setPhase(st),
      });
      setTxHash(r.hash);
      setSentFrom({ account: r.ephemeralAccount, anonymous: true });
      props.onTally();
    } catch (e) {
      setError(explainChainError(e instanceof Error ? e.message : String(e)));
    } finally {
      setPhase("idle");
    }
  }

  async function submit() {
    if (!proved || !account) return;
    setPhase("submitting");
    setError(null);
    try {
      const r = await submitCast(dep, account, proofToBytes(proved.proof), signalsToBytes(proved.publicSignals), (x) => signWithFreighter(x, account, dep.networkPassphrase));
      setTxHash(r.hash);
      setSentFrom({ account, anonymous: false });
      props.onTally();
    } catch (e) {
      setError(explainChainError(e instanceof Error ? e.message : String(e)));
    } finally {
      setPhase("idle");
    }
  }

  const choices = params?.choices ?? 2;
  return (
    <Section
      id="vote"
      step={3}
      title="The vote."
      sub="Proved here, counted once."
      lede="Pick a choice. The proof is generated here, in your browser, with snarkjs: the secret and birth date go into the witness and never leave this page. The demo holders are synthetic and their secrets are published in the repository, so they are not anonymous to anyone who reads it."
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
        {!useWallet && (
          <button type="button" className="btn btn--accent" onClick={submitAnon} disabled={busy || !proved}>
            {phase === "funding" ? "Funding a one-time account…" : phase === "submitting" ? "Submitting…" : "Submit anonymously"}
          </button>
        )}
        {useWallet &&
          (account ? (
            <button type="button" className="btn btn--accent" onClick={submit} disabled={busy || !proved}>
              {phase === "submitting" ? "Waiting for wallet…" : "Sign and submit with Freighter"}
            </button>
          ) : (
            <button type="button" className="btn btn--ghost" onClick={connect} disabled={busy}>
              Connect Freighter
            </button>
          ))}
      </div>
      <Note title="What anonymous submission does and does not hide">
        Your browser makes a one-time Stellar account, funds it from the testnet faucet, sends the vote from it and throws the key away.
        Your own wallet never appears in the transaction. It does <strong>not</strong> hide: the choice (public by design), when you vote,
        your network address from the RPC node and faucet, or the faucet funding that created the one-time account. A real deployment would use
        a fee-bump relayer; see docs/web.md.
      </Note>
      <label className="optin">
        <input type="checkbox" checked={useWallet} disabled={busy} onChange={(e) => setUseWallet(e.target.checked)} />
        <span>
          Submit with my connected wallet instead. <strong>This publicly links your wallet account to your vote.</strong>
        </span>
      </label>
      <p className="muted" aria-live="polite">
        {useWallet && account ? <>Connected as <Mono full={account}>{short(account, 6, 6)}</Mono>. </> : "Simulation is read-only: nothing is signed or paid. "}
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
            {sentFrom && (
              <>
                {" "}sent from {sentFrom.anonymous ? "one-time account" : "your wallet"} <Mono full={sentFrom.account}>{short(sentFrom.account, 6, 6)}</Mono>
                {sentFrom.anonymous ? ", whose key is now discarded." : ", which is now publicly linked to this vote."}
              </>
            )}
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
