import { useCallback, useEffect, useState } from "react";
import { Auditor } from "./components/Auditor";
import { Attacks } from "./components/Attacks";
import { Lab } from "./components/Lab";
import { Credential } from "./components/Credential";
import { NotConfigured } from "./components/Empty";
import { Eligibility } from "./components/Eligibility";
import { Header } from "./components/Header";
import { Hero } from "./components/Hero";
import { HowItWorks } from "./components/HowItWorks";
import { Limits } from "./components/Limits";
import { Footer } from "./components/Footer";
import { Vote } from "./components/Vote";
import { readCurrentRoot, readParams, readRootCount, readTally, type ElectionParams } from "./lib/chain";
import { parseRoute } from "./lib/route";
import { toDeployment } from "./lib/lab";
import { LAB_TARGET } from "./lib/labData";
import { loadConfig, type ConfigState } from "./lib/config";
import { REGISTRY, formatDays, todayDays } from "./lib/inputs";
import { currentDay } from "./lib/ledgerDay";

export default function App() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // Switching views swaps the whole page, so the browser cannot scroll to a section that did not exist yet.
  useEffect(() => {
    if (route.view !== "voter") window.scrollTo({ top: 0 });
    else if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [route.view]);

  const [cfg, setCfg] = useState<ConfigState | null>(null);
  const [params, setParams] = useState<ElectionParams | undefined>();
  const [root, setRoot] = useState<string | null | undefined>();
  const [rootCount, setRootCount] = useState<number | undefined>();
  const [tally, setTally] = useState<number[] | undefined>();
  const [loadError, setLoadError] = useState<string | undefined>();
  const [holderIndex, setHolderIndex] = useState(0);
  // Client clock until the ledger day arrives; the ledger day is what the contract compares against.
  const [today, setToday] = useState(() => todayDays());

  useEffect(() => {
    loadConfig(import.meta.env as Record<string, unknown>).then(setCfg);
  }, []);

  const dep = cfg?.status === "ready" ? cfg.deployment : undefined;
  useEffect(() => {
    if (dep) currentDay(dep).then((r) => setToday(r.days));
  }, [dep]);
  const auditing = route.view === "audit";

  const refreshTally = useCallback(async () => {
    if (!dep || !params) return;
    try {
      setTally(await readTally(dep, params.choices));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, [dep, params]);

  useEffect(() => {
    if (!dep) return;
    let live = true;
    (async () => {
      try {
        const p = await readParams(dep);
        if (!live) return;
        setParams(p);
        const [r, n, t] = await Promise.all([readCurrentRoot(dep), readRootCount(dep), readTally(dep, p.choices)]);
        if (!live) return;
        setRoot(r);
        setRootCount(n);
        setTally(t);
        setLoadError(undefined);
      } catch (e) {
        if (live) setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [dep]);

  const holder = REGISTRY.holders[holderIndex];
  const shownDep = route.view === "lab" ? toDeployment(LAB_TARGET) : dep;
  const network = shownDep?.networkPassphrase.includes("Test") ? "Stellar testnet" : shownDep ? "custom network" : undefined;

  return (
    <>
      <Header network={network} view={route.view} />
      {route.view === "voter" && (
        <>
          <Hero votes={tally?.reduce((a, b) => a + b, 0)} electionId={params?.election_id.toString()} />
          <HowItWorks />
        </>
      )}
      <main id="main" className="wrap">
        {auditing && cfg !== null && <Auditor key={route.contract ?? "default"} dep={dep} initialId={route.contract} />}
        {route.view === "lab" && <Lab />}
        {auditing && cfg === null && <p role="status" className="muted">Loading configuration…</p>}
        {route.view === "voter" && <>

        {cfg === null && <p role="status" className="muted">Loading configuration…</p>}
        {cfg && cfg.status !== "ready" && <NotConfigured state={cfg.status} problems={cfg.problems} />}

        {dep && (
          <>
            {params && (
              <p className="election-line" role="status">
                Election <strong>{params.election_id.toString()}</strong>: voters must be born on or before{" "}
                <strong>{formatDays(params.min_birth_cutoff_days)}</strong>, hold a credential valid after today ({formatDays(today)}),
                nationality {params.required_nationality === 0 ? "any" : `code ${params.required_nationality}`}.
              </p>
            )}
            {!params && loadError && <p role="alert" className="hint hint--bad">Could not read the election at the configured address: {loadError}. Testnet may have reset; update the IDs.</p>}
            <Credential holder={holder} onSelect={setHolderIndex} params={params} today={today} />
            <Eligibility holder={holder} onChainRoot={root} rootCount={rootCount} dep={dep} loadError={params ? loadError : undefined} />
            <Vote holder={holder} params={params} dep={dep} tally={tally} onTally={refreshTally} />
            <Attacks dep={dep} params={params} />
          </>
        )}
        <Limits />
        </>}
      </main>
      <Footer dep={shownDep} />
    </>
  );
}
