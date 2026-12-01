//! AWS Signature Version 4 for a request to a person's own S3 storage, made on
//! the native side so the secret key never reaches the web view (own-storage.md,
//! PR 4, rules 3 and 16; D6). The same algorithm as `signS3` of the files
//! Worker, with what a bucket client needs: the query sorted and encoded, any
//! path encoded, and the host with a port other than 443.
//!
//! This signs what it is given. The command decides what may be signed
//! (rule 7); the tests call this below the command, with the published AWS
//! examples, one of which signs a header the command never sends.

use std::time::{SystemTime, UNIX_EPOCH};

use ring::hmac;
use sha2::{Digest, Sha256};
use url::Url;

use super::pin::encode_segment;

pub struct Signed {
    /// `x-amz-date`, `20130524T000000Z`.
    pub amz_date: String,
    /// `x-amz-content-sha256`, the payload's SHA-256 in hex: never unsigned.
    pub content_sha256: String,
    /// The `authorization` header.
    pub authorization: String,
}

pub struct Key<'a> {
    pub key_id: &'a str,
    pub secret: &'a str,
    pub region: &'a str,
}

pub fn sign(method: &str, url: &Url, headers: &[(String, String)], payload: &[u8], key: &Key<'_>, now: SystemTime) -> Signed {
    let content_sha256 = hex(&Sha256::digest(payload));
    let amz_date = amz_date(now);
    let date = amz_date.split('T').next().unwrap_or_default().to_string();
    let (canonical, signed_headers) = canonical_request(method, url, headers, &content_sha256, &amz_date);
    let scope = format!("{date}/{}/s3/aws4_request", key.region);
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
    let mut k = hmac_sha256(format!("AWS4{}", key.secret).as_bytes(), date.as_bytes());
    for part in [key.region, "s3", "aws4_request"] {
        k = hmac_sha256(&k, part.as_bytes());
    }
    let signature = hex(&hmac_sha256(&k, to_sign.as_bytes()));
    Signed {
        amz_date,
        content_sha256,
        authorization: format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}", key.key_id),
    }
}

/// The canonical request and its signed header names.
fn canonical_request(method: &str, url: &Url, headers: &[(String, String)], content_sha256: &str, amz_date: &str) -> (String, String) {
    let host = match url.port() {
        Some(p) => format!("{}:{p}", url.host_str().unwrap_or_default()),
        None => url.host_str().unwrap_or_default().to_string(),
    };
    let mut all: Vec<(String, String)> = vec![
        ("host".into(), host),
        ("x-amz-content-sha256".into(), content_sha256.into()),
        ("x-amz-date".into(), amz_date.into()),
    ];
    for (name, value) in headers {
        all.push((name.to_ascii_lowercase(), value.split_whitespace().collect::<Vec<_>>().join(" ")));
    }
    all.sort();
    let canonical_headers: String = all.iter().map(|(n, v)| format!("{n}:{v}\n")).collect();
    let signed: Vec<&str> = all.iter().map(|(n, _)| n.as_str()).collect();
    let signed = signed.join(";");
    let request = format!(
        "{method}\n{}\n{}\n{canonical_headers}\n{signed}\n{content_sha256}",
        canonical_uri(url.path()),
        canonical_query(url.query().unwrap_or_default())
    );
    (request, signed)
}

/// Every byte of the path but the unreserved ones and `/` encoded; an escape
/// already there is kept, in upper case.
fn canonical_uri(path: &str) -> String {
    let b = path.as_bytes();
    let mut out = String::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        let escape = (c == b'%').then(|| (b.get(i + 1), b.get(i + 2)));
        match escape {
            Some((Some(h), Some(l))) if h.is_ascii_hexdigit() && l.is_ascii_hexdigit() => {
                out.push('%');
                out.push(h.to_ascii_uppercase() as char);
                out.push(l.to_ascii_uppercase() as char);
                i += 3;
                continue;
            }
            _ => {}
        }
        if c == b'/' {
            out.push('/');
        } else {
            out.push_str(&encode_segment(&[c]));
        }
        i += 1;
    }
    if out.is_empty() {
        out.push('/');
    }
    out
}

/// The query decoded, each name and value encoded again, sorted.
fn canonical_query(query: &str) -> String {
    if query.is_empty() {
        return String::new();
    }
    let mut pairs: Vec<(String, String)> = query
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let mut kv = p.splitn(2, '=');
            let k = decode(kv.next().unwrap_or_default());
            let v = decode(kv.next().unwrap_or_default());
            (encode_segment(&k), encode_segment(&v))
        })
        .collect();
    pairs.sort();
    pairs.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&")
}

fn decode(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex_pair = (b[i] == b'%').then(|| (b.get(i + 1).and_then(|c| (*c as char).to_digit(16)), b.get(i + 2).and_then(|c| (*c as char).to_digit(16))));
        if let Some((Some(h), Some(l))) = hex_pair {
            out.push((h * 16 + l) as u8);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    out
}

fn hmac_sha256(key: &[u8], msg: &[u8]) -> Vec<u8> {
    hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), msg).as_ref().to_vec()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// `YYYYMMDDTHHMMSSZ` in UTC, from the system clock, with no date library.
fn amz_date(now: SystemTime) -> String {
    let secs = now.duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}{m:02}{d:02}T{:02}{:02}{:02}Z", rem / 3600, (rem / 60) % 60, rem % 60)
}

/// The calendar date of a day count since 1970-01-01 (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    // The published AWS example key and time (Signature Version 4, header-based auth).
    const KEY: Key<'static> = Key { key_id: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" };
    const MAY_24_2013: u64 = 1_369_353_600;

    fn at(secs: u64) -> SystemTime {
        UNIX_EPOCH + Duration::from_secs(secs)
    }

    fn signature(auth: &str) -> &str {
        auth.rsplit("Signature=").next().unwrap_or_default()
    }

    #[test]
    fn the_aws_get_object_example_with_a_range_header() {
        let url = Url::parse("https://examplebucket.s3.amazonaws.com/test.txt").unwrap();
        let s = sign("GET", &url, &[("Range".into(), "bytes=0-9".into())], b"", &KEY, at(MAY_24_2013));
        assert_eq!(s.amz_date, "20130524T000000Z");
        assert_eq!(s.content_sha256, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(
            s.authorization,
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
        );
    }

    #[test]
    fn the_aws_list_example_sorts_and_encodes_the_query() {
        // The value botocore's S3 signer gives for the same request, key and time (checked 2026-11-23).
        let url = Url::parse("https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J").unwrap();
        let s = sign("GET", &url, &[], b"", &KEY, at(MAY_24_2013));
        assert_eq!(signature(&s.authorization), "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
    }

    #[test]
    fn the_aws_lifecycle_example_signs_a_name_with_no_value() {
        let url = Url::parse("https://examplebucket.s3.amazonaws.com/?lifecycle").unwrap();
        let s = sign("GET", &url, &[], b"", &KEY, at(MAY_24_2013));
        assert_eq!(signature(&s.authorization), "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543");
    }

    #[test]
    fn the_aws_put_example_encodes_the_path() {
        let url = Url::parse("https://examplebucket.s3.amazonaws.com/test$file.text").unwrap();
        let headers = [("Date".to_string(), "Fri, 24 May 2013 00:00:00 GMT".to_string()), ("x-amz-storage-class".to_string(), "REDUCED_REDUNDANCY".to_string())];
        let s = sign("PUT", &url, &headers, b"Welcome to Amazon S3.", &KEY, at(MAY_24_2013));
        assert_eq!(s.content_sha256, "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072");
        assert!(s.authorization.contains("SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class,"));
        assert_eq!(signature(&s.authorization), "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
    }

    #[test]
    fn a_list_query_with_slashes_is_sorted_and_encoded() {
        let q = "list-type=2&prefix=d17e43%2F&delimiter=%2F&start-after=d17e43%2F3fa9c21e-7b4d&max-keys=1000";
        assert_eq!(canonical_query(q), "delimiter=%2F&list-type=2&max-keys=1000&prefix=d17e43%2F&start-after=d17e43%2F3fa9c21e-7b4d");
        assert_eq!(canonical_query("continuation-token=a%2Bb%3D&list-type=2"), "continuation-token=a%2Bb%3D&list-type=2");
        assert_eq!(canonical_query("a=%7e"), "a=~");
    }

    #[test]
    fn the_host_keeps_a_port_other_than_443() {
        let with_port = Url::parse("https://nas.example.net:9000/privacynotes/x").unwrap();
        let (request, _) = canonical_request("GET", &with_port, &[], "h", "20260101T000000Z");
        assert!(request.contains("\nhost:nas.example.net:9000\n"), "{request}");
        let default_port = Url::parse("https://nas.example.net:443/privacynotes/x").unwrap();
        let (request, _) = canonical_request("GET", &default_port, &[], "h", "20260101T000000Z");
        assert!(request.contains("\nhost:nas.example.net\n"), "{request}");
    }

    #[test]
    fn the_date_comes_from_the_utc_calendar() {
        assert_eq!(amz_date(at(0)), "19700101T000000Z");
        assert_eq!(amz_date(at(1_709_210_096)), "20240229T123456Z");
        assert_eq!(amz_date(at(951_782_400)), "20000229T000000Z");
        assert_eq!(amz_date(at(4_102_444_799)), "20991231T235959Z");
    }
}
