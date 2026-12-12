# Testnet end-to-end transcript

Output of `bun run demo:testnet` on Stellar testnet, 2026-12-12, throwaway friendbot identities, synthetic credentials. The script deploys a fresh verifier and election on every run, so these contract IDs belong to this run only.

This run uses the current contracts and the ceremony key (`vk_hash` `53431539...`, [`ceremony.md`](ceremony.md)). The votes here are sent by the registrar identity on purpose, to measure cost and exercise each negative case one at a time; the anonymous path, where every vote comes from its own one-time account, is in [`testnet-transcript-anonymous.md`](testnet-transcript-anonymous.md).

Since 2026-12-12 the script also sends every proof attack to the ledger instead of stopping at simulation, so each one is a FAILED transaction with its contract error, listed at the end of the log. Each attack reuses the footprint and resources of a valid `cast_vote` simulation (with the attack's own nullifier key), so the transaction reaches the contract and fails on the check under test, not on the footprint.

```text
registrar identity zk-demo-mxkpjrbq-reg GDQV5XHUV6CF4OK47YZP2IZW54BXKW3MHCJOZLNNPO66R6HFSPWBOH3D
attacker identity  zk-demo-mxkpjrbq-att GD7VVPFG4AZ7SFK4K5AUDPVEMTPS5YX3PRJXW2WUNAQEQLDOVRKWRCBN
verifier CDQEAZXL4GJA2HFKNQK5QHBU4OUGBSHFMYQEUQ7USXMHZ4C7UWBCWVH6
election CDQUP3WRZLA474DDGJDOGBPCK65M3Z6MYQF4WH7O6O2KV6HVJEZVB6PN
https://stellar.expert/explorer/testnet/contract/CDQEAZXL4GJA2HFKNQK5QHBU4OUGBSHFMYQEUQ7USXMHZ4C7UWBCWVH6
https://stellar.expert/explorer/testnet/contract/CDQUP3WRZLA474DDGJDOGBPCK65M3Z6MYQF4WH7O6O2KV6HVJEZVB6PN
params: election_id=7 registrar=GDQV5XHUV6CF4OK47YZP2IZW54BXKW3MHCJOZLNNPO66R6HFSPWBOH3D choices=2 nationality=76 cutoff_days=39792
expected vk hash (scripts/vk.ts, from .artifacts/zk/eligible_vote/verification_key.json) 53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9
on-chain vk hash (verifier vk_hash())                                53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9
  PASS  on-chain vk_hash() equals the SHA-256 computed from verification_key.json

[1] registrar posts the credential root
  PASS  set_root accepted, tx https://stellar.expert/explorer/testnet/tx/ea90218bba48a060dd48066a7072f6291c76dfb873603fa82a9f091ed6e4d907
  root 537e443a5ad61a7ee24675f79925d38cab46770f585ee72998efbc5a17f32d02

[2] voter generates proofs with `ctg zk prove` (credential 0, synthetic)
  proof for election 7, 7 public signals

waiting for the window: opens_at 1797097765 (2026-12-12T17:49:25.000Z)
  window open after 66s of waiting

[3] negative cases
  tampered public signal (vote 1 -> 0): HostError: Error(Contract, #15) (InvalidProof)
  PASS  tampered signal rejected with InvalidProof (#15)
  proof made for election 8, submitted as is: HostError: Error(Contract, #9) (ElectionIdMismatch)
  PASS  other-election proof rejected with ElectionIdMismatch (#9)
  same proof with the election id relabeled to 7: HostError: Error(Contract, #15) (InvalidProof)
  PASS  relabeled other-election proof rejected with InvalidProof (#15)

[3b] the same proof attacks, sent to the ledger
  on ledger: FAILED https://stellar.expert/explorer/testnet/tx/8867095ed969581f3592cf28b61df3ffd47d34dc96fafe17b6ccb82f2e467bf1 Error(Contract, #15) (InvalidProof)
  PASS  tampered signal FAILED on the ledger with #15 (expected #15)
  on ledger: FAILED https://stellar.expert/explorer/testnet/tx/97827ede8c262ebbdcd64e9d071128bb5692af246ad57973ac6ded38b1f35520 Error(Contract, #15) (InvalidProof)
  PASS  relabeled other-election proof FAILED on the ledger with #15 (expected #15)
  on ledger: FAILED https://stellar.expert/explorer/testnet/tx/6e5031055b865233c643da6a1e59d66c522c52d789e4258fc273b40c18d1c66b Error(Contract, #9) (ElectionIdMismatch)
  PASS  other-election proof as is FAILED on the ledger with #9 (expected #9)
  nullifier + r (same value mod r, issue #339), simulated: HostError: Error(Contract, #7) (NonCanonicalSignal)
  PASS  aliased nullifier rejected with NonCanonicalSignal (#7)
  on ledger: FAILED https://stellar.expert/explorer/testnet/tx/88bcb9127d383e4e901f8f3224c1fcc1b44537dad4a2b6197a44dc8a8c5405b0 Error(Contract, #7) (NonCanonicalSignal)
  PASS  aliased nullifier (nullifier + r) FAILED on the ledger with #7 (expected #7)
  set_root by zk-demo-mxkpjrbq-att (not the registrar): Error(Auth, InvalidAction)
  PASS  non-registrar set_root rejected with Error(Auth, InvalidAction)
  PASS  root_count still 1 (got 1)
  set_root by the registrar after opens_at: HostError: Error(Contract, #19) (RootsFrozen)
  PASS  registrar set_root after the window opened rejected with RootsFrozen (#19)
  PASS  root_count still 1 after the late set_root

[4] cast_vote, voter 1 (first vote after deploy: also refreshes instance TTLs)
  voter 1 simulated: instructions=70239270 writeBytes=236 readOnlyKeys=5 readWriteKeys=2 minResourceFee=4447692 stroops
  PASS  voter 1 accepted, tx https://stellar.expert/explorer/testnet/tx/702400b7f7514410bb62be6f68e5c66a1a8bfc3013fd83ff87ad1f510fe72794
  PASS  tally(1) 0 -> 1
  voter 1 on chain: ledger 6214830, fee charged 3867044 stroops (non-refundable resource 27486, refundable 3839458, of which rent 3839008)

[5] cast_vote, voter 2 (different credential and nullifier, steady state)
  voter 2 simulated: instructions=70237871 writeBytes=236 readOnlyKeys=5 readWriteKeys=2 minResourceFee=615883 stroops
  PASS  voter 2 accepted, tx https://stellar.expert/explorer/testnet/tx/cd4837a27fef9008cb8dd9b2405b3e49a8729f444d98e1827dd4ee9ca2699a1a
  PASS  tally(0) 0 -> 1
  voter 2 on chain: ledger 6214832, fee charged 535029 stroops (non-refundable resource 27486, refundable 507443, of which rent 506993)

[6] replay the same proof and nullifier
  second vote, same nullifier: HostError: Error(Contract, #14) (NullifierUsed)
  PASS  replayed nullifier rejected with NullifierUsed (#14)
  PASS  tally unchanged: choice 0 = 1, choice 1 = 1
  on ledger: FAILED https://stellar.expert/explorer/testnet/tx/d59085976033a207a196cc9b9970ebaa1f04cf50f512b2902d5330b7c07501c2 Error(Contract, #14) (NullifierUsed)
  PASS  replayed nullifier FAILED on the ledger with #14 (expected #14)
  PASS  tally still unchanged after the replay on the ledger

FAILED transactions left on the ledger
  tampered signal: https://stellar.expert/explorer/testnet/tx/8867095ed969581f3592cf28b61df3ffd47d34dc96fafe17b6ccb82f2e467bf1 (#15 InvalidProof)
  relabeled other-election proof: https://stellar.expert/explorer/testnet/tx/97827ede8c262ebbdcd64e9d071128bb5692af246ad57973ac6ded38b1f35520 (#15 InvalidProof)
  other-election proof as is: https://stellar.expert/explorer/testnet/tx/6e5031055b865233c643da6a1e59d66c522c52d789e4258fc273b40c18d1c66b (#9 ElectionIdMismatch)
  aliased nullifier (nullifier + r): https://stellar.expert/explorer/testnet/tx/88bcb9127d383e4e901f8f3224c1fcc1b44537dad4a2b6197a44dc8a8c5405b0 (#7 NonCanonicalSignal)
  replayed nullifier: https://stellar.expert/explorer/testnet/tx/d59085976033a207a196cc9b9970ebaa1f04cf50f512b2902d5330b7c07501c2 (#14 NullifierUsed)

summary: all checks passed
verifier https://stellar.expert/explorer/testnet/contract/CDQEAZXL4GJA2HFKNQK5QHBU4OUGBSHFMYQEUQ7USXMHZ4C7UWBCWVH6
election https://stellar.expert/explorer/testnet/contract/CDQUP3WRZLA474DDGJDOGBPCK65M3Z6MYQF4WH7O6O2KV6HVJEZVB6PN
```
