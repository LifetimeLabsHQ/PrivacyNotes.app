//! The pin: the one storage a person confirmed on this device for one account
//! (own-storage.md, PR 4, rules 3, 5 and 10), and the checks that make two
//! spellings of the same storage one pin.
//!
//! S3 pins the kind, the host, the port, the bucket, the region, the URL
//! style and the key ID; WebDAV pins the kind, the host, the port, the folder
//! and the user name; both pin the account (its 64 hex public key). The scheme
//! is always `https` (O4), so it is not stored. The host is normalised once
//! (UTS #46 to ASCII by the URL parser, lower case, no trailing dot, no
//! default port) and the WebDAV folder is brought to one form (rule 5), so a
//! comparison of two pins is a comparison of strings.

use std::net::IpAddr;

use serde::{Deserialize, Serialize};
use url::{Host, Url};

use super::address::is_refused;
use crate::clip_fetch::is_bad_port;

/// The longest folder path taken, before and after its normal form.
const MAX_PATH_BYTES: usize = 1024;
/// The longest WebDAV password taken (rule 3).
pub const MAX_PASSWORD_BYTES: usize = 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    /// `https://host/bucket/...`, tried first (T7).
    Path,
    /// `https://bucket.host/...`.
    Host,
}

/// The kind of storage, alone: what the device keeps of its last pin (rule 15).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StorageKind {
    S3,
    Webdav,
}

impl StorageKind {
    pub fn name(self) -> &'static str {
        match self {
            StorageKind::S3 => "S3",
            StorageKind::Webdav => "WebDAV",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Target {
    S3 { bucket: String, region: String, style: Style, key_id: String },
    Webdav { folder: String, user: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pin {
    /// The account: its public key, 64 lowercase hex.
    pub account: String,
    /// The host in ASCII, lower case, no trailing dot; an IPv6 literal in brackets.
    pub host: String,
    /// The port, `None` for 443.
    pub port: Option<u16>,
    pub target: Target,
}

/// What the setting sends to ask for a pin. Every field is checked here; none
/// is trusted, and no other field is taken.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum PinRequest {
    S3 { account: String, endpoint: String, bucket: String, region: String, style: Style, key_id: String },
    Webdav { account: String, address: String, user: String },
}

impl Pin {
    pub fn parse(req: &PinRequest) -> Result<Pin, &'static str> {
        match req {
            PinRequest::S3 { account, endpoint, bucket, region, style, key_id } => {
                let (host, port, path) = split_address(endpoint)?;
                if !(path.is_empty() || path == "/") {
                    return Err("bad-address");
                }
                if !valid_bucket(bucket) {
                    return Err("bad-bucket");
                }
                // A dotted bucket in the host name would need a certificate for two labels (T7).
                if *style == Style::Host && bucket.contains('.') {
                    return Err("bad-bucket");
                }
                // The host-name style puts the bucket in front of a host name; an
                // address has none to put it in front of.
                if *style == Style::Host && (host.starts_with('[') || host.parse::<IpAddr>().is_ok()) {
                    return Err("bad-style");
                }
                if !valid_region(region) {
                    return Err("bad-region");
                }
                if !valid_key_id(key_id) {
                    return Err("bad-key-id");
                }
                Ok(Pin {
                    account: valid_account(account)?,
                    host,
                    port,
                    target: Target::S3 { bucket: bucket.clone(), region: region.clone(), style: *style, key_id: key_id.clone() },
                })
            }
            PinRequest::Webdav { account, address, user } => {
                let (host, port, path) = split_address(address)?;
                if !valid_user(user) {
                    return Err("bad-user");
                }
                Ok(Pin { account: valid_account(account)?, host, port, target: Target::Webdav { folder: normal_folder(&path)?, user: user.clone() } })
            }
        }
    }

    pub fn target_kind(&self) -> StorageKind {
        match self.target {
            Target::S3 { .. } => StorageKind::S3,
            Target::Webdav { .. } => StorageKind::Webdav,
        }
    }

    /// The host and port as they go into a URL and a dialog: `host` or `host:port`.
    pub fn authority(&self) -> String {
        match self.port {
            Some(p) => format!("{}:{p}", self.host),
            None => self.host.clone(),
        }
    }

    /// The parts of `self` that differ from `old`, by name, for the dialog of a
    /// new pin (rules 3 and 15).
    pub fn changes_from(&self, old: &Pin) -> Vec<&'static str> {
        let mut out = Vec::new();
        if self.account != old.account {
            out.push("account");
        }
        if self.host != old.host {
            out.push("host");
        }
        if self.port != old.port {
            out.push("port");
        }
        match (&self.target, &old.target) {
            (Target::S3 { bucket, region, style, key_id }, Target::S3 { bucket: b, region: r, style: s, key_id: k }) => {
                for (changed, name) in [(bucket != b, "bucket"), (region != r, "region"), (style != s, "style"), (key_id != k, "key")] {
                    if changed {
                        out.push(name);
                    }
                }
            }
            (Target::Webdav { folder, user }, Target::Webdav { folder: f, user: u }) => {
                for (changed, name) in [(folder != f, "folder"), (user != u, "user")] {
                    if changed {
                        out.push(name);
                    }
                }
            }
            _ => out.push("kind"),
        }
        out
    }

    /// Whether `other` is this pin with only the URL style changed: the one
    /// change for which the secret typed in the first window is kept (rule 2).
    pub fn differs_in_style_only(&self, other: &Pin) -> bool {
        match (&self.target, &other.target) {
            (Target::S3 { bucket, region, style, key_id }, Target::S3 { bucket: b, region: r, style: s, key_id: k }) => {
                self.account == other.account && self.host == other.host && self.port == other.port && bucket == b && region == r && key_id == k && style != s
            }
            _ => false,
        }
    }
}

/// The storage a restore reads (own-storage.md, S6 and 8.10): the pin's fields
/// without an account. A restore runs on a device that may hold no account
/// and finds the account's folder in the storage. It lives in memory for one
/// restore and is never saved, so it has no stored form.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RestorePin {
    pub host: String,
    pub port: Option<u16>,
    pub target: Target,
}

/// What the start screen sends to ask for a restore: the pin request's fields
/// without the account. Every field is checked; no other field is taken.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum RestoreRequest {
    S3 { endpoint: String, bucket: String, region: String, style: Style, key_id: String },
    Webdav { address: String, user: String },
}

/// An account that passes the pin's check, for a storage parsed with none.
const NO_ACCOUNT: &str = "0000000000000000000000000000000000000000000000000000000000000000";

impl RestorePin {
    /// The pin's own rules, word for word: the same request goes through
    /// `Pin::parse`, so a restore reaches no storage a pin could not name.
    pub fn parse(req: &RestoreRequest) -> Result<RestorePin, &'static str> {
        let as_pin = match req {
            RestoreRequest::S3 { endpoint, bucket, region, style, key_id } => {
                PinRequest::S3 { account: NO_ACCOUNT.into(), endpoint: endpoint.clone(), bucket: bucket.clone(), region: region.clone(), style: *style, key_id: key_id.clone() }
            }
            RestoreRequest::Webdav { address, user } => PinRequest::Webdav { account: NO_ACCOUNT.into(), address: address.clone(), user: user.clone() },
        };
        let pin = Pin::parse(&as_pin)?;
        Ok(RestorePin { host: pin.host, port: pin.port, target: pin.target })
    }

    /// This storage as the pin of one account's folder, for a request under it.
    pub fn for_account(&self, account: &str) -> Result<Pin, &'static str> {
        Ok(Pin { account: valid_account(account)?, host: self.host.clone(), port: self.port, target: self.target.clone() })
    }

    /// The host and port as they go into a URL and a dialog: `host` or `host:port`.
    pub fn authority(&self) -> String {
        match self.port {
            Some(p) => format!("{}:{p}", self.host),
            None => self.host.clone(),
        }
    }

    pub fn target_kind(&self) -> StorageKind {
        match self.target {
            Target::S3 { .. } => StorageKind::S3,
            Target::Webdav { .. } => StorageKind::Webdav,
        }
    }
}

/// Check an `https` address and split it into the normal host, the port and
/// the raw path. The path is cut from the text itself, before any parser
/// resolves `.` and `..` in it: rule 5 refuses such a segment instead of
/// following it.
fn split_address(raw: &str) -> Result<(String, Option<u16>, String), &'static str> {
    let raw = raw.trim();
    let rest = raw.strip_prefix("https://").ok_or("bad-address")?;
    if raw.contains(['?', '#', '\\']) || raw.chars().any(|c| c.is_control() || c == ' ') {
        return Err("bad-address");
    }
    let path = match rest.find('/') {
        Some(i) => rest.split_at(i).1.to_string(),
        None => String::new(),
    };
    let url = Url::parse(raw).map_err(|_| "bad-address")?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return Err("bad-address");
    }
    let port = url.port();
    if let Some(p) = port {
        if is_bad_port(p) {
            return Err("bad-port");
        }
    }
    let host = match url.host() {
        Some(Host::Domain(name)) => {
            let name = name.strip_suffix('.').unwrap_or(name).to_ascii_lowercase();
            if name.is_empty() || name.ends_with('.') || name == "localhost" || name.ends_with(".localhost") {
                return Err("bad-address");
            }
            name
        }
        Some(Host::Ipv4(ip)) => {
            if is_refused(IpAddr::V4(ip)) {
                return Err("refused-address");
            }
            ip.to_string()
        }
        Some(Host::Ipv6(ip)) => {
            if is_refused(IpAddr::V6(ip)) {
                return Err("refused-address");
            }
            format!("[{ip}]")
        }
        None => return Err("bad-address"),
    };
    Ok((host, port, path))
}

/// Rule 5's one form of a WebDAV folder: a leading `/` required, a trailing
/// one added; each segment decoded once and refused when it is empty, `.` or
/// `..`, holds `/`, `\` or NUL, still holds a `%`, is not UTF-8, or holds a
/// control, format or noncharacter; then written again with every byte but
/// `A-Za-z0-9-._~` percent-encoded in upper case.
pub fn normal_folder(raw: &str) -> Result<String, &'static str> {
    if raw.len() > MAX_PATH_BYTES {
        return Err("bad-folder");
    }
    let raw = if raw.is_empty() { "/" } else { raw };
    if !raw.starts_with('/') {
        return Err("bad-folder");
    }
    let inner = raw.trim_start_matches('/').trim_end_matches('/');
    // A run of slashes at either end is two empty segments: one slash each.
    if raw.starts_with("//") || (raw.len() > 1 && raw.ends_with("//")) {
        return Err("bad-folder");
    }
    if inner.is_empty() {
        return Ok("/".to_string());
    }
    let mut out = String::from("/");
    for segment in inner.split('/') {
        let decoded = percent_decode_once(segment)?;
        let text = String::from_utf8(decoded).map_err(|_| "bad-folder")?;
        if text.is_empty() || text == "." || text == ".." || text.contains(['/', '\\', '\0', '%']) {
            return Err("bad-folder");
        }
        if text.chars().any(|c| c.is_control() || is_format(c) || is_noncharacter(c)) {
            return Err("bad-folder");
        }
        out.push_str(&encode_segment(text.as_bytes()));
        out.push('/');
    }
    if out.len() > MAX_PATH_BYTES {
        return Err("bad-folder");
    }
    Ok(out)
}

fn percent_decode_once(segment: &str) -> Result<Vec<u8>, &'static str> {
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hi = bytes.get(i + 1).and_then(|b| (*b as char).to_digit(16));
            let lo = bytes.get(i + 2).and_then(|b| (*b as char).to_digit(16));
            match (hi, lo) {
                (Some(h), Some(l)) => out.push((h * 16 + l) as u8),
                _ => return Err("bad-folder"),
            }
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    Ok(out)
}

/// Percent-encode every byte but the unreserved ones, in upper-case hex.
pub fn encode_segment(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len());
    for &b in bytes {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Unicode's format characters (general category Cf), as of Unicode 16.
fn is_format(c: char) -> bool {
    matches!(c as u32,
        0x00AD | 0x0600..=0x0605 | 0x061C | 0x06DD | 0x070F | 0x0890..=0x0891 | 0x08E2 | 0x180E | 0x200B..=0x200F
        | 0x202A..=0x202E | 0x2060..=0x2064 | 0x2066..=0x206F | 0xFEFF | 0xFFF9..=0xFFFB | 0x110BD | 0x110CD
        | 0x13430..=0x1343F | 0x1BCA0..=0x1BCA3 | 0x1D173..=0x1D17A | 0xE0001 | 0xE0020..=0xE007F)
}

fn is_noncharacter(c: char) -> bool {
    let u = c as u32;
    (0xFDD0..=0xFDEF).contains(&u) || (u & 0xFFFE) == 0xFFFE
}

fn valid_account(account: &str) -> Result<String, &'static str> {
    if account.len() == 64 && account.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        Ok(account.to_string())
    } else {
        Err("bad-account")
    }
}

/// The S3 bucket naming rules.
pub fn valid_bucket(b: &str) -> bool {
    let bytes = b.as_bytes();
    let (Some(first), Some(last)) = (bytes.first(), bytes.last()) else { return false };
    (3..=63).contains(&bytes.len())
        && bytes.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'.' || *c == b'-')
        && (first.is_ascii_lowercase() || first.is_ascii_digit())
        && (last.is_ascii_lowercase() || last.is_ascii_digit())
        && !b.contains("..")
        && b.parse::<std::net::Ipv4Addr>().is_err()
        && !["xn--", "sthree-", "amzn-s3-demo-"].iter().any(|p| b.starts_with(p))
        && !["-s3alias", "--ol-s3", ".mrap", "--x-s3", "--table-s3"].iter().any(|s| b.ends_with(s))
}

/// 1 to 64 letters, digits, `-` and `_` (rule 3).
pub fn valid_region(r: &str) -> bool {
    (1..=64).contains(&r.len()) && r.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// 3 to 128 printable ASCII characters with no space, `,` or `=` (rule 3).
pub fn valid_key_id(k: &str) -> bool {
    (3..=128).contains(&k.len()) && k.bytes().all(|b| (0x21..=0x7e).contains(&b) && b != b',' && b != b'=')
}

/// 1 to 256 characters, no `:`, no control or format character, and no white
/// space but the plain space: the prompt shows the name as it is, and a line or
/// paragraph separator (U+2028, U+2029) would add a line of the caller's own
/// (rule 3).
pub fn valid_user(u: &str) -> bool {
    let n = u.chars().count();
    (1..=256).contains(&n) && !u.chars().any(|c| c == ':' || c.is_control() || is_format(c) || (c.is_whitespace() && c != ' '))
}

/// No control character, and at most `MAX_PASSWORD_BYTES` (rule 3).
pub fn valid_password(p: &str) -> bool {
    !p.is_empty() && p.len() <= MAX_PASSWORD_BYTES && !p.chars().any(|c| c.is_control())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";

    fn s3(endpoint: &str) -> Result<Pin, &'static str> {
        Pin::parse(&PinRequest::S3 {
            account: ACCOUNT.into(),
            endpoint: endpoint.into(),
            bucket: "privacynotes".into(),
            region: "us-east-1".into(),
            style: Style::Path,
            key_id: "PN7QK3M2H8XD4T6W".into(),
        })
    }

    fn dav(address: &str) -> Result<Pin, &'static str> {
        Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: address.into(), user: "anna".into() })
    }

    fn folder(address: &str) -> Result<String, &'static str> {
        dav(address).map(|p| match p.target {
            Target::Webdav { folder, .. } => folder,
            Target::S3 { .. } => unreachable!(),
        })
    }

    #[test]
    fn one_host_however_it_is_written() {
        let a = s3("https://NAS.Example.net:9000").unwrap();
        let b = s3("https://nas.example.net.:9000/").unwrap();
        assert_eq!(a, b);
        assert_eq!(a.authority(), "nas.example.net:9000");
        assert_eq!(s3("https://nas.example.net:443").unwrap().port, None);
        // UTS #46: a Unicode name becomes its punycode form, as the dialog shows it.
        assert_eq!(s3("https://bücher.example").unwrap().host, "xn--bcher-kva.example");
        assert_eq!(s3("https://[fd12:3456::1]:9000").unwrap().authority(), "[fd12:3456::1]:9000");
    }

    #[test]
    fn refuses_what_rule_5_refuses_at_save() {
        for bad in [
            "http://nas.example.net",
            "https://anna@nas.example.net",
            "https://anna:pw@nas.example.net",
            "https://nas.example.net/?x=1",
            "https://nas.example.net/#top",
            "https://nas.example.net:25",
            "https://nas.example.net:6667",
            "https://127.0.0.1",
            "https://[::1]",
            "https://169.254.169.254",
            "https://[fe80::1]",
            "https://0.0.0.0",
            "https://100.100.100.200",
            "https://[fd00:ec2::254]",
            "https://[::ffff:127.0.0.1]",
            "https://localhost",
            "https://box.localhost",
            "https://nas.example.net/bucket",
            "ftp://nas.example.net",
        ] {
            assert!(s3(bad).is_err(), "{bad} must be refused");
        }
        for good in ["https://192.168.10.20:8443", "https://100.77.0.9", "https://nas.tail0a1b2c.ts.net:8443"] {
            assert!(s3(good).is_ok(), "{good} must pass");
        }
    }

    #[test]
    fn the_folder_has_one_form() {
        assert_eq!(folder("https://cloud.example.net/remote.php/dav/files/anna/PrivacyNotes").unwrap(), "/remote.php/dav/files/anna/PrivacyNotes/");
        assert_eq!(folder("https://cloud.example.net/remote.php/dav/files/anna/PrivacyNotes/").unwrap(), "/remote.php/dav/files/anna/PrivacyNotes/");
        assert_eq!(folder("https://dav.example.net").unwrap(), "/");
        assert_eq!(folder("https://dav.example.net/").unwrap(), "/");
        // Decoded once, written again in upper case: the same folder spelled two ways is one.
        assert_eq!(folder("https://dav.example.net/My%20Notes/").unwrap(), "/My%20Notes/");
        assert_eq!(folder("https://dav.example.net/my%2dnotes/").unwrap(), "/my-notes/");
        assert_eq!(folder("https://dav.example.net/caf%C3%A9/").unwrap(), "/caf%C3%A9/");
    }

    #[test]
    fn refuses_what_rule_5_refuses_in_a_folder() {
        for bad in [
            "https://dav.example.net/a/../b/",
            "https://dav.example.net/a/%2e%2e/b/",
            "https://dav.example.net/a/%2E/b/",
            "https://dav.example.net/a//b/",
            "https://dav.example.net//a/",
            "https://dav.example.net/a%2Fb/",
            "https://dav.example.net/a%5Cb/",
            "https://dav.example.net/a%00b/",
            "https://dav.example.net/a%252e/",
            "https://dav.example.net/a%zz/",
            "https://dav.example.net/a%4/",
            "https://dav.example.net/a%FF/",
            "https://dav.example.net/a%E2%80%8Bb/",
            "https://dav.example.net/a%EF%BF%BE/",
            "https://dav.example.net/a%07/",
        ] {
            assert!(folder(bad).is_err(), "{bad} must be refused");
        }
        let long = format!("https://dav.example.net/{}/", "a".repeat(MAX_PATH_BYTES));
        assert!(folder(&long).is_err());
    }

    #[test]
    fn checks_every_field() {
        assert!(valid_bucket("privacynotes") && valid_bucket("pn-files.2026") && valid_bucket("abc"));
        for b in ["ab", "PrivacyNotes", "-pn", "pn-", "p..n", "192.168.1.1", "xn--pn", "pn-s3alias", &"a".repeat(64)] {
            assert!(!valid_bucket(b), "{b}");
        }
        assert!(valid_region("auto") && valid_region("eu-central-1") && valid_region("us_east_1"));
        assert!(!valid_region("") && !valid_region("eu central") && !valid_region(&"a".repeat(65)));
        assert!(valid_key_id("PN7QK3M2H8XD4T6W") && valid_key_id(&"a".repeat(128)));
        for k in ["ab", "a b c", "a,bc", "a=bc", &"a".repeat(129), "abc\u{7f}"] {
            assert!(!valid_key_id(k), "{k:?}");
        }
        assert!(valid_user("anna") && valid_user("anna.müller@example.net"));
        assert!(valid_user("anna m"));
        for u in ["", "an:na", "an\nna", "an\u{200b}na", "an\u{2028}na", "an\u{2029}na", "an\u{a0}na", &"a".repeat(257)] {
            assert!(!valid_user(u), "{u:?}");
        }
        assert!(valid_password("correct horse") && !valid_password("") && !valid_password("a\u{0}b") && !valid_password(&"a".repeat(1025)));
        let host_style_dotted = Pin::parse(&PinRequest::S3 {
            account: ACCOUNT.into(),
            endpoint: "https://s3.example.com".into(),
            bucket: "pn.files".into(),
            region: "auto".into(),
            style: Style::Host,
            key_id: "PN7QK3M2H8XD4T6W".into(),
        });
        assert_eq!(host_style_dotted, Err("bad-bucket"));
        let wrong_account = Pin::parse(&PinRequest::Webdav { account: ACCOUNT.to_uppercase(), address: "https://dav.example.net/".into(), user: "anna".into() });
        assert_eq!(wrong_account, Err("bad-account"));
    }

    #[test]
    fn names_what_changed() {
        let old = s3("https://nas.example.net:9000").unwrap();
        let mut new = old.clone();
        if let Target::S3 { key_id, .. } = &mut new.target {
            *key_id = "R4T9WQ6LZ2MB8YEA".into();
        }
        assert_eq!(new.changes_from(&old), vec!["key"]);
        assert_eq!(dav("https://nas.example.net:9000/PrivacyNotes/").unwrap().changes_from(&old), vec!["kind"]);
        let mut host_style = old.clone();
        if let Target::S3 { style, .. } = &mut host_style.target {
            *style = Style::Host;
        }
        assert!(old.differs_in_style_only(&host_style));
        assert!(!old.differs_in_style_only(&new));
        assert!(!old.differs_in_style_only(&old));
    }

    #[test]
    fn the_setting_sends_these_fields_and_no_others() {
        use serde_json::json;
        let s3 = json!({ "kind": "s3", "account": ACCOUNT, "endpoint": "https://nas.example.net:9000", "bucket": "privacynotes", "region": "us-east-1", "style": "path", "keyId": "PN7QK3M2H8XD4T6W" });
        assert!(Pin::parse(&serde_json::from_value(s3.clone()).unwrap()).is_ok());
        let dav = json!({ "kind": "webdav", "account": ACCOUNT, "address": "https://cloud.example.net/dav", "user": "anna" });
        assert!(Pin::parse(&serde_json::from_value(dav.clone()).unwrap()).is_ok());
        // No secret, and no field the pin does not hold, rides along.
        for (mut req, extra) in [(s3.clone(), "secret"), (dav.clone(), "password"), (s3, "key_id"), (dav, "folder")] {
            req.as_object_mut().unwrap().insert(extra.into(), json!("x"));
            assert!(serde_json::from_value::<PinRequest>(req).is_err(), "{extra}");
        }
    }

    fn restore_s3(endpoint: &str, bucket: &str, region: &str, style: Style, key_id: &str) -> RestoreRequest {
        RestoreRequest::S3 { endpoint: endpoint.into(), bucket: bucket.into(), region: region.into(), style, key_id: key_id.into() }
    }

    #[test]
    fn a_restore_names_a_storage_by_the_pins_own_rules() {
        let pin = RestorePin::parse(&restore_s3("https://NAS.Example.net.:9000/", "privacynotes", "us-east-1", Style::Path, "PN7QK3M2H8XD4T6W")).unwrap();
        let same = s3("https://nas.example.net:9000").unwrap();
        assert_eq!((pin.host.clone(), pin.port, pin.target.clone()), (same.host, same.port, same.target), "one normal form, the pin's");
        assert_eq!(pin.authority(), "nas.example.net:9000");
        let dav_pin = RestorePin::parse(&RestoreRequest::Webdav { address: "https://dav.example.net/my%2dnotes".into(), user: "anna".into() }).unwrap();
        assert_eq!(dav_pin.target, Target::Webdav { folder: "/my-notes/".into(), user: "anna".into() });
        // Every address, port and folder the pin refuses, with the pin's own code.
        for bad in ["http://nas.example.net", "https://127.0.0.1", "https://169.254.169.254", "https://[::1]", "https://localhost", "https://nas.example.net:25", "https://anna:pw@nas.example.net", "https://nas.example.net/?x=1", "https://nas.example.net/bucket"] {
            let asked = restore_s3(bad, "privacynotes", "us-east-1", Style::Path, "PN7QK3M2H8XD4T6W");
            assert_eq!(RestorePin::parse(&asked).err(), s3(bad).err(), "{bad}");
            assert!(RestorePin::parse(&asked).is_err(), "{bad} must be refused");
        }
        for bad in ["https://dav.example.net/a/../b/", "https://dav.example.net/a%2Fb/", "https://dav.example.net//a/", "https://127.0.0.1/dav/"] {
            let asked = RestoreRequest::Webdav { address: bad.into(), user: "anna".into() };
            assert_eq!(RestorePin::parse(&asked).err(), dav(bad).err(), "{bad}");
            assert!(RestorePin::parse(&asked).is_err(), "{bad} must be refused");
        }
        assert_eq!(RestorePin::parse(&restore_s3("https://s3.example.com", "PrivacyNotes", "auto", Style::Path, "PN7QK3M2H8XD4T6W")).err(), Some("bad-bucket"));
        assert_eq!(RestorePin::parse(&restore_s3("https://s3.example.com", "pn.files", "auto", Style::Host, "PN7QK3M2H8XD4T6W")).err(), Some("bad-bucket"));
        assert_eq!(RestorePin::parse(&restore_s3("https://192.168.1.5:9000", "privacynotes", "auto", Style::Host, "PN7QK3M2H8XD4T6W")).err(), Some("bad-style"));
        assert_eq!(RestorePin::parse(&restore_s3("https://s3.example.com", "privacynotes", "eu central", Style::Path, "PN7QK3M2H8XD4T6W")).err(), Some("bad-region"));
        assert_eq!(RestorePin::parse(&restore_s3("https://s3.example.com", "privacynotes", "auto", Style::Path, "a b")).err(), Some("bad-key-id"));
        assert_eq!(RestorePin::parse(&RestoreRequest::Webdav { address: "https://dav.example.net/".into(), user: "an:na".into() }).err(), Some("bad-user"));
    }

    #[test]
    fn a_restore_request_takes_these_fields_and_no_others() {
        use serde_json::json;
        let s3 = json!({ "kind": "s3", "endpoint": "https://nas.example.net:9000", "bucket": "privacynotes", "region": "us-east-1", "style": "path", "keyId": "PN7QK3M2H8XD4T6W" });
        assert!(RestorePin::parse(&serde_json::from_value(s3.clone()).unwrap()).is_ok());
        let dav = json!({ "kind": "webdav", "address": "https://cloud.example.net/dav", "user": "anna" });
        assert!(RestorePin::parse(&serde_json::from_value(dav.clone()).unwrap()).is_ok());
        // No secret, no account and no field the pin does not hold rides along.
        for (mut req, extra) in [(s3.clone(), "secret"), (dav.clone(), "password"), (s3.clone(), "account"), (dav.clone(), "account"), (s3, "key_id"), (dav, "folder")] {
            req.as_object_mut().unwrap().insert(extra.into(), json!("x"));
            assert!(serde_json::from_value::<RestoreRequest>(req).is_err(), "{extra}");
        }
    }

    #[test]
    fn a_restore_reads_under_one_checked_account_at_a_time() {
        let pin = RestorePin::parse(&restore_s3("https://nas.example.net:9000", "privacynotes", "us-east-1", Style::Path, "PN7QK3M2H8XD4T6W")).unwrap();
        assert_eq!(pin.for_account(ACCOUNT), Ok(s3("https://nas.example.net:9000").unwrap()));
        for bad in ["", "abc", &ACCOUNT.to_uppercase(), &format!("{ACCOUNT}/"), &format!("{}/x", ACCOUNT.get(..62).unwrap()), "../../../../../../../../../../../../../../../../../../../../../.."] {
            assert_eq!(pin.for_account(bad), Err("bad-account"), "{bad}");
        }
    }

    #[test]
    fn the_host_name_style_needs_a_host_name() {
        for endpoint in ["https://192.168.1.5:9000", "https://[fd12::1]", "https://100.77.0.9"] {
            let req = PinRequest::S3 { account: ACCOUNT.into(), endpoint: endpoint.into(), bucket: "privacynotes".into(), region: "us-east-1".into(), style: Style::Host, key_id: "PN7QK3M2H8XD4T6W".into() };
            assert_eq!(Pin::parse(&req), Err("bad-style"), "{endpoint}");
            let path = PinRequest::S3 { account: ACCOUNT.into(), endpoint: endpoint.into(), bucket: "privacynotes".into(), region: "us-east-1".into(), style: Style::Path, key_id: "PN7QK3M2H8XD4T6W".into() };
            assert!(Pin::parse(&path).is_ok(), "{endpoint} in the path style");
        }
    }
}
