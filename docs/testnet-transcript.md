# Testnet end-to-end transcript

Output of `bun run demo:testnet` on Stellar testnet, 2026-11-27, throwaway friendbot identities, synthetic credentials. Contract IDs change on every run (the script deploys fresh contracts).

The election deployed in this run is the build of commit `07eddbd`, before the constructor guards and the root TTL and date fixes; its verifier is the current one. The current election code is deployed in [`testnet-transcript-anonymous.md`](testnet-transcript-anonymous.md). Hashes and how they were checked: [`REVIEWING.md`](REVIEWING.md#8-verification-pass-2026-11-30).

```text
registrar identity zk-demo-mwypkglv-reg GCHSJ2ZP6KOMK25EZJZFC44AKA4KZWJORP376VE2BD27DOD7PXIYHCY6
attacker identity  zk-demo-mwypkglv-att GAVWP7DYINV3VZCACND7TCI7C4QZDKSR7OJYDQWA6FVOK4NK3DHB2F4D
verifier CAFHPWRN25CKRNPTXKUVI2RBGCAAV7XRJV5FFIU24Z55AA7VY4TROUFC
election CAFYOFJGYV4QQASGMP5OS46OMCQFXU6GYGV5VSTJ6MLJPNMRIGBUWLQB
https://stellar.expert/explorer/testnet/contract/CAFHPWRN25CKRNPTXKUVI2RBGCAAV7XRJV5FFIU24Z55AA7VY4TROUFC
https://stellar.expert/explorer/testnet/contract/CAFYOFJGYV4QQASGMP5OS46OMCQFXU6GYGV5VSTJ6MLJPNMRIGBUWLQB
params: election_id=7 registrar=GCHSJ2ZP6KOMK25EZJZFC44AKA4KZWJORP376VE2BD27DOD7PXIYHCY6 choices=2 nationality=76 cutoff_days=39776
expected vk hash (scripts/vk.ts, from .artifacts/zk/eligible_vote/verification_key.json) 65b73b7f766ff9d8521434f259d2f12fbc54d2c41ca6e1592691febec6130250
on-chain vk hash (verifier vk_hash())                                65b73b7f766ff9d8521434f259d2f12fbc54d2c41ca6e1592691febec6130250
  PASS  on-chain vk_hash() equals the SHA-256 computed from verification_key.json

[1] registrar posts the credential root
  PASS  set_root accepted, tx https://stellar.expert/explorer/testnet/tx/5588e74cead1ba6fc1e1732106b0e2d3fe3d474c06a5bdb151d651b3a894120a
  root 537e443a5ad61a7ee24675f79925d38cab46770f585ee72998efbc5a17f32d02

[2] voter generates proofs with `ctg zk prove` (credential 0, synthetic)
  proof for election 7, 7 public signals

waiting for the window: opens_at 1795767541 (2026-11-27T08:19:01.000Z)
  window open after 75s of waiting

[3] negative cases
  (the five rejections below are simulations, not transactions: the failed simulation printed the error and nothing was submitted, so there is no transaction hash)
  tampered public signal (vote 1 -> 0): HostError: Error(Contract, #15) (InvalidProof)
  PASS  tampered signal rejected with InvalidProof (#15)
  proof made for election 8, submitted as is: HostError: Error(Contract, #9) (ElectionIdMismatch)
  PASS  other-election proof rejected with ElectionIdMismatch (#9)
  same proof with the election id relabeled to 7: HostError: Error(Contract, #15) (InvalidProof)
  PASS  relabeled other-election proof rejected with InvalidProof (#15)
  set_root by zk-demo-mwypkglv-att (not the registrar): Error(Auth, InvalidAction)
  PASS  non-registrar set_root rejected with Error(Auth, InvalidAction)
  PASS  root_count still 1 (got 1)
  set_root by the registrar after opens_at: HostError: Error(Contract, #19) (RootsFrozen)
  PASS  registrar set_root after the window opened rejected with RootsFrozen (#19)
  PASS  root_count still 1 after the late set_root

[4] cast_vote, voter 1 (first vote after deploy: also refreshes instance TTLs)
  voter 1 simulated: instructions=70222634 writeBytes=236 readOnlyKeys=5 readWriteKeys=2 minResourceFee=2800413 stroops
  PASS  voter 1 accepted, tx https://stellar.expert/explorer/testnet/tx/4e7e5158e8e1efbccbcaf0e0ca8ab23ee3ce4226f7adf8638e7777629ad003fd
  PASS  tally(1) 0 -> 1
  voter 1 on chain: ledger 5948782, fee charged 2434625 stroops (non-refundable resource 27481, refundable 2407044, of which rent 2406594)

[5] cast_vote, voter 2 (different credential and nullifier, steady state)
  voter 2 simulated: instructions=70221235 writeBytes=236 readOnlyKeys=5 readWriteKeys=2 minResourceFee=399209 stroops
  PASS  voter 2 accepted, tx https://stellar.expert/explorer/testnet/tx/38bcc454b839fc85fc083e5fef33d5ad6d5fbf81f940aefe6078350b4907b2ad
  PASS  tally(0) 0 -> 1
  voter 2 on chain: ledger 5948785, fee charged 346616 stroops (non-refundable resource 27481, refundable 319035, of which rent 318585)

[6] replay the same proof and nullifier
  (this rejection is also a simulation with no transaction hash)
  second vote, same nullifier: HostError: Error(Contract, #14) (NullifierUsed)
  PASS  replayed nullifier rejected with NullifierUsed (#14)
  PASS  tally unchanged: choice 0 = 1, choice 1 = 1

summary: all checks passed
verifier https://stellar.expert/explorer/testnet/contract/CAFHPWRN25CKRNPTXKUVI2RBGCAAV7XRJV5FFIU24Z55AA7VY4TROUFC
election https://stellar.expert/explorer/testnet/contract/CAFYOFJGYV4QQASGMP5OS46OMCQFXU6GYGV5VSTJ6MLJPNMRIGBUWLQB
```
