"""Trust model and limits: what is trusted, what is proven or enforced, what stays linkable."""
from zk import *

ZX = (24, 336, 648)
ZW, NW, NH = 288, 256, 88


def body(c):
    p = [zone(c, ZX[0], 48, ZW, 336, "TRUSTED, NOT PROVEN"),
         zone(c, ZX[1], 48, ZW, 336, "PROVEN OR CHECKED ON CHAIN"),
         zone(c, ZX[2], 48, ZW, 336, "STILL LINKABLE")]
    ys = (80, 184, 288)
    cols = [
        [("ROLE", "Registrar", "decides who is eligible", "learns MRZ fields and c"),
         ("SETUP", "Single-party setup", "toxic waste can forge proofs", "production needs a ceremony"),
         ("ROLE", "Deployer", "fixes the key and parameters", "verifier pin is self-reported")],
        [("PROOF", "Groth16 proof", "leaf is in a posted root", "age, nationality, expiry"),
         ("CONTRACT", "election", "root history, parameters, date", "window, nullifier used once"),
         ("CONTRACT", "verifier", "key fixed at deploy", "no setter, no upgrade")],
        [("METADATA", "Funding account", "faucet pays the one-time key", "funding and vote are adjacent"),
         ("METADATA", "Timing", "a vote soon after funding", "bursts narrow the candidates"),
         ("METADATA", "Network", "IP seen by RPC node, faucet", "browser fingerprint")],
    ]
    kinds = ["external", "default", "user"]
    for ci, col in enumerate(cols):
        for ri, (tag, name, s1, s2) in enumerate(col):
            kind = "focal" if (ci == 1 and name == "election") else kinds[ci]
            p.append(node(c, ZX[ci] + 16, ys[ri], NW, NH, tag, name, s1, kind, s2))
    p.append(note(c, 24, 424, "The registrar is trusted for eligibility, never for ballots: it never sees the secret."))
    p.append(note(c, 24, 448, "The vote and the nullifier are public; anonymity is the eligible voters in the root (demo: 5 leaves, 2 eligible)."))
    p.append(note(c, 24, 472, "Without a faucet the web app refuses anonymous submission; a fee-bump relayer is designed, not built."))
    p.append(legend(c, 532, [("external", "Trusted, not enforced"), ("default", "Enforced by proof or contract"),
                             ("focal", "Where the checks run"), ("user", "Visible to an observer")]))
    return "\n".join(p)


svg_doc("trust-model",
        "Trust model and limits",
        "The registrar, the single-party proving setup and the deployer are trusted and not proven; the Groth16 proof, "
        "the election contract and the verifier contract enforce eligibility, one vote per nullifier and a pinned key; "
        "the funding account, timing and network address of a vote remain linkable.",
        960, 572, body)
