//! What a restore learns of a storage's top level (own-storage.md, S6 and
//! 8.10): the names of the folders that can be an account's (64 lowercase hex
//! characters), and where the listing goes on. Nothing else of the answer
//! reaches the web view: a bucket or a WebDAV folder may hold other things of
//! the person's, and a restore has no need for their names.
//!
//! The answers are read with a small scanner, not an XML parser: whatever it
//! makes of an answer, only a name of the account shape and a token of the
//! token shape leave this module.

use std::collections::BTreeSet;

use super::pin::Target;

/// The longest token handed on (as `request` takes it back).
const MAX_TOKEN_BYTES: usize = 1024;

/// The account folders of one page of the top level.
#[derive(Debug, PartialEq, Eq)]
pub struct Accounts {
    /// Sorted, each once.
    pub accounts: Vec<String>,
    /// S3: the next page, when there is one. As read from the storage it is the storage's own token; what
    /// goes to the web view in its place is a handle of the restore's session (`Flow::restore_page`).
    pub next: Option<String>,
}

impl Accounts {
    /// The answer's body for the web view: `{ "accounts": [...], "next": ... }`.
    pub fn json(&self) -> Vec<u8> {
        serde_json::json!({ "accounts": self.accounts, "next": self.next }).to_string().into_bytes()
    }
}

/// The account folders in the answer to a top level listing of `target`.
pub fn accounts_of(target: &Target, body: &[u8]) -> Result<Accounts, &'static str> {
    let text = std::str::from_utf8(body).map_err(|_| "bad-answer")?;
    match target {
        Target::S3 { .. } => of_s3(text),
        Target::Webdav { folder, .. } => of_webdav(text, folder),
    }
}

/// S3: the common prefixes of a listing with `delimiter=/` and no prefix are
/// the folders of the top level. An object there is a key, not a prefix, and
/// is never a folder.
fn of_s3(text: &str) -> Result<Accounts, &'static str> {
    let trimmed = text.trim_start_matches('\u{FEFF}').trim();
    if !trimmed.contains("<ListBucketResult") || !trimmed.ends_with("</ListBucketResult>") {
        return Err("bad-answer");
    }
    let mut accounts = BTreeSet::new();
    for prefix in texts(text, "Prefix") {
        if let Some(name) = unescape(prefix).strip_suffix('/') {
            if is_account(name) {
                accounts.insert(name.to_string());
            }
        }
    }
    // An answer that does not say whether it goes on is not taken for a whole listing.
    let truncated = match texts(text, "IsTruncated").first().map(|t| t.trim()) {
        Some("true") => true,
        Some("false") => false,
        _ => return Err("bad-answer"),
    };
    let next = if truncated {
        let token = texts(text, "NextContinuationToken").first().map(|t| unescape(t)).filter(|t| is_token(t));
        Some(token.ok_or("bad-answer")?)
    } else {
        None
    };
    Ok(Accounts { accounts: accounts.into_iter().collect(), next })
}

/// WebDAV: the members of the folder, one level down. A server spells an
/// address its own way (a full URL, another case of an escape, a space as it
/// is), so both sides are compared decoded.
fn of_webdav(text: &str, folder: &str) -> Result<Accounts, &'static str> {
    if !has_multistatus_envelope(text) {
        return Err("bad-answer");
    }
    let root = percent_decode(folder.as_bytes());
    let mut accounts = BTreeSet::new();
    for href in texts(text, "href") {
        let href = unescape(href.trim());
        let path = percent_decode(path_of(&href).as_bytes());
        let Some(member) = path.strip_prefix(root.as_slice()) else { continue };
        let member = member.strip_suffix(b"/").unwrap_or(member);
        if let Ok(name) = std::str::from_utf8(member) {
            if is_account(name) {
                accounts.insert(name.to_string());
            }
        }
    }
    Ok(Accounts { accounts: accounts.into_iter().collect(), next: None })
}

/// An account's folder name: its public key, 64 lowercase hex characters.
fn is_account(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_token(token: &str) -> bool {
    !token.is_empty() && token.len() <= MAX_TOKEN_BYTES && token.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

/// The text of every element named `local`, whatever its prefix, that holds
/// text alone and is closed by its own tag.
fn texts<'a>(xml: &'a str, local: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(open) = rest.find('<') {
        let Some(after) = rest.get(open + 1..) else { break };
        let Some(end) = after.find('>') else { break };
        let (Some(tag), Some(following)) = (after.get(..end), after.get(end + 1..)) else { break };
        rest = following;
        if tag.starts_with(['/', '?', '!']) || tag.ends_with('/') {
            continue;
        }
        let name = tag.split(|c: char| c.is_ascii_whitespace()).next().unwrap_or_default();
        if name.rsplit(':').next() != Some(local) {
            continue;
        }
        let Some(close) = rest.find('<') else { break };
        let (Some(value), Some(closing)) = (rest.get(..close), rest.get(close..)) else { break };
        if closing.starts_with(&format!("</{name}>")) {
            out.push(value);
        }
    }
    out
}

/// Whether `text` is a complete WebDAV `multistatus` XML document (matching
/// `webdavListing.ts:parseMultistatus`, including leading UTF-8 BOM tolerance),
/// so a truncated response or an HTML error page mentioning "multistatus" is
/// rejected instead of looking empty.
fn has_multistatus_envelope(text: &str) -> bool {
    let mut body = text.trim_start_matches('\u{FEFF}').trim();
    if let Some(after_decl) = body.strip_prefix("<?xml") {
        let Some(end) = after_decl.find("?>") else { return false };
        let Some(rest) = after_decl.get(end + 2..) else { return false };
        body = rest.trim_start();
    }
    let Some(after_open) = body.strip_prefix('<') else { return false };
    let Some(tag_end) = after_open.find('>') else { return false };
    let Some(tag) = after_open.get(..tag_end) else { return false };
    if tag.starts_with(['/', '?', '!']) || tag.ends_with('/') {
        return false;
    }
    let name = tag.split(|c: char| c.is_ascii_whitespace()).next().unwrap_or_default();
    if name.rsplit(':').next() != Some("multistatus") {
        return false;
    }
    let Some(close_start) = body.rfind("</") else { return false };
    let Some(close_inner) = body.get(close_start + 2..body.len().saturating_sub(1)) else { return false };
    body.ends_with('>') && close_inner.trim_end() == name
}

/// XML text with its five named entities and numeric character references
/// (decimal `&#39;` or hex `&#x27;` with a lowercase `x`, as XML allows and
/// `ownStorageAnswers.ts:unescapeXml` reads them)
/// decoded in a single linear pass (bounded lookahead per `&`).
fn unescape(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    // Longest valid entity is `&#1114111;` or `&#x10ffff;` (8 bytes before `;`),
    // so looking past 9 bytes cannot match and prevents quadratic scans.
    const MAX_ENTITY_SCAN: usize = 9;
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(amp) = rest.find('&') {
        if let Some(prefix) = rest.get(..amp) {
            out.push_str(prefix);
        }
        let Some(after) = rest.get(amp + 1..) else { break };
        let decoded = after
            .as_bytes()
            .iter()
            .take(MAX_ENTITY_SCAN)
            .position(|&b| b == b';')
            .and_then(|semi| {
                let entity = after.get(..semi)?;
                let ch = match entity {
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    "amp" => Some('&'),
                    _ if entity.starts_with("#x") => {
                        let hex = entity.get(2..)?;
                        if (1..=6).contains(&hex.len()) && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                            u32::from_str_radix(hex, 16).ok().filter(|&n| n > 0).and_then(char::from_u32)
                        } else {
                            None
                        }
                    }
                    _ if entity.starts_with('#') => {
                        let dec = entity.get(1..)?;
                        if (1..=7).contains(&dec.len()) && dec.bytes().all(|b| b.is_ascii_digit()) {
                            dec.parse::<u32>().ok().filter(|&n| n > 0).and_then(char::from_u32)
                        } else {
                            None
                        }
                    }
                    _ => None,
                }?;
                Some((ch, semi + 1))
            });
        if let Some((ch, skip)) = decoded {
            out.push(ch);
            rest = after.get(skip..).unwrap_or_default();
        } else {
            out.push('&');
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

/// The path of an address a server gave: after the scheme and host, when it names them.
fn path_of(href: &str) -> &str {
    for scheme in ["https://", "http://"] {
        if let Some(rest) = href.strip_prefix(scheme) {
            return rest.find('/').and_then(|i| rest.get(i..)).unwrap_or_default();
        }
    }
    href
}

/// Every `%XX` as its byte; anything else as it is.
fn percent_decode(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |at: usize| bytes.get(at).and_then(|b| (*b as char).to_digit(16));
        match (bytes[i], hex(i + 1), hex(i + 2)) {
            (b'%', Some(hi), Some(lo)) => {
                out.push((hi * 16 + lo) as u8);
                i += 3;
            }
            (b, _, _) => {
                out.push(b);
                i += 1;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::own_storage::pin::Style;

    const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";
    const OTHER: &str = "0000000000000000000000000000000000000000000000000000000000000001";

    fn s3() -> Target {
        Target::S3 { bucket: "privacynotes".into(), region: "us-east-1".into(), style: Style::Path, key_id: "PN7QK3M2H8XD4T6W".into() }
    }

    fn dav(folder: &str) -> Target {
        Target::Webdav { folder: folder.into(), user: "anna".into() }
    }

    fn listing(inner: &str) -> String {
        format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><Name>privacynotes</Name><Prefix></Prefix><Delimiter>/</Delimiter><MaxKeys>1000</MaxKeys>{inner}</ListBucketResult>")
    }

    fn prefix(name: &str) -> String {
        format!("<CommonPrefixes><Prefix>{name}</Prefix></CommonPrefixes>")
    }

    #[test]
    fn s3_hands_on_only_the_folders_that_can_be_an_account() {
        let body = listing(&format!(
            "<IsTruncated>false</IsTruncated><Contents><Key>readme.txt</Key><Size>3</Size></Contents><Contents><Key>{OTHER}</Key><Size>3</Size></Contents>{}{}{}{}{}{}{}{}",
            prefix(&format!("{ACCOUNT}/")),
            prefix("photos/"),
            prefix(&format!("{OTHER}/")),
            prefix(&format!("{}/", ACCOUNT.to_uppercase())),
            prefix(&format!("{}/", ACCOUNT.get(..63).unwrap())),
            prefix(&format!("{ACCOUNT}0/")),
            prefix(&format!("{ACCOUNT}/n/")),
            prefix(&format!("{ACCOUNT}/")),
        ));
        let got = accounts_of(&s3(), body.as_bytes()).unwrap();
        assert_eq!(got, Accounts { accounts: vec![OTHER.to_string(), ACCOUNT.to_string()], next: None }, "sorted, each once, and nothing that is no account folder");
        // A key of the account shape at the top level is an object, not a folder: only a prefix counts.
        let only_key = listing(&format!("<IsTruncated>false</IsTruncated><Contents><Key>{ACCOUNT}</Key></Contents>"));
        assert_eq!(accounts_of(&s3(), only_key.as_bytes()).unwrap().accounts, Vec::<String>::new());
        assert_eq!(accounts_of(&s3(), listing("<IsTruncated>false</IsTruncated>").as_bytes()).unwrap(), Accounts { accounts: vec![], next: None });
        assert_eq!(String::from_utf8(got.json()).unwrap(), format!("{{\"accounts\":[\"{OTHER}\",\"{ACCOUNT}\"],\"next\":null}}"));
    }

    #[test]
    fn s3_names_the_next_page_or_refuses_an_answer_that_cannot() {
        let page = |rest: &str| listing(&format!("{}{rest}", prefix(&format!("{ACCOUNT}/"))));
        let got = accounts_of(&s3(), page("<IsTruncated>true</IsTruncated><NextContinuationToken>1ueGcx/XY+w&amp;M=</NextContinuationToken>").as_bytes()).unwrap();
        assert_eq!(got.next.as_deref(), Some("1ueGcx/XY+w&M="), "the token as the storage means it, to hand back");
        assert_eq!(String::from_utf8(got.json()).unwrap(), format!("{{\"accounts\":[\"{ACCOUNT}\"],\"next\":\"1ueGcx/XY+w&M=\"}}"));
        // More to come and no page named, or a token that is none: never a listing that ends early.
        for bad in [
            "<IsTruncated>true</IsTruncated>".to_string(),
            "<IsTruncated>true</IsTruncated><NextContinuationToken></NextContinuationToken>".to_string(),
            "<IsTruncated>true</IsTruncated><NextContinuationToken>has space</NextContinuationToken>".to_string(),
            format!("<IsTruncated>true</IsTruncated><NextContinuationToken>{}</NextContinuationToken>", "t".repeat(1025)),
        ] {
            assert_eq!(accounts_of(&s3(), page(&bad).as_bytes()), Err("bad-answer"), "{bad}");
        }
        // The last page names no next one, whatever token it carries.
        let last = accounts_of(&s3(), page("<IsTruncated>false</IsTruncated><NextContinuationToken>tok</NextContinuationToken>").as_bytes()).unwrap();
        assert_eq!(last.next, None);
        // No listing at all: a page of a portal, an error, bytes that are no text.
        for bad in [&b"<html><body>Sign in</body></html>"[..], b"", b"<Error><Code>AccessDenied</Code></Error>", &[0xff, 0xfe, 0x00]] {
            assert_eq!(accounts_of(&s3(), bad), Err("bad-answer"));
        }
        // Nor is another document that happens to carry a listing's words.
        assert_eq!(accounts_of(&s3(), format!("<Other><IsTruncated>false</IsTruncated>{}</Other>", prefix(&format!("{ACCOUNT}/"))).as_bytes()), Err("bad-answer"));
        // A listing with no word on whether it goes on is not taken for a whole one.
        assert_eq!(accounts_of(&s3(), listing(&prefix(&format!("{ACCOUNT}/"))).as_bytes()), Err("bad-answer"));
    }

    fn multistatus(hrefs: &[String]) -> String {
        let responses: String = hrefs
            .iter()
            .map(|h| format!("<d:response><d:href>{h}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"))
            .collect();
        format!("<?xml version=\"1.0\"?>\n<d:multistatus xmlns:d=\"DAV:\">{responses}</d:multistatus>")
    }

    #[test]
    fn webdav_hands_on_only_the_folders_that_can_be_an_account() {
        let root = "/remote.php/dav/files/anna/My%20Notes/";
        let body = multistatus(&[
            root.to_string(),
            format!("{root}{ACCOUNT}/"),
            format!("{root}{OTHER}"),
            format!("{root}Photos/"),
            format!("{root}{ACCOUNT}/i/"),
            format!("{root}{}/", ACCOUNT.to_uppercase()),
            format!("/remote.php/dav/files/anna/Elsewhere/{}/", "a".repeat(64)),
            format!("/{}/", "b".repeat(64)),
        ]);
        let got = accounts_of(&dav(root), body.as_bytes()).unwrap();
        assert_eq!(got, Accounts { accounts: vec![OTHER.to_string(), ACCOUNT.to_string()], next: None });
        // The same folder as servers spell it: a full address, the space as it is, lower-case escapes.
        let spelled = multistatus(&[
            format!("https://cloud.example.net/remote.php/dav/files/anna/My%20Notes/{ACCOUNT}/"),
            format!("/remote.php/dav/files/anna/My Notes/{OTHER}/"),
            format!("/remote.php/%64av/files/anna/My%20Notes/{}/", "c".repeat(64)),
        ]);
        assert_eq!(accounts_of(&dav(root), spelled.as_bytes()).unwrap().accounts, vec![OTHER.to_string(), "c".repeat(64), ACCOUNT.to_string()]);
        // Other prefixes for the DAV names, a default namespace, attributes on the tag.
        let other_names = format!(
            "<?xml version=\"1.0\"?><D:multistatus xmlns:D=\"DAV:\"><D:response><D:href>/{ACCOUNT}/</D:href></D:response><response xmlns=\"DAV:\"><href>/{OTHER}/</href></response><lp1:response xmlns:lp1=\"DAV:\"><lp1:href  xml:space=\"preserve\">/{}/</lp1:href></lp1:response></D:multistatus>",
            "e".repeat(64)
        );
        assert_eq!(accounts_of(&dav("/"), other_names.as_bytes()).unwrap().accounts, vec![OTHER.to_string(), ACCOUNT.to_string(), "e".repeat(64)]);
        // An account folder is one level down, never the folder itself and never deeper.
        let deep = multistatus(&[format!("/{ACCOUNT}/"), format!("/x/{OTHER}/")]);
        assert_eq!(accounts_of(&dav(&format!("/{ACCOUNT}/")), deep.as_bytes()).unwrap().accounts, Vec::<String>::new());
        for bad in [&b"<html><body>Sign in</body></html>"[..], b"", &[0xff, 0xfe]] {
            assert_eq!(accounts_of(&dav(root), bad), Err("bad-answer"));
        }
    }

    #[test]
    fn nothing_but_names_of_the_account_shape_leaves_whatever_the_answer_holds() {
        let hostile = listing(&format!(
            "<IsTruncated>false</IsTruncated>{}{}{}{}<CommonPrefixes><Prefix>{ACCOUNT}/</Prefix",
            prefix("../../etc/"),
            prefix(&format!("{ACCOUNT}/\"><script>")),
            prefix(&format!("&lt;{ACCOUNT}&gt;/")),
            prefix(&format!("{OTHER}/")),
        ));
        let got = accounts_of(&s3(), hostile.as_bytes()).unwrap();
        assert_eq!(got.accounts, vec![OTHER.to_string()]);
        let json = String::from_utf8(got.json()).unwrap();
        assert!(!json.contains("etc") && !json.contains("script"), "{json}");
    }

    #[test]
    fn truncated_or_non_envelope_answers_are_rejected_and_bom_accepted() {
        // Truncated S3 listing that already printed IsTruncated=false before cutting off.
        let cut_s3 = format!(
            "<?xml version=\"1.0\"?><ListBucketResult><IsTruncated>false</IsTruncated><CommonPrefixes><Prefix>{ACCOUNT}/"
        );
        assert_eq!(accounts_of(&s3(), cut_s3.as_bytes()), Err("bad-answer"));

        // Truncated WebDAV multistatus and HTML error page mentioning "multistatus".
        let cut_dav = format!(
            "<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>/{ACCOUNT}/</d:href>"
        );
        assert_eq!(accounts_of(&dav("/"), cut_dav.as_bytes()), Err("bad-answer"));
        let html_dav = b"<html><body>multistatus error</body></html>";
        assert_eq!(accounts_of(&dav("/"), html_dav), Err("bad-answer"));

        // Leading UTF-8 BOM is accepted on both S3 and WebDAV (matching webdavListing.ts).
        let bom_dav = format!("\u{FEFF}{}", multistatus(&[format!("/{ACCOUNT}/")]));
        assert_eq!(accounts_of(&dav("/"), bom_dav.as_bytes()).unwrap().accounts, vec![ACCOUNT.to_string()]);
        let bom_s3 = format!("\u{FEFF}{}", listing(&format!("<IsTruncated>false</IsTruncated>{}", prefix(&format!("{ACCOUNT}/")))));
        assert_eq!(accounts_of(&s3(), bom_s3.as_bytes()).unwrap().accounts, vec![ACCOUNT.to_string()]);
    }

    #[test]
    fn numeric_xml_entities_are_decoded_in_single_linear_pass() {
        let root = "/dav/Anna's Notes/";
        let body = multistatus(&[
            "/dav/Anna&#39;s Notes/".to_string(),
            format!("/dav/Anna&#39;s Notes/{ACCOUNT}/"),
            format!("/dav/Anna&#x27;s Notes/{OTHER}/"),
        ]);
        let got = accounts_of(&dav(root), body.as_bytes()).unwrap();
        assert_eq!(got.accounts, vec![OTHER.to_string(), ACCOUNT.to_string()]);

        let page = listing(&format!(
            "{}<IsTruncated>true</IsTruncated><NextContinuationToken>a&#39;b&#x27;c&amp;#39;d</NextContinuationToken>",
            prefix(&format!("{ACCOUNT}/")),
        ));
        let s3_got = accounts_of(&s3(), page.as_bytes()).unwrap();
        assert_eq!(s3_got.next.as_deref(), Some("a'b'c&#39;d"));

        // Unterminated ampersands stay linear and unchanged (no quadratic scan).
        let many_amps = "&".repeat(50_000);
        assert_eq!(unescape(&many_amps), many_amps);
    }
}
