// Registrar issuance. SYNTHETIC DATA ONLY.
// The registrar receives an MRZ and the voter's commitment c = Poseidon(secret). It never sees
// the secret. It dedupes by document, builds the leaf and appends it to the tree.
import { createHmac } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { MerkleTree, DEPTH, type MerklePath } from "./merkle.ts";
import { R } from "./poseidon.ts";
import { leafFromCommitment } from "./credential.ts";
import { parseTd3 } from "./mrz.ts";

export type IssuanceCode = "expired" | "duplicate-document" | "duplicate-commitment" | "bad-commitment" | "tree-full" | "bad-mrz";

export class IssuanceError extends Error {
  constructor(readonly code: IssuanceCode, message: string) {
    super(message);
    this.name = "IssuanceError";
  }
}

/**
 * One issued credential, as persisted. `doc` is HMAC-SHA256(salt, "duplicata/doc/v1" 0x00 issuing
 * 0x00 number) in hex, so the file does not reveal document numbers without the salt. `commitment`
 * and `leaf` are decimal strings; the leaf is public anyway (it is in the published tree).
 */
export interface RegistryEntry {
  doc: string;
  commitment: string;
  leaf: string;
}

/** On-disk format: {"version":1,"entries":[RegistryEntry,...]}, array order = leaf index. */
export interface RegistryStore {
  load(): RegistryEntry[];
  append(all: RegistryEntry[], entry: RegistryEntry): void;
}

export class MemoryStore implements RegistryStore {
  constructor(private entries: RegistryEntry[] = []) {}
  load() {
    return this.entries.slice();
  }
  append(_all: RegistryEntry[], e: RegistryEntry) {
    this.entries.push(e);
  }
}

/** JSON file store. Writes a temp file then renames, so a crash leaves the old registry intact. */
export class FileStore implements RegistryStore {
  constructor(private path: string) {}
  load(): RegistryEntry[] {
    if (!existsSync(this.path)) return [];
    const j = JSON.parse(readFileSync(this.path, "utf8"));
    if (j?.version !== 1 || !Array.isArray(j.entries)) throw new Error("unsupported registry file");
    return j.entries;
  }
  append(all: RegistryEntry[], e: RegistryEntry) {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, entries: [...all, e] }, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}

export interface IssueResult {
  leafIndex: number;
  leaf: bigint;
  /** Root after this leaf was appended. Later issuances change the root and the sibling paths. */
  root: bigint;
  path: MerklePath;
}

export interface RegistrarOptions {
  /** Secret registrar salt, at least 16 bytes. Losing it breaks dedupe; leaking it lets document numbers be guessed. */
  salt: Uint8Array | string;
  store?: RegistryStore;
  now?: () => Date;
}

const MIN_SALT = 16;
const MS_DAY = 86_400_000;

export class Registrar {
  private readonly salt: Buffer;
  private readonly store: RegistryStore;
  private readonly now: () => Date;
  private entries: RegistryEntry[];
  private tree: MerkleTree;

  constructor(o: RegistrarOptions) {
    this.salt = Buffer.from(o.salt);
    if (this.salt.length < MIN_SALT) throw new Error(`salt must be at least ${MIN_SALT} bytes`);
    this.store = o.store ?? new MemoryStore();
    this.now = o.now ?? (() => new Date());
    this.entries = this.store.load();
    this.tree = new MerkleTree(this.entries.map((e) => BigInt(e.leaf)));
  }

  get root(): bigint {
    return this.tree.root;
  }
  get size(): number {
    return this.entries.length;
  }
  path(index: number): MerklePath {
    return this.tree.path(index);
  }

  /** Dedupe key for a document: one per (issuing state, document number). */
  documentKey(issuingState: string, documentNumber: string): string {
    return createHmac("sha256", this.salt).update(`duplicata/doc/v1\0${issuingState}\0${documentNumber}`).digest("hex");
  }

  /**
   * Issue a leaf. `c` must be Poseidon(secret) computed by the voter.
   * What can be checked: 0 < c < r and that c is not already registered. What cannot: that c is
   * the hash of a 31-byte random secret (the preimage is unknown to the registrar), so a voter
   * who picked a guessable secret is not detected here.
   */
  issue(mrz: string | [string, string], c: bigint): IssueResult {
    if (typeof c !== "bigint" || c <= 0n || c >= R) throw new IssuanceError("bad-commitment", "commitment must be a field element in 1..r-1");
    const now = this.now();
    let m;
    try {
      m = parseTd3(mrz, now);
    } catch (e) {
      throw new IssuanceError("bad-mrz", (e as Error).message);
    }
    const todayDays = BigInt(Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(1900, 0, 1)) / MS_DAY));
    // The circuit requires today < expiry, so a document that expires today is already useless.
    if (m.expiryDays <= todayDays) throw new IssuanceError("expired", "document is expired or expires today");
    if (this.entries.length >= 2 ** DEPTH) throw new IssuanceError("tree-full", "tree is full");
    const doc = this.documentKey(m.issuingState, m.documentNumber);
    if (this.entries.some((e) => e.doc === doc)) throw new IssuanceError("duplicate-document", "a credential was already issued for this document");
    if (this.entries.some((e) => e.commitment === c.toString())) throw new IssuanceError("duplicate-commitment", "commitment already registered");

    const leaf = leafFromCommitment(c, m.birthDays, m.nationality, m.expiryDays);
    const entry: RegistryEntry = { doc, commitment: c.toString(), leaf: leaf.toString() };
    this.store.append(this.entries, entry); // persist first; a throw leaves memory unchanged
    this.entries.push(entry);
    this.tree = new MerkleTree(this.entries.map((e) => BigInt(e.leaf)));
    const leafIndex = this.entries.length - 1;
    return { leafIndex, leaf, root: this.tree.root, path: this.tree.path(leafIndex) };
  }
}
