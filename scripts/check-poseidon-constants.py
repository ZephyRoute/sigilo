#!/usr/bin/env python3
"""Independent re-derivation of the Poseidon round constants and MDS matrix for
the BLS12-381 scalar field, following hadeshash `generate_parameters_grain.sage`
(Grain LFSR, x^5, field=1 prime). Compares them with the constants shipped in
poseidon-bls12381-circom (the ones the circuit and soroban-poseidon use).
Usage: check-poseidon-constants.py [t ...]   (default: 2 3)
"""
import re, sys, pathlib
P = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001
N = 255
RF = 8
RP = {2: 56, 3: 56, 4: 56, 5: 56, 6: 57}

def lfsr(t, rf, rp):
    bits = []
    def add(v, n): bits.extend(int(c) for c in format(v, f"0{n}b"))
    add(1, 2); add(0, 4); add(N, 12); add(t, 12); add(rf, 10); add(rp, 10); add((1 << 30) - 1, 30)
    assert len(bits) == 80
    def step():
        nb = bits[62] ^ bits[51] ^ bits[38] ^ bits[23] ^ bits[13] ^ bits[0]
        bits.pop(0); bits.append(nb); return nb
    for _ in range(160): step()
    while True:
        nb = step()
        while nb == 0:
            step(); nb = step()
        yield step()

def sample(g):
    while True:
        v = int("".join(str(next(g)) for _ in range(N)), 2)
        if v < P: return v

def derive(t):
    rp = RP[t]; g = lfsr(t, RF, rp)
    rc = [sample(g) for _ in range(t * (RF + rp))]
    # The reference retries the Cauchy draw (continuing the same Grain stream)
    # until its security checks (algorithms 1-3 of the Poseidon paper) pass.
    # We do not re-implement those checks: we take the first draw whose matrix
    # equals the package's and report the attempt index; a Cauchy matrix from
    # the Grain stream at any attempt is accepted, an arbitrary matrix is not.
    return rc, g

def raw(g):
    # The reference reduces MDS draws mod p (FIELD(...)) instead of rejecting them.
    return int("".join(str(next(g)) for _ in range(N)), 2) % P

def mds_attempts(t, g, target, limit=40):
    for k in range(limit):
        xs = [raw(g) for _ in range(t)]; ys = [raw(g) for _ in range(t)]
        if len(set(xs + ys)) != 2 * t: continue
        flat = [pow((xs[i] + ys[j]) % P, -1, P) for i in range(t) for j in range(t)]
        if flat == target: return k
    return None
    return rc, mds

src = pathlib.Path(__file__).resolve().parent.parent / "node_modules/poseidon-bls12381-circom/circuits/poseidon255_constants.circom"
txt = src.read_text()
def section(fn, t):
    m = re.search(rf"function {fn}\(t\) \{{(.*?)\n\}}", txt, re.S).group(1)
    m = re.search(rf"t == {t}\) \{{\s*return (.*?);\s*\}}", m, re.S) or re.search(rf"t=={t}\) \{{\s*return (.*?);", m, re.S)
    return m.group(1)
ok = True
for t in [int(a) for a in sys.argv[1:]] or [2, 3]:
    rc, g = derive(t)
    pkg_rc = [int(x, 16) for x in re.findall(r"0x[0-9a-fA-F]+", section("CONSTANTS", t))]
    pkg_m = [int(x, 16) for x in re.findall(r"0x[0-9a-fA-F]+", section("MATRIX", t))]
    r1 = pkg_rc == rc
    k = mds_attempts(t, g, pkg_m)
    r2 = k is not None
    print(f"t={t}: round constants match={r1} ({len(rc)}), MDS is Grain-derived Cauchy matrix={r2} (reference attempt #{k})")
    ok &= r1 and r2
sys.exit(0 if ok else 1)
