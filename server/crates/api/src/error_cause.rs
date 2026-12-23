//! What the server log may say about the error underneath an internal one (issue #144, ADR-0060).
//!
//! Some errors quote what they choked on: a JSON error can hold a stored value, a base64 error a
//! byte of a key, an archive error a file's name. So no error is logged through its own `Display`
//! unless it was looked at here, and an error type without a [`LogCause`] does not compile into
//! [`crate::error::ApiError::internal_from`]. When adding one, name the kind of failure and leave
//! out anything that could come from a user, a file or a key.

use std::fmt::Debug;

use synapse_lab_crypto::CryptoError;
use synapse_lab_skill_package::SkillPackageError;
use synapse_lab_storage::StorageError;

use crate::error::ApiError;
use crate::keystore::KeyStoreError;
use crate::secret_scan::PatternError;

pub(crate) trait LogCause {
    fn log_cause(&self) -> String;
}

/// The name of an enum's variant without what it holds.
fn variant_name(err: &impl Debug) -> String {
    let text = format!("{err:?}");
    let end = text
        .find(|c: char| !c.is_ascii_alphanumeric() && c != '_')
        .unwrap_or(text.len());
    text[..end].to_owned()
}

impl LogCause for sqlx::Error {
    fn log_cause(&self) -> String {
        match self {
            // SQLite names the table, column or constraint, never the value.
            Self::Database(err) => format!(
                "database error {}: {}",
                err.code().unwrap_or_default(),
                err.message()
            ),
            Self::Io(err) => format!("database {}", err.log_cause()),
            // The source of a decoding error may quote the value.
            Self::ColumnDecode { index, .. } => format!("database column {index} not readable"),
            Self::ColumnNotFound(name) => format!("database column {name} not found"),
            other => format!("database error {}", variant_name(other)),
        }
    }
}

impl LogCause for std::io::Error {
    fn log_cause(&self) -> String {
        match self.raw_os_error() {
            Some(code) => format!("I/O error: {}", Self::from_raw_os_error(code)),
            None => format!("I/O error: {}", self.kind()),
        }
    }
}

impl LogCause for StorageError {
    fn log_cause(&self) -> String {
        match self {
            Self::Db(err) => err.log_cause(),
            Self::Io(err) => err.log_cause(),
            // The name is the hash of the ciphertext.
            Self::BlobNotFound(sha256) => format!("ciphertext file {sha256} not found"),
            other => format!("storage error {}", variant_name(other)),
        }
    }
}

impl LogCause for KeyStoreError {
    fn log_cause(&self) -> String {
        match self {
            Self::Db(err) => err.log_cause(),
            Self::KeyFileIo { source, .. } => format!("master key file {}", source.log_cause()),
            other => format!("key store error {}", variant_name(other)),
        }
    }
}

impl LogCause for CryptoError {
    fn log_cause(&self) -> String {
        match self {
            // A key's ID is no secret (`/readyz` shows the active one).
            Self::UnknownKeyId(kid) => format!("unknown master key id {kid}"),
            other => format!("crypto error {}", variant_name(other)),
        }
    }
}

impl LogCause for serde_json::Error {
    fn log_cause(&self) -> String {
        format!(
            "JSON {:?} error at line {} column {}",
            self.classify(),
            self.line(),
            self.column()
        )
    }
}

impl LogCause for SkillPackageError {
    fn log_cause(&self) -> String {
        format!("skill archive error {}", variant_name(self))
    }
}

impl LogCause for PatternError {
    fn log_cause(&self) -> String {
        format!("pattern error {}", variant_name(self))
    }
}

/// A stored value that a check for user input refused.
impl LogCause for ApiError {
    fn log_cause(&self) -> String {
        format!("refused as {}", self.body.code)
    }
}

impl LogCause for std::string::FromUtf8Error {
    fn log_cause(&self) -> String {
        "not UTF-8 text".to_owned()
    }
}

impl LogCause for base64::DecodeError {
    fn log_cause(&self) -> String {
        "not base64".to_owned()
    }
}

impl LogCause for std::num::TryFromIntError {
    fn log_cause(&self) -> String {
        "number out of range".to_owned()
    }
}

impl LogCause for tokio::task::JoinError {
    fn log_cause(&self) -> String {
        // The panic's own message went to standard error when it happened.
        let how = if self.is_panic() {
            "panicked"
        } else {
            "was cancelled"
        };
        format!("worker task {how}")
    }
}

#[cfg(test)]
mod tests {
    use base64::Engine;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    use super::*;

    const SECRET: &str = "S3cret-value";

    /// TEST-CAUSE-002: a database failure keeps what tells failures apart and not the value.
    #[tokio::test]
    async fn test_cause_002_database_failures_are_told_apart_without_the_value() {
        let dir = tempfile::tempdir().unwrap();
        let pool = SqlitePoolOptions::new()
            .max_connections(2)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(dir.path().join("cause.sqlite"))
                    .create_if_missing(true)
                    .busy_timeout(std::time::Duration::ZERO),
            )
            .await
            .unwrap();
        sqlx::query("CREATE TABLE t (v TEXT UNIQUE CHECK (v <> 'no'))")
            .execute(&pool)
            .await
            .unwrap();
        let insert = |v: &'static str| {
            sqlx::query("INSERT INTO t (v) VALUES (?)")
                .bind(v)
                .execute(&pool)
        };
        insert(SECRET).await.unwrap();
        assert_eq!(
            insert(SECRET).await.unwrap_err().log_cause(),
            "database error 2067: UNIQUE constraint failed: t.v"
        );

        let mut writer = pool.acquire().await.unwrap();
        sqlx::query("BEGIN IMMEDIATE")
            .execute(&mut *writer)
            .await
            .unwrap();
        assert_eq!(
            insert("other").await.unwrap_err().log_cause(),
            "database error 5: database is locked"
        );
        sqlx::query("ROLLBACK").execute(&mut *writer).await.unwrap();

        let unreadable = sqlx::query_as::<_, (i64,)>("SELECT v FROM t")
            .fetch_one(&pool)
            .await
            .unwrap_err()
            .log_cause();
        assert_eq!(unreadable, "database column 0 not readable");
        assert_eq!(
            sqlx::Error::PoolTimedOut.log_cause(),
            "database error PoolTimedOut"
        );
        let refused = sqlx::Error::Configuration(SECRET.into()).log_cause();
        assert_eq!(refused, "database error Configuration");
    }

    /// TEST-CAUSE-003: errors that quote what they read are logged without the quote.
    #[tokio::test]
    async fn test_cause_003_no_cause_quotes_what_was_read() {
        let json = serde_json::from_str::<u32>(&format!("\"{SECRET}\"")).unwrap_err();
        assert!(json.to_string().contains(SECRET), "the reason for the rule");
        let bytes = [SECRET.as_bytes(), &[0xff]].concat();
        let base64 = base64::engine::general_purpose::STANDARD
            .decode(SECRET)
            .unwrap_err();
        let panicked = tokio::spawn(async { panic!("{SECRET}") })
            .await
            .unwrap_err();
        let causes = [
            (json.log_cause(), "JSON Data error at line 1 column 14"),
            (
                String::from_utf8(bytes).unwrap_err().log_cause(),
                "not UTF-8 text",
            ),
            (base64.log_cause(), "not base64"),
            (panicked.log_cause(), "worker task panicked"),
            (
                CryptoError::InvalidKeyMaterial(SECRET.into()).log_cause(),
                "crypto error InvalidKeyMaterial",
            ),
            (
                CryptoError::DecryptionFailed.log_cause(),
                "crypto error DecryptionFailed",
            ),
            (
                SkillPackageError::UnexpectedExtraEntry {
                    path: SECRET.into(),
                }
                .log_cause(),
                "skill archive error UnexpectedExtraEntry",
            ),
            (
                StorageError::InvalidBlobHash(SECRET.into()).log_cause(),
                "storage error InvalidBlobHash",
            ),
            (
                std::io::Error::other(SECRET).log_cause(),
                "I/O error: other error",
            ),
            (
                ApiError::bad_request("validation_error", SECRET).log_cause(),
                "refused as validation_error",
            ),
        ];
        for (cause, expected) in causes {
            assert_eq!(cause, expected);
        }
        let full = StorageError::Io(std::io::Error::from_raw_os_error(28)).log_cause();
        assert!(full.contains("os error 28"), "{full}");
    }

    /// TEST-CAUSE-004: nothing goes back to dropping the cause in front of an internal error.
    #[test]
    fn test_cause_004_no_call_site_drops_the_cause() {
        fn visit(dir: &std::path::Path, dropped: &mut Vec<String>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    visit(&path, dropped);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    let text: String = std::fs::read_to_string(&path)
                        .unwrap()
                        .split_whitespace()
                        .collect();
                    for start in [
                        "map_err(|_|",
                        "map_err(|_|{",
                        "Err(_)=>Err(",
                        "Err(_)=>returnErr(",
                    ] {
                        if text.contains(&format!("{start}ApiError::internal(")) {
                            dropped.push(format!("{} ({start})", path.display()));
                        }
                    }
                }
            }
        }
        let mut dropped = Vec::new();
        let src = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
        visit(std::path::Path::new(src), &mut dropped);
        assert!(dropped.is_empty(), "use internal_from: {dropped:#?}");
    }
}
