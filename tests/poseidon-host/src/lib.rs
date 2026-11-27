//! Checks that the circom Poseidon over BLS12-381 (circuits/lib) equals the
//! Soroban host function `poseidon_permutation` (field BLS12_381), driven
//! through soroban-poseidon's sponge. Vectors come from circuits/lib/vectors.json.
#![cfg(test)]

use soroban_poseidon::PoseidonSponge;
use soroban_sdk::{crypto::bls12_381::Bls12381Fr, Env, Vec as SVec, U256};

fn u256(env: &Env, hex: &str) -> U256 {
    let h = hex.trim_start_matches("0x");
    let mut b = [0u8; 32];
    for i in 0..32 {
        b[i] = u8::from_str_radix(&h[2 * i..2 * i + 2], 16).unwrap();
    }
    U256::from_be_bytes(env, &soroban_sdk::Bytes::from_slice(env, &b))
}

#[test]
fn host_poseidon_matches_circom_vectors() {
    let v: serde_json::Value =
        serde_json::from_str(include_str!("../../../circuits/lib/vectors.json")).unwrap();
    let vectors = v["vectors"].as_array().unwrap();
    assert!(vectors.len() >= 10);
    for case in vectors {
        let env = Env::default();
        let ins = case["inputs"].as_array().unwrap();
        let mut inputs = SVec::new(&env);
        for i in ins {
            inputs.push_back(u256(&env, i.as_str().unwrap()));
        }
        let expected = u256(&env, case["output"].as_str().unwrap());
        let got = match ins.len() {
            1 => PoseidonSponge::<2, Bls12381Fr>::new(&env).compute_hash(&inputs),
            2 => PoseidonSponge::<3, Bls12381Fr>::new(&env).compute_hash(&inputs),
            n => panic!("unsupported arity {n}"),
        };
        assert_eq!(got, expected, "vector {case}");
    }
}
