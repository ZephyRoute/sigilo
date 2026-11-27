//! Fixture loading shared by the verifier unit tests and the attack matrix.
//! Converts snarkjs JSON (decimal strings) into Soroban byte layouts:
//! G1 = X||Y (96 B), G2 = X.c1||X.c0||Y.c1||Y.c0 (192 B), Fr = 32 B big-endian.
#![allow(dead_code)]
extern crate std;

use ark_bls12_381::{Fq, Fq2};
use ark_serialize::CanonicalSerialize;
use core::str::FromStr;
use serde_json::Value;
use soroban_sdk::{
    crypto::bls12_381::{
        Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine, G1_SERIALIZED_SIZE,
        G2_SERIALIZED_SIZE,
    },
    BytesN, Env,
};

pub const FR_R_BE: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];

pub struct VkParts {
    pub alpha: G1Affine,
    pub beta: G2Affine,
    pub gamma: G2Affine,
    pub delta: G2Affine,
    pub ic: std::vec::Vec<G1Affine>,
}

pub struct ProofParts {
    pub a: G1Affine,
    pub b: G2Affine,
    pub c: G1Affine,
}

pub fn json(s: &str) -> Value {
    serde_json::from_str(s).unwrap()
}

fn fq(v: &Value) -> Fq {
    Fq::from_str(v.as_str().unwrap()).unwrap()
}

pub fn g1(env: &Env, p: &Value) -> G1Affine {
    let pt = ark_bls12_381::G1Affine::new(fq(&p[0]), fq(&p[1]));
    let mut buf = [0u8; G1_SERIALIZED_SIZE];
    pt.serialize_uncompressed(&mut buf[..]).unwrap();
    G1Affine::from_array(env, &buf)
}

pub fn g2(env: &Env, p: &Value) -> G2Affine {
    let x = Fq2::new(fq(&p[0][0]), fq(&p[0][1]));
    let y = Fq2::new(fq(&p[1][0]), fq(&p[1][1]));
    let pt = ark_bls12_381::G2Affine::new(x, y);
    let mut buf = [0u8; G2_SERIALIZED_SIZE];
    pt.serialize_uncompressed(&mut buf[..]).unwrap();
    G2Affine::from_array(env, &buf)
}

pub fn vk(env: &Env, v: &Value) -> VkParts {
    VkParts {
        alpha: g1(env, &v["vk_alpha_1"]),
        beta: g2(env, &v["vk_beta_2"]),
        gamma: g2(env, &v["vk_gamma_2"]),
        delta: g2(env, &v["vk_delta_2"]),
        ic: v["IC"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| g1(env, p))
            .collect(),
    }
}

pub fn proof(env: &Env, v: &Value) -> ProofParts {
    ProofParts {
        a: g1(env, &v["pi_a"]),
        b: g2(env, &v["pi_b"]),
        c: g1(env, &v["pi_c"]),
    }
}

/// Decimal string to 32 bytes big-endian (no field reduction).
pub fn dec_to_be32(s: &str) -> [u8; 32] {
    let mut out = [0u8; 32];
    for ch in s.bytes() {
        let mut carry = u32::from(ch - b'0');
        for b in out.iter_mut().rev() {
            let v = u32::from(*b) * 10 + carry;
            *b = (v & 0xff) as u8;
            carry = v >> 8;
        }
        assert_eq!(carry, 0, "value does not fit in 256 bits");
    }
    out
}

pub fn signals(v: &Value) -> [[u8; 32]; 7] {
    let a = v.as_array().unwrap();
    assert_eq!(a.len(), 7);
    core::array::from_fn(|i| dec_to_be32(a[i].as_str().unwrap()))
}

pub fn to_vec(env: &Env, s: &[[u8; 32]]) -> soroban_sdk::Vec<BytesN<32>> {
    let mut out = soroban_sdk::Vec::new(env);
    for x in s {
        out.push_back(BytesN::from_array(env, x));
    }
    out
}

/// `value + r` as 32 bytes big-endian: the non-canonical alias of `value`.
pub fn plus_r(value: &[u8; 32]) -> [u8; 32] {
    let mut out = [0u8; 32];
    let mut carry = 0u16;
    for i in (0..32).rev() {
        let v = u16::from(value[i]) + u16::from(FR_R_BE[i]) + carry;
        out[i] = (v & 0xff) as u8;
        carry = v >> 8;
    }
    assert_eq!(carry, 0, "value + r overflows 256 bits");
    out
}
