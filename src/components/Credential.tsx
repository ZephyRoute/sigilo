import { COUNTRIES, REGISTRY, countryName, formatDays, previewEligibility, type Holder } from "../lib/inputs";
import type { ElectionParams } from "../lib/chain";
import { Badge, Mono, Note, Section, short } from "./ui";

export function Credential(props: {
  holder: Holder;
  onSelect: (i: number) => void;
  params?: ElectionParams;
  today: number;
}) {
  const { holder: h, params } = props;
  const pre = params
    ? previewEligibility(h, {
        min_birth_cutoff_days: BigInt(params.min_birth_cutoff_days),
        required_nationality: BigInt(params.required_nationality),
        today_days: BigInt(props.today),
      })
    : undefined;
  return (
    <Section
      id="credential"
      step={1}
      title="The credential."
      sub="It never leaves this page."
      lede="A passport-style credential held by the voter: birth date, nationality and expiry, bound to a secret. Pick one of the synthetic holders. Only a proof about it goes on chain."
    >
      <div className="credential-grid">
        <article className="doc" aria-label="Synthetic credential specimen">
          <div className="doc__top">
            <p className="doc__kicker">Republic of Nowhere · Fictional travel document</p>
            <span className="doc__stamp">Synthetic specimen</span>
          </div>
          <p className="doc__name">{h.name}</p>
          <dl className="fields">
            <div>
              <dt>Birth date</dt>
              <dd>{formatDays(h.birth_days)}</dd>
            </div>
            <div>
              <dt>Nationality</dt>
              <dd>{countryName(h.nationality)}</dd>
            </div>
            <div>
              <dt>Expiry</dt>
              <dd>{formatDays(h.expiry)}</dd>
            </div>
            <div className="fields__wide">
              <dt>Derived leaf, Poseidon(c, birth, nationality, expiry)</dt>
              <dd>
                <Mono full={h.leaf}>{short(BigInt(h.leaf).toString(16).padStart(64, "0"), 16, 12)}</Mono>
              </dd>
            </div>
          </dl>
          <p className="doc__foot">Fictional holder. Not a real document, not derived from any real person.</p>
        </article>
        <div>
          <fieldset className="holders">
            <legend>Choose a synthetic holder</legend>
            {REGISTRY.holders.map((x) => {
              const p = params
                ? previewEligibility(x, {
                    min_birth_cutoff_days: BigInt(params.min_birth_cutoff_days),
                    required_nationality: BigInt(params.required_nationality),
                    today_days: BigInt(props.today),
                  })
                : undefined;
              return (
                <label key={x.index} className={`holder ${x.index === h.index ? "is-on" : ""}`}>
                  <input type="radio" name="holder" checked={x.index === h.index} onChange={() => props.onSelect(x.index)} />
                  <span>
                    <strong>{x.name}</strong>
                    <small>
                      born {formatDays(x.birth_days)}, {COUNTRIES[x.nationality] ?? x.nationality}, expires {formatDays(x.expiry)}
                    </small>
                  </span>
                  {p && <Badge tone={p.all ? "ok" : "warn"}>{p.all ? "meets rules" : !p.adult ? "under cutoff" : !p.notExpired ? "expired" : "other nationality"}</Badge>}
                </label>
              );
            })}
          </fieldset>
          {pre && !pre.all && (
            <p role="status" className="hint">
              This holder fails the election rules. Proving will stop at the failing constraint, which is the point of the attack panel.
            </p>
          )}
        </div>
      </div>
      <Note title="NFC reader: out of scope">
        This demo does not read a passport chip and makes no claim about doing so. The registrar is assumed to have extracted the three
        fields already; the specimen above is data, not a scan.
      </Note>
    </Section>
  );
}
