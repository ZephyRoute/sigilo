import { useEffect, useState } from "react";

type Theme = "light" | "dark";

function currentTheme(): Theme {
  const set = document.documentElement.dataset.theme;
  if (set === "light" || set === "dark") return set;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("light");
  useEffect(() => setTheme(currentTheme()), []);
  const flip = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {
      /* storage can be blocked; the choice then lasts for this visit */
    }
    setTheme(next);
  };
  return (
    <button type="button" className="btn btn--ghost" onClick={flip} aria-pressed={theme === "dark"} aria-label="Dark theme">
      <span aria-hidden="true">{theme === "dark" ? "Dark" : "Light"}</span>
    </button>
  );
}

export function Header(props: { network?: string; view?: "voter" | "audit" | "lab" }) {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <div className="top__brand">
          <svg className="logo" viewBox="0 0 64 64" aria-hidden="true">
            <rect width="64" height="64" rx="15" className="logo__tile" />
            <rect x="19" y="15" width="26" height="5" rx="2.5" className="logo__glyph" />
            <circle cx="32" cy="39" r="11.5" fill="none" strokeWidth="4" className="logo__ring" />
            <path d="M32 27.5 A11.5 11.5 0 0 0 32 50.5 Z" className="logo__glyph" />
          </svg>
          <div>
            <p className="top__name">Sigilo</p>
            <p className="top__tag">One credential, one vote, no identity</p>
          </div>
        </div>
        <nav aria-label="Sections" className="top__nav">
          {props.view !== "voter" ? (
            <>
              <a href="#credential">Voter app</a>
              <a href="#lab" aria-current={props.view === "lab" ? "page" : undefined}>Attack lab</a>
              <a href="#audit" aria-current={props.view === "audit" ? "page" : undefined}>Auditor</a>
            </>
          ) : (
            <>
              <a href="#credential">Credential</a>
              <a href="#eligibility">Eligibility</a>
              <a href="#vote">Vote</a>
              <a href="#attacks">Attacks</a>
              <a href="#lab">Attack lab</a>
              <a href="#limits">Limits</a>
              <a href="#audit">Auditor</a>
            </>
          )}
        </nav>
        <div className="top__tools">
          {props.network && <span className="chip">{props.network}</span>}
          <ThemeToggle />
        </div>
      </header>
    </>
  );
}
