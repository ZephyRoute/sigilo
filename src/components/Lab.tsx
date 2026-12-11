import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readParams, server, type ElectionParams } from "../lib/chain";
import { CONTROL_CASE, GROUP_TITLES, LAB_CASES, SKIPPED, makeMaterial, runControl, runLabCase, toDeployment, type LabCase, type LabGroup, type LabRow } from "../lib/lab";
import { LAB_TARGET, loadRecording } from "../lib/labData";
import { artifactsAvailable, prove } from "../lib/prove";
import { Badge, Mono, Note, short } from "./ui";

const THREAT_MODEL = "https://github.com/ZephyRoute/sigilo/blob/main/docs/threat-model.md";
const GROUP_ORDER: LabGroup[] = ["proof", "signals", "rules", "authority"];
const dep = toDeployment(LAB_TARGET);
const recorded = loadRecording();

type Availability = { state: "checking" } | { state: "live"; ledger: number; params: ElectionParams } | { state: "offline"; reason: string };
type Step = "idle" | "queued" | "proving" | "running";
type Source = "live" | "recorded";

const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

function Pair(props: { row: LabRow; source: Source }) {
  const { row } = props;
  return (
    <div className={`pair ${row.verdict === "pass" ? "pair--pass" : "pair--fail"}`}>
      <div className="pair__cols">
        <div>
          <p className="pair__label">Expected</p>
          <p className="pair__val"><code>{row.expected.exact}</code></p>
          <p className="pair__name">{row.expected.name}</p>
        </div>
        <div>
          <p className="pair__label">{props.source === "live" ? "The chain returned" : "The chain returned (recorded)"}</p>
          <p className="pair__val"><code>{row.actual.exact}</code></p>
          <p className="pair__name">{row.actual.name}</p>
        </div>
      </div>
      <p className="pair__foot">
        <Badge tone={row.verdict === "pass" ? "ok" : "bad"}>{row.verdict === "pass" ? "pass" : "fail"}</Badge>{" "}
        <span className="muted">
          {row.verdict === "pass" ? "As expected." : "Not what the contract should do."} {props.source === "live" ? "Live simulation" : "Recorded run"}, ledger {row.ledger ?? "n/a"}, {when(row.at)}.
        </span>
      </p>
      {row.evidence?.map((e) => (
        <p key={e} className="pair__ev">{e}</p>
      ))}
      {row.actual.raw && (
        <details>
          <summary>Raw node response</summary>
          <pre>{row.actual.raw}</pre>
        </details>
      )}
    </div>
  );
}

function Card(props: {
  id: string;
  title: string;
  plain: string;
  change?: string;
  expected: string;
  matrixTest?: string;
  row?: LabRow;
  source: Source;
  step: Step;
  error?: string;
  canRun: boolean;
  onRun: () => void;
  control?: boolean;
}) {
  const busy = props.step === "proving" || props.step === "running";
  const status = props.step === "proving" ? "Building the proof in your browser" : props.step === "running" ? "Asking the contract" : props.step === "queued" ? "Queued" : "";
  return (
    <li className={`labcase${props.control ? " labcase--control" : ""}`} id={`lab-${props.id}`}>
      <div className="labcase__head">
        <h4>{props.title}</h4>
        {props.source === "live" ? (
          <button type="button" className="btn btn--accent" disabled={!props.canRun || busy} aria-busy={busy} onClick={props.onRun} aria-describedby={`lab-${props.id}-out`}>
            {busy ? "Running…" : props.control ? "Run control" : "Run"}
          </button>
        ) : (
          <Badge tone="neutral">recorded</Badge>
        )}
      </div>
      <p>{props.plain}</p>
      {props.change && (
        <p className="labcase__change"><strong>What the lab does.</strong> {props.change}</p>
      )}
      <p className="labcase__exp">
        <strong>The contract must answer</strong> <code>{props.expected}</code>
      </p>
      {props.matrixTest && <p className="labcase__exp">Same case in Rust: <Mono>{props.matrixTest}</Mono></p>}
      <div id={`lab-${props.id}-out`} aria-live="polite" className="labcase__out">
        {status && <p role="status" className="muted">{status}…</p>}
        {props.error && <p role="alert" className="hint hint--bad">Could not run: {props.error}</p>}
        {props.row && <Pair row={props.row} source={props.source} />}
      </div>
    </li>
  );
}

export function Lab() {
  const [avail, setAvail] = useState<Availability>({ state: "checking" });
  const [zk, setZk] = useState<boolean | undefined>();
  const [view, setView] = useState<Source | null>(null);
  const [rows, setRows] = useState<Record<string, LabRow>>({});
  const [steps, setSteps] = useState<Record<string, Step>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [runningAll, setRunningAll] = useState(false);
  const mat = useRef<ReturnType<typeof makeMaterial> | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [params, latest, haveZk] = await Promise.all([readParams(dep), server(dep).getLatestLedger(), artifactsAvailable()]);
        if (!live) return;
        setZk(haveZk);
        if (params.election_id.toString() !== LAB_TARGET.electionId) throw new Error("the contract at the lab address is a different election than the one recorded");
        setAvail({ state: "live", ledger: latest.sequence, params });
      } catch (e) {
        if (live) setAvail({ state: "offline", reason: e instanceof Error ? e.message.split("\n")[0].slice(0, 160) : "unreachable" });
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const liveReady = avail.state === "live" && zk === true;
  const source: Source = view ?? (liveReady ? "live" : "recorded");
  const checking = avail.state === "checking";

  const env = useMemo(() => (avail.state === "live" ? { dep, params: avail.params, target: LAB_TARGET, prove: (i: Parameters<typeof prove>[0]) => prove(i) } : null), [avail]);
  useEffect(() => {
    mat.current = env ? makeMaterial(env) : null;
  }, [env]);

  const setStep = (id: string, s: Step) => setSteps((x) => ({ ...x, [id]: s }));

  const run = useCallback(
    async (id: string) => {
      if (!env || !mat.current) return;
      const control = id === CONTROL_CASE.id;
      const spec = LAB_CASES.find((c) => c.id === id);
      setErrors((e) => ({ ...e, [id]: "" }));
      setStep(id, "proving");
      try {
        // Proving happens inside resolve(); the first case of a session pays for it, later cases reuse the proofs.
        await mat.current.resolve(control ? ["valid"] : spec?.needs ?? []);
        setStep(id, "running");
        const row = control ? await runControl(env, mat.current) : await runLabCase(spec!.id, env, mat.current);
        setRows((r) => ({ ...r, [id]: row }));
      } catch (e) {
        setErrors((x) => ({ ...x, [id]: e instanceof Error ? e.message.split("\n")[0].slice(0, 240) : String(e) }));
      } finally {
        setStep(id, "idle");
      }
    },
    [env],
  );

  async function runAll() {
    const ids = [CONTROL_CASE.id, ...LAB_CASES.map((c) => c.id)] as string[];
    setRunningAll(true);
    setRows({});
    setSteps(Object.fromEntries(ids.map((i) => [i, "queued" as Step])));
    for (const id of ids) await run(id);
    setRunningAll(false);
  }

  const recMap = useMemo(() => (recorded.ok ? Object.fromEntries(recorded.recording.rows.map((r) => [r.id, r])) : {}), []);
  const shown = source === "live" ? rows : recMap;
  const ids = [CONTROL_CASE.id, ...LAB_CASES.map((c) => c.id)] as string[];
  const done = ids.filter((i) => shown[i]);
  const passed = done.filter((i) => shown[i].verdict === "pass").length;

  let banner: { tone: "live" | "rec" | "wait"; head: string; body: string };
  if (checking) banner = { tone: "wait", head: "Checking the lab election", body: "Reading the election contract on Stellar testnet." };
  else if (source === "live" && avail.state === "live")
    banner = { tone: "live", head: "Live", body: `Simulating against election ${short(LAB_TARGET.election, 8, 6)} on Stellar testnet, node at ledger ${avail.ledger}. Every call is a read-only simulation.` };
  else {
    const why = avail.state === "offline" ? `the testnet node or the lab election could not be reached (${avail.reason})` : zk === false && view === null ? "this build has no proving key to make fresh proofs with" : "you chose to look at it";
    banner = {
      tone: "rec",
      head: "Recorded run, not live",
      body: recorded.ok
        ? `Showing the saved results of a real run on ${when(recorded.recording.recordedAt)} (ledgers from ${recorded.recording.startLedger}) because ${why}. Nothing below is a new call to the chain.`
        : `The recording could not be loaded: ${recorded.error}`,
    };
  }

  const cardProps = (c: { id: string }) => ({
    row: shown[c.id],
    source,
    step: steps[c.id] ?? "idle",
    error: errors[c.id] || undefined,
    canRun: liveReady && !runningAll,
    onRun: () => void run(c.id),
  });

  return (
    <>
      <section className="hero hero--lab" aria-labelledby="lab-h">
        <p className="kicker">Attack lab</p>
        <h1 id="lab-h">Try to cheat an election. Watch the chain say no.</h1>
        <p className="hero__lede">
          Each card below takes a real, valid vote proof, damages it in one specific way, and asks the election contract on Stellar testnet whether it would
          count. The contract has to refuse every one of them, with the exact error we predicted, and accept one honest vote as a control.
        </p>
        <p className="hero__meta" role="note">Read-only simulation: nothing is submitted, no fee is paid, no key is used, and no vote is consumed.</p>
      </section>

      <div className={`labbanner labbanner--${banner.tone}`} role="status">
        <p className="labbanner__head">{banner.head}</p>
        <p>{banner.body}</p>
        <div className="actions">
          {liveReady && source === "live" && (
            <button type="button" className="btn btn--accent" onClick={() => void runAll()} disabled={runningAll} aria-busy={runningAll}>
              {runningAll ? "Running all…" : "Run all"}
            </button>
          )}
          {liveReady && recorded.ok && (
            <button type="button" className="btn btn--ghost" onClick={() => setView(source === "live" ? "recorded" : "live")} disabled={runningAll}>
              {source === "live" ? "Show the recorded run" : "Back to live"}
            </button>
          )}
        </div>
      </div>

      {source === "live" && (runningAll || done.length > 0) && (
        <section className="panel" aria-labelledby="lab-progress-h">
          <h2 id="lab-progress-h">{runningAll ? "Running" : "Result"}: {passed} of {ids.length} behaved as expected</h2>
          <ol className="progress" aria-label="Run progress">
            {ids.map((id) => {
              const r = shown[id];
              const st = steps[id] ?? "idle";
              const title = id === CONTROL_CASE.id ? CONTROL_CASE.title : LAB_CASES.find((c) => c.id === id)!.title;
              return (
                <li key={id}>
                  <span className="progress__mark" aria-hidden="true">{r ? (r.verdict === "pass" ? "✓" : "✗") : st === "idle" ? "·" : "…"}</span>
                  <span>{title}</span>{" "}
                  <span className="muted">
                    {r ? `${r.verdict}: ${r.actual.exact}` : st === "proving" ? "building proof" : st === "running" ? "asking the contract" : st === "queued" ? "queued" : "not run"}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {source === "recorded" && recorded.ok && (
        <p className="muted labsum" role="note">
          {passed} of {ids.length} cases behaved as expected in the recorded run. Election <Mono>{short(recorded.recording.election, 8, 6)}</Mono>, election id {recorded.recording.electionId}.
        </p>
      )}

      <section className="panel lab" aria-labelledby="lab-control-h">
        <h2 id="lab-control-h">The control</h2>
        <ul className="labcases">
          <Card
            id={CONTROL_CASE.id}
            title={CONTROL_CASE.title}
            plain={CONTROL_CASE.plain}
            change="Credential 4 proves it is eligible for this election and the unchanged proof is simulated. Simulation never writes, so the credential can still vote for real afterwards."
            expected="simulation succeeded"
            control
            {...cardProps(CONTROL_CASE)}
          />
        </ul>
      </section>

      {GROUP_ORDER.map((g) => (
        <section key={g} className="panel lab" aria-labelledby={`lab-${g}-h`}>
          <h2 id={`lab-${g}-h`}>{GROUP_TITLES[g]}</h2>
          <ul className="labcases">
            {LAB_CASES.filter((c: LabCase) => c.group === g).map((c) => (
              <Card key={c.id} id={c.id} title={c.title} plain={c.plain} change={c.change} expected={`${c.expected.exact} ${c.expected.name}`} matrixTest={c.matrixTest} {...cardProps(c)} />
            ))}
          </ul>
        </section>
      ))}

      <section className="panel lab" aria-labelledby="lab-skipped-h">
        <h2 id="lab-skipped-h">Cases from the Rust matrix this page does not run</h2>
        <p className="lede">The matrix in <Mono>tests/attack-matrix</Mono> covers more than a browser can trigger against a live election. These are left out, not hidden.</p>
        <ul>
          {SKIPPED.map((s) => (
            <li key={s.title}><strong>{s.title}.</strong> {s.why}</li>
          ))}
        </ul>
      </section>

      <section className="panel lab" aria-labelledby="lab-limits-h">
        <h2 id="lab-limits-h">What this does not prove</h2>
        <p className="lede">A wall of green checks is not a security audit. Three things stay outside everything above.</p>
        <ul>
          <li><strong>Ceremony with one contributor.</strong> The proving key comes from a two-phase ceremony with public Stellar beacons, but every contribution came from one team member. Whoever kept all the contribution secrets could forge proofs the verifier accepts, and no card here could tell. Independent contributors are the remaining step.</li>
          <li><strong>Registrar trust.</strong> The registrar decides who is in the voter list. It can add ineligible people or leave eligible ones out. The lab shows nobody else can change the list, not that the registrar is honest.</li>
          <li><strong>Synthetic credentials.</strong> The five holders are fictional. Nothing here shows a credential came from a real passport.</li>
        </ul>
        <p>Full analysis: <a href={THREAT_MODEL}>threat model</a>. Lab election: <a href={`${LAB_TARGET.explorerBase}/contract/${LAB_TARGET.election}`} rel="noreferrer noopener" target="_blank">{short(LAB_TARGET.election, 8, 6)}</a>, verifier <a href={`${LAB_TARGET.explorerBase}/contract/${LAB_TARGET.verifier}`} rel="noreferrer noopener" target="_blank">{short(LAB_TARGET.verifier, 8, 6)}</a>. Testnet only.</p>
        <Note title="Why the live run may be unavailable">
          Live runs build fresh proofs in your browser, which needs the proving key of the build this election was deployed with. The key is not committed, so a copy of this page without it shows the recorded run instead.
        </Note>
      </section>
    </>
  );
}
