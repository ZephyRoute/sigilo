"""System architecture: off-chain actors, the two contracts, and who talks to whom."""
from zk import *


def body(c):
    p = [zone(c, 24, 40, 912, 144, "OFF CHAIN"), zone(c, 24, 232, 912, 168, "ON CHAIN, STELLAR")]
    # off chain: registrar -> voter browser
    p.append(edge(c, [(260, 116), (380, 116)]))
    p.append(pill(c, 320, 116, "CREDENTIAL"))
    # registrar posts the root
    p.append(edge(c, [(232, 160), (232, 332), (380, 332)]))
    p.append(pill(c, 232, 208, "SET_ROOT"))
    # voter submits the vote (value path)
    p.append(edge(c, [(480, 160), (480, 288)], "accent"))
    p.append(pill(c, 480, 208, "CAST_VOTE"))
    # election calls the verifier (value path)
    p.append(edge(c, [(580, 332), (700, 332)], "accent"))
    p.append(pill(c, 640, 332, "VERIFY_PROOF"))
    # auditor reads, no wallet
    p.append(edge(c, [(740, 160), (740, 248), (548, 248), (548, 288)], dash=True))
    p.append(pill(c, 740, 208, "VIEWS, EVENTS"))
    p.append(edge(c, [(840, 160), (840, 288)], dash=True))
    p.append(pill(c, 840, 208, "VK_HASH"))
    p += [node(c, 60, 72, 200, 88, "TOOL", "Registrar", "credential tree, depth 10", sub2="synthetic MRZ fields"),
          node(c, 380, 72, 200, 88, "BROWSER", "Voter browser", "witness, Groth16 proof", "user", "one-time account"),
          node(c, 700, 72, 200, 88, "BROWSER", "Auditor page", "#audit, no wallet", "user", "recomputes the checks"),
          node(c, 380, 288, 200, 88, "CONTRACT", "election", "nullifiers, tally, roots", "focal", "emits vote_cast"),
          node(c, 700, 288, 200, 88, "CONTRACT", "verifier", "Groth16, BLS12-381", sub2="key fixed at deploy")]
    p.append(note(c, 24, 440, "Browsers reach the contracts through a Stellar RPC node. The web demo bundles its five synthetic credentials."))
    p.append(note(c, 24, 464, "The registrar is trusted for eligibility. The chain checks the proof, the nullifier, the parameters and the date."))
    p.append(legend(c, 524, [("line", "Call or data"), ("accentline", "Vote path"), ("dashed", "Read only"), ("user", "Runs in a browser")]))
    return "\n".join(p)


svg_doc("architecture",
        "Sigilo architecture: registrar, voter browser, election and verifier",
        "The registrar builds the credential tree off chain and posts its root to the election contract; the voter browser proves "
        "eligibility with Groth16 and calls cast_vote on the election contract, which calls the verifier contract; "
        "the auditor page reads the election views and events and the verifier key hash without a wallet.",
        960, 564, body)
