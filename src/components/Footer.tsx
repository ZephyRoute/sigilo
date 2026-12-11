import type { Deployment } from "../lib/config";

const REPO = "https://github.com/ZephyRoute/sigilo";

const LINKS: [string, string][] = [
  ["Repository", REPO],
  ["Reviewer guide", `${REPO}/blob/main/docs/REVIEWING.md`],
  ["Threat model", `${REPO}/blob/main/docs/threat-model.md`],
  ["Setup ceremony", `${REPO}/blob/main/docs/ceremony.md`],
  ["Caatinga friction log", `${REPO}/blob/main/docs/friction-log.md`],
];

export function Footer(props: { dep?: Deployment }) {
  const d = props.dep;
  return (
    <footer className="foot">
      <div className="wrap foot__grid">
        <div>
          <p className="foot__brand">sigilo</p>
          <p className="muted">
            Private eligibility voting on Stellar testnet. Synthetic credentials, a ceremony key with one contributor so far,
            not audited. Apache-2.0.
          </p>
        </div>
        <nav aria-label="Project">
          <p className="eyebrow">Project</p>
          <ul className="foot__list">
            {LINKS.map(([label, href]) => (
              <li key={href}>
                <a href={href} target="_blank" rel="noreferrer noopener">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div>
          <p className="eyebrow">Contracts</p>
          <ul className="foot__list mono-list">
            <li>
              election{" "}
              {d ? (
                <a href={`${d.explorerBase}/contract/${d.election}`} target="_blank" rel="noreferrer noopener">
                  {d.election.slice(0, 8)}&hellip;{d.election.slice(-4)}
                </a>
              ) : (
                "not configured"
              )}
            </li>
            <li>
              verifier{" "}
              {d ? (
                <a href={`${d.explorerBase}/contract/${d.verifier}`} target="_blank" rel="noreferrer noopener">
                  {d.verifier.slice(0, 8)}&hellip;{d.verifier.slice(-4)}
                </a>
              ) : (
                "not configured"
              )}
            </li>
            <li>network {d?.networkPassphrase.includes("Test") ? "stellar testnet" : d ? "custom" : "none"}</li>
          </ul>
        </div>
      </div>
      <div className="wrap foot__base">
        <span>+-- sigilo do voto</span>
        <span className="rule__fill" aria-hidden="true" />
        <span>built with caatinga --+</span>
      </div>
    </footer>
  );
}
