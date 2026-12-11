"""Trusted setup: two phases, each closed by the hash of a Stellar ledger announced before it closed."""
from zk import *

W, H = 192, 88
XS = (40, 260, 480)
Y1, Y2, Y3 = 72, 248, 424
SX = 736


def body(c):
    p = [zone(c, 24, 48, 680, 136, "PHASE 1, POWERS OF TAU"),
         zone(c, 24, 224, 680, 136, "PHASE 2, CIRCUIT KEY", off=232),
         zone(c, 24, 400, 680, 136, "CAATINGA AND CHAIN", off=232)]
    for y in (Y1, Y2):
        for a, b in zip(XS, XS[1:]):
            p.append(edge(c, [(a + W, y + 44), (b, y + 44)]))
    # the ledger hash feeds both beacons
    p.append(edge(c, [(SX, 248), (720, 248), (720, Y1 + 44), (XS[2] + W, Y1 + 44)], dash=True))
    p.append(edge(c, [(SX, 280), (720, 280), (720, Y2 + 44), (XS[2] + W, Y2 + 44)], dash=True))
    # phase 1 output prepares phase 2
    bx = XS[2] + W // 2
    p.append(edge(c, [(bx, Y1 + H), (bx, 204), (XS[0] + W // 2, 204), (XS[0] + W // 2, Y2)]))
    p.append(pill(c, 360, 204, "PREPARE PHASE 2"))
    # phase 2 output goes through Caatinga to the verifier
    p.append(edge(c, [(bx, Y2 + H), (bx, 380), (XS[0] + W // 2, 380), (XS[0] + W // 2, Y3)]))
    p.append(pill(c, 360, 380, "FINAL ZKEY"))
    p.append(edge(c, [(XS[0] + W, Y3 + 44), (XS[2], Y3 + 44)], "accent"))
    p.append(pill(c, 370, Y3 + 44, "CTG DEPLOY"))
    p += [node(c, XS[0], Y1, W, H, "INIT", "New tau", "BLS12-381, 2^15", sub2="powersoftau new"),
          node(c, XS[1], Y1, W, H, "LOCAL", "Contributions", "two, OS CSPRNG each", sub2="plus snarkjs randomness"),
          node(c, XS[2], Y1, W, H, "PUBLIC", "Beacon", "hash of ledger N1", "focal", "announced before N1"),
          node(c, XS[0], Y2, W, H, "CIRCUIT", "Groth16 setup", "r1cs + final tau", sub2="circuit_0000.zkey"),
          node(c, XS[1], Y2, W, H, "LOCAL", "Contributions", "two, OS CSPRNG each", sub2="plus snarkjs randomness"),
          node(c, XS[2], Y2, W, H, "PUBLIC", "Beacon", "hash of ledger N2", "focal", "announced before N2"),
          node(c, SX, 220, W, H, "NETWORK", "Stellar testnet", "memo names ledger N", "external", "then N closes"),
          node(c, XS[0], Y3, W, H, "CLI", "Caatinga import", "zk import-ceremony", sub2="zk verify-ceremony"),
          node(c, XS[2], Y3, W, H, "CONTRACT", "verifier", "key fixed at deploy", sub2="vk_hash() on chain")]
    p.append(note(c, 24, 576, "A beacon is the hash of a ledger named in an earlier transaction memo, so it was fixed before it existed."))
    p.append(note(c, 24, 600, "Beacons stop the last contributor from choosing the key. One honest contributor is still required."))
    p.append(note(c, 24, 624, "All contributions so far come from one team member; anyone can add one (docs/ceremony.md)."))
    p.append(legend(c, 684, [("default", "Step"), ("focal", "Public beacon"), ("external", "Outside input"),
                             ("dashed", "Ledger hash"), ("accentline", "Key to chain")]))
    return "\n".join(p)


svg_doc("ceremony",
        "Trusted setup ceremony with Stellar beacons",
        "Phase 1 creates BLS12-381 powers of tau, takes two local contributions and finishes with a beacon: the hash of a "
        "Stellar testnet ledger announced in an earlier transaction memo. Phase 2 runs the Groth16 setup for the circuit, "
        "takes two contributions and a second beacon. Caatinga imports and verifies the final key, which is fixed in the "
        "verifier contract at deployment.",
        960, 724, body)
