// EnvForge Rust benchmark helper by A.R.J.
// Reads NAME=VALUE lines on stdin, classifies secret names with the same
// rules as core.js, prints "total secret checksum". Benchmark only;
// not shipped in the application packages.
use std::io::{self, Read};

const SECRET_SEGMENTS: &[&str] = &[
    "TOKEN", "SECRET", "PASSWORD", "PASSWD", "PASSPHRASE", "KEY", "AUTH",
    "CREDENTIAL", "CREDENTIALS", "SESSION", "COOKIE", "PRIVATE", "CERT",
    "CERTIFICATE", "SIGNING", "ENCRYPTION", "BEARER", "OTP", "PIN",
    "DSN", "WEBHOOK", "SALT", "SEED", "MNEMONIC",
];
const SECRET_SUBSTRINGS: &[&str] = &[
    "APIKEY", "ACCESSKEY", "SECRETKEY", "PRIVATEKEY", "AUTHTOKEN",
    "ACCESSTOKEN", "REFRESHTOKEN", "CLIENTSECRET", "PASSWORD",
    "PASSPHRASE", "CREDENTIAL",
];

fn is_secret_name(name: &str) -> bool {
    let fused: String = name.chars().filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>().to_uppercase();
    if SECRET_SUBSTRINGS.iter().any(|s| fused.contains(s)) { return true; }
    // Camel-case humps become segment boundaries, as in core.js.
    let mut spaced = String::new();
    let chars: Vec<char> = name.chars().collect();
    for i in 0..chars.len() {
        if i > 0 && (chars[i - 1].is_ascii_lowercase() || chars[i - 1].is_ascii_digit())
            && chars[i].is_ascii_uppercase() {
            spaced.push('_');
        }
        spaced.push(chars[i]);
    }
    spaced.to_uppercase().split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .any(|seg| SECRET_SEGMENTS.contains(&seg))
}

fn value_has_embedded_secret(value: &str) -> bool {
    // scheme://user:password@host, mirroring core.js.
    if let Some(pos) = value.find("://") {
        let scheme = &value[..pos];
        if scheme.is_empty() || !scheme.chars().next().unwrap().is_ascii_alphabetic() {
            return false;
        }
        if !scheme.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '.' || c == '-') {
            return false;
        }
        let rest = &value[pos + 3..];
        if let Some(at) = rest.find('@') {
            let userinfo = &rest[..at];
            if let Some(colon) = userinfo.find(':') {
                return colon > 0 && colon + 1 < userinfo.len()
                    && !userinfo.contains('/') && !userinfo.contains(char::is_whitespace);
            }
        }
    }
    false
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let (mut total, mut secret, mut checksum) = (0u64, 0u64, 0u64);
    for line in input.lines() {
        if line.is_empty() { continue; }
        let (name, value) = match line.find('=') {
            Some(i) => (&line[..i], &line[i + 1..]),
            None => (line, ""),
        };
        total += 1;
        let is_secret = is_secret_name(name) || value_has_embedded_secret(value);
        if is_secret { secret += 1; }
        checksum += name.len() as u64 + if is_secret { 0 } else { value.len() as u64 };
    }
    println!("{} {} {}", total, secret, checksum);
}
