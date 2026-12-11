import type { ReactNode } from "react";

export const short = (s: string, head = 10, tail = 8) => (s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s);

/** Section divider in the page's ASCII register: `+-- 02 · TITLE ------------ sigilo --+`. Decorative. */
export function Rule(props: { n?: number | string; label: string; tail?: string }) {
  const num = props.n === undefined ? "" : `${String(props.n).padStart(2, "0")} \u00b7 `;
  return (
    <div className="rule" aria-hidden="true">
      <span className="rule__l">+-- {num}{props.label.replace(/\.$/, "").toUpperCase()}</span>
      <span className="rule__fill" />
      <span className="rule__r">{props.tail ?? "sigilo"} --+</span>
    </div>
  );
}

export function Section(props: { id: string; step?: number; title: string; sub?: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <section id={props.id} aria-labelledby={`${props.id}-h`} className="panel">
      {props.step !== undefined && <Rule n={props.step + 1} label={props.title} />}
      <header className="panel__head">
        <h2 id={`${props.id}-h`}>
          {props.title}
          {props.sub && <span className="h-sub"> {props.sub}</span>}
        </h2>
        {props.lede && <p className="lede">{props.lede}</p>}
      </header>
      {props.children}
    </section>
  );
}

export function Badge(props: { tone: "ok" | "bad" | "warn" | "neutral"; children: ReactNode }) {
  return <span className={`badge badge--${props.tone}`}>{props.children}</span>;
}

export function Mono(props: { children: string; full?: string }) {
  return (
    <code className="mono" title={props.full ?? props.children}>
      {props.children}
    </code>
  );
}

export function Note(props: { title: string; children: ReactNode; tone?: "warn" | "info" }) {
  return (
    <aside className={`note note--${props.tone ?? "info"}`}>
      <strong>{props.title}</strong>
      <p>{props.children}</p>
    </aside>
  );
}
