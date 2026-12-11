import { Rule } from "./ui";
import architecture from "../../docs/diagrams/architecture-dark.svg?url";

const REPO = "https://github.com/ZephyRoute/sigilo";

const STEPS = [
  {
    n: "01",
    name: "issue",
    body: "The voter makes a secret and hands the registrar only its Poseidon commitment. The registrar checks the document, refuses duplicates and posts one Merkle root before voting opens.",
  },
  {
    n: "02",
    name: "prove",
    body: "In the browser, a Groth16 proof shows the leaf is under that root, the holder is an adult of the required nationality and the credential has not expired. Seven public signals, no identity.",
  },
  {
    n: "03",
    name: "vote",
    body: "cast_vote checks the window, the encoding, the root, the date and the nullifier, then calls a verifier whose key nobody can change. One credential, one vote per election.",
  },
];

// Figures from docs/costs.md and the 2026-12-11 testnet transcripts.
const ROWS: [string, string][] = [
  ["circuit", "3,397 constraints, Merkle depth 10"],
  ["public signals", "7, each checked below the field order"],
  ["cast_vote cost", "70.2M CPU instructions (17.6% of limit)"],
  ["fee, steady state", "0.035 to 0.054 XLM"],
  ["proving time", "under a second in the browser"],
  ["anonymity, testnet run", "3 votes among 35 eligible leaves"],
  ["setup", "2 phases, Stellar ledger beacons"],
  ["attacks in the lab", "13 of 13 rejected as expected"],
];

function asciiTable(rows: [string, string][]) {
  const a = Math.max(...rows.map((r) => r[0].length)) + 2;
  const b = Math.max(...rows.map((r) => r[1].length)) + 2;
  const line = `+${"-".repeat(a)}+${"-".repeat(b)}+`;
  const head = `| ${"measure".padEnd(a - 1)}| ${"value".padEnd(b - 1)}|`;
  const sep = `+${"=".repeat(a)}+${"=".repeat(b)}+`;
  const body = rows.map(([k, v]) => `| ${k.padEnd(a - 1)}| ${v.padEnd(b - 1)}|`);
  return [line, head, sep, ...body, line].join("\n");
}

export function HowItWorks() {
  return (
    <section className="band" aria-labelledby="how-h" id="how">
      <div className="wrap">
        <Rule n={1} label="The protocol" />
        <div className="two">
          <div>
            <h2 id="how-h">
              The chain learns that someone eligible voted.
              <span className="h-sub"> Never who.</span>
            </h2>
            <p className="lede">
              A registrar attests attributes once. Voters prove them in zero knowledge, and the contract keeps a nullifier per
              credential so nobody votes twice. Named for the <em>sigilo do voto</em>, the secret ballot in Brazil&apos;s
              constitution.
            </p>
          </div>
          <figure className="fig">
            <img
              src={architecture}
              alt="Architecture: the registrar posts a Merkle root to the election contract; the voter's browser proves eligibility and calls cast_vote, which calls the verifier; the auditor reads everything without a wallet."
              loading="lazy"
              width={960}
              height={564}
            />
            <figcaption className="figcap">
              <span>fig. 2</span>
              <span className="figcap__r">registrar &rarr; browser &rarr; election &rarr; verifier</span>
            </figcaption>
          </figure>
        </div>

        <ol className="steps">
          {STEPS.map((s) => (
            <li key={s.n} className="step">
              <span className="step__n">{s.n}</span>
              <h3>{s.name}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>

        <div className="two two--table">
          <div>
            <h2>
              Measured on testnet.
              <span className="h-sub"> Not estimated.</span>
            </h2>
            <p className="lede">
              Every number comes from a run anyone can repeat, with the transaction hashes in the repository. The proving key
              comes from a two-phase ceremony closed by Stellar ledger hashes, verified with Caatinga.
            </p>
            <p>
              <a className="link-arrow" href={`${REPO}/blob/main/docs/REVIEWING.md`} target="_blank" rel="noreferrer noopener">
                Reviewer guide <span aria-hidden="true">&rarr;</span>
              </a>
            </p>
          </div>
          <figure className="fig">
            <pre className="ascii" aria-label="Measured figures">{asciiTable(ROWS)}</pre>
            <figcaption className="figcap">
              <span>fig. 3</span>
              <span className="figcap__r">docs/costs.md &middot; testnet, 2026-12-11</span>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
