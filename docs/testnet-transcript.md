# Testnet end-to-end transcript

Output of `bun run demo:testnet` on Stellar testnet, 2026-11-27, throwaway friendbot identities, synthetic credentials. Contract IDs change on every run (the script deploys fresh contracts).

```text
registrar identity zk-throwaway-2 GAWVITC4LYQCPRM4QKFBNWPGLN3XDSTY4JA66KE56ZW3TLDI2GY7M3SY
attacker identity  zk-throwaway-3 GCIFIXAKTLXRRAYFBV4GXBUQJ5KP2XA4OCCFGDH4ZOS6M3PSGYYCX4OA
verifier CCQOENY7WOWBGETZOMKEQ3JP6BKZG2OA5WB3AITJSLWFDFLK367LCMXE
election CCECXONFXKXMA3UHTE66HDPNRY5Y756KWPUAGLIWI2X67CR7HE5YCSB2
https://stellar.expert/explorer/testnet/contract/CCQOENY7WOWBGETZOMKEQ3JP6BKZG2OA5WB3AITJSLWFDFLK367LCMXE
https://stellar.expert/explorer/testnet/contract/CCECXONFXKXMA3UHTE66HDPNRY5Y756KWPUAGLIWI2X67CR7HE5YCSB2
params: election_id=7 registrar=GAWVITC4LYQCPRM4QKFBNWPGLN3XDSTY4JA66KE56ZW3TLDI2GY7M3SY choices=2 nationality=76 cutoff_days=39776
verifier vk_hash 768fd658c66a7d7dedbeec9ee92e2661efaffc43cab387fedd18b2dabc69ec62
ctg prove.json vkHash a5a39ca3914ac5b286653ead8cd267873de65407b2e9648bd629654a4869b11a (different hash function, same key; the on-chain hash is the Soroban layout hash)

[1] registrar posts the credential root
  PASS  set_root accepted, tx https://stellar.expert/explorer/testnet/tx/b6f4527661f221538852f59c244e168625aa12a1cedcb345c59e232a9236195e
  root 5d8e4c95cfa03f1e6e1d2e10b04ba0e38e35fd757c4c15e3ab11246c41e1546c

[2] voter generates proofs with `ctg zk prove` (credential 0, synthetic)
  proof for election 7, 7 public signals

[3] negative cases
  tampered public signal (vote 1 -> 0): HostError: Error(Contract, #15) (InvalidProof)
  PASS  tampered signal rejected with InvalidProof (#15)
  proof made for election 8, submitted as is: HostError: Error(Contract, #9) (ElectionIdMismatch)
  PASS  other-election proof rejected with ElectionIdMismatch (#9)
  same proof with the election id relabeled to 7: HostError: Error(Contract, #15) (InvalidProof)
  PASS  relabeled other-election proof rejected with InvalidProof (#15)
  set_root by zk-throwaway-3 (not the registrar): Error(Auth, InvalidAction)
  PASS  non-registrar set_root rejected with Error(Auth, InvalidAction)
  PASS  root_count still 1 (got 1)

[4] cast_vote, voter 1 (first vote after deploy: also refreshes instance TTLs)
  voter 1 simulated: instructions=70206714 writeBytes=236 readOnlyKeys=5 readWriteKeys=2 minResourceFee=2776302 stroops
  PASS  voter 1 accepted, tx https://stellar.expert/explorer/testnet/tx/10eb700905031a6dd131f44c11e0f61bb48f3dcd6ab0aae227a1bd6193d37e4c
  PASS  tally(1) 0 -> 1
  voter 1 on chain: ledger 5948461, fee charged 2413658 stroops (non-refundable resource 27477, refundable 2386081, of which rent 2385631)

[5] cast_vote, voter 2 (different credential and nullifier, steady state)
  voter 2 simulated: instructions=70205419 writeBytes=236 readOnlyKeys=5 readWriteKeys=2 minResourceFee=396039 stroops
  PASS  voter 2 accepted, tx https://stellar.expert/explorer/testnet/tx/7426b40df031f16074af485b67bf6019ad753faaaaf8fd0ad062014990f0aafb
  PASS  tally(0) 0 -> 1
  voter 2 on chain: ledger 5948463, fee charged 343859 stroops (non-refundable resource 27476, refundable 316283, of which rent 315833)

[6] replay the same proof and nullifier
  second vote, same nullifier: HostError: Error(Contract, #14) (NullifierUsed)
  PASS  replayed nullifier rejected with NullifierUsed (#14)
  PASS  tally unchanged: choice 0 = 1, choice 1 = 1

summary: all checks passed
verifier https://stellar.expert/explorer/testnet/contract/CCQOENY7WOWBGETZOMKEQ3JP6BKZG2OA5WB3AITJSLWFDFLK367LCMXE
election https://stellar.expert/explorer/testnet/contract/CCECXONFXKXMA3UHTE66HDPNRY5Y756KWPUAGLIWI2X67CR7HE5YCSB2
```
