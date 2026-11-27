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
          <span className="logo" aria-hidden="true" />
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
