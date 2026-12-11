import { MerkleField } from "./MerkleField";

const REPO = "https://github.com/ZephyRoute/sigilo";

export function Hero(props: { votes?: number; electionId?: string }) {
  return (
    <section className="hero" aria-labelledby="hero-h">
      <div className="wrap hero__inner">
        <p className="eyebrow">Zero-knowledge voting on Stellar</p>
        <h1 id="hero-h">
          One credential, one vote.
          <span className="h-sub"> No identity.</span>
        </h1>
        <p className="hero__lede">
          Your browser proves that you may vote. A Soroban contract counts the vote once. Nobody, the registrar included, learns
          which eligible person cast it.
        </p>
        <div className="hero__cta">
          <a className="btn btn--accent" href="#credential">
            Cast a vote
          </a>
          <a className="link-arrow" href="#lab">
            Try to break it <span aria-hidden="true">&rarr;</span>
          </a>
        </div>
        <p className="hero__proof">
          {props.votes !== undefined ? (
            <>
              <strong>{props.votes} votes</strong> counted in election {props.electionId ?? "7"} on Stellar testnet, none linked to a voter.
            </>
          ) : (
            <>
              <strong>Groth16 over BLS12-381</strong>, verified on chain with Soroban&apos;s CAP-0059 host functions.
            </>
          )}{" "}
          <a href={`${REPO}/blob/main/docs/testnet-transcript-anonymous.md`} target="_blank" rel="noreferrer noopener">
            Transcript
          </a>
        </p>
      </div>
      <figure className="wrap field">
        <MerkleField />
        <figcaption className="figcap">
          <span>fig. 1: a vote climbs the credential tree; the chain only ever sees the root</span>
          <span className="figcap__r">illustration &middot; 64 leaves, 11 ineligible</span>
        </figcaption>
      </figure>
    </section>
  );
}
