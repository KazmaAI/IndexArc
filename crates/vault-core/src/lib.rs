//! Vault cryptography for an isolated utility process.
//! Record encryption uses XChaCha20-Poly1305. Legacy vaults still open with AES-256-GCM.
//! Keys are zeroized after use. SQLCipher is not compiled in this crate.
//! The Node-API exports are built into the cdylib and left out of `cargo test`.

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce as AesNonce};
use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use rand::{rngs::SysRng, TryRng};
use sha2::{Digest, Sha256};
use zeroize::Zeroize;

#[cfg(not(test))]
mod node_api;
mod store;
pub use store::RecordStore;

pub fn derive_key(password: &str, salt: &[u8]) -> [u8; 32] {
    let params = Params::new(19 * 1024, 2, 1, Some(32)).expect("argon2 params");
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; 32];
    argon
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .expect("argon2");
    key
}

pub fn seal(key: &[u8; 32], plaintext: &[u8], aad: &[u8]) -> Vec<u8> {
    let cipher = XChaCha20Poly1305::new(key.into());
    let mut nonce = [0u8; 24];
    SysRng.try_fill_bytes(&mut nonce).expect("OS random source unavailable");
    let encrypted = cipher
        .encrypt(
            &XNonce::from(nonce),
            Payload { msg: plaintext, aad },
        )
        .expect("seal");
    let mut out = nonce.to_vec();
    out.extend(encrypted);
    out
}

pub fn open(key: &[u8; 32], blob: &[u8], aad: &[u8]) -> Result<Vec<u8>, ()> {
    if blob.len() < 24 + 16 {
        return Err(());
    }
    let cipher = XChaCha20Poly1305::new(key.into());
    cipher
        .decrypt(
            <&XNonce>::try_from(&blob[..24]).map_err(|_| ())?,
            Payload { msg: &blob[24..], aad },
        )
        .map_err(|_| ())
}

pub fn open_aes_gcm_v2(key: &[u8; 32], nonce: &[u8], ciphertext: &[u8], aad: &[u8]) -> Result<Vec<u8>, ()> {
    if nonce.len() != 12 {
        return Err(());
    }
    let cipher = Aes256Gcm::new(key.into());
    cipher
        .decrypt(<&aes_gcm::aead::Nonce<Aes256Gcm>>::try_from(nonce).map_err(|_| ())?, Payload { msg: ciphertext, aad })
        .map_err(|_| ())
}

pub fn checksum(bytes: &[u8]) -> [u8; 32] {
    let digest = Sha256::digest(bytes);
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

pub trait BiometricKeyProvider {
    fn unwrap_key(&self, wrapped: &[u8]) -> Result<[u8; 32], ()>;
}

pub struct MockBiometric {
    secret: [u8; 32],
}

impl MockBiometric {
    pub fn new(secret: [u8; 32]) -> Self {
        Self { secret }
    }

    pub fn wrap_key(&self, key: &[u8; 32]) -> Vec<u8> {
        seal(&self.secret, key, b"biometric")
    }
}

impl BiometricKeyProvider for MockBiometric {
    fn unwrap_key(&self, wrapped: &[u8]) -> Result<[u8; 32], ()> {
        let plain = open(&self.secret, wrapped, b"biometric")?;
        if plain.len() != 32 {
            return Err(());
        }
        let mut key = [0u8; 32];
        key.copy_from_slice(&plain);
        Ok(key)
    }
}

pub fn zeroize_key(key: &mut [u8; 32]) {
    key.zeroize();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> [u8; 32] {
        derive_key("correct horse battery staple", b"indexarc-salt-01")
    }

    #[test]
    fn seals_and_opens_with_aad() {
        let key = key();
        let blob = seal(&key, b"secret", b"entry:1");
        assert_eq!(open(&key, &blob, b"entry:1").unwrap(), b"secret");
    }

    #[test]
    fn rejects_wrong_password_wrong_aad_and_bit_flips() {
        let key = key();
        let other = derive_key("wrong password here!!!!", b"indexarc-salt-01");
        let blob = seal(&key, b"secret", b"entry:1");
        assert!(open(&other, &blob, b"entry:1").is_err());
        assert!(open(&key, &blob, b"entry:2").is_err());
        let mut flipped = blob.clone();
        let last = flipped.len() - 1;
        flipped[last] ^= 0x01;
        assert!(open(&key, &flipped, b"entry:1").is_err());
    }

    #[test]
    fn reads_legacy_aes_gcm_and_zeroizes() {
        let key = key();
        let cipher = Aes256Gcm::new((&key).into());
        let nonce = [7u8; 12];
        let ciphertext = cipher
            .encrypt(
                &AesNonce::from(nonce),
                Payload { msg: b"legacy", aad: b"v2" },
            )
            .unwrap();
        assert_eq!(open_aes_gcm_v2(&key, &nonce, &ciphertext, b"v2").unwrap(), b"legacy");
        let mut copy = key;
        zeroize_key(&mut copy);
        assert_eq!(copy, [0u8; 32]);
    }

    #[test]
    fn mock_biometric_unwraps_without_an_os_prompt() {
        let provider = MockBiometric::new([9u8; 32]);
        let key = key();
        let wrapped = provider.wrap_key(&key);
        assert_eq!(provider.unwrap_key(&wrapped).unwrap(), key);
        assert!(provider.unwrap_key(&wrapped[..wrapped.len() - 1]).is_err());
    }

    #[test]
    fn encrypted_sqlite_round_trip_rejects_the_wrong_aad() {
        let dir = std::env::temp_dir().join(format!("indexarc-vault-core-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("vault.db");
        let store = RecordStore::create(&path, key()).unwrap();
        store.put("note-1", "note:note-1", b"hello").unwrap();
        assert_eq!(store.get("note-1", "note:note-1").unwrap(), b"hello");
        assert!(store.get("note-1", "note:other").is_err());
        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn checksum_changes_when_a_byte_changes() {
        let first = checksum(b"vault-v2");
        let second = checksum(b"vault-v3");
        assert_ne!(first, second);
        assert_eq!(checksum(b"vault-v2"), first);
    }

    // Frozen with the pre-upgrade crates, using synthetic data only.
    #[test]
    fn opens_pre_upgrade_records() {
        let key = derive_key("invented sample", b"synthetic-salt-1");
        assert_eq!(checksum(&key), [27, 189, 123, 173, 100, 71, 196, 111, 18, 227, 136, 203, 226, 148, 160, 103, 42, 238, 177, 147, 145, 164, 26, 151, 172, 155, 122, 121, 96, 7, 29, 244]);
        let record = [17, 185, 80, 156, 242, 177, 222, 150, 101, 194, 251, 222, 169, 135, 96, 65, 58, 244, 152, 64, 86, 248, 136, 6, 168, 243, 32, 174, 180, 172, 157, 87, 71, 91, 132, 240, 156, 101, 180, 78, 173, 1, 26, 209, 155];
        assert_eq!(open(&key, &record, b"demo").unwrap(), b"hello");
        assert!(open(&key, &record[..record.len() - 1], b"demo").is_err());
        let legacy = [156, 250, 146, 51, 227, 101, 116, 181, 186, 195, 106, 184, 56, 63, 59, 53, 189, 180, 144, 108, 174, 74];
        assert_eq!(open_aes_gcm_v2(&key, &[5; 12], &legacy, b"v2").unwrap(), b"legacy");
        assert!(open_aes_gcm_v2(&key, &[5; 12], &legacy[1..], b"v2").is_err());
    }
}
