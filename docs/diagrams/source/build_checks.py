"""cast_vote, in contract order: every check that runs before the only state write."""
from zk import *

W, H = 184, 88
XS = (40, 272, 504, 736)
Y1, Y2 = 64, 232


def body(c):
    cx = [x + W // 2 for x in XS]
    p = []
    # row 1, left to right
    for a, b in zip(XS, XS[1:]):
        p.append(edge(c, [(a + W, Y1 + 44), (b, Y1 + 44)]))
    # down the right side
    p.append(edge(c, [(cx[3], Y1 + H), (cx[3], Y2)]))
    p.append(pill(c, cx[3], (Y1 + H + Y2) // 2, "PASS"))
    # row 2, right to left; the cross-contract call and the write are the value path
    p.append(edge(c, [(XS[3], Y2 + 44), (XS[2] + W, Y2 + 44)]))
    p.append(edge(c, [(XS[2], Y2 + 44), (XS[1] + W, Y2 + 44)], "accent"))
    p.append(edge(c, [(XS[1], Y2 + 44), (XS[0] + W, Y2 + 44)], "accent"))
    p += [node(c, XS[0], Y1, W, H, "CALL", "cast_vote", "proof, 7 signals", "user", "any submitter"),
          node(c, XS[1], Y1, W, H, "CHECK", "Window", "opens_at <= t < closes", sub2="errors 4, 5"),
          node(c, XS[2], Y1, W, H, "CHECK", "Encoding", "7 signals, each < r", sub2="errors 6, 7"),
          node(c, XS[3], Y1, W, H, "CHECK", "Statement", "known root, id, params", sub2="errors 8 to 11"),
          node(c, XS[3], Y2, W, H, "CHECK", "Choice and day", "vote < choices", sub2="day in [d, d+1]: 12, 13"),
          node(c, XS[2], Y2, W, H, "CHECK", "Nullifier", "never seen before", sub2="error 14"),
          node(c, XS[1], Y2, W, H, "CONTRACT", "verifier", "Groth16 pairing check", sub2="pinned key: error 15"),
          node(c, XS[0], Y2, W, H, "STATE", "Record", "nullifier, tally + 1", "focal", "emits vote_cast")]
    p.append(note(c, 24, 372, "Checks run in this order. The first failure returns its error code and nothing is written."))
    p.append(note(c, 24, 396, "Every signal is checked below r before it becomes a field element, so n and n + r are not two keys."))
    p.append(note(c, 24, 420, "The vote counts only if the verifier returns true: false is InvalidProof (15), a trap is VerifierFailed (16)."))
    p.append(legend(c, 480, [("user", "Caller"), ("default", "Check"), ("focal", "Only state write"), ("accentline", "Vote path")]))
    return "\n".join(p)


svg_doc("cast-vote-checks",
        "cast_vote checks in contract order",
        "cast_vote checks the voting window, the signal count and canonical encoding, the known root, election id and "
        "eligibility parameters, the choice and the day against ledger time, and that the nullifier is unused, then calls "
        "the verifier contract; only when the proof verifies does it record the nullifier, increment the tally and emit vote_cast.",
        960, 520, body)
