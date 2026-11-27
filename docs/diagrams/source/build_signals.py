"""The seven public signals: order, what each binds, who supplies it, what cast_vote checks."""
from zk import *

COLS = [("REGISTRAR", 400), ("VOTER", 484), ("ELECTION", 568), ("LEDGER", 652)]
CW = 80
CHECK_X = 744
# (index, name, binds, {column index: level}, rule, error)
ROWS = [(0, "root", "Merkle root of the credential tree", {0: "can", 1: "cond"}, "in the root history", "UnknownRoot (8)"),
        (1, "nullifier", "Poseidon2(secret, election_id)", {1: "can"}, "not stored yet", "NullifierUsed (14)"),
        (2, "election_id", "this election only, no replay elsewhere", {1: "cond", 2: "can"}, "equals the election id", "ElectionIdMismatch (9)"),
        (3, "vote", "the chosen option, 0 to 7", {1: "can"}, "below the choice count", "InvalidChoice (12)"),
        (4, "min_birth_cutoff_days", "birth_days <= this (age)", {1: "cond", 2: "can"}, "equals the stored cutoff", "CutoffMismatch (10)"),
        (5, "required_nationality", "0 means any, else must match", {1: "cond", 2: "can"}, "equals the stored value", "NationalityMismatch (11)"),
        (6, "today_days", "expiry > this (not expired)", {1: "cond", 3: "can"}, "ledger day or the next", "TodayMismatch (13)")]
TOP, ROW_H = 112, 52


def body(c):
    p = []
    # header row: inline cells, not diagram nodes
    p.append(text(c, 32, 76, "SIGNAL AND WHAT IT BINDS", 10, c["soft"], ls="0.12em"))
    p.append(text(c, CHECK_X + 4, 76, "CHECKED BY CAST_VOTE", 10, c["soft"], ls="0.12em"))
    for name, x in COLS:
        p += [f'<rect x="{x + 2}" y="52" width="{CW - 4}" height="36" rx="6" fill="{c["paper"]}"/>',
              f'<rect x="{x + 2}" y="52" width="{CW - 4}" height="36" rx="6" fill="{c["user_fill"]}" stroke="{c["muted"]}" stroke-width="1"/>',
              text(c, x + CW / 2, 74, name, 10, c["ink"], "middle", ls="0.04em")]
    for r, (i, name, binds, cells, rule, err) in enumerate(ROWS):
        y = TOP + r * ROW_H
        if r % 2 == 0:
            p.append(f'<rect x="28" y="{y}" width="904" height="{ROW_H}" rx="4" fill="{c["zone_fill"]}"/>')
        p.append(text(c, 40, y + 22, f"[{i}]", 12, c["soft"]))
        p.append(text(c, 72, y + 22, name, 13, c["ink"], weight=500))
        p.append(text(c, 72, y + 40, binds, 11, c["muted"]))
        for k, (_, x) in enumerate(COLS):
            lvl = cells.get(k)
            if lvl == "can":
                fill, stroke, tc, t = c["tint"], c["accent"], c["focal_sub"], "ORIGIN"
            elif lvl == "cond":
                fill, stroke, tc, t = c["paper2"], c["muted"], c["muted"], "RELAYS"
            else:
                p.append(text(c, x + CW / 2, y + 31, "-", 12, c["soft"], "middle"))
                continue
            p += [f'<rect x="{x + 4}" y="{y + 12}" width="{CW - 8}" height="28" rx="4" fill="{c["paper"]}"/>',
                  f'<rect x="{x + 4}" y="{y + 12}" width="{CW - 8}" height="28" rx="4" fill="{fill}" stroke="{stroke}" stroke-width="1"/>',
                  text(c, x + CW / 2, y + 30, t, 10, tc, "middle", ls="0.04em")]
        p.append(text(c, CHECK_X + 4, y + 22, rule, 11, c["ink"]))
        p.append(text(c, CHECK_X + 4, y + 40, err, 11, c["soft"]))
    ny = TOP + len(ROWS) * ROW_H + 36
    p.append(note(c, 24, ny, "Each signal is a 32-byte big-endian field element below the field order r, else NonCanonicalSignal (7)."))
    p.append(note(c, 24, ny + 24, "The proof binds all seven to the private secret, credential and path; a tampered value fails as InvalidProof (15)."))
    p.append(legend(c, ny + 84, [("can", "Where the value comes from (election: its stored parameter)"), ("cond", "Voter copies it into the proof")]))
    return "\n".join(p)


H = TOP + len(ROWS) * ROW_H + 36 + 84 + 40
svg_doc("public-signals",
        "Public signals layout",
        "The seven public signals in order are root, nullifier, election_id, vote, min_birth_cutoff_days, required_nationality "
        "and today_days; the voter originates the nullifier and the vote, the registrar originates the root, the election "
        "parameters supply the election id, cutoff and nationality, and the ledger supplies the day, and cast_vote checks every one of them.",
        960, H, body)
