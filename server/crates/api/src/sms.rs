//! The SMS gateway of this installation (issue #93, ADR-0056): checking the request an
//! administrator describes, loading the saved row, filling the placeholders and sending once.
//!
//! Nothing here logs or returns a secret, a phone number, a message or the gateway's answer. A
//! failed send is reduced to one fixed [`SmsFailure`] code.

use std::collections::BTreeMap;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::Duration;

use http::header::{HeaderName, HeaderValue, CONNECTION, CONTENT_TYPE, HOST};
use http::{Request, StatusCode, Uri};
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Bytes;
use hyper_util::rt::TokioIo;
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio::time::{timeout_at, Instant};
use tokio_rustls::rustls::pki_types::pem::PemObject;
use tokio_rustls::rustls::pki_types::{CertificateDer, ServerName};
use tokio_rustls::rustls::{self, ClientConfig, RootCertStore};
use tokio_rustls::TlsConnector;
use zeroize::Zeroizing;

use crate::dto::SmsNameValue;
use crate::error::ApiError;
use crate::sealed::{open_bytes, seal_bytes};
use crate::state::AppState;

/// Prefix of the associated data of a sealed secret; its name follows, so one secret's value does
/// not open as another. Keeps the `adehone:v1:` prefix of stored-data labels (ADR-0046).
const SECRET_AAD: &str = "adehone:v1:sms-settings:secret:";

/// The limit for connecting and the whole exchange together.
const EXCHANGE_TIMEOUT: Duration = Duration::from_secs(10);
/// How much of the gateway's answer is read to apply the success rule.
const MAX_ANSWER_BYTES: usize = 64 * 1024;

const MAX_URL_BYTES: usize = 2048;
const MAX_HEADERS: usize = 20;
const MAX_FORM_FIELDS: usize = 30;
const MAX_SECRETS: usize = 10;
const MAX_NAME_CHARS: usize = 100;
const MAX_VALUE_CHARS: usize = 1024;
const MAX_JSON_BODY_BYTES: usize = 8 * 1024;
const MAX_SECRET_CHARS: usize = 4096;
const MAX_SECRET_NAME_CHARS: usize = 40;
const MAX_POINTER_CHARS: usize = 200;
const MAX_SUCCESS_VALUES: usize = 10;
const MAX_SUCCESS_VALUE_CHARS: usize = 100;

/// The most text messages in 24 hours unless the settings say otherwise, and the range that can be
/// set (ADR-0056 decision 10).
pub(crate) const DEFAULT_DAILY_LIMIT: i64 = 200;
const MAX_DAILY_LIMIT: i64 = 10_000;
/// The home country code used to read a number while no gateway is saved.
const DEFAULT_COUNTRY_CODE: &str = "82";

/// The text of a test message: one SMS (under 90 bytes in Korean).
pub(crate) const TEST_TEXT: &str = "[Synapse Lab] 문자 연결 시험입니다.";

fn field_error(field: &'static str, message: &'static str) -> ApiError {
    ApiError::bad_request("validation_error", message)
        .with_details(serde_json::json!({ "field": field }))
}

fn has_control(s: &str) -> bool {
    s.chars().any(|c| c.is_control())
}

/// Why a send failed. The codes are fixed, never the gateway's own text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SmsFailure {
    /// The gateway could not be reached; nothing was sent.
    ConnectFailed,
    /// No answer in time after the request was under way.
    Timeout,
    /// The encrypted connection could not be made.
    TlsFailed,
    /// `401` or `403`.
    AuthFailed,
    /// Another `4xx`, or the success rule did not hold.
    Rejected,
    /// `429`: the gateway took nothing now. Reported as `rejected`, like any `4xx`.
    Throttled,
    /// `503`: the gateway took nothing now. Reported as `send_failed`.
    Unavailable,
    /// Any other answer.
    Other,
}

impl SmsFailure {
    pub(crate) fn code(self) -> &'static str {
        match self {
            Self::ConnectFailed => "connect_failed",
            Self::Timeout => "timeout",
            Self::TlsFailed => "tls_failed",
            Self::AuthFailed => "auth_failed",
            Self::Rejected | Self::Throttled => "rejected",
            Self::Other | Self::Unavailable => "send_failed",
        }
    }

    /// Whether the message certainly did not go out, which is the only case it may be sent again
    /// (ADR-0056 decision 9): a repeated text is billed and arrives twice.
    pub(crate) fn certainly_unsent(self) -> bool {
        matches!(
            self,
            Self::ConnectFailed | Self::TlsFailed | Self::Throttled | Self::Unavailable
        )
    }
}

/// How the gateway wants a phone number written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NumberFormat {
    /// `01012345678`.
    National,
    /// `+821012345678`.
    International,
    /// `821012345678`.
    InternationalNoPlus,
}

impl NumberFormat {
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        match raw {
            "NATIONAL" => Some(Self::National),
            "INTERNATIONAL" => Some(Self::International),
            "INTERNATIONAL_NO_PLUS" => Some(Self::InternationalNoPlus),
            _ => None,
        }
    }

    pub(crate) fn as_db_str(self) -> &'static str {
        match self {
            Self::National => "NATIONAL",
            Self::International => "INTERNATIONAL",
            Self::InternationalNoPlus => "INTERNATIONAL_NO_PLUS",
        }
    }
}

/// A stored phone number (as typed: digits with spaces, hyphens, parentheses and maybe `+`) in the
/// gateway's format. `None` when it cannot be written that way: a number starting with neither `0`
/// nor `+`, `00…`, or a foreign number asked for in the national form.
pub(crate) fn convert_number(
    stored: &str,
    country_code: &str,
    format: NumberFormat,
) -> Option<String> {
    let trimmed = stored.trim();
    let plus = trimmed.starts_with('+');
    // `+82 (0)10` writes the home prefix for readers only.
    let text = if plus {
        trimmed.replace("(0)", "")
    } else {
        trimmed.to_owned()
    };
    let digits: String = text.chars().filter(char::is_ascii_digit).collect();
    let international = if plus {
        match digits.strip_prefix(country_code) {
            Some(rest) => format!("{country_code}{}", rest.strip_prefix('0').unwrap_or(rest)),
            None => digits,
        }
    } else {
        let rest = digits.strip_prefix('0').filter(|r| !r.starts_with('0'))?;
        format!("{country_code}{rest}")
    };
    match format {
        NumberFormat::National => international
            .strip_prefix(country_code)
            .map(|rest| format!("0{rest}")),
        NumberFormat::International => Some(format!("+{international}")),
        NumberFormat::InternationalNoPlus => Some(international),
    }
}

/// The address of the gateway, taken apart once so connecting and the request agree.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Target {
    https: bool,
    /// Lower-cased, without the brackets of an IPv6 literal.
    host: String,
    port: u16,
    authority: String,
    path: String,
}

impl Target {
    pub(crate) fn is_https(&self) -> bool {
        self.https
    }

    /// Whether `other` reaches the same server: what a saved secret is bound to.
    pub(crate) fn same_origin(&self, other: &Target) -> bool {
        (self.https, &self.host, self.port) == (other.https, &other.host, other.port)
    }
}

/// An `http` or `https` address with no user info, fragment or placeholder.
pub(crate) fn parse_url(raw: &str) -> Result<Target, ApiError> {
    let bad = || {
        field_error(
            "url",
            "url must be an http or https address without user info or placeholders",
        )
    };
    let value = raw.trim();
    if value.len() > MAX_URL_BYTES || has_control(value) || value.contains(['#', '{', '}']) {
        return Err(bad());
    }
    let uri: Uri = value.parse().map_err(|_| bad())?;
    let https = match uri.scheme_str() {
        Some("https") => true,
        Some("http") => false,
        _ => return Err(bad()),
    };
    let authority = uri.authority().ok_or_else(bad)?;
    if authority.as_str().contains('@') {
        return Err(bad());
    }
    let host = authority
        .host()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    let port = match authority.port() {
        Some(p) => p.as_u16(),
        // A colon followed by nothing usable is a typo, not the default port.
        None if authority.as_str().len() != authority.host().len() => return Err(bad()),
        None => {
            if https {
                443
            } else {
                80
            }
        }
    };
    if host.is_empty() || port == 0 {
        return Err(bad());
    }
    Ok(Target {
        https,
        host,
        port,
        authority: authority.as_str().to_owned(),
        path: uri
            .path_and_query()
            .map(|p| p.as_str().to_owned())
            .unwrap_or_else(|| "/".to_owned()),
    })
}

/// The body template.
#[derive(Debug, Clone)]
pub(crate) enum Body {
    /// A JSON object whose strings may hold placeholders.
    Json(Value),
    /// `application/x-www-form-urlencoded` pairs.
    Form(Vec<SmsNameValue>),
}

/// The gateway's answer has to hold one of `values` at `pointer`.
#[derive(Debug, Clone)]
pub(crate) struct SuccessRule {
    pub pointer: String,
    pub values: Vec<String>,
}

impl SuccessRule {
    fn holds(&self, answer: &[u8]) -> bool {
        let Ok(json) = serde_json::from_slice::<Value>(answer) else {
            return false;
        };
        match json.pointer(&self.pointer) {
            Some(Value::String(s)) => self.values.iter().any(|v| v == s),
            Some(v @ (Value::Number(_) | Value::Bool(_))) => {
                let text = v.to_string();
                self.values.iter().any(|v| *v == text)
            }
            _ => false,
        }
    }
}

/// A validated gateway, ready to be saved or used.
pub(crate) struct SmsConfig {
    pub target: Target,
    pub headers: Vec<SmsNameValue>,
    pub body: Body,
    pub secrets: BTreeMap<String, Zeroizing<String>>,
    pub success: Option<SuccessRule>,
    pub country_code: String,
    pub number_format: NumberFormat,
    pub ca_pem: Option<String>,
}

enum Part<'a> {
    Text(&'a str),
    Slot(&'a str),
}

fn is_slot_name(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_alphabetic())
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// Splits a template at its placeholders. A brace that does not open a name is plain text.
fn parts(template: &str) -> Vec<Part<'_>> {
    let mut out = Vec::new();
    let (mut text_from, mut search_from) = (0, 0);
    while let Some(open) = template[search_from..].find('{').map(|i| i + search_from) {
        let after = &template[open + 1..];
        match after.find('}') {
            Some(len) if is_slot_name(&after[..len]) => {
                out.push(Part::Text(&template[text_from..open]));
                out.push(Part::Slot(&after[..len]));
                text_from = open + len + 2;
                search_from = text_from;
            }
            _ => search_from = open + 1,
        }
    }
    out.push(Part::Text(&template[text_from..]));
    out
}

fn slots(template: &str) -> impl Iterator<Item = &str> {
    parts(template).into_iter().filter_map(|p| match p {
        Part::Slot(name) => Some(name),
        Part::Text(_) => None,
    })
}

/// The values of one message.
struct Fill<'a> {
    to: &'a str,
    text: &'a str,
    message_id: &'a str,
    secrets: &'a BTreeMap<String, Zeroizing<String>>,
}

impl Fill<'_> {
    fn value(&self, name: &str) -> Option<&str> {
        match name {
            "to" => Some(self.to),
            "text" => Some(self.text),
            "messageId" => Some(self.message_id),
            _ => name
                .strip_prefix("secret.")
                .and_then(|n| self.secrets.get(n))
                .map(|v| v.as_str()),
        }
    }

    /// One pass: a filled value is never read for placeholders again.
    fn apply(&self, template: &str) -> Result<String, SmsFailure> {
        let mut out = String::with_capacity(template.len());
        for part in parts(template) {
            match part {
                Part::Text(t) => out.push_str(t),
                Part::Slot(name) => out.push_str(self.value(name).ok_or(SmsFailure::Other)?),
            }
        }
        Ok(out)
    }

    fn apply_json(&self, value: &Value) -> Result<Value, SmsFailure> {
        Ok(match value {
            Value::String(s) => Value::String(self.apply(s)?),
            Value::Array(items) => Value::Array(
                items
                    .iter()
                    .map(|v| self.apply_json(v))
                    .collect::<Result<_, _>>()?,
            ),
            Value::Object(map) => Value::Object(
                map.iter()
                    .map(|(k, v)| Ok((k.clone(), self.apply_json(v)?)))
                    .collect::<Result<_, SmsFailure>>()?,
            ),
            other => other.clone(),
        })
    }
}

/// Headers the server writes itself or that would change how the request travels.
const RESERVED_HEADERS: [&str; 8] = [
    "host",
    "content-length",
    "transfer-encoding",
    "connection",
    "upgrade",
    "te",
    "trailer",
    "expect",
];

pub(crate) fn validate_headers(raw: &[SmsNameValue]) -> Result<Vec<SmsNameValue>, ApiError> {
    let bad = || {
        field_error(
            "headers",
            "up to 20 headers with distinct names; each value on one line of up to 1024 characters",
        )
    };
    if raw.len() > MAX_HEADERS {
        return Err(bad());
    }
    let mut seen = Vec::new();
    let mut out = Vec::with_capacity(raw.len());
    for header in raw {
        let name = header.name.trim();
        let value = header.value.trim();
        let parsed = HeaderName::from_bytes(name.as_bytes()).map_err(|_| bad())?;
        let lower = parsed.as_str().to_owned();
        if name.len() > MAX_NAME_CHARS
            || value.chars().count() > MAX_VALUE_CHARS
            || has_control(value)
            || RESERVED_HEADERS.contains(&lower.as_str())
            || lower.starts_with("proxy-")
            || seen.contains(&lower)
        {
            return Err(bad());
        }
        seen.push(lower);
        out.push(SmsNameValue {
            name: name.to_owned(),
            value: value.to_owned(),
        });
    }
    Ok(out)
}

/// Every string of a JSON template, keys included.
fn json_strings<'a>(value: &'a Value, keys: &mut Vec<&'a str>, values: &mut Vec<&'a str>) {
    match value {
        Value::String(s) => values.push(s),
        Value::Array(items) => items.iter().for_each(|v| json_strings(v, keys, values)),
        Value::Object(map) => map.iter().for_each(|(k, v)| {
            keys.push(k);
            json_strings(v, keys, values);
        }),
        _ => {}
    }
}

pub(crate) fn validate_json_body(raw: &str) -> Result<Body, ApiError> {
    let bad = || field_error("jsonBody", "the body must be a JSON object of up to 8 KiB");
    if raw.len() > MAX_JSON_BODY_BYTES {
        return Err(bad());
    }
    let value: Value = serde_json::from_str(raw).map_err(|_| bad())?;
    if !value.is_object() {
        return Err(bad());
    }
    Ok(Body::Json(value))
}

pub(crate) fn validate_form_fields(raw: &[SmsNameValue]) -> Result<Body, ApiError> {
    let bad = || field_error("formFields", "1 to 30 fields, each with a name");
    if raw.is_empty() || raw.len() > MAX_FORM_FIELDS {
        return Err(bad());
    }
    let mut out = Vec::with_capacity(raw.len());
    for field in raw {
        let name = field.name.trim();
        if name.is_empty()
            || name.chars().count() > MAX_NAME_CHARS
            || has_control(name)
            || field.value.chars().count() > MAX_VALUE_CHARS
            || has_control(&field.value)
        {
            return Err(bad());
        }
        out.push(SmsNameValue {
            name: name.to_owned(),
            value: field.value.clone(),
        });
    }
    Ok(Body::Form(out))
}

/// Every placeholder is a known one, names a saved secret if it is a secret, and the body carries
/// both the number and the text. Names (header, form field, JSON key) take none.
pub(crate) fn check_placeholders(
    headers: &[SmsNameValue],
    body: &Body,
    secret_names: &[&str],
) -> Result<(), ApiError> {
    let known = |name: &str| {
        matches!(name, "to" | "text" | "messageId")
            || name
                .strip_prefix("secret.")
                .is_some_and(|n| secret_names.contains(&n))
    };
    let unknown = |field: &'static str| {
        field_error(
            field,
            "use only {to}, {text}, {messageId} and {secret.NAME} of a secret entered here, in values",
        )
    };
    for header in headers {
        if !slots(&header.value).all(known) {
            return Err(unknown("headers"));
        }
    }
    let (field, keys, values): (&'static str, Vec<&str>, Vec<&str>) = match body {
        Body::Json(value) => {
            let (mut keys, mut values) = (Vec::new(), Vec::new());
            json_strings(value, &mut keys, &mut values);
            ("jsonBody", keys, values)
        }
        Body::Form(fields) => (
            "formFields",
            fields.iter().map(|f| f.name.as_str()).collect(),
            fields.iter().map(|f| f.value.as_str()).collect(),
        ),
    };
    if keys.iter().any(|k| slots(k).next().is_some()) || !values.iter().all(|v| slots(v).all(known))
    {
        return Err(unknown(field));
    }
    let carries = |wanted: &str| values.iter().any(|v| slots(v).any(|s| s == wanted));
    if !carries("to") || !carries("text") {
        return Err(field_error(field, "the body must contain {to} and {text}"));
    }
    Ok(())
}

pub(crate) fn validate_secret_name(raw: &str) -> Result<String, ApiError> {
    let name = raw.trim();
    let ok = !name.is_empty()
        && name.len() <= MAX_SECRET_NAME_CHARS
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'));
    if !ok {
        return Err(field_error(
            "secrets",
            "a secret name is up to 40 letters, digits, - or _",
        ));
    }
    Ok(name.to_owned())
}

pub(crate) fn validate_secret_value(raw: &str) -> Result<Zeroizing<String>, ApiError> {
    if raw.is_empty() || raw.chars().count() > MAX_SECRET_CHARS || has_control(raw) {
        return Err(field_error(
            "secrets",
            "a secret is 1 to 4096 characters without control characters",
        ));
    }
    Ok(Zeroizing::new(raw.to_owned()))
}

pub(crate) fn check_secret_count(count: usize) -> Result<(), ApiError> {
    if count > MAX_SECRETS {
        return Err(field_error("secrets", "up to 10 secrets"));
    }
    Ok(())
}

pub(crate) fn validate_success_rule(
    pointer: Option<&str>,
    values: &[String],
) -> Result<Option<SuccessRule>, ApiError> {
    let pointer = pointer.map(str::trim).filter(|p| !p.is_empty());
    let values: Vec<String> = values
        .iter()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
        .collect();
    match pointer {
        None if values.is_empty() => Ok(None),
        Some(pointer)
            if pointer.starts_with('/')
                && pointer.chars().count() <= MAX_POINTER_CHARS
                && !has_control(pointer)
                && !values.is_empty()
                && values.len() <= MAX_SUCCESS_VALUES
                && values
                    .iter()
                    .all(|v| v.chars().count() <= MAX_SUCCESS_VALUE_CHARS && !has_control(v)) =>
        {
            Ok(Some(SuccessRule {
                pointer: pointer.to_owned(),
                values,
            }))
        }
        _ => Err(field_error(
            "successPointer",
            "give both a pointer starting with / and 1 to 10 accepted values, or neither",
        )),
    }
}

pub(crate) fn validate_daily_limit(value: i64) -> Result<i64, ApiError> {
    if !(1..=MAX_DAILY_LIMIT).contains(&value) {
        return Err(field_error("dailyLimit", "the daily limit is 1 to 10000"));
    }
    Ok(value)
}

pub(crate) fn validate_country_code(raw: &str) -> Result<String, ApiError> {
    let code = raw.trim().trim_start_matches('+');
    if code.is_empty()
        || code.len() > 3
        || code.starts_with('0')
        || !code.chars().all(|c| c.is_ascii_digit())
    {
        return Err(field_error(
            "countryCode",
            "country code is 1 to 3 digits, for example 82",
        ));
    }
    Ok(code.to_owned())
}

/// The saved row as stored.
pub(crate) struct StoredSms {
    pub version: i64,
    pub url: Option<String>,
    pub headers: Vec<SmsNameValue>,
    pub body_format: Option<String>,
    pub body: Option<String>,
    /// Secret name to sealed value.
    pub secrets_sealed: BTreeMap<String, String>,
    pub success_pointer: Option<String>,
    pub success_values: Vec<String>,
    pub country_code: Option<String>,
    pub number_format: Option<String>,
    pub ca_pem: Option<String>,
    pub tested_at: Option<String>,
    pub updated_at: Option<String>,
    /// The most text messages in 24 hours.
    pub daily_limit: i64,
}

impl StoredSms {
    pub(crate) fn is_configured(&self) -> bool {
        self.url.is_some()
    }

    /// Saved and passed a test send as it is now.
    pub(crate) fn is_available(&self) -> bool {
        self.is_configured() && self.tested_at.is_some()
    }

    /// The form a number is known by across spellings: for the proof of a number and the count of
    /// sends to it. `None` for a number that cannot be read as one.
    pub(crate) fn international(&self, number: &str) -> Option<String> {
        let country_code = self.country_code.as_deref().unwrap_or(DEFAULT_COUNTRY_CODE);
        convert_number(number, country_code, NumberFormat::International)
    }

    /// `number` as the saved gateway wants it, or `None` if it cannot be written that way.
    pub(crate) fn gateway_number(&self, number: &str) -> Option<String> {
        convert_number(
            number,
            self.country_code.as_deref()?,
            NumberFormat::parse(self.number_format.as_deref()?)?,
        )
    }

    pub(crate) fn form_fields(&self) -> Result<Vec<SmsNameValue>, ApiError> {
        match (self.body_format.as_deref(), self.body.as_deref()) {
            (Some("FORM"), Some(body)) => from_json(body),
            _ => Ok(Vec::new()),
        }
    }
}

fn from_json<T: serde::de::DeserializeOwned>(raw: &str) -> Result<T, ApiError> {
    serde_json::from_str(raw).map_err(ApiError::internal_from("parse stored sms settings"))
}

type SmsRow = (
    i64,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    i64,
);

pub(crate) async fn load<'e, E>(executor: E) -> Result<StoredSms, ApiError>
where
    E: sqlx::Executor<'e, Database = sqlx::Sqlite>,
{
    let row: SmsRow = sqlx::query_as(
        r#"SELECT version, url, headers, body_format, body, secrets_sealed, success_pointer,
                  success_values, country_code, number_format, ca_pem, tested_at, updated_at,
                  daily_limit
           FROM sms_settings WHERE id = 1"#,
    )
    .fetch_one(executor)
    .await
    .map_err(ApiError::internal_from("load sms settings"))?;
    Ok(StoredSms {
        version: row.0,
        url: row.1,
        headers: row
            .2
            .as_deref()
            .map(from_json)
            .transpose()?
            .unwrap_or_default(),
        body_format: row.3,
        body: row.4,
        secrets_sealed: row
            .5
            .as_deref()
            .map(from_json)
            .transpose()?
            .unwrap_or_default(),
        success_pointer: row.6,
        success_values: row
            .7
            .as_deref()
            .map(from_json)
            .transpose()?
            .unwrap_or_default(),
        country_code: row.8,
        number_format: row.9,
        ca_pem: row.10,
        tested_at: row.11,
        updated_at: row.12,
        daily_limit: row.13,
    })
}

fn secret_aad(name: &str) -> Vec<u8> {
    format!("{SECRET_AAD}{name}").into_bytes()
}

pub(crate) fn seal_secret(state: &AppState, name: &str, value: &str) -> Result<String, ApiError> {
    seal_bytes(state, &secret_aad(name), value.as_bytes())
}

/// Turns a saved row into a usable gateway, opening the sealed secrets.
pub(crate) fn config_from_stored(
    state: &AppState,
    stored: &StoredSms,
) -> Result<SmsConfig, ApiError> {
    let (Some(url), Some(format), Some(body), Some(country_code), Some(number_format)) = (
        stored.url.as_deref(),
        stored.body_format.as_deref(),
        stored.body.as_deref(),
        stored.country_code.clone(),
        stored
            .number_format
            .as_deref()
            .and_then(NumberFormat::parse),
    ) else {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "sms_not_configured",
            "The SMS gateway is not set up",
        ));
    };
    let body = match format {
        "FORM" => Body::Form(from_json(body)?),
        _ => Body::Json(from_json(body)?),
    };
    let mut secrets = BTreeMap::new();
    for (name, sealed) in &stored.secrets_sealed {
        let bytes = open_bytes(state, &secret_aad(name), sealed)?;
        let value = String::from_utf8(bytes.to_vec())
            .map_err(ApiError::internal_from("decode sms secret"))?;
        secrets.insert(name.clone(), Zeroizing::new(value));
    }
    let success = stored.success_pointer.clone().map(|pointer| SuccessRule {
        pointer,
        values: stored.success_values.clone(),
    });
    Ok(SmsConfig {
        target: parse_url(url).map_err(ApiError::internal_from("stored sms url"))?,
        headers: stored.headers.clone(),
        body,
        secrets,
        success,
        country_code,
        number_format,
        ca_pem: stored.ca_pem.clone(),
    })
}

/// Addresses no gateway lives at: link-local ones (the cloud metadata services among them), the
/// IPv6 metadata address of one cloud, unspecified, multicast and broadcast. Private and loopback
/// addresses are allowed, because that is where an in-house gateway is.
fn is_refused(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => {
            v4.is_link_local() || v4.is_multicast() || v4.is_broadcast() || v4.octets()[0] == 0
        }
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_refused(IpAddr::V4(v4)),
            None => {
                v6.is_unspecified()
                    || v6.is_multicast()
                    || v6.segments()[0] & 0xffc0 == 0xfe80
                    || v6.segments() == [0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254]
            }
        },
    }
}

/// Resolves the name and connects, checking the address actually used.
async fn connect(target: &Target) -> Result<TcpStream, SmsFailure> {
    let addresses = tokio::net::lookup_host((target.host.as_str(), target.port))
        .await
        .map_err(|_| SmsFailure::ConnectFailed)?;
    for address in addresses.filter(|a| !is_refused(a.ip())) {
        if let Ok(stream) = TcpStream::connect(address).await {
            return Ok(stream);
        }
    }
    Err(SmsFailure::ConnectFailed)
}

/// The public roots, plus the company's own authority when one is saved.
fn tls_connector(ca_pem: Option<&str>) -> Result<TlsConnector, SmsFailure> {
    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    for certificate in ca_pem
        .into_iter()
        .flat_map(|pem| CertificateDer::pem_slice_iter(pem.as_bytes()))
    {
        roots
            .add(certificate.map_err(|_| SmsFailure::TlsFailed)?)
            .map_err(|_| SmsFailure::TlsFailed)?;
    }
    // `ring`, as for mail: the other provider does not build on the project's toolchain. This
    // release of rustls marks it deprecated for lacking post-quantum key exchange.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let config = ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|_| SmsFailure::TlsFailed)?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(TlsConnector::from(Arc::new(config)))
}

/// Whether the certificates of a pasted private CA can be trusted anchors.
pub(crate) fn check_ca_usable(pem: &str) -> Result<(), ApiError> {
    tls_connector(Some(pem))
        .map(|_| ())
        .map_err(|_| field_error("caPem", "CA certificate could not be read"))
}

fn form_encode(out: &mut String, raw: &str) {
    for byte in raw.bytes() {
        match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => {
                out.push(byte as char)
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
}

fn build_request(config: &SmsConfig, fill: &Fill<'_>) -> Result<Request<Full<Bytes>>, SmsFailure> {
    let (content_type, body) = match &config.body {
        Body::Json(template) => (
            "application/json; charset=utf-8",
            serde_json::to_vec(&fill.apply_json(template)?).map_err(|_| SmsFailure::Other)?,
        ),
        Body::Form(fields) => {
            let mut out = String::new();
            for field in fields {
                if !out.is_empty() {
                    out.push('&');
                }
                form_encode(&mut out, &field.name);
                out.push('=');
                form_encode(&mut out, &fill.apply(&field.value)?);
            }
            (
                "application/x-www-form-urlencoded; charset=utf-8",
                out.into_bytes(),
            )
        }
    };
    let mut request = Request::post(config.target.path.as_str())
        .body(Full::new(Bytes::from(body)))
        .map_err(|_| SmsFailure::Other)?;
    let headers = request.headers_mut();
    headers.insert(
        HOST,
        HeaderValue::from_str(&config.target.authority).map_err(|_| SmsFailure::Other)?,
    );
    headers.insert(CONTENT_TYPE, HeaderValue::from_static(content_type));
    headers.insert(CONNECTION, HeaderValue::from_static("close"));
    for header in &config.headers {
        let name = HeaderName::from_bytes(header.name.as_bytes()).map_err(|_| SmsFailure::Other)?;
        let value = Zeroizing::new(fill.apply(&header.value)?);
        let mut value = HeaderValue::from_bytes(value.as_bytes()).map_err(|_| SmsFailure::Other)?;
        value.set_sensitive(true);
        // A `Content-Type` typed by the administrator replaces the one above.
        headers.insert(name, value);
    }
    Ok(request)
}

async fn exchange<S>(
    stream: S,
    request: Request<Full<Bytes>>,
    rule: Option<&SuccessRule>,
    deadline: Instant,
) -> Result<(), SmsFailure>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (mut sender, connection) = timeout_at(
        deadline,
        hyper::client::conn::http1::handshake(TokioIo::new(stream)),
    )
    .await
    .map_err(|_| SmsFailure::ConnectFailed)?
    .map_err(|_| SmsFailure::ConnectFailed)?;
    let driver = tokio::spawn(async move {
        let _ = connection.await;
    });
    let outcome = timeout_at(deadline, async {
        let response = sender
            .send_request(request)
            .await
            .map_err(|_| SmsFailure::Other)?;
        let status = response.status();
        if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
            return Err(SmsFailure::AuthFailed);
        }
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(SmsFailure::Throttled);
        }
        if status == StatusCode::SERVICE_UNAVAILABLE {
            return Err(SmsFailure::Unavailable);
        }
        if status.is_client_error() {
            return Err(SmsFailure::Rejected);
        }
        // A redirect is not followed: it is not a delivery.
        if !status.is_success() {
            return Err(SmsFailure::Other);
        }
        let Some(rule) = rule else {
            return Ok(());
        };
        let answer = Limited::new(response.into_body(), MAX_ANSWER_BYTES)
            .collect()
            .await
            .map_err(|_| SmsFailure::Rejected)?
            .to_bytes();
        if rule.holds(&answer) {
            Ok(())
        } else {
            Err(SmsFailure::Rejected)
        }
    })
    .await
    .unwrap_or(Err(SmsFailure::Timeout));
    driver.abort();
    outcome
}

/// Sends one message through `config`; `to` is already in the gateway's number format. Neither the
/// number, the text nor the answer is stored or logged here. Redirects and proxy settings of the
/// environment are not used.
pub(crate) async fn send(
    config: &SmsConfig,
    to: &str,
    text: &str,
    message_id: &str,
) -> Result<(), SmsFailure> {
    let deadline = Instant::now() + EXCHANGE_TIMEOUT;
    let request = build_request(
        config,
        &Fill {
            to,
            text,
            message_id,
            secrets: &config.secrets,
        },
    )?;
    let stream = timeout_at(deadline, connect(&config.target))
        .await
        .map_err(|_| SmsFailure::ConnectFailed)??;
    let rule = config.success.as_ref();
    if !config.target.https {
        return exchange(stream, request, rule, deadline).await;
    }
    let connector = tls_connector(config.ca_pem.as_deref())?;
    let name =
        ServerName::try_from(config.target.host.clone()).map_err(|_| SmsFailure::TlsFailed)?;
    let stream = timeout_at(deadline, connector.connect(name, stream))
        .await
        .map_err(|_| SmsFailure::ConnectFailed)?
        .map_err(|_| SmsFailure::TlsFailed)?;
    exchange(stream, request, rule, deadline).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(name: &str, value: &str) -> SmsNameValue {
        SmsNameValue {
            name: name.into(),
            value: value.into(),
        }
    }

    #[test]
    fn numbers_are_written_in_the_gateways_format() {
        use NumberFormat::{International, InternationalNoPlus, National};
        for stored in [
            "010-1234-5678",
            "+82 10 1234 5678",
            "+82 (0)10-1234-5678",
            "+82 010 1234 5678",
            "(010) 1234-5678",
        ] {
            assert_eq!(
                convert_number(stored, "82", National).as_deref(),
                Some("01012345678"),
                "{stored}"
            );
            assert_eq!(
                convert_number(stored, "82", International).as_deref(),
                Some("+821012345678"),
                "{stored}"
            );
        }
        assert_eq!(
            convert_number("010-1234-5678", "82", InternationalNoPlus).as_deref(),
            Some("821012345678")
        );
        // A foreign number has no national form here, and a bare or `00` number is ambiguous.
        assert_eq!(convert_number("+1 415 555 0100", "82", National), None);
        assert_eq!(
            convert_number("+1 415 555 0100", "82", International).as_deref(),
            Some("+14155550100")
        );
        for unclear in ["1012345678", "0082 10 1234 5678"] {
            assert_eq!(
                convert_number(unclear, "82", International),
                None,
                "{unclear}"
            );
        }
    }

    #[test]
    fn address_is_http_or_https_without_user_info_or_placeholders() {
        let target = parse_url(" https://SMS.corp.example/v1/send?type=sms ").unwrap();
        assert!(target.is_https());
        assert_eq!(target.host, "sms.corp.example");
        assert_eq!(target.port, 443);
        assert_eq!(target.path, "/v1/send?type=sms");
        assert!(target.same_origin(&parse_url("https://sms.corp.example:443/other").unwrap()));
        for other in [
            "http://sms.corp.example/v1/send",
            "https://sms.corp.example:8443/v1/send",
            "https://sms.corp.example.evil/v1/send",
        ] {
            assert!(!target.same_origin(&parse_url(other).unwrap()), "{other}");
        }
        assert_eq!(parse_url("http://[::1]:8080").unwrap().host, "::1");
        for bad in [
            "",
            "sms.corp.example",
            "ftp://sms.corp.example",
            "https://user:pw@sms.corp.example",
            "https://sms.corp.example/{to}",
            "https://sms.corp.example/#x",
            "https://sms.corp.example:/x",
            "https://sms.corp.example:0/x",
            "https://sms corp/x",
        ] {
            assert!(parse_url(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn link_local_and_unroutable_addresses_are_refused_and_private_ones_are_not() {
        for refused in [
            "169.254.169.254",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "fe80::1",
            "::",
            "ff02::1",
            "::ffff:169.254.169.254",
            "fd00:ec2::254",
        ] {
            assert!(is_refused(refused.parse().unwrap()), "{refused}");
        }
        for allowed in ["127.0.0.1", "::1", "10.0.0.5", "192.168.1.9", "fd12::1"] {
            assert!(!is_refused(allowed.parse().unwrap()), "{allowed}");
        }
    }

    #[test]
    fn a_value_never_changes_the_shape_of_the_request() {
        let secrets = BTreeMap::from([("key".to_owned(), Zeroizing::new("k\"&=1".to_owned()))]);
        let fill = Fill {
            to: "010",
            text: "a\"}, \"x\": \"{secret.key} & y=1",
            message_id: "m1",
            secrets: &secrets,
        };
        let json = fill
            .apply_json(&serde_json::json!({ "to": "{to}", "msg": "[{messageId}] {text}", "n": 1 }))
            .unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "to": "010",
                // The placeholder inside the text stays as written.
                "msg": "[m1] a\"}, \"x\": \"{secret.key} & y=1",
                "n": 1
            })
        );
        let mut encoded = String::new();
        form_encode(&mut encoded, &fill.apply("{secret.key} 한").unwrap());
        assert_eq!(encoded, "k%22%26%3D1+%ED%95%9C");
        // Braces that open no name are plain text.
        assert_eq!(fill.apply("{ } {1} {to").unwrap(), "{ } {1} {to");
    }

    #[test]
    fn placeholders_are_known_and_the_body_carries_number_and_text() {
        let body = validate_json_body(r#"{"to":"{to}","m":"{text}","k":"{secret.key}"}"#).unwrap();
        assert!(check_placeholders(&[], &body, &["key"]).is_ok());
        assert!(
            check_placeholders(&[], &body, &[]).is_err(),
            "no such secret"
        );
        for bad in [
            r#"{"to":"{to}"}"#,
            r#"{"m":"{text}"}"#,
            r#"{"to":"{to}","m":"{text}","x":"{phone}"}"#,
            r#"{"{to}":"{to}","m":"{text}"}"#,
        ] {
            let body = validate_json_body(bad).unwrap();
            assert!(check_placeholders(&[], &body, &[]).is_err(), "{bad}");
        }
        let form = validate_form_fields(&[pair("to", "{to}"), pair("msg", "{text}")]).unwrap();
        assert!(check_placeholders(&[pair("X-Key", "{secret.key}")], &form, &["key"]).is_ok());
        assert!(check_placeholders(&[pair("X-Key", "{secret.key}")], &form, &[]).is_err());
        assert!(validate_json_body("[1]").is_err());
        assert!(validate_json_body("{").is_err());
        assert!(validate_form_fields(&[]).is_err());
    }

    #[test]
    fn headers_the_server_owns_are_refused() {
        assert!(validate_headers(&[pair("Authorization", "Bearer {secret.t}")]).is_ok());
        for bad in [
            vec![pair("Host", "x")],
            vec![pair("Content-Length", "1")],
            vec![pair("Proxy-Authorization", "x")],
            vec![pair("bad name", "x")],
            vec![pair("X-A", "a\r\nX-B: b")],
            vec![pair("X-A", "1"), pair("x-a", "2")],
        ] {
            assert!(validate_headers(&bad).is_err(), "{:?}", bad[0].name);
        }
    }

    #[test]
    fn success_rule_compares_the_value_at_the_pointer() {
        let rule = validate_success_rule(Some("/result/code"), &["0000".into(), "200".into()])
            .unwrap()
            .unwrap();
        assert!(rule.holds(br#"{"result":{"code":"0000"}}"#));
        assert!(rule.holds(br#"{"result":{"code":200}}"#));
        assert!(!rule.holds(br#"{"result":{"code":"9999"}}"#));
        assert!(!rule.holds(br#"{"result":{}}"#));
        assert!(!rule.holds(b"OK"));
        assert!(validate_success_rule(None, &[]).unwrap().is_none());
        assert!(validate_success_rule(Some("/a"), &[]).is_err());
        assert!(validate_success_rule(None, &["1".into()]).is_err());
        assert!(validate_success_rule(Some("a"), &["1".into()]).is_err());
    }

    #[test]
    fn country_code_is_short_digits() {
        assert_eq!(validate_country_code(" +82 ").unwrap(), "82");
        for bad in ["", "0", "1234", "8a"] {
            assert!(validate_country_code(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn only_what_certainly_did_not_go_out_may_be_sent_again() {
        use SmsFailure::*;
        for failure in [ConnectFailed, TlsFailed, Throttled, Unavailable] {
            assert!(failure.certainly_unsent(), "{failure:?}");
        }
        for failure in [Timeout, AuthFailed, Rejected, Other] {
            assert!(!failure.certainly_unsent(), "{failure:?}");
        }
        // The codes an administrator sees do not change with the retry rule.
        assert_eq!(Throttled.code(), "rejected");
        assert_eq!(Unavailable.code(), "send_failed");
    }

    #[test]
    fn test_text_fits_one_message() {
        // Korean carriers count two bytes for a Hangul syllable and one for ASCII.
        let bytes: usize = TEST_TEXT
            .chars()
            .map(|c| if c.is_ascii() { 1 } else { 2 })
            .sum();
        assert!(bytes <= 90, "{bytes}");
    }
}
