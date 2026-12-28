//! Every request the own storage command may send, built from the pin and
//! typed values only. Nothing the web view sends becomes part of a URL except
//! a name of the right shape (`names`), a version ID and a list token, each
//! checked and encoded here; the path and host are compared with the pin once
//! more after building. Step 3 objects and WebDAV pieces are create-only.
//! A WebDAV file root can also require a strong tag for replacement or removal.

use url::Url;

use super::names::{Folder, Kind, Name};
use super::pin::{encode_segment, Pin, RestorePin, Style, Target};

/// The longest list token and version ID taken from the web view.
const MAX_TOKEN_BYTES: usize = 1024;
const MAX_ETAG_BYTES: usize = 256;

/// The PROPFIND body: the four properties the WebDAV module reads (PR 5).
pub const PROPFIND_BODY: &str = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<d:propfind xmlns:d=\"DAV:\"><d:prop><d:getetag/><d:getcontentlength/><d:getlastmodified/><d:resourcetype/></d:prop></d:propfind>\n";

#[derive(Clone, Debug, PartialEq)]
pub enum Cond {
    None,
    /// Create only: `if-none-match: *`.
    Create,
    /// Replace only this version: `if-match` with one strong tag.
    Match(String),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Depth {
    Zero,
    One,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Op {
    Get { name: Name, version_id: Option<String> },
    /// S3: byte-range GET on a file (`Range: bytes=...`), for format 2 chunked reads.
    GetRange { name: Name, range: String },
    Head { name: Name },
    Put { name: Name, cond: Cond },
    Delete { name: Name },
    DeleteIfMatch { name: Name, tag: String },
    /// S3: initiate a multipart upload (`POST ?uploads=`) for a format 2 file.
    MpCreate { name: Name },
    /// S3: upload one part (`PUT ?partNumber=N&uploadId=ID`) of a format 2 file.
    MpPart { name: Name, upload_id: String, part_number: u16 },
    /// S3: complete a multipart upload (`POST ?uploadId=ID`) with XML built here.
    MpComplete { name: Name, upload_id: String, parts: Vec<(u16, String)> },
    /// S3: abort a multipart upload (`DELETE ?uploadId=ID`).
    MpAbort { name: Name, upload_id: String },
    MpList { key_marker: Option<String>, upload_id_marker: Option<String>, max_uploads: u32 },
    /// S3: one page of a listing.
    List { scope: Scope, start_after: Option<String>, continuation: Option<String>, max_keys: u32 },
    /// S3: a HEAD on the bucket, for `x-amz-bucket-region` (T7).
    BucketHead,
    /// WebDAV: make a folder.
    Mkcol { folder: Folder },
    /// WebDAV: read a folder.
    Propfind { depth: Depth, folder: Folder },
    /// Only a step 3 kind or a file generation can be removed as a folder.
    DeleteFolder { folder: Folder },
    /// The storage's top level, one level down: a restore's search for the
    /// account's folder (S6). Built by `build_restore` alone, for a storage
    /// with no account; `build` refuses it for a pin.
    Top { continuation: Option<String> },
}

/// The reads a restore may make (8.10), and nothing else: each is built from
/// typed values, and none of them writes.
#[derive(Clone, Debug, PartialEq)]
pub enum RestoreOp {
    /// The storage's top level: S3 one page of a listing with no prefix and
    /// `delimiter=/`, WebDAV a PROPFIND `Depth: 1` on the folder.
    Top { continuation: Option<String> },
    /// The lists of one account, `<account>/i/`, one level down.
    Lists { account: String, continuation: Option<String> },
    /// One object of an account: a list, a note version, the settings or a file. Never history.
    Get { account: String, name: Name },
}

/// What an S3 listing covers.
#[derive(Clone, Debug, PartialEq)]
pub enum Scope {
    /// The account's files, one level down (step 2).
    Files,
    /// One folder of step 3, one level down.
    Folder(Folder),
    /// Everything under the account, every level down (an emptying).
    Everything,
}

#[derive(Debug, PartialEq)]
pub struct Built {
    pub method: &'static str,
    pub url: Url,
    /// Lower-case names; values as sent. The signer adds its own for S3.
    pub headers: Vec<(String, String)>,
    /// A body this module writes itself (PROPFIND or S3 CompleteMultipartUpload XML);
    /// a PUT's body comes from the caller.
    pub body: Option<String>,
}

pub fn build(pin: &Pin, op: &Op) -> Result<Built, &'static str> {
    let built = match &pin.target {
        Target::S3 { bucket, style, .. } => build_s3(pin, bucket, *style, op)?,
        Target::Webdav { folder, .. } => build_webdav(pin, folder, op)?,
    };
    check_built(pin, op, &built)?;
    Ok(built)
}

/// How many names one page of a restore's listing asks for.
const RESTORE_PAGE: u32 = 1000;

/// One read of a restore: the operation as `send` knows it, and the request.
/// It builds nothing that writes.
pub fn build_restore(pin: &RestorePin, op: &RestoreOp) -> Result<(Op, Built), &'static str> {
    let s3 = matches!(pin.target, Target::S3 { .. });
    let (op, built) = match op {
        RestoreOp::Top { continuation } => {
            let built = build_top(pin, continuation.as_deref())?;
            check_top(pin, &built)?;
            (Op::Top { continuation: continuation.clone() }, built)
        }
        RestoreOp::Lists { account, continuation } => {
            // The account is checked before anything is built from it.
            let account_pin = pin.for_account(account)?;
            let lists = Folder::Kind(Kind::Lists);
            let op = if s3 {
                Op::List { scope: Scope::Folder(lists), start_after: None, continuation: continuation.clone(), max_keys: RESTORE_PAGE }
            } else if continuation.is_some() {
                return Err("bad-query");
            } else {
                Op::Propfind { depth: Depth::One, folder: lists }
            };
            let built = build(&account_pin, &op)?;
            (op, built)
        }
        RestoreOp::Get { account, name } => {
            // History stays in the storage, unread (S6).
            if matches!(name, Name::History { .. }) {
                return Err("wrong-kind");
            }
            let account_pin = pin.for_account(account)?;
            let op = Op::Get { name: name.clone(), version_id: None };
            let built = build(&account_pin, &op)?;
            (op, built)
        }
    };
    read_only(&built)?;
    Ok((op, built))
}

/// The top level of the storage: S3 a listing with no prefix and the
/// delimiter, so it names the folders and nothing they hold; WebDAV a
/// PROPFIND `Depth: 1` on the folder itself.
fn build_top(pin: &RestorePin, continuation: Option<&str>) -> Result<Built, &'static str> {
    match &pin.target {
        Target::S3 { bucket, style, .. } => {
            let mut url = match style {
                Style::Path => parse(&format!("https://{}/{bucket}/", pin.authority()))?,
                Style::Host => parse(&format!("https://{bucket}.{}/", pin.authority()))?,
            };
            let mut pairs = vec![("list-type", "2".to_string()), ("delimiter", "/".to_string())];
            if let Some(token) = continuation {
                if !is_token(token) {
                    return Err("bad-query");
                }
                pairs.push(("continuation-token", token.to_string()));
            }
            pairs.push(("max-keys", RESTORE_PAGE.to_string()));
            set_query(&mut url, &pairs);
            Ok(Built { method: "GET", url, headers: vec![], body: None })
        }
        Target::Webdav { folder, .. } => {
            // WebDAV answers a folder whole: there is no page to ask for.
            if continuation.is_some() {
                return Err("bad-query");
            }
            Ok(Built {
                method: "PROPFIND",
                url: parse(&format!("https://{}{folder}", pin.authority()))?,
                headers: vec![("depth".into(), "1".into()), ("content-type".into(), "application/xml; charset=utf-8".into())],
                body: Some(PROPFIND_BODY.to_string()),
            })
        }
    }
}

/// A restore sends nothing that writes: a GET, or the PROPFIND of a listing.
fn read_only(built: &Built) -> Result<(), &'static str> {
    if matches!(built.method, "GET" | "PROPFIND") {
        Ok(())
    } else {
        Err("wrong-kind")
    }
}

/// After building the top level's request: the scheme, host, port and path
/// are the storage's own, with nothing after the bucket or the folder.
fn check_top(pin: &RestorePin, built: &Built) -> Result<(), &'static str> {
    let query = matches!(pin.target, Target::S3 { .. });
    check_url(&built.url, &pin.host, pin.port, &pin.target, "", query)
}

fn put_headers(name: &Name, cond: &Cond) -> Result<Vec<(String, String)>, &'static str> {
    if !name.is_file() && *cond != Cond::Create {
        return Err("bad-header");
    }
    let mut headers = vec![("content-type".to_string(), "application/octet-stream".to_string())];
    match cond {
        Cond::None => {}
        Cond::Create => headers.push(("if-none-match".into(), "*".into())),
        Cond::Match(tag) => {
            if !is_strong_etag(tag) {
                return Err("bad-header");
            }
            headers.push(("if-match".into(), tag.clone()));
        }
    }
    Ok(headers)
}

fn build_s3(pin: &Pin, bucket: &str, style: Style, op: &Op) -> Result<Built, &'static str> {
    let (base, bucket_path) = match style {
        Style::Path => (format!("https://{}", pin.authority()), format!("/{bucket}/")),
        Style::Host => (format!("https://{bucket}.{}", pin.authority()), "/".to_string()),
    };
    let object = |name: &Name| -> Result<Url, &'static str> {
        if matches!(name, Name::DavPart { .. }) { return Err("wrong-kind"); }
        parse(&format!("{base}{bucket_path}{}", name.key(&pin.account)?))
    };
    Ok(match op {
        Op::Get { name, version_id } => {
            let mut url = object(name)?;
            if let Some(v) = version_id {
                // A version ID reads an older copy of a file (O8's check); a step 3 object has one.
                if !name.is_file() || !is_token(v) {
                    return Err("bad-query");
                }
                set_query(&mut url, &[("versionId", v.clone())]);
            }
            Built { method: "GET", url, headers: vec![], body: None }
        }
        Op::GetRange { name, range } => {
            if !name.is_file() || !is_byte_range(range) {
                return Err("bad-header");
            }
            Built { method: "GET", url: object(name)?, headers: vec![("range".into(), range.clone())], body: None }
        }
        Op::Head { name } => Built { method: "HEAD", url: object(name)?, headers: vec![], body: None },
        Op::Put { name, cond } => Built { method: "PUT", url: object(name)?, headers: put_headers(name, cond)?, body: None },
        Op::Delete { name } => Built { method: "DELETE", url: object(name)?, headers: vec![], body: None },
        Op::MpCreate { name } => {
            if !name.is_file() {
                return Err("bad-name");
            }
            let mut url = object(name)?;
            set_query(&mut url, &[("uploads", String::new())]);
            Built { method: "POST", url, headers: vec![("content-type".into(), "application/octet-stream".into())], body: None }
        }
        Op::MpPart { name, upload_id, part_number } => {
            if !name.is_file() {
                return Err("bad-name");
            }
            if !is_token(upload_id) || !(1..=10_000).contains(part_number) {
                return Err("bad-query");
            }
            let mut url = object(name)?;
            set_query(&mut url, &[("partNumber", part_number.to_string()), ("uploadId", upload_id.clone())]);
            Built { method: "PUT", url, headers: vec![("content-type".into(), "application/octet-stream".into())], body: None }
        }
        Op::MpComplete { name, upload_id, parts } => {
            if !name.is_file() {
                return Err("bad-name");
            }
            if !is_token(upload_id) || parts.is_empty() || parts.len() > 10_000 {
                return Err("bad-query");
            }
            let mut xml = String::from("<CompleteMultipartUpload>");
            for (idx, (part_number, etag)) in parts.iter().enumerate() {
                if usize::from(*part_number) != idx + 1 || !is_part_etag(etag) {
                    return Err("bad-query");
                }
                xml.push_str("<Part><PartNumber>");
                xml.push_str(&part_number.to_string());
                xml.push_str("</PartNumber><ETag>");
                xml.push_str(&escape_xml(etag));
                xml.push_str("</ETag></Part>");
            }
            xml.push_str("</CompleteMultipartUpload>");
            let mut url = object(name)?;
            set_query(&mut url, &[("uploadId", upload_id.clone())]);
            Built {
                method: "POST",
                url,
                headers: vec![("content-type".into(), "application/xml".into())],
                body: Some(xml),
            }
        }
        Op::MpAbort { name, upload_id } => {
            if !name.is_file() {
                return Err("bad-name");
            }
            if !is_token(upload_id) {
                return Err("bad-query");
            }
            let mut url = object(name)?;
            set_query(&mut url, &[("uploadId", upload_id.clone())]);
            Built { method: "DELETE", url, headers: vec![], body: None }
        }
        Op::MpList { key_marker, upload_id_marker, max_uploads } => {
            let prefix = Folder::Account.key(&pin.account)?;
            if !(1..=1000).contains(max_uploads)
                || key_marker.as_ref().is_some_and(|key| !key.starts_with(&prefix) || !is_token(key))
                || upload_id_marker.as_ref().is_some_and(|id| key_marker.is_none() || !is_token(id))
            {
                return Err("bad-query");
            }
            let mut url = parse(&format!("{base}{bucket_path}"))?;
            let mut pairs = vec![("uploads", String::new()), ("prefix", prefix), ("max-uploads", max_uploads.to_string())];
            if let Some(key) = key_marker {
                pairs.push(("key-marker", key.clone()));
            }
            if let Some(id) = upload_id_marker {
                pairs.push(("upload-id-marker", id.clone()));
            }
            set_query(&mut url, &pairs);
            Built { method: "GET", url, headers: vec![], body: None }
        }
        Op::List { scope, start_after, continuation, max_keys } => {
            if !(1..=1000).contains(max_keys) || (start_after.is_some() && continuation.is_some()) {
                return Err("bad-query");
            }
            // `start-after` names a file, so it pages the files alone; a folder pages by token.
            if start_after.is_some() && *scope != Scope::Files {
                return Err("bad-query");
            }
            let (prefix, delimiter) = match scope {
                Scope::Files => (Folder::Account.key(&pin.account)?, true),
                Scope::Folder(Folder::Account) => return Err("bad-query"),
                Scope::Folder(Folder::DavParts { .. }) => return Err("wrong-kind"),
                Scope::Folder(folder) => (folder.key(&pin.account)?, true),
                Scope::Everything => (Folder::Account.key(&pin.account)?, false),
            };
            let mut url = parse(&format!("{base}{bucket_path}"))?;
            let mut pairs = vec![("list-type", "2".to_string()), ("prefix", prefix)];
            if delimiter {
                pairs.push(("delimiter", "/".to_string()));
            }
            if let Some(after) = start_after {
                pairs.push(("start-after", Name::File { uuid: after.clone() }.key(&pin.account)?));
            }
            if let Some(token) = continuation {
                if !is_token(token) {
                    return Err("bad-query");
                }
                pairs.push(("continuation-token", token.clone()));
            }
            pairs.push(("max-keys", max_keys.to_string()));
            set_query(&mut url, &pairs);
            Built { method: "GET", url, headers: vec![], body: None }
        }
        Op::BucketHead => Built { method: "HEAD", url: parse(&format!("{base}{bucket_path}"))?, headers: vec![], body: None },
        Op::Mkcol { .. } | Op::Propfind { .. } | Op::DeleteFolder { .. } | Op::DeleteIfMatch { .. } => return Err("wrong-kind"),
        // A pinned storage never lists the top level: that is a restore's, with no account.
        Op::Top { .. } => return Err("wrong-kind"),
    })
}

fn build_webdav(pin: &Pin, root: &str, op: &Op) -> Result<Built, &'static str> {
    let base = format!("https://{}{root}", pin.authority());
    let object = |name: &Name| -> Result<Url, &'static str> { parse(&format!("{base}{}", name.key(&pin.account)?)) };
    let folder_url = |folder: &Folder| -> Result<Url, &'static str> { parse(&format!("{base}{}", folder.key(&pin.account)?)) };
    Ok(match op {
        Op::Get { name, version_id: None } => Built { method: "GET", url: object(name)?, headers: vec![], body: None },
        // WebDAV has no version IDs; a step 3 object has no older copy to name on either kind.
        Op::Get { name, version_id: Some(_) } => return Err(if name.is_file() { "wrong-kind" } else { "bad-query" }),
        Op::Head { name: Name::DavPart { .. } } => return Err("wrong-kind"),
        Op::Head { name } => Built { method: "HEAD", url: object(name)?, headers: vec![], body: None },
        Op::Put { name, cond } => Built { method: "PUT", url: object(name)?, headers: put_headers(name, cond)?, body: None },
        Op::Delete { name } => Built { method: "DELETE", url: object(name)?, headers: vec![], body: None },
        Op::DeleteIfMatch { name, tag } => {
            if !name.is_file() || !is_strong_etag(tag) { return Err("bad-header"); }
            Built { method: "DELETE", url: object(name)?, headers: vec![("if-match".into(), tag.clone())], body: None }
        }
        Op::Mkcol { folder } => Built { method: "MKCOL", url: folder_url(folder)?, headers: vec![], body: None },
        Op::Propfind { depth: Depth::Zero, folder: Folder::DavParts { .. } } => return Err("bad-query"),
        Op::Propfind { depth, folder } => Built {
            method: "PROPFIND",
            url: folder_url(folder)?,
            headers: vec![
                ("depth".into(), if *depth == Depth::Zero { "0" } else { "1" }.into()),
                ("content-type".into(), "application/xml; charset=utf-8".into()),
            ],
            body: Some(PROPFIND_BODY.to_string()),
        },
        Op::DeleteFolder { folder: folder @ (Folder::Kind(_) | Folder::DavParts { .. }) } => {
            Built { method: "DELETE", url: folder_url(folder)?, headers: vec![], body: None }
        }
        Op::DeleteFolder { .. } => return Err("wrong-kind"),
        Op::GetRange { .. }
        | Op::MpCreate { .. }
        | Op::MpPart { .. }
        | Op::MpComplete { .. }
        | Op::MpAbort { .. }
        | Op::MpList { .. }
        | Op::List { .. }
        | Op::BucketHead
        | Op::Top { .. } => return Err("wrong-kind"),
    })
}

fn parse(s: &str) -> Result<Url, &'static str> {
    Url::parse(s).map_err(|_| "bad-url")
}

/// The query on the wire in the encoding the signature covers (every byte but
/// the unreserved ones encoded), not the form encoding, which differs for `~`
/// and a space.
fn set_query(url: &mut Url, pairs: &[(&str, String)]) {
    let q: Vec<String> = pairs.iter().map(|(k, v)| format!("{}={}", encode_segment(k.as_bytes()), encode_segment(v.as_bytes()))).collect();
    url.set_query(Some(&q.join("&")));
}

/// After building: the scheme, host, port and path are exactly what the pin
/// and the operation allow, whatever the URL parser made of the parts.
fn check_built(pin: &Pin, op: &Op, built: &Built) -> Result<(), &'static str> {
    let rest = match op {
        Op::Get { name, .. }
        | Op::GetRange { name, .. }
        | Op::Head { name }
        | Op::Put { name, .. }
        | Op::Delete { name }
        | Op::DeleteIfMatch { name, .. }
        | Op::MpCreate { name }
        | Op::MpPart { name, .. }
        | Op::MpComplete { name, .. }
        | Op::MpAbort { name, .. } => name.key(&pin.account)?,
        Op::MpList { .. } => {
            let prefixes = built.url.query_pairs().filter(|(k, _)| k == "prefix").map(|(_, v)| v);
            if !matches!(pin.target, Target::S3 { .. }) || built.method != "GET" || !prefixes.eq([Folder::Account.key(&pin.account)?]) {
                return Err("bad-url");
            }
            String::new()
        }
        Op::List { .. } | Op::BucketHead => String::new(),
        Op::Mkcol { folder } | Op::Propfind { folder, .. } | Op::DeleteFolder { folder } => folder.key(&pin.account)?,
        Op::Top { .. } => return Err("wrong-kind"),
    };
    let query_allowed = matches!(
        op,
        Op::List { .. }
            | Op::MpList { .. }
            | Op::Get { version_id: Some(_), .. }
            | Op::MpCreate { .. }
            | Op::MpPart { .. }
            | Op::MpComplete { .. }
            | Op::MpAbort { .. }
    );
    check_url(&built.url, &pin.host, pin.port, &pin.target, &rest, query_allowed)
}

fn check_url(url: &Url, host: &str, port: Option<u16>, target: &Target, rest: &str, query: bool) -> Result<(), &'static str> {
    let (host, path) = match target {
        Target::S3 { bucket, style: Style::Path, .. } => (host.to_owned(), format!("/{bucket}/{rest}")),
        Target::S3 { bucket, style: Style::Host, .. } => (format!("{bucket}.{host}"), format!("/{rest}")),
        Target::Webdav { folder, .. } => (host.to_owned(), format!("{folder}{rest}")),
    };
    let host_ok = url.host_str() == Some(host.as_str());
    if url.scheme() != "https" || !host_ok || url.port() != port || url.path() != path
        || !url.username().is_empty() || url.password().is_some() || url.fragment().is_some()
        || url.query().is_some() != query
    {
        return Err("bad-url");
    }
    Ok(())
}

pub(super) fn is_token(s: &str) -> bool {
    !s.is_empty() && s.len() <= MAX_TOKEN_BYTES && s.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

/// Strict single HTTP byte range (`bytes=start-end`, `bytes=start-`, or `bytes=-suffix`).
fn is_byte_range(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("bytes=") else { return false };
    let Some((start, end)) = rest.split_once('-') else { return false };
    if end.contains('-') {
        return false;
    }
    let digits = |p: &str| !p.is_empty() && p.len() <= 16 && p.bytes().all(|b| b.is_ascii_digit());
    if start.is_empty() {
        digits(end)
    } else if end.is_empty() {
        digits(start)
    } else {
        digits(start) && digits(end)
    }
}

/// An S3 part ETag (either quoted `"..."` or unquoted printable ASCII without XML metacharacters).
fn is_part_etag(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_ETAG_BYTES
        && s.bytes().all(|b| (0x21..=0x7e).contains(&b) && b != b'<' && b != b'>' && b != b'&')
}

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// One strong entity tag: `"..."`, no `W/`, no `*`, no quote inside.
fn is_strong_etag(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 2
        && b.len() <= MAX_ETAG_BYTES
        && b.first() == Some(&b'"')
        && b.last() == Some(&b'"')
        && b.iter().skip(1).take(b.len() - 2).all(|c| (0x21..=0x7e).contains(c) && *c != b'"')
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::own_storage::pin::PinRequest;

    const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";
    const UUID: &str = "3fa9c21e-7b4d-4c1a-9e2f-0123456789ab";

    fn s3(style: Style) -> Pin {
        Pin::parse(&PinRequest::S3 {
            account: ACCOUNT.into(),
            endpoint: "https://nas.example.net:9000".into(),
            bucket: "privacynotes".into(),
            region: "us-east-1".into(),
            style,
            key_id: "PN7QK3M2H8XD4T6W".into(),
        })
        .unwrap()
    }

    fn dav() -> Pin {
        Pin::parse(&PinRequest::Webdav { account: ACCOUNT.into(), address: "https://cloud.example.net/remote.php/dav/files/anna/PrivacyNotes".into(), user: "anna".into() }).unwrap()
    }

    #[test]
    fn s3_objects_in_both_styles() {
        let b = build(&s3(Style::Path), &Op::Get { name: Name::File { uuid: UUID.into() }, version_id: None }).unwrap();
        assert_eq!(b.url.as_str(), format!("https://nas.example.net:9000/privacynotes/{ACCOUNT}/{UUID}"));
        let b = build(&s3(Style::Host), &Op::Delete { name: Name::File { uuid: UUID.into() } }).unwrap();
        assert_eq!((b.method, b.url.as_str().to_string()), ("DELETE", format!("https://privacynotes.nas.example.net:9000/{ACCOUNT}/{UUID}")));
        let b = build(&s3(Style::Path), &Op::Get { name: Name::File { uuid: UUID.into() }, version_id: Some("3HL4kqtJlcpXroDTDmJ+rmSpXd3dIbrHY".into()) }).unwrap();
        assert_eq!(b.url.query(), Some("versionId=3HL4kqtJlcpXroDTDmJ%2BrmSpXd3dIbrHY"));
    }

    #[test]
    fn a_put_carries_only_the_fixed_headers() {
        let b = build(&s3(Style::Path), &Op::Put { name: Name::File { uuid: UUID.into() }, cond: Cond::Create }).unwrap();
        assert_eq!(b.headers, vec![("content-type".into(), "application/octet-stream".into()), ("if-none-match".into(), "*".into())]);
        let b = build(&dav(), &Op::Put { name: Name::File { uuid: UUID.into() }, cond: Cond::Match("\"5d41402abc4b2a76\"".into()) }).unwrap();
        assert_eq!(b.headers.get(1), Some(&("if-match".to_string(), "\"5d41402abc4b2a76\"".to_string())));
        for tag in ["W/\"abc\"", "*", "abc", "\"a\"b\"", "\"\u{1}\"", ""] {
            assert_eq!(build(&dav(), &Op::Put { name: Name::File { uuid: UUID.into() }, cond: Cond::Match(tag.into()) }), Err("bad-header"), "{tag:?}");
        }
    }

    #[test]
    fn the_list_is_the_accounts_prefix_one_level_down() {
        let b = build(&s3(Style::Path), &Op::List { scope: Scope::Files, start_after: Some(UUID.into()), continuation: None, max_keys: 1000 }).unwrap();
        assert_eq!(b.url.path(), "/privacynotes/");
        assert_eq!(b.url.query(), Some(format!("list-type=2&prefix={ACCOUNT}%2F&delimiter=%2F&start-after={ACCOUNT}%2F{UUID}&max-keys=1000").as_str()));
        let b = build(&s3(Style::Host), &Op::List { scope: Scope::Files, start_after: None, continuation: Some("page1/part2=end".into()), max_keys: 2 }).unwrap();
        assert_eq!(b.url.path(), "/");
        assert!(b.url.query().unwrap().contains("continuation-token=page1%2Fpart2%3Dend"));
        assert!(b.url.query().unwrap().contains("delimiter=%2F"));
        for bad in [
            Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 0 },
            Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 1001 },
            Op::List { scope: Scope::Files, start_after: Some(UUID.into()), continuation: Some("x".into()), max_keys: 10 },
            Op::List { scope: Scope::Files, start_after: None, continuation: Some("has space".into()), max_keys: 10 },
        ] {
            assert!(build(&s3(Style::Path), &bad).is_err(), "{bad:?}");
        }
        assert_eq!(build(&s3(Style::Path), &Op::List { scope: Scope::Files, start_after: Some("../other".into()), continuation: None, max_keys: 10 }), Err("bad-name"));
    }

    #[test]
    fn webdav_objects_and_the_account_folder() {
        let folder = format!("https://cloud.example.net/remote.php/dav/files/anna/PrivacyNotes/{ACCOUNT}/");
        assert_eq!(build(&dav(), &Op::Head { name: Name::File { uuid: UUID.into() } }).unwrap().url.as_str(), format!("{folder}{UUID}"));
        let b = build(&dav(), &Op::Mkcol { folder: Folder::Account }).unwrap();
        assert_eq!((b.method, b.url.as_str().to_string(), b.body), ("MKCOL", folder.clone(), None));
        let b = build(&dav(), &Op::Propfind { depth: Depth::One, folder: Folder::Account }).unwrap();
        assert_eq!((b.method, b.url.as_str().to_string()), ("PROPFIND", folder));
        assert_eq!(b.headers.first(), Some(&("depth".to_string(), "1".to_string())));
        assert_eq!(b.body.as_deref(), Some(PROPFIND_BODY));
        assert!(b.url.query().is_none());
    }

    #[test]
    fn the_kind_keeps_each_protocol_to_its_own_pin() {
        assert_eq!(build(&s3(Style::Path), &Op::Mkcol { folder: Folder::Account }), Err("wrong-kind"));
        assert_eq!(build(&s3(Style::Path), &Op::Propfind { depth: Depth::Zero, folder: Folder::Account }), Err("wrong-kind"));
        assert_eq!(build(&dav(), &Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 10 }), Err("wrong-kind"));
        assert_eq!(build(&dav(), &Op::BucketHead), Err("wrong-kind"));
        assert_eq!(build(&dav(), &Op::Get { name: Name::File { uuid: UUID.into() }, version_id: Some("1".into()) }), Err("wrong-kind"));
    }

    #[test]
    fn only_a_lower_case_uuid_names_an_object() {
        for bad in [
            "3FA9C21E-7B4D-4C1A-9E2F-0123456789AB",
            "3fa9c21e7b4d4c1a9e2f0123456789ab",
            "../../etc/passwd",
            "3fa9c21e-7b4d-4c1a-9e2f-0123456789ab/x",
            "3fa9c21e-7b4d-4c1a-9e2f-0123456789a%",
            "",
        ] {
            assert_eq!(build(&dav(), &Op::Get { name: Name::File { uuid: bad.into() }, version_id: None }), Err("bad-name"), "{bad}");
            assert_eq!(build(&s3(Style::Path), &Op::Delete { name: Name::File { uuid: bad.into() } }), Err("bad-name"), "{bad}");
        }
    }

    #[test]
    fn the_check_after_building_refuses_a_url_the_pin_does_not_allow() {
        let pin = s3(Style::Path);
        let op = Op::Get { name: Name::File { uuid: UUID.into() }, version_id: None };
        let mut built = build(&pin, &op).unwrap();
        assert!(check_built(&pin, &op, &built).is_ok());
        built.url = Url::parse(&format!("https://nas.example.net:9000/privacynotes/{ACCOUNT}/{UUID}/x")).unwrap();
        assert_eq!(check_built(&pin, &op, &built), Err("bad-url"));
        built.url = Url::parse(&format!("https://evil.example:9000/privacynotes/{ACCOUNT}/{UUID}")).unwrap();
        assert_eq!(check_built(&pin, &op, &built), Err("bad-url"));
        built.url = Url::parse(&format!("https://nas.example.net:9000/privacynotes/{ACCOUNT}/{UUID}?acl")).unwrap();
        assert_eq!(check_built(&pin, &op, &built), Err("bad-url"));
        built.url = Url::parse(&format!("https://nas.example.net/privacynotes/{ACCOUNT}/{UUID}")).unwrap();
        assert_eq!(check_built(&pin, &op, &built), Err("bad-url"));
    }

    const NONCE: &str = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822c";

    fn note() -> Name {
        Name::Note { id: UUID.into(), nonce: NONCE.into() }
    }

    fn dav_folder() -> String {
        format!("https://cloud.example.net/remote.php/dav/files/anna/PrivacyNotes/{ACCOUNT}/")
    }

    #[test]
    fn step2_shapes_build_as_before() {
        let file = || Name::File { uuid: UUID.into() };
        let b = build(&s3(Style::Path), &Op::Get { name: file(), version_id: None }).unwrap();
        assert_eq!(b.url.as_str(), format!("https://nas.example.net:9000/privacynotes/{ACCOUNT}/{UUID}"));
        let b = build(&s3(Style::Path), &Op::List { scope: Scope::Files, start_after: None, continuation: None, max_keys: 1000 }).unwrap();
        assert_eq!(b.url.query(), Some(format!("list-type=2&prefix={ACCOUNT}%2F&delimiter=%2F&max-keys=1000").as_str()));
        assert_eq!(build(&dav(), &Op::Mkcol { folder: Folder::Account }).unwrap().url.as_str(), dav_folder());
        assert_eq!(build(&dav(), &Op::Propfind { depth: Depth::Zero, folder: Folder::Account }).unwrap().url.as_str(), dav_folder());
        let b = build(&dav(), &Op::Put { name: file(), cond: Cond::None }).unwrap();
        assert_eq!(b.headers, vec![("content-type".to_string(), "application/octet-stream".to_string())]);
    }

    #[test]
    fn step3_objects_in_both_styles() {
        let b = build(&s3(Style::Path), &Op::Get { name: note(), version_id: None }).unwrap();
        assert_eq!(b.url.as_str(), format!("https://nas.example.net:9000/privacynotes/{ACCOUNT}/n/3f/{UUID}.{NONCE}"));
        let b = build(&s3(Style::Host), &Op::Delete { name: Name::Settings { nonce: NONCE.into() } }).unwrap();
        assert_eq!((b.method, b.url.as_str().to_string()), ("DELETE", format!("https://privacynotes.nas.example.net:9000/{ACCOUNT}/s/{NONCE}")));
        let b = build(&dav(), &Op::Head { name: Name::List { nonce: NONCE.into() } }).unwrap();
        assert_eq!(b.url.as_str(), format!("{}i/{NONCE}", dav_folder()));
        let b = build(&dav(), &Op::Get { name: Name::History { id: UUID.into(), nonce: NONCE.into() }, version_id: None }).unwrap();
        assert_eq!(b.url.as_str(), format!("{}h/3f/{UUID}.{NONCE}", dav_folder()));
        let upper = Name::Note { id: UUID.into(), nonce: NONCE.to_uppercase() };
        assert_eq!(build(&s3(Style::Path), &Op::Get { name: upper, version_id: None }), Err("bad-name"));
    }

    #[test]
    fn a_step3_object_is_create_only() {
        assert_eq!(build(&s3(Style::Path), &Op::Put { name: note(), cond: Cond::None }), Err("bad-header"));
        assert_eq!(build(&dav(), &Op::Put { name: note(), cond: Cond::Match("\"e1\"".into()) }), Err("bad-header"));
        let b = build(&dav(), &Op::Put { name: note(), cond: Cond::Create }).unwrap();
        assert_eq!(b.headers, vec![("content-type".into(), "application/octet-stream".into()), ("if-none-match".into(), "*".into())]);
        assert_eq!(build(&s3(Style::Path), &Op::Get { name: note(), version_id: Some("v1".into()) }), Err("bad-query"));
    }

    #[test]
    fn a_folder_listing_keeps_its_folder() {
        let shard = Scope::Folder(Folder::Shard(Kind::Notes, "3f".into()));
        let b = build(&s3(Style::Path), &Op::List { scope: shard, start_after: None, continuation: None, max_keys: 1000 }).unwrap();
        assert_eq!(b.url.path(), "/privacynotes/");
        assert_eq!(b.url.query(), Some(format!("list-type=2&prefix={ACCOUNT}%2Fn%2F3f%2F&delimiter=%2F&max-keys=1000").as_str()));
        let lists = Scope::Folder(Folder::Kind(Kind::Lists));
        let b = build(&s3(Style::Host), &Op::List { scope: lists, start_after: None, continuation: Some("tok".into()), max_keys: 5 }).unwrap();
        assert_eq!(b.url.query(), Some(format!("list-type=2&prefix={ACCOUNT}%2Fi%2F&delimiter=%2F&continuation-token=tok&max-keys=5").as_str()));
        let bad = Scope::Folder(Folder::Shard(Kind::Settings, "3f".into()));
        assert_eq!(build(&s3(Style::Path), &Op::List { scope: bad, start_after: None, continuation: None, max_keys: 10 }), Err("bad-name"));
    }

    #[test]
    fn everything_lists_without_the_delimiter() {
        let b = build(&s3(Style::Path), &Op::List { scope: Scope::Everything, start_after: None, continuation: None, max_keys: 1000 }).unwrap();
        assert_eq!(b.url.query(), Some(format!("list-type=2&prefix={ACCOUNT}%2F&max-keys=1000").as_str()));
    }

    #[test]
    fn multipart_listing_rechecks_the_account_after_building() {
        let pin = s3(Style::Host);
        let op = Op::MpList { key_marker: None, upload_id_marker: None, max_uploads: 1 };
        let mut built = build(&pin, &op).unwrap();
        assert_eq!(built.url.path(), "/");
        for query in [
            "uploads=&max-uploads=1".to_string(),
            format!("uploads=&prefix={OTHER}%2F&max-uploads=1"),
            format!("uploads=&prefix={ACCOUNT}%2F&prefix={OTHER}%2F&max-uploads=1"),
        ] {
            built.url.set_query(Some(&query));
            assert_eq!(check_built(&pin, &op, &built), Err("bad-url"));
        }
    }

    #[test]
    fn start_after_only_pages_the_files() {
        for scope in [Scope::Folder(Folder::Kind(Kind::Notes)), Scope::Everything] {
            assert_eq!(build(&s3(Style::Path), &Op::List { scope, start_after: Some(UUID.into()), continuation: None, max_keys: 10 }), Err("bad-query"));
        }
        let account = Scope::Folder(Folder::Account);
        assert_eq!(build(&s3(Style::Path), &Op::List { scope: account, start_after: None, continuation: None, max_keys: 10 }), Err("bad-query"));
    }

    #[test]
    fn webdav_makes_and_reads_step3_folders() {
        let b = build(&dav(), &Op::Mkcol { folder: Folder::Kind(Kind::Notes) }).unwrap();
        assert_eq!((b.method, b.url.as_str().to_string()), ("MKCOL", format!("{}n/", dav_folder())));
        let b = build(&dav(), &Op::Mkcol { folder: Folder::Shard(Kind::History, "00".into()) }).unwrap();
        assert_eq!(b.url.as_str(), format!("{}h/00/", dav_folder()));
        let b = build(&dav(), &Op::Propfind { depth: Depth::One, folder: Folder::Shard(Kind::Notes, "3f".into()) }).unwrap();
        assert_eq!((b.method, b.url.as_str().to_string()), ("PROPFIND", format!("{}n/3f/", dav_folder())));
        assert_eq!(b.headers.first(), Some(&("depth".to_string(), "1".to_string())));
        assert_eq!(build(&s3(Style::Path), &Op::Mkcol { folder: Folder::Kind(Kind::Notes) }), Err("wrong-kind"));
        assert_eq!(build(&dav(), &Op::Mkcol { folder: Folder::Shard(Kind::Lists, "00".into()) }), Err("bad-name"));
    }

    #[test]
    fn webdav_deletes_a_kind_folder_and_nothing_else() {
        let b = build(&dav(), &Op::DeleteFolder { folder: Folder::Kind(Kind::Notes) }).unwrap();
        assert_eq!((b.method, b.url.as_str().to_string(), b.body), ("DELETE", format!("{}n/", dav_folder()), None));
        assert_eq!(build(&s3(Style::Path), &Op::DeleteFolder { folder: Folder::Kind(Kind::Settings) }), Err("wrong-kind"));
        for folder in [Folder::Account, Folder::Shard(Kind::Notes, "3f".into())] {
            assert_eq!(build(&dav(), &Op::DeleteFolder { folder }), Err("wrong-kind"));
        }
    }

    #[test]
    fn the_check_after_building_holds_a_step3_object_to_its_name() {
        let pin = s3(Style::Path);
        let op = Op::Get { name: note(), version_id: None };
        let mut built = build(&pin, &op).unwrap();
        assert!(check_built(&pin, &op, &built).is_ok());
        built.url = Url::parse(&format!("https://nas.example.net:9000/privacynotes/{ACCOUNT}/n/3e/{UUID}.{NONCE}")).unwrap();
        assert_eq!(check_built(&pin, &op, &built), Err("bad-url"));
    }

    use crate::own_storage::pin::RestoreRequest;

    const OTHER: &str = "0000000000000000000000000000000000000000000000000000000000000001";

    fn restore_s3(style: Style) -> RestorePin {
        RestorePin::parse(&RestoreRequest::S3 { endpoint: "https://nas.example.net:9000".into(), bucket: "privacynotes".into(), region: "us-east-1".into(), style, key_id: "PN7QK3M2H8XD4T6W".into() }).unwrap()
    }

    fn restore_dav() -> RestorePin {
        RestorePin::parse(&RestoreRequest::Webdav { address: "https://cloud.example.net/remote.php/dav/files/anna/PrivacyNotes".into(), user: "anna".into() }).unwrap()
    }

    fn top(continuation: Option<&str>) -> RestoreOp {
        RestoreOp::Top { continuation: continuation.map(str::to_string) }
    }

    #[test]
    fn a_restore_lists_the_top_level_one_level_down() {
        let (op, b) = build_restore(&restore_s3(Style::Path), &top(None)).unwrap();
        assert_eq!(op, Op::Top { continuation: None });
        assert_eq!((b.method, b.url.path(), b.body), ("GET", "/privacynotes/", None));
        // No prefix at all, and the delimiter: the account folders, never what they hold.
        assert_eq!(b.url.query(), Some("list-type=2&delimiter=%2F&max-keys=1000"));
        assert!(b.headers.is_empty());
        let (_, b) = build_restore(&restore_s3(Style::Host), &top(Some("1ueGcxLPRx1Tr/XY="))).unwrap();
        assert_eq!(b.url.as_str(), "https://privacynotes.nas.example.net:9000/?list-type=2&delimiter=%2F&continuation-token=1ueGcxLPRx1Tr%2FXY%3D&max-keys=1000");
        let (op, b) = build_restore(&restore_dav(), &top(None)).unwrap();
        assert_eq!(op, Op::Top { continuation: None });
        assert_eq!((b.method, b.url.as_str(), b.body.as_deref()), ("PROPFIND", "https://cloud.example.net/remote.php/dav/files/anna/PrivacyNotes/", Some(PROPFIND_BODY)));
        assert_eq!(b.headers.first(), Some(&("depth".to_string(), "1".to_string())));
        assert!(b.url.query().is_none());
        // WebDAV has no pages, and a token is a token.
        assert_eq!(build_restore(&restore_dav(), &top(Some("tok"))), Err("bad-query"));
        assert_eq!(build_restore(&restore_s3(Style::Path), &top(Some("has space"))), Err("bad-query"));
        assert_eq!(build_restore(&restore_s3(Style::Path), &top(Some(""))), Err("bad-query"));
    }

    #[test]
    fn a_restore_lists_the_lists_of_one_account_and_no_other_folder() {
        let lists = |account: &str, token: Option<&str>| RestoreOp::Lists { account: account.into(), continuation: token.map(str::to_string) };
        let (op, b) = build_restore(&restore_s3(Style::Path), &lists(ACCOUNT, None)).unwrap();
        assert_eq!(op, Op::List { scope: Scope::Folder(Folder::Kind(Kind::Lists)), start_after: None, continuation: None, max_keys: 1000 });
        assert_eq!((b.method, b.url.path()), ("GET", "/privacynotes/"));
        assert_eq!(b.url.query(), Some(format!("list-type=2&prefix={ACCOUNT}%2Fi%2F&delimiter=%2F&max-keys=1000").as_str()));
        let (_, b) = build_restore(&restore_s3(Style::Host), &lists(OTHER, Some("tok"))).unwrap();
        assert_eq!(b.url.query(), Some(format!("list-type=2&prefix={OTHER}%2Fi%2F&delimiter=%2F&continuation-token=tok&max-keys=1000").as_str()));
        let (op, b) = build_restore(&restore_dav(), &lists(ACCOUNT, None)).unwrap();
        assert_eq!(op, Op::Propfind { depth: Depth::One, folder: Folder::Kind(Kind::Lists) });
        assert_eq!((b.method, b.url.as_str().to_string()), ("PROPFIND", format!("{}i/", dav_folder())));
        assert_eq!(build_restore(&restore_dav(), &lists(ACCOUNT, Some("tok"))), Err("bad-query"));
        for bad in ["", "abc", "../other", &ACCOUNT.to_uppercase(), &format!("{ACCOUNT}/n"), &format!("{}%2F", ACCOUNT.get(..61).unwrap())] {
            assert_eq!(build_restore(&restore_s3(Style::Path), &lists(bad, None)), Err("bad-account"), "{bad}");
            assert_eq!(build_restore(&restore_dav(), &lists(bad, None)), Err("bad-account"), "{bad}");
        }
    }

    #[test]
    fn a_restore_gets_a_list_a_note_version_the_settings_or_a_file_and_never_history() {
        let get = |name: Name| RestoreOp::Get { account: ACCOUNT.into(), name };
        let s3 = restore_s3(Style::Path);
        let at = |name: Name| build_restore(&s3, &get(name)).map(|(op, b)| (op, b.method, b.url.as_str().to_string()));
        let base = format!("https://nas.example.net:9000/privacynotes/{ACCOUNT}");
        let list = Name::List { nonce: NONCE.into() };
        assert_eq!(at(list.clone()), Ok((Op::Get { name: list, version_id: None }, "GET", format!("{base}/i/{NONCE}"))));
        assert_eq!(at(note()).map(|g| g.2), Ok(format!("{base}/n/3f/{UUID}.{NONCE}")));
        assert_eq!(at(Name::Settings { nonce: NONCE.into() }).map(|g| g.2), Ok(format!("{base}/s/{NONCE}")));
        assert_eq!(at(Name::File { uuid: UUID.into() }).map(|g| g.2), Ok(format!("{base}/{UUID}")));
        let (_, b) = build_restore(&restore_dav(), &get(note())).unwrap();
        assert_eq!((b.method, b.url.as_str().to_string()), ("GET", format!("{}n/3f/{UUID}.{NONCE}", dav_folder())));
        // History stays in the storage, unread (S6).
        for dest in [&s3, &restore_dav()] {
            assert_eq!(build_restore(dest, &get(Name::History { id: UUID.into(), nonce: NONCE.into() })), Err("wrong-kind"));
        }
        // A name outside 8.3, a path, another account's folder inside a name: each refused by its shape.
        for bad in [
            Name::File { uuid: "../other".into() },
            Name::File { uuid: format!("{OTHER}/{UUID}") },
            Name::File { uuid: UUID.to_uppercase() },
            Name::Note { id: UUID.into(), nonce: "zz".into() },
            Name::Note { id: format!("../{UUID}"), nonce: NONCE.into() },
            Name::Settings { nonce: NONCE.to_uppercase() },
            Name::List { nonce: format!("{NONCE}/x") },
        ] {
            assert_eq!(build_restore(&s3, &get(bad.clone())), Err("bad-name"), "{bad:?}");
            assert_eq!(build_restore(&restore_dav(), &get(bad.clone())), Err("bad-name"), "{bad:?}");
        }
        let other = RestoreOp::Get { account: format!("{OTHER}/../{ACCOUNT}"), name: note() };
        assert_eq!(build_restore(&s3, &other), Err("bad-account"));
    }

    #[test]
    fn every_request_of_a_restore_is_a_read() {
        let ops = [
            top(None),
            top(Some("tok")),
            RestoreOp::Lists { account: ACCOUNT.into(), continuation: None },
            RestoreOp::Get { account: ACCOUNT.into(), name: note() },
            RestoreOp::Get { account: ACCOUNT.into(), name: Name::File { uuid: UUID.into() } },
            RestoreOp::Get { account: OTHER.into(), name: Name::Settings { nonce: NONCE.into() } },
            RestoreOp::Get { account: OTHER.into(), name: Name::List { nonce: NONCE.into() } },
        ];
        for pin in [restore_s3(Style::Path), restore_s3(Style::Host), restore_dav()] {
            for op in &ops {
                let Ok((_, b)) = build_restore(&pin, op) else { continue };
                assert!(matches!(b.method, "GET" | "PROPFIND"), "{op:?} is a {}", b.method);
                assert!(b.headers.iter().all(|(name, _)| name == "depth" || name == "content-type"), "{op:?}: {:?}", b.headers);
                assert!(b.body.is_none() || b.body.as_deref() == Some(PROPFIND_BODY));
            }
        }
        // The last check before a request leaves refuses every method that writes, whatever built it.
        let url = Url::parse("https://nas.example.net:9000/privacynotes/").unwrap();
        for method in ["PUT", "DELETE", "MKCOL", "POST", "COPY", "MOVE", "PROPPATCH", "HEAD"] {
            assert_eq!(read_only(&Built { method, url: url.clone(), headers: vec![], body: None }), Err("wrong-kind"), "{method}");
        }
        for method in ["GET", "PROPFIND"] {
            assert_eq!(read_only(&Built { method, url: url.clone(), headers: vec![], body: None }), Ok(()), "{method}");
        }
    }

    #[test]
    fn a_pinned_storage_never_lists_the_top_level() {
        for pin in [s3(Style::Path), s3(Style::Host), dav()] {
            assert_eq!(build(&pin, &Op::Top { continuation: None }), Err("wrong-kind"));
        }
    }

    #[test]
    fn the_check_after_building_holds_the_top_level_to_the_storage() {
        for pin in [restore_s3(Style::Path), restore_s3(Style::Host), restore_dav()] {
            let (_, mut built) = build_restore(&pin, &top(None)).unwrap();
            assert_eq!(check_top(&pin, &built), Ok(()));
            let good = built.url.clone();
            for moved in [
                format!("{}{ACCOUNT}/", good.as_str().split('?').next().unwrap()),
                good.as_str().replacen("https://", "https://evil.example/", 1),
                good.as_str().replacen("https://", "https://anna@", 1),
            ] {
                built.url = Url::parse(&moved).unwrap();
                assert_eq!(check_top(&pin, &built), Err("bad-url"), "{moved}");
            }
            built.url = good.clone();
            built.url.set_port(Some(8443)).unwrap();
            assert_eq!(check_top(&pin, &built), Err("bad-url"), "another port");
            // Another host with the same path, port and query.
            built.url = good.clone();
            built.url.set_host(Some("evil.example")).unwrap();
            assert_eq!(check_top(&pin, &built), Err("bad-url"), "another host");
            // A query only where the listing has one (S3), and never on WebDAV.
            built.url = good.clone();
            let had_query = good.query().is_some();
            built.url.set_query(if had_query { None } else { Some("x=1") });
            assert_eq!(check_top(&pin, &built), Err("bad-url"), "the query of the other kind");
        }
    }

    #[test]
    fn s3_multipart_and_range_ops_validate_strictly_and_refuse_webdav() {
        let file = || Name::File { uuid: UUID.into() };
        let b = build(&s3(Style::Path), &Op::GetRange { name: file(), range: "bytes=-80".into() }).unwrap();
        assert_eq!((b.method, b.headers.as_slice()), ("GET", &[("range".to_string(), "bytes=-80".to_string())][..]));
        assert_eq!(build(&s3(Style::Path), &Op::GetRange { name: file(), range: "bytes=0-100,200-300".into() }), Err("bad-header"));
        assert_eq!(build(&dav(), &Op::GetRange { name: file(), range: "bytes=-80".into() }), Err("wrong-kind"));

        let c = build(&s3(Style::Path), &Op::MpCreate { name: file() }).unwrap();
        assert_eq!((c.method, c.url.query()), ("POST", Some("uploads=")));
        assert_eq!(build(&dav(), &Op::MpCreate { name: file() }), Err("wrong-kind"));
        assert_eq!(build(&s3(Style::Path), &Op::MpCreate { name: note() }), Err("bad-name"));

        let p = build(&s3(Style::Path), &Op::MpPart { name: file(), upload_id: "u1+a".into(), part_number: 2 }).unwrap();
        assert_eq!((p.method, p.url.query()), ("PUT", Some("partNumber=2&uploadId=u1%2Ba")));
        assert_eq!(build(&s3(Style::Path), &Op::MpPart { name: file(), upload_id: "u1".into(), part_number: 0 }), Err("bad-query"));

        let done = build(
            &s3(Style::Path),
            &Op::MpComplete {
                name: file(),
                upload_id: "u1".into(),
                parts: vec![(1, "\"e1\"".into()), (2, "\"e2\"".into())],
            },
        )
        .unwrap();
        assert_eq!((done.method, done.url.query()), ("POST", Some("uploadId=u1")));
        assert_eq!(
            done.body.as_deref(),
            Some("<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>&quot;e1&quot;</ETag></Part><Part><PartNumber>2</PartNumber><ETag>&quot;e2&quot;</ETag></Part></CompleteMultipartUpload>")
        );
        // Out-of-order parts or XML injection in ETag are rejected.
        assert_eq!(
            build(&s3(Style::Path), &Op::MpComplete { name: file(), upload_id: "u1".into(), parts: vec![(2, "\"e2\"".into())] }),
            Err("bad-query")
        );
        assert_eq!(
            build(&s3(Style::Path), &Op::MpComplete { name: file(), upload_id: "u1".into(), parts: vec![(1, "<bad>".into())] }),
            Err("bad-query")
        );

        let ab = build(&s3(Style::Path), &Op::MpAbort { name: file(), upload_id: "u1".into() }).unwrap();
        assert_eq!((ab.method, ab.url.query()), ("DELETE", Some("uploadId=u1")));
        assert_eq!(build(&dav(), &Op::MpAbort { name: file(), upload_id: "u1".into() }), Err("wrong-kind"));
    }
}
