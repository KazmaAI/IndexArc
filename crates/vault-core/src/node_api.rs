use napi::bindgen_prelude::*;
use napi_derive::napi;
use rand::{rngs::SysRng, TryRng};
use zeroize::Zeroize;

const SALT_LEN: usize = 16;

fn encode_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0xf) as usize] as char);
    }
    out
}

fn decode_hex(text: &str) -> Result<Vec<u8>> {
    if text.len() % 2 != 0 {
        return Err(Error::from_reason("odd hex length"));
    }
    let mut out = Vec::with_capacity(text.len() / 2);
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let hi = hex_value(bytes[i])?;
        let lo = hex_value(bytes[i + 1])?;
        out.push((hi << 4) | lo);
        i += 2;
    }
    Ok(out)
}

fn hex_value(byte: u8) -> Result<u8> {
    match byte {
        b'0'..=b'9' => Ok(byte - b'0'),
        b'a'..=b'f' => Ok(byte - b'a' + 10),
        b'A'..=b'F' => Ok(byte - b'A' + 10),
        _ => Err(Error::from_reason("bad hex")),
    }
}

#[napi]
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// Seal `text` under a key derived from `password`.
/// Output (hex): 16-byte random salt, then the XChaCha20-Poly1305 blob.
/// The salt is per blob, so equal passwords do not produce equal keys.
#[napi]
pub fn seal_text(mut password: String, aad: String, text: String) -> String {
    let mut salt = [0u8; SALT_LEN];
    SysRng.try_fill_bytes(&mut salt).expect("OS random source unavailable");
    let mut key = crate::derive_key(&password, &salt);
    password.zeroize();
    let mut out = salt.to_vec();
    out.extend(crate::seal(&key, text.as_bytes(), aad.as_bytes()));
    key.zeroize();
    encode_hex(&out)
}

#[napi]
pub fn open_text(mut password: String, aad: String, blob: String) -> Result<String> {
    let raw = match decode_hex(&blob) {
        Ok(raw) if raw.len() > SALT_LEN => raw,
        Ok(_) => {
            password.zeroize();
            return Err(Error::from_reason("open failed"));
        }
        Err(err) => {
            password.zeroize();
            return Err(err);
        }
    };
    let mut key = crate::derive_key(&password, &raw[..SALT_LEN]);
    password.zeroize();
    let opened = crate::open(&key, &raw[SALT_LEN..], aad.as_bytes());
    key.zeroize();
    let plain = opened.map_err(|_| Error::from_reason("open failed"))?;
    String::from_utf8(plain).map_err(|err| {
        // The rejected bytes are the plaintext: wipe them, report no detail.
        let mut bytes = err.into_bytes();
        bytes.zeroize();
        Error::from_reason("open failed")
    })
}
