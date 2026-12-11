const REPO = "https://github.com/ZephyRoute/sigilo";

export function Header(props: { network?: string; view?: "voter" | "audit" | "lab" }) {
  const current = (v: "lab" | "audit") => (props.view === v ? "page" : undefined);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <div className="top__inner">
          <a className="top__brand" href="#" aria-label="Sigilo, home">
            <svg className="logo" viewBox="0 0 64 64" aria-hidden="true">
              <rect width="64" height="64" rx="15" className="logo__tile" />
              <rect x="19" y="15" width="26" height="5" rx="2.5" className="logo__glyph" />
              <circle cx="32" cy="39" r="11.5" fill="none" strokeWidth="4" className="logo__ring" />
              <path d="M32 27.5 A11.5 11.5 0 0 0 32 50.5 Z" className="logo__glyph" />
            </svg>
            <span className="top__name">sigilo</span>
          </a>
          <nav aria-label="Sections" className="top__nav">
            <a href="#how">Protocol</a>
            <a href="#credential">Vote</a>
            <a href="#lab" aria-current={current("lab")}>
              Attack lab
            </a>
            <a href="#audit" aria-current={current("audit")}>
              Auditor
            </a>
            <a href="#limits">Limits</a>
          </nav>
          <div className="top__tools">
            {props.network && <span className="chip">{props.network}</span>}
            <a className="btn btn--ghost btn--sm" href={REPO} target="_blank" rel="noreferrer noopener">
              GitHub
            </a>
          </div>
        </div>
      </header>
    </>
  );
}
