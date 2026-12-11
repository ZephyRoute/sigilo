# Testnet end-to-end transcript

Output of `bun run demo:testnet` on Stellar testnet, 2026-12-11, throwaway friendbot identities, synthetic credentials. The script deploys a fresh verifier and election on every run, so these contract IDs belong to this run only.

This run uses the current contracts and the ceremony key (`vk_hash` `53431539...`, [`ceremony.md`](ceremony.md)). The votes here are sent by the registrar identity on purpose, to measure cost and exercise each negative case one at a time; the anonymous path, where every vote comes from its own one-time account, is in [`testnet-transcript-anonymous.md`](testnet-transcript-anonymous.md).

```text
registrar identity zk-demo-mximbyx6-reg GBU2QE7I6KMLUWIKZPMDVGRU2Q43PLHO5NAN7QDFN44BXNFEWME6W6WO
attacker identity  zk-demo-mximbyx6-att GAXGOTST5POJEZMJ2SN6JFPE6QI6FE3JVGVZC7BRWSEST55EO7WMKMZM
verifier CB4JJY37SN7CZS7BRPI7LB2B2A6HTGJTM3DQ35VESTVUSICHUM34TQML
election CAN5A627XHVPQ72AXAMQGIFESL7COHPSXFR7YU3SO5Y4B6D3SYIXSPPX
https://stellar.expert/explorer/testnet/contract/CB4JJY37SN7CZS7BRPI7LB2B2A6HTGJTM3DQ35VESTVUSICHUM34TQML
https://stellar.expert/explorer/testnet/contract/CAN5A627XHVPQ72AXAMQGIFESL7COHPSXFR7YU3SO5Y4B6D3SYIXSPPX
params: election_id=7 registrar=GBU2QE7I6KMLUWIKZPMDVGRU2Q43PLHO5NAN7QDFN44BXNFEWME6W6WO choices=2 nationality=76 cutoff_days=39791
expected vk hash (scripts/vk.ts, from .artifacts/zk/eligible_vote/verification_key.json) 53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9
on-chain vk hash (verifier vk_hash())                                53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9
  PASS  on-chain vk_hash() equals the SHA-256 computed from verification_key.json

[1] registrar posts the credential root
  PASS  set_root accepted, tx https://stellar.expert/explorer/testnet/tx/9c85e4bb3f20fb6bc2f1bcfad2f936b4911555848cd4fcbdeab632ccba222603
  root 537e443a5ad61a7ee24675f79925d38cab46770f585ee72998efbc5a17f32d02

[2] voter generates proofs with `ctg zk prove` (credential 0, synthetic)
  proof for election 7, 7 public signals

waiting for the window: opens_at 1796971428 (2026-12-11T06:43:48.000Z)
  window open after 69s of waiting

[3] negative cases
  tampered public signal (vote 1 -> 0): HostError: Error(Contract, #15) (InvalidProof)
  PASS  tampered signal rejected with InvalidProof (#15)
  proof made for election 8, submitted as is: HostError: Error(Contract, #9) (ElectionIdMismatch)
  PASS  other-election proof rejected with ElectionIdMismatch (#9)
  same proof with the election id relabeled to 7: HostError: Error(Contract, #15) (InvalidProof)
  PASS  relabeled other-election proof rejected with InvalidProof (#15)
  set_root by zk-demo-mximbyx6-att (not the registrar): Error(Auth, InvalidAction)
  PASS  non-registrar set_root rejected with Error(Auth, InvalidAction)
  PASS  root_count still 1 (got 1)
  set_root by the registrar after opens_at: HostError: Error(Contract, #19) (RootsFrozen)
  PASS  registrar set_root after the window opened rejected with RootsFrozen (#19)
  PASS  root_count still 1 after the late set_root

[4] cast_vote, voter 1 (first vote after deploy: also refreshes instance TTLs)
  voter 1 simulated: instructions=70238949 writeBytes=236 readOnlyKeys=5 readWriteKeys=2 minResourceFee=4494105 stroops
  PASS  voter 1 accepted, tx https://stellar.expert/explorer/testnet/tx/7065eeefa38faa931caa151bf6e13f9382f61f225cae43fff32b61cd59488991
  PASS  tally(1) 0 -> 1
  voter 1 on chain: ledger 6189558, fee charged 3907400 stroops (non-refundable resource 27486, refundable 3879814, of which rent 3879364)

[5] cast_vote, voter 2 (different credential and nullifier, steady state)
  voter 2 simulated: instructions=70237654 writeBytes=236 readOnlyKeys=5 readWriteKeys=2 minResourceFee=621989 stroops
  PASS  voter 2 accepted, tx https://stellar.expert/explorer/testnet/tx/a50dfe646bd88f6a11e7c90b6e59edeb8f2b9503f68bf1ca7257fc83011ff2fd
  PASS  tally(0) 0 -> 1
  voter 2 on chain: ledger 6189560, fee charged 540339 stroops (non-refundable resource 27486, refundable 512753, of which rent 512303)

[6] replay the same proof and nullifier
  second vote, same nullifier: HostError: Error(Contract, #14) (NullifierUsed)
  PASS  replayed nullifier rejected with NullifierUsed (#14)
  PASS  tally unchanged: choice 0 = 1, choice 1 = 1

summary: all checks passed
verifier https://stellar.expert/explorer/testnet/contract/CB4JJY37SN7CZS7BRPI7LB2B2A6HTGJTM3DQ35VESTVUSICHUM34TQML
election https://stellar.expert/explorer/testnet/contract/CAN5A627XHVPQ72AXAMQGIFESL7COHPSXFR7YU3SO5Y4B6D3SYIXSPPX
```
