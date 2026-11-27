import { useEffect, useRef, useState } from "react";
import { runChecks, summarize, type Check } from "../lib/audit";
import { loadAuditSnapshot, type AuditLoad } from "../lib/auditChain";
import { TESTNET, type Deployment } from "../lib/config";
import { Badge, Mono, Note, Section, short } from "./ui";

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const TONE = { pass: "ok", fail: "bad", unknown: "warn" } as const;
const WORD = { pass: "pass", fail: "fail", unknown: "not conclusive" } as const;

export function Auditor(props: { dep?: Deployment; initialId?: string }) {
  const base: Deployment = props.dep ?? { election: "", verifier: "", ...TESTNET };
  const [id, setId] = useState(props.initialId ?? props.dep?.election ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ load: AuditLoad; dep: Deployment } | null>(null);
  const ran = useRef(false);

  const valid = CONTRACT_ID.test(id.trim());

  async function run(contract = id.trim()) {
    if (!CONTRACT_ID.test(contract)) return;
    setBusy(true);
    setError(null);
    setResult(null);
    const dep = { ...base, election: contract };
    try {
      setResult({ load: await loadAuditSnapshot(dep), dep });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  // Open from a link (#audit/<id>) or from the configured election: verify once on arrival.
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const start = (props.initialId ?? props.dep?.election ?? "").trim();
    if (CONTRACT_ID.test(start)) void run(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const checks = result ? runChecks(result.load.snapshot) : [];
  const sum = summarize(checks);

  return (
    <>
      <section className="hero hero--audit" aria-labelledby="audit-h">
        <p className="kicker">Auditor</p>
        <h1 id="audit-h">Check an election from chain data alone.</h1>
        <p className="hero__lede">
          No wallet and no trust in this page&apos;s author: it reads the election contract, its verifier and its events from a public
          Stellar RPC node, recomputes the totals in your browser, and shows what passed, what failed and where the evidence is.
        </p>
      </section>

      <Section id="audit-input" title="Election contract" lede="A contract ID starting with C. Defaults to the election this app is configured for.">
        <form
          className="auditform"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <label htmlFor="audit-id">Election contract ID</label>
          <div className="auditform__row">
            <input
              id="audit-id"
              className="input"
              value={id}
              onChange={(e) => setId(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={id.trim() !== "" && !valid}
              aria-describedby="audit-id-hint"
              placeholder="C..."
            />
            <button type="submit" className="btn btn--accent" disabled={!valid || busy}>
              {busy ? "Reading chain…" : "Verify"}
            </button>
          </div>
          <p id="audit-id-hint" className={id.trim() !== "" && !valid ? "hint hint--bad" : "muted"}>
            {id.trim() !== "" && !valid ? "Not a contract address: expected C followed by 55 characters." : `Reads from ${base.rpcUrl}.`}
          </p>
        </form>
      </Section>

      <div aria-live="polite">
        {busy && <p role="status" className="muted">Reading contract state and events…</p>}
        {error && (
          <p role="alert" className="hint hint--bad">
            Could not audit this contract: {error}. It may not be an election contract on this network, or testnet may have reset.
          </p>
        )}
      </div>

      {result && (
        <>
          <Section id="audit-result" title="Checks" lede="Each check is recomputed here from the values below. Not conclusive means the data needed to decide is no longer on the node, which is different from a pass.">
            <p className="auditsum" role="status">
              <Badge tone="ok">{sum.pass} pass</Badge> <Badge tone={sum.fail ? "bad" : "neutral"}>{sum.fail} fail</Badge>{" "}
              <Badge tone={sum.unknown ? "warn" : "neutral"}>{sum.unknown} not conclusive</Badge>
            </p>
            <ol className="checks">
              {checks.map((c) => (
                <CheckRow key={c.id} c={c} explorer={result.dep.explorerBase} />
              ))}
            </ol>
          </Section>

          <Section id="audit-data" title="Data read from the chain">
            <Facts load={result.load} dep={result.dep} />
          </Section>
        </>
      )}

      <Note title="Scope of this audit">
        A pass here means the contract state is internally consistent and its verifier pins the committed key. It does not re-verify the
        proofs, and it cannot tell who is eligible: that is up to the registrar roots listed above. Event history is limited to what the
        RPC node retains.
      </Note>
    </>
  );
}

function CheckRow({ c, explorer }: { c: Check; explorer: string }) {
  return (
    <li className={`check check--${c.status}`}>
      <div className="check__head">
        <Badge tone={TONE[c.status]}>{WORD[c.status]}</Badge>
        <h3>{c.title}</h3>
      </div>
      <p>{c.detail}</p>
      {c.evidence.length > 0 && (
        <ul className="evidence" aria-label={`Evidence for ${c.title}`}>
          {c.evidence.map((e, i) => (
            <li key={i}>
              {e.label}
              {e.ledger !== undefined && <> at ledger {e.ledger}</>}
              {e.txHash && (
                <>
                  {" "}
                  <a href={`${explorer}/tx/${e.txHash}`} target="_blank" rel="noreferrer noopener">
                    tx {short(e.txHash, 6, 6)}
                  </a>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Facts({ load, dep }: { load: AuditLoad; dep: Deployment }) {
  const s = load.snapshot;
  const link = (kind: "contract", id: string) => (
    <a href={`${dep.explorerBase}/${kind}/${id}`} target="_blank" rel="noreferrer noopener">
      <Mono full={id}>{short(id, 8, 8)}</Mono>
    </a>
  );
  return (
    <>
      <dl className="fields">
        <div><dt>Election contract</dt><dd>{link("contract", dep.election)}</dd></div>
        <div><dt>Election id</dt><dd>{s.electionId.toString()}</dd></div>
        <div><dt>Verifier</dt><dd>{link("contract", s.verifier)}</dd></div>
        <div><dt>Choices</dt><dd>{s.choices}</dd></div>
        <div><dt>Tally</dt><dd>{s.tally.map((n, i) => `${i}: ${n}`).join(", ")}</dd></div>
        <div><dt>Nullifiers seen in events</dt><dd>{s.votes ? new Set(s.votes.map((v) => v.nullifier)).size : "unavailable"}</dd></div>
        <div className="fields__wide"><dt>vk_hash() on chain</dt><dd><Mono full={s.chainVkHash ?? ""}>{s.chainVkHash ?? "unavailable"}</Mono></dd></div>
        <div className="fields__wide"><dt>SHA-256 of tests/deployed/vk.json, computed here</dt><dd><Mono full={s.referenceVkHash}>{s.referenceVkHash}</Mono></dd></div>
      </dl>
      <h3>Root history ({s.rootCount})</h3>
      <div className="tablewrap">
        <table>
          <caption className="sr">Roots registered by the registrar, in order</caption>
          <thead><tr><th scope="col">Index</th><th scope="col">Root</th><th scope="col">Ledger</th></tr></thead>
          <tbody>
            {s.roots.map((r, i) => {
              const e = s.rootEvents?.find((x) => x.index === i);
              return (
                <tr key={i}>
                  <td>{i}</td>
                  <td><Mono full={r ?? ""}>{r ? short(r, 14, 10) : "unavailable"}</Mono></td>
                  <td>{e ? <a href={`${dep.explorerBase}/tx/${e.txHash}`} target="_blank" rel="noreferrer noopener">{e.ledger}</a> : "not in node history"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <h3>Vote events ({s.votes?.length ?? 0})</h3>
      {load.eventsError && <p className="hint hint--bad" role="alert">Events could not be read: {load.eventsError}</p>}
      {s.votes && s.votes.length === 0 && !load.eventsError && <p className="muted">No vote_cast events in the node&apos;s history.</p>}
      {s.votes && s.votes.length > 0 && (
        <div className="tablewrap">
          <table>
            <caption className="sr">vote_cast events of this election</caption>
            <thead><tr><th scope="col">Ledger</th><th scope="col">Choice</th><th scope="col">Nullifier</th><th scope="col">Transaction</th></tr></thead>
            <tbody>
              {s.votes.map((v, i) => (
                <tr key={i}>
                  <td>{v.ledger}</td>
                  <td>{v.choice}</td>
                  <td><Mono full={v.nullifier}>{short(v.nullifier, 12, 8)}</Mono></td>
                  <td><a href={`${dep.explorerBase}/tx/${v.txHash}`} target="_blank" rel="noreferrer noopener">{short(v.txHash, 8, 6)}</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted">
        {load.ledgers.oldest !== null
          ? `Event window read: ledger ${load.ledgers.oldest} to ${load.ledgers.latest}. ${s.historyComplete ? "It reaches the first root of this election." : "It does not reach the first root of this election, so older events may be missing."}`
          : "Event window unknown."}
      </p>
    </>
  );
}
