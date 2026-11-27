import type { ReactNode } from "react";

export const short = (s: string, head = 10, tail = 8) => (s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s);

export function Section(props: { id: string; step?: number; title: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <section id={props.id} aria-labelledby={`${props.id}-h`} className="panel">
      <header className="panel__head">
        {props.step !== undefined && <span className="panel__step" aria-hidden="true">{props.step}</span>}
        <div>
          <h2 id={`${props.id}-h`}>{props.title}</h2>
          {props.lede && <p className="lede">{props.lede}</p>}
        </div>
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
