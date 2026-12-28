//! Sending one built request to the pinned storage. Every address the host
//! resolves to is checked, and the connection goes to the address that
//! passed, so a second DNS answer cannot move it. Certificates are checked
//! offline against the Mozilla roots, public ones only. No redirect, no proxy,
//! no cookies, no encoding but `identity`, a size cap and one deadline. The
//! command's own failures are short codes that name no host, bucket or folder.

use std::error::Error as _;
use std::net::{IpAddr, SocketAddr};
use std::time::{Duration, SystemTime};

use base64::Engine as _;
use url::{Host, Url};

use super::address::is_refused;
use super::flow::Zeroing;
use super::names::Name;
use super::pin::{valid_password, Target};
use super::request::{Built, Op};
use super::sigv4;

/// One deadline for the whole request: a 100 MB file, or a large listing, from a NAS at home.
pub const DEADLINE: Duration = Duration::from_secs(15 * 60);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Legacy single-object transfers and S3 multipart requests.
pub const MAX_OBJECT_BYTES: usize = 110 * 1024 * 1024;
// Each WebDAV piece holds at most one full sealed chunk.
pub const MAX_DAV_PART_BYTES: usize = 8 * 1024 * 1024 + 16;
/// A folder listing: about 100,000 entries at up to 750 bytes each (rule 8).
pub const MAX_LISTING_BYTES: usize = 80 * 1024 * 1024;
/// A refusal's body: enough for an S3 error code or a few lines of a WebDAV error.
pub const MAX_ERROR_BYTES: usize = 64 * 1024;

/// The secret this side holds for the pin; never from the web view.
pub enum Secret<'a> {
    S3(&'a str),
    Webdav(&'a str),
}

#[derive(Debug)]
pub struct Answer {
    pub status: u16,
    /// Lower-case names, only those rule 8 hands back.
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    /// For S3, the `<Code>` of a refusal (`SignatureDoesNotMatch`, `NoSuchKey`, ...).
    pub s3_code: Option<String>,
}

/// Send `built` (from `request::build` for the pin of `target` and `op`, or from
/// `request::build_restore`), with `payload` for a PUT. Only the target is
/// read here: a restore's storage has no account.
pub async fn send(target: &Target, op: &Op, built: &Built, payload: Option<Vec<u8>>, secret: &Secret<'_>, now: SystemTime) -> Result<Answer, &'static str> {
    match tokio::time::timeout(DEADLINE, send_inner(target, op, built, payload, secret, now)).await {
        Ok(result) => result,
        Err(_) => Err("timeout"),
    }
}

async fn send_inner(target: &Target, op: &Op, built: &Built, payload: Option<Vec<u8>>, secret: &Secret<'_>, now: SystemTime) -> Result<Answer, &'static str> {
    let url = &built.url;
    let payload = match (built.body.as_deref(), payload, built.method) {
        (Some(fixed), None, _) => fixed.as_bytes().to_vec(),
        (None, Some(bytes), "PUT") => bytes,
        (None, None, method) if method != "PUT" => Vec::new(),
        _ => return Err("bad-request"),
    };
    if matches!(op, Op::Put { name: Name::DavPart { .. }, .. }) && payload.len() > MAX_DAV_PART_BYTES {
        return Err("too-large");
    }
    let addrs = resolve(url).await?;
    let mut builder = reqwest::Client::builder()
        .tls_backend_preconfigured(crate::clip_fetch::tls_config()?)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .referer(false)
        .connect_timeout(CONNECT_TIMEOUT)
        .user_agent("PrivacyNotes");
    // Every address of the answer passed rule 5's check; the connection may use
    // any of them (an IPv4 one after an IPv6 one that does not answer), and no other.
    if let Some(Host::Domain(name)) = url.host() {
        builder = builder.resolve_to_addrs(name, &addrs);
    }
    let client = builder.build().map_err(|_| "network")?;
    let method = reqwest::Method::from_bytes(built.method.as_bytes()).map_err(|_| "bad-request")?;
    let mut req = client.request(method, url.clone()).header("accept-encoding", "identity");
    for (name, value) in &built.headers {
        req = req.header(name.as_str(), value.as_str());
    }
    match (target, secret) {
        (Target::S3 { key_id, region, .. }, Secret::S3(secret)) => {
            if secret.is_empty() {
                return Err("no-secret");
            }
            let s = sigv4::sign(built.method, url, &built.headers, &payload, &sigv4::Key { key_id, secret, region }, now);
            req = req.header("x-amz-date", s.amz_date).header("x-amz-content-sha256", s.content_sha256).header("authorization", s.authorization);
        }
        (Target::Webdav { user, .. }, Secret::Webdav(password)) => {
            if !valid_password(password) {
                return Err("no-secret");
            }
            req = req.header("authorization", basic_header(user, password)?);
        }
        _ => return Err("no-secret"),
    }
    if built.method == "PUT" || built.body.is_some() {
        req = req.body(payload);
    }
    let mut resp = req.send().await.map_err(|e| classify(&e))?;
    let status = resp.status().as_u16();
    if !identity_only(resp.headers()) {
        return Err("bad-answer");
    }
    let s3 = matches!(target, Target::S3 { .. });
    let headers = resp
        .headers()
        .iter()
        .filter(|(name, _)| kept_header(name.as_str(), s3))
        .filter_map(|(name, value)| value.to_str().ok().map(|v| (name.as_str().to_string(), v.to_string())))
        .collect();
    let cap = answer_cap(op, status);
    let mut body = if cap == MAX_DAV_PART_BYTES {
        let len = resp.content_length().unwrap_or(0);
        if len > cap as u64 { return Err("too-large"); }
        Vec::with_capacity(len as usize)
    } else { Vec::new() };
    while let Some(chunk) = resp.chunk().await.map_err(|e| classify(&e))? {
        if !take(&mut body, &chunk, cap, cap == MAX_ERROR_BYTES)? {
            break;
        }
    }
    let s3_code = if s3 && status >= 300 { s3_error_code(&body) } else { None };
    Ok(Answer { status, headers, body, s3_code })
}

fn answer_cap(op: &Op, status: u16) -> usize {
    if !(200..300).contains(&status) { return MAX_ERROR_BYTES; }
    match op {
        Op::List { .. } | Op::MpList { .. } | Op::Propfind { .. } | Op::Top { .. } => MAX_LISTING_BYTES,
        Op::Get { name: Name::DavPart { .. }, .. }
        | Op::Put { name: Name::DavPart { .. }, .. }
        | Op::Delete { name: Name::DavPart { .. } } => MAX_DAV_PART_BYTES,
        _ => MAX_OBJECT_BYTES,
    }
}

fn basic_header(user: &str, password: &str) -> Result<reqwest::header::HeaderValue, &'static str> {
    let plain = Zeroing::new(format!("{user}:{password}"));
    let mut encoded = String::from("Basic ");
    base64::engine::general_purpose::STANDARD.encode_string(plain.as_bytes(), &mut encoded);
    let encoded = Zeroing::new(encoded);
    let mut header = reqwest::header::HeaderValue::from_bytes(encoded.as_bytes()).map_err(|_| "no-secret")?;
    header.set_sensitive(true);
    Ok(header)
}

/// Every content-encoding the answer names must be `identity`: one that is not
/// text, or a second one that is not identity, is refused too.
fn identity_only(headers: &reqwest::header::HeaderMap) -> bool {
    headers.get_all("content-encoding").iter().all(|v| v.to_str().is_ok_and(|e| e.trim().eq_ignore_ascii_case("identity")))
}

/// Add `chunk` to `body` under `cap`. Over the cap a refusal keeps what fits
/// (its body is only read for its code) and stops; anything else is too large.
/// True while more may come.
fn take(body: &mut Vec<u8>, chunk: &[u8], cap: usize, refusal: bool) -> Result<bool, &'static str> {
    if body.len() + chunk.len() <= cap {
        body.extend_from_slice(chunk);
        return Ok(true);
    }
    if !refusal {
        return Err("too-large");
    }
    body.extend_from_slice(chunk.get(..cap.saturating_sub(body.len())).unwrap_or_default());
    Ok(false)
}

/// Rule 8's headers: `etag`, `last-modified`, `content-length`, `content-type`,
/// and for S3 `content-range`, `x-amz-version-id` and `x-amz-bucket-region`. Never `location`.
fn kept_header(name: &str, s3: bool) -> bool {
    matches!(name, "etag" | "last-modified" | "content-length" | "content-type")
        || (s3 && matches!(name, "content-range" | "x-amz-version-id" | "x-amz-bucket-region"))
}

/// Resolve the host and return the addresses to connect to; every answer must
/// pass, not only the one used (rule 6).
async fn resolve(url: &Url) -> Result<Vec<SocketAddr>, &'static str> {
    let port = url.port_or_known_default().ok_or("bad-url")?;
    let addrs: Vec<SocketAddr> = match url.host() {
        Some(Host::Ipv4(ip)) => vec![SocketAddr::new(IpAddr::V4(ip), port)],
        Some(Host::Ipv6(ip)) => vec![SocketAddr::new(IpAddr::V6(ip), port)],
        Some(Host::Domain(name)) => tokio::net::lookup_host((name, port)).await.map_err(|_| "dns")?.collect(),
        None => return Err("bad-url"),
    };
    usable(addrs)
}

/// The answers of one lookup: refused when any one of them is, so a name that
/// answers an allowed address beside a refused one, as a rebinding name does,
/// reaches neither. The connection then goes only to these (`resolve_to_addrs`).
fn usable(addrs: Vec<SocketAddr>) -> Result<Vec<SocketAddr>, &'static str> {
    if addrs.is_empty() {
        return Err("dns");
    }
    if addrs.iter().any(|a| is_refused(a.ip())) {
        return Err("refused-address");
    }
    Ok(addrs)
}

/// The command's own failure, as a short code (rule 9).
fn classify(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        return "timeout";
    }
    let mut source = e.source();
    while let Some(s) = source {
        if let Some(tls) = rustls_inside(s) {
            return tls_code(tls);
        }
        source = s.source();
    }
    if e.is_connect() {
        "connect"
    } else {
        "network"
    }
}

/// The rustls error in `e`, also when it sits inside io::Errors, which hide the
/// error they wrap from `source()` (hyper's connect error is an io::Error
/// holding an io::Error holding the rustls error).
fn rustls_inside<'a>(e: &'a (dyn std::error::Error + 'static)) -> Option<&'a rustls::Error> {
    if let Some(tls) = e.downcast_ref::<rustls::Error>() {
        return Some(tls);
    }
    let inner = e.downcast_ref::<std::io::Error>()?.get_ref()?;
    rustls_inside(inner)
}

fn tls_code(e: &rustls::Error) -> &'static str {
    match e {
        rustls::Error::InvalidCertificate(_) => "certificate",
        _ => "tls",
    }
}

/// The `<Code>` of an S3 error body.
pub fn s3_error_code(body: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(body).ok()?;
    let start = text.find("<Code>")? + "<Code>".len();
    let rest = text.get(start..)?;
    let (code, _) = rest.split_once("</Code>")?;
    (!code.is_empty() && code.len() <= 64 && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')).then(|| code.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dav_part_answers_count_every_byte_even_without_content_length() {
        let name = Name::DavPart { id: "3fa9c21e-7b4d-4c1a-9e2f-0123456789ab".into(), generation: "a".repeat(64), part: 1 };
        let get = Op::Get { name, version_id: None };
        let cap = answer_cap(&get, 200);
        assert_eq!(cap, 8_388_624);
        assert_eq!(answer_cap(&get, 404), MAX_ERROR_BYTES);
        let mut bytes = vec![0; cap - 16];
        assert_eq!(take(&mut bytes, &[1; 16], cap, false), Ok(true));
        assert_eq!(take(&mut bytes, &[1], cap, false), Err("too-large"));
        assert_eq!(bytes.len(), cap);
    }

    #[test]
    fn webdav_header_preserves_utf8_and_is_sensitive() {
        let header = basic_header("sample", "a:é").unwrap();
        assert_eq!(header, format!("Basic {}", base64::engine::general_purpose::STANDARD.encode("sample:a:é")));
        assert!(header.is_sensitive());
    }

    #[test]
    fn reads_the_code_of_an_s3_refusal() {
        let body = br#"<?xml version="1.0" encoding="UTF-8"?><Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match</Message></Error>"#;
        assert_eq!(s3_error_code(body).as_deref(), Some("SignatureDoesNotMatch"));
        assert_eq!(s3_error_code(b"<Error><Code>NoSuchKey</Code></Error>").as_deref(), Some("NoSuchKey"));
        assert_eq!(s3_error_code(b"<Error><Code><script></Code></Error>"), None);
        assert_eq!(s3_error_code(b"not xml"), None);
        assert_eq!(s3_error_code(&[0xff, 0xfe]), None);
        assert_eq!(s3_error_code(b"<Error><Code>SignatureDoesNotMatch"), None, "no closing tag");
    }

    #[test]
    fn finds_the_tls_error_inside_nested_io_errors() {
        let tls = rustls::Error::InvalidCertificate(rustls::CertificateError::UnknownIssuer);
        let nested = std::io::Error::other(std::io::Error::new(std::io::ErrorKind::InvalidData, tls));
        assert_eq!(rustls_inside(&nested).map(tls_code), Some("certificate"));
        let alert = std::io::Error::other(rustls::Error::AlertReceived(rustls::AlertDescription::InternalError));
        assert_eq!(rustls_inside(&alert).map(tls_code), Some("tls"));
        assert!(rustls_inside(&std::io::Error::other("refused")).is_none());
    }

    #[test]
    fn hands_back_only_rule_8s_headers() {
        for h in ["etag", "last-modified", "content-length", "content-type"] {
            assert!(kept_header(h, true) && kept_header(h, false), "{h}");
        }
        assert!(kept_header("x-amz-version-id", true) && !kept_header("x-amz-version-id", false));
        assert!(kept_header("x-amz-bucket-region", true) && !kept_header("x-amz-bucket-region", false));
        for h in ["location", "set-cookie", "www-authenticate", "x-amz-request-id", "server"] {
            assert!(!kept_header(h, true), "{h}");
        }
    }

    #[test]
    fn only_an_identity_encoding_is_taken() {
        use reqwest::header::{HeaderMap, HeaderValue};
        let with = |values: &[&[u8]]| {
            let mut h = HeaderMap::new();
            for v in values {
                h.append("content-encoding", HeaderValue::from_bytes(v).unwrap());
            }
            h
        };
        assert!(identity_only(&with(&[])));
        assert!(identity_only(&with(&[b"identity"])));
        assert!(identity_only(&with(&[b" IDENTITY "])));
        assert!(!identity_only(&with(&[b"gzip"])));
        assert!(!identity_only(&with(&[b"identity", b"gzip"])), "a second encoding is looked at too");
        assert!(!identity_only(&with(&[b"identit\xc3\xa9"])), "not text");
    }

    #[test]
    fn a_refusal_keeps_what_fits_and_anything_else_is_too_large() {
        let mut body = Vec::new();
        assert_eq!(take(&mut body, &[b'a'; 6], 10, true), Ok(true));
        assert_eq!(take(&mut body, &[b'b'; 6], 10, true), Ok(false));
        assert_eq!(body, b"aaaaaabbbb", "the first bytes of a long refusal stay, for its code");
        let mut one = Vec::new();
        assert_eq!(take(&mut one, &[b'c'; 20], 10, true), Ok(false));
        assert_eq!(one.len(), 10, "one chunk past the cap keeps its first part");
        assert_eq!(take(&mut Vec::new(), &[0; 11], 10, false), Err("too-large"));
    }

    #[test]
    fn every_answer_of_a_lookup_must_pass() {
        let at = |s: &str| s.parse::<SocketAddr>().unwrap();
        let home = at("192.168.1.20:443");
        let tailnet = at("100.77.0.9:8443");
        assert_eq!(usable(vec![home, tailnet]), Ok(vec![home, tailnet]), "private and tailnet answers pass, all of them kept");
        for refused in ["127.0.0.1:443", "169.254.169.254:443", "[::1]:443", "[::ffff:127.0.0.1]:443"] {
            assert_eq!(usable(vec![home, at(refused)]), Err("refused-address"), "an allowed answer beside {refused}");
            assert_eq!(usable(vec![at(refused), home]), Err("refused-address"), "{refused} first");
        }
        assert_eq!(usable(Vec::new()), Err("dns"));
    }
}
