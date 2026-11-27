"""Proof and vote: prove in the browser, fund a one-time account, cast_vote, verify, record; then a rejected replay."""
from zk import *

X = dict(browser=120, faucet=360, election=600, verifier=840)
ACTORS = [(X["browser"], "", "Voter browser", "", "user"), (X["faucet"], "", "Friendbot", "", "external"),
          (X["election"], "", "election", "", "focal"), (X["verifier"], "", "verifier", "", "default")]
MSGS = [(224, X["browser"], X["faucet"], "FUND ONE-TIME KEY", "call"),
        (264, X["faucet"], X["browser"], "ACCOUNT CREATED", "dashed"),
        (320, X["browser"], X["election"], "CAST_VOTE(PROOF)", "accent"),
        (480, X["election"], X["verifier"], "VERIFY_PROOF", "call"),
        (520, X["verifier"], X["election"], "TRUE", "dashed"),
        (656, X["election"], X["browser"], "SUCCESS", "dashed"),
        (744, X["browser"], X["election"], "CAST_VOTE(SAME N)", "call"),
        (844, X["election"], X["browser"], "NULLIFIERUSED (14)", "dashed")]
FRAMES = [(692, 184, "ALT", "same nullifier again, from a new one-time account")]


def body(c):
    p = [seq(c, ACTORS, MSGS, 40, 892, aw=144, frames=FRAMES)]
    p.append(callout(c, 24, 116, 372, ["witness: secret, credential, Merkle path", "today_days: ledger day read from the RPC node",
                                      "Groth16 proof with snarkjs, checked locally"]))
    p.append(callout(c, 436, 344, 328, ["window open, 7 canonical signals", "known root, election id, cutoff,", "nationality, choice, today_days",
                                       "nullifier not stored yet"]))
    p.append(callout(c, 436, 544, 328, ["write nullifier, tally[choice] + 1", "extend TTLs, emit vote_cast", "a false from the verifier: InvalidProof (15)",
                                       "and nothing is written"]))
    p.append(callout(c, 436, 760, 328, ["nullifier already stored:", "rejected before the verifier call,", "state unchanged"]))
    p.append(note(c, 24, 928, "By default the one-time key signs cast_vote and is dropped; a wallet is an opt-in. Friendbot is testnet only."))
    p.append(note(c, 24, 952, "Anyone can read the result afterwards: tally(c), nullifier_used(n) and the vote_cast events are public."))
    p.append(legend(c, 1012, [("line", "Call"), ("accentline", "Vote submitted"), ("dashed", "Reply"), ("external", "Testnet faucet")]))
    return "\n".join(p)


svg_doc("proof-and-vote",
        "Proof and vote sequence",
        "The voter browser builds the witness and a Groth16 proof, funds a one-time account through friendbot and calls cast_vote; "
        "the election contract checks the window, signals, root, parameters, date and nullifier, calls the verifier, "
        "then stores the nullifier, increments the tally and emits vote_cast; "
        "a second vote with the same nullifier is rejected with NullifierUsed before the verifier is called.",
        960, 1052, body)
