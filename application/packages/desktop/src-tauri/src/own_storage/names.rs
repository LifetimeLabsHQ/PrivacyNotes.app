//! The names of the objects and folders under one account's folder
//! (own-storage.md, 8.3), built from typed values only: a lowercase uuid, a
//! nonce of 48 lowercase hex characters, a shard of two. Nothing else becomes
//! part of a key, so a key never holds `/`, `.` or `%` beyond the ones its
//! shape has. A file keeps step 2's `<account>/<uuid>`; everything of step 3
//! sits one level down, in `n/`, `h/`, `s/` and `i/`, and the note and history
//! folders are split by the id's first two characters.
//!
//! Spec: docs/contrib/own-storage.md (8.3, 8.10)

/// The folders of step 3.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Notes,
    History,
    Settings,
    Lists,
}

impl Kind {
    pub fn letter(self) -> char {
        match self {
            Kind::Notes => 'n',
            Kind::History => 'h',
            Kind::Settings => 's',
            Kind::Lists => 'i',
        }
    }
}

/// One object of the account.
#[derive(Clone, Debug, PartialEq)]
pub enum Name {
    /// A picture or file of step 2: `<account>/<uuid>`.
    File { uuid: String },
    /// A note version: `<account>/n/<ab>/<id>.<nonce>`.
    Note { id: String, nonce: String },
    /// A history version: `<account>/h/<ab>/<id>.<nonce>`.
    History { id: String, nonce: String },
    /// The settings: `<account>/s/<nonce>`.
    Settings { nonce: String },
    /// A list of current versions: `<account>/i/<nonce>`.
    List { nonce: String },
}

impl Name {
    pub fn key(&self, account: &str) -> Result<String, &'static str> {
        let split = |kind: Kind, id: &str, nonce: &str| -> Result<String, &'static str> {
            if !is_uuid(id) || !is_nonce(nonce) {
                return Err("bad-name");
            }
            let shard = id.get(..2).ok_or("bad-name")?;
            Ok(format!("{account}/{}/{shard}/{id}.{nonce}", kind.letter()))
        };
        let flat = |kind: Kind, nonce: &str| -> Result<String, &'static str> {
            if !is_nonce(nonce) {
                return Err("bad-name");
            }
            Ok(format!("{account}/{}/{nonce}", kind.letter()))
        };
        match self {
            Name::File { uuid } if is_uuid(uuid) => Ok(format!("{account}/{uuid}")),
            Name::File { .. } => Err("bad-name"),
            Name::Note { id, nonce } => split(Kind::Notes, id, nonce),
            Name::History { id, nonce } => split(Kind::History, id, nonce),
            Name::Settings { nonce } => flat(Kind::Settings, nonce),
            Name::List { nonce } => flat(Kind::Lists, nonce),
        }
    }

    pub fn is_file(&self) -> bool {
        matches!(self, Name::File { .. })
    }
}

/// A folder of the account: its own (step 2), one of step 3's, or a shard of
/// the note or history folder.
#[derive(Clone, Debug, PartialEq)]
pub enum Folder {
    Account,
    Kind(Kind),
    Shard(Kind, String),
}

impl Folder {
    /// The folder's key, always ending in `/`.
    pub fn key(&self, account: &str) -> Result<String, &'static str> {
        match self {
            Folder::Account => Ok(format!("{account}/")),
            Folder::Kind(kind) => Ok(format!("{account}/{}/", kind.letter())),
            Folder::Shard(kind @ (Kind::Notes | Kind::History), shard) if is_shard(shard) => Ok(format!("{account}/{}/{shard}/", kind.letter())),
            Folder::Shard(..) => Err("bad-name"),
        }
    }
}

/// A uuid in lower case, the only file name a store uses (7.2) and the id of a
/// note or history version.
pub fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
        })
}

/// A nonce as a name carries it: 24 bytes in lowercase hex (8.3).
pub fn is_nonce(s: &str) -> bool {
    s.len() == 48 && s.bytes().all(is_lower_hex)
}

fn is_shard(s: &str) -> bool {
    s.len() == 2 && s.bytes().all(is_lower_hex)
}

fn is_lower_hex(c: u8) -> bool {
    c.is_ascii_digit() || (b'a'..=b'f').contains(&c)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    /// The same vectors `tests/ownStorageNames.test.ts` reads for the web side.
    const VECTORS: &str = include_str!("../../tests/fixtures/own_storage_names.json");
    const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";
    const UUID: &str = "3fa9c21e-7b4d-4c1a-9e2f-0123456789ab";

    fn text(v: &Value, k: &str) -> String {
        v[k].as_str().unwrap_or_default().to_string()
    }

    fn name_of(v: &Value) -> Name {
        match v["kind"].as_str().unwrap() {
            "note" => Name::Note { id: text(v, "id"), nonce: text(v, "nonce") },
            "history" => Name::History { id: text(v, "id"), nonce: text(v, "nonce") },
            "settings" => Name::Settings { nonce: text(v, "nonce") },
            "list" => Name::List { nonce: text(v, "nonce") },
            other => panic!("no object kind {other}"),
        }
    }

    fn folder_of(v: &Value) -> Folder {
        let kind = match v["kind"].as_str().unwrap() {
            "notes" => Kind::Notes,
            "history" => Kind::History,
            "settings" => Kind::Settings,
            "lists" => Kind::Lists,
            other => panic!("no folder kind {other}"),
        };
        match v.get("shard") {
            Some(shard) => Folder::Shard(kind, shard.as_str().unwrap().to_string()),
            None => Folder::Kind(kind),
        }
    }

    #[test]
    fn names_match_the_shared_vectors() {
        let all: Value = serde_json::from_str(VECTORS).unwrap();
        let account = all["account"].as_str().unwrap();
        for v in all["objects"].as_array().unwrap() {
            assert_eq!(name_of(&v["object"]).key(account).as_deref(), Ok(v["key"].as_str().unwrap()), "{v}");
        }
        for v in all["folders"].as_array().unwrap() {
            assert_eq!(folder_of(&v["folder"]).key(account).as_deref(), Ok(v["key"].as_str().unwrap()), "{v}");
        }
        for v in all["refused"].as_array().unwrap() {
            let got = match v.get("object") {
                Some(object) => name_of(object).key(account),
                None => folder_of(&v["folder"]).key(account),
            };
            assert_eq!(got, Err("bad-name"), "{v}");
        }
    }

    #[test]
    fn a_file_keeps_its_step_2_name_and_the_account_folder_is_the_folder_of_step_2() {
        assert_eq!(Name::File { uuid: UUID.into() }.key(ACCOUNT), Ok(format!("{ACCOUNT}/{UUID}")));
        assert!(Name::File { uuid: UUID.into() }.is_file());
        assert!(!Name::Settings { nonce: "0".repeat(48) }.is_file());
        assert_eq!(Name::File { uuid: "../other".into() }.key(ACCOUNT), Err("bad-name"));
        assert_eq!(Folder::Account.key(ACCOUNT), Ok(format!("{ACCOUNT}/")));
        assert_eq!(Folder::Shard(Kind::Lists, "3f".into()).key(ACCOUNT), Err("bad-name"));
    }
}
