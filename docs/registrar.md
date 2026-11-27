# Registrar

The registrar turns an already-extracted passport MRZ and a voter commitment into a leaf of the eligibility tree. Everything here runs on synthetic data. No real passport data is used anywhere in the repository.

## What it does

- Parses an ICAO 9303 TD3 MRZ (2 lines of 44 characters) and verifies the check digits for document number, date of birth, expiry, optional data and the composite, using the 7-3-1 weighting.
- Maps the nationality to the ISO 3166-1 numeric code the circuit uses (`BRA` 76, `ARG` 32, `USA` 840, `PRT` 620 and others; see `NATIONALITY_NUMERIC` in `registrar/mrz.ts`). Unknown codes are rejected, not guessed.
- Infers the century of two-digit years. Birth: the latest century that is not in the future. Expiry: always 20YY, and it must be after the birth date and at most 20 years ahead.
- Converts dates to days since 1900-01-01, as the circuit expects.
- Refuses expired documents (the circuit needs `today < expiry`, so a document expiring today is already useless).
- Refuses a second credential for the same document: key = HMAC-SHA256(registrar salt, issuing state, document number).
- Builds `leaf = Poseidon4(c, birth_days, nationality, expiry)` from the voter's commitment `c = Poseidon(secret)`, appends it to the depth-10 tree and returns the leaf index, the new root and the sibling path.

## What it does not do

- No passive authentication: it does not read or verify a SOD, a Document Signer certificate or a CSCA chain. A well-formed forged MRZ is accepted.
- No NFC or chip reading and no OCR. Someone else has to supply the MRZ text, and the registrar trusts that supplier.
- Per-person uniqueness is only as good as the document dedupe. A person with two valid documents (a second nationality, a replaced passport with a new number) can obtain two leaves. The registrar can also issue to anyone it chooses.
- It cannot check that `c` comes from a strong secret. It checks `0 < c < r` and that `c` is not already registered. A voter who hashes a guessable secret can be linked to their nullifier by anyone who brute-forces it, including the registrar. `voter keygen` avoids this by drawing 31 random bytes.
- The path it returns is valid for the root at that moment. Later issuance changes the root and the paths; the voter needs the path for a root the election contract accepts.

## Data flow

```mermaid
sequenceDiagram
    participant V as Voter
    participant R as Registrar
    participant S as Registry file
    participant E as Election contract
    V->>V: voter keygen: secret (31 random bytes), c = Poseidon(secret)
    V->>R: MRZ text + c  (secret never leaves the voter)
    R->>R: parse MRZ, check digits, expiry, nationality
    R->>S: document key (HMAC) seen before?
    S-->>R: no
    R->>R: leaf = Poseidon4(c, birth, nationality, expiry), append to tree
    R->>S: append {doc key, c, leaf}
    R-->>V: leaf index, siblings, root
    R->>E: set_root(root)  (operator step, only before opens_at)
    V->>E: proof(secret, path) + vote
```

## Trust model

The registrar is trusted for eligibility and for uniqueness: it decides who gets a leaf and whether one document gets one leaf. It is not trusted with ballots. It never learns the secret, so it cannot vote as a holder, and the proof reveals neither the leaf nor which holder voted. What it does learn is the MRZ fields and `c`. If a voter's secret is weak, the registrar can recompute `c` for guesses and link a nullifier to a person. The tree root is public, so anyone can check that a proof is consistent with a published root, but nobody can check from outside that the registrar issued honestly.

The registry file stores `{ doc, commitment, leaf }` per issuance. `doc` is a salted HMAC, so document numbers are not recoverable from the file without the salt. Losing or changing the salt silently disables the dedupe for earlier documents. The file is written with mode 0600 through a temp file and an atomic rename.

Registry file format:

```json
{ "version": 1, "entries": [{ "doc": "<64 hex>", "commitment": "<decimal>", "leaf": "<decimal>" }] }
```

Array order is the leaf index.

## Run it

```sh
bun test registrar                      # unit tests; circuit tests need `ctg zk build eligible_vote` artifacts

bun registrar/cli.ts voter keygen --out secret.txt     # secret in a new 0600 file, commitment on stdout
bun registrar/cli.ts voter keygen --print-secret       # prints the secret once, for the user who asked

REGISTRAR_SALT=$(openssl rand -hex 32) \
  bun registrar/cli.ts issue mrz.txt <commitment> --registry registry.json

bun registrar/cli.ts demo --out circuits/eligible_vote/input.json   # synthetic demo witness
```

The demo registry (`syntheticRegistry`) derives its four secrets from a public seed through the same 31-byte draw. They are reproducible so the demo root is stable, which also makes them public. Never reuse that path for a real voter.
