import { Section } from "./ui";

const THREAT_MODEL = "https://github.com/ZephyRoute/sigilo/blob/main/docs/threat-model.md";

export function Limits() {
  return (
    <Section id="limits" step={5} title="What this proves." sub="And what it does not." lede="Read this before trusting any result on this page.">
      <div className="split">
        <div>
          <h3>Proven</h3>
          <ul>
            <li>The voter knows a secret and a credential (birth date, nationality, expiry) that sits in the registrar&apos;s Merkle tree.</li>
            <li>That credential meets the election&apos;s age cutoff, nationality and expiry rules at the stated date.</li>
            <li>The nullifier is derived from the same secret and this election, so one credential can vote once.</li>
            <li>The contract recorded the vote only after the proof verified on chain with the BLS12-381 host functions.</li>
          </ul>
        </div>
        <div>
          <h3>Not proven or not provided</h3>
          <ul>
            <li>
              <strong>Registrar trust.</strong> The registrar decides who is in the tree. It can add or omit voters. A compromised
              registrar breaks eligibility, not vote secrecy.
            </li>
            <li>
              <strong>Synthetic data.</strong> Every holder here is fictional. Nothing proves a credential came from a real passport.
              The NFC reader is out of scope.
            </li>
            <li>
              <strong>Ceremony with one contributor.</strong> The proving key comes from a two-phase ceremony closed by public Stellar
              ledger beacons, but every contribution was made by one team member. Whoever kept all the contribution secrets could forge
              proofs the verifier accepts; independent contributors are the remaining step (docs/ceremony.md).
            </li>
            <li>The choice is public. Anonymity is limited to the size of the tree. The faucet funding and timing of the one-time submission account, the voter&apos;s network address, coercion and receipt-freeness are not hidden.</li>
            <li>Not audited.</li>
          </ul>
        </div>
      </div>
      <p>
        Full analysis: <a href={THREAT_MODEL}>threat model</a>.
      </p>
    </Section>
  );
}
