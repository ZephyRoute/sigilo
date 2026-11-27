"""Credential issuance: MRZ checks, dedupe, leaf, Merkle root, set_root, roots frozen at opens_at."""
from zk import *

X = dict(voter=120, registrar=360, registry=600, election=840)
ACTORS = [(X["voter"], "", "Voter", "", "user"), (X["registrar"], "", "Registrar", "", "focal"),
          (X["registry"], "", "Registry file", "", "default"), (X["election"], "", "election", "", "default")]
MSGS = [(224, X["voter"], X["registrar"], "MRZ TEXT + C", "call"),
        (388, X["registrar"], X["registry"], "DOCUMENT KEY SEEN?", "call"),
        (428, X["registry"], X["registrar"], "NO", "dashed"),
        (568, X["registrar"], X["registry"], "APPEND DOC, C, LEAF", "call"),
        (612, X["registrar"], X["voter"], "LEAF INDEX, PATH, ROOT", "dashed"),
        (668, X["registrar"], X["election"], "SET_ROOT(ROOT)", "accent")]


def body(c):
    p = [seq(c, ACTORS, MSGS, 40, 828, aw=144)]
    p.append(callout(c, 24, 116, 200, ["voter keygen:", "secret, 31 random bytes", "c = Poseidon(secret)", "secret stays here"]))
    p.append(callout(c, 244, 240, 232, ["c is in 1..r-1", "TD3 MRZ, 2 lines of 44", "check digits: document, birth,", "expiry, optional data, composite", "nationality known, not expired", "key = HMAC(salt, state, number)"]))
    p.append(callout(c, 244, 452, 232, ["leaf = Poseidon4(c, birth_days,", "nationality, expiry)", "append to the depth 10 tree", "new Merkle root"]))
    p.append(callout(c, 724, 692, 204, ["registrar must authorize", "ledger time < opens_at", "else RootsFrozen (19)", "emits root_set"]))
    p.append(marker(c, 804, "OPENS_AT: ROOTS FROZEN, VOTING OPENS"))
    p.append(note(c, 24, 860, "Refused: expired, duplicate document key, duplicate commitment, malformed MRZ, a full tree. Nothing is written."))
    p.append(note(c, 24, 884, "The path is valid for the root at issue time; later issuance changes the root and every path. set_root is sent by"))
    p.append(note(c, 24, 908, "the registrar account (scripts/demo-testnet.ts); the registrar/ code builds the root and sends no transaction."))
    p.append(legend(c, 968, [("line", "Call"), ("accentline", "Root posted on chain"), ("dashed", "Reply")]))
    return "\n".join(p)


svg_doc("credential-issuance",
        "Credential issuance sequence",
        "The voter sends a passport MRZ and a commitment to the registrar, which checks the MRZ check digits and expiry, "
        "refuses a document it has already seen, builds the leaf, appends it to the Merkle tree and returns the leaf index, "
        "path and root; the registrar then posts the root to the election contract with set_root before opens_at, "
        "after which roots are frozen.",
        960, 1008, body)
