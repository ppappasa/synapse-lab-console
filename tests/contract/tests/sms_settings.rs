//! `설정 > 연동` SMS gateway (issue #93, ADR-0056): who may change it, validation, the sealed
//! secrets that never come back, the test send as the gateway receives it, and the audit trail
//! (`TEST-SMS-001` to `TEST-SMS-007`).

use std::net::TcpListener;
use std::time::Duration;

use http::StatusCode;
use serde_json::{json, Value};
use synapse_lab_api::dto::*;
use synapse_lab_contract_tests::fake_gateway::{fake_gateway, GatewayAnswer};
use synapse_lab_contract_tests::two_factor_fixtures::*;
use synapse_lab_contract_tests::{TestClient, TestResponse};

const SMS: &str = "/admin/api/settings/sms";
const SMS_TEST: &str = "/admin/api/settings/sms/test";
const PHONE: &str = "010-1234-5678";

fn save_body(version: i64, url: &str) -> Value {
    json!({
        "version": version,
        "url": url,
        "bodyFormat": "JSON",
        "jsonBody": r#"{"to":"{to}","msg":"{text}","id":"{messageId}","from":"0212345678"}"#,
        "countryCode": "82",
        "numberFormat": "NATIONAL",
        "reason": "First setup"
    })
}

fn local(port: u16) -> String {
    format!("http://127.0.0.1:{port}/send")
}

fn text(resp: &TestResponse) -> String {
    String::from_utf8_lossy(&resp.body).into_owned()
}

async fn get(admin: &TestClient) -> AdminSmsSettingsDto {
    expect(admin.get(SMS).await, StatusCode::OK).json()
}

async fn save(admin: &TestClient, body: &Value) -> AdminSmsSettingsDto {
    expect(admin.put_json(SMS, body).await, StatusCode::OK).json()
}

async fn send_test(admin: &TestClient, version: i64, to: &str) -> AdminSmsTestResponse {
    expect(
        admin
            .post_json(SMS_TEST, &json!({ "version": version, "to": to }))
            .await,
        StatusCode::OK,
    )
    .json()
}

#[tokio::test]
async fn test_sms_001_only_system_administrators_read_or_change_it() {
    let w = world().await;
    refused(
        w.alice.get(SMS).await,
        StatusCode::UNAUTHORIZED,
        "unauthorized",
    );
    grant_role(&w.admin, &w.bob_id, ApiAdminRole::UserAdmin).await;
    let user_admin = console_login(&w.server, "bob.dev", BOB_PASSWORD).await;
    refused(
        user_admin.get(SMS).await,
        StatusCode::FORBIDDEN,
        "forbidden",
    );
    reauth_with(&user_admin, BOB_PASSWORD).await;
    refused(
        user_admin
            .put_json(SMS, &save_body(0, "https://sms.corp.example/send"))
            .await,
        StatusCode::FORBIDDEN,
        "forbidden",
    );
    refused(
        user_admin
            .delete_json(SMS, &json!({ "version": 0, "reason": "x" }))
            .await,
        StatusCode::FORBIDDEN,
        "forbidden",
    );
    refused(
        user_admin
            .post_json(SMS_TEST, &json!({ "version": 0, "to": PHONE }))
            .await,
        StatusCode::FORBIDDEN,
        "forbidden",
    );
    let s = get(&w.admin).await;
    assert!(!s.configured && !s.available && s.version == 0);
}

#[tokio::test]
async fn test_sms_002_saving_needs_reauth_a_reason_and_the_current_version() {
    let w = world().await;
    let url = "https://sms.corp.example/send";
    w.server.clock.advance(301);
    refused(
        w.admin.put_json(SMS, &save_body(0, url)).await,
        StatusCode::FORBIDDEN,
        "reauth_required",
    );
    reauth(&w.admin).await;
    let mut no_reason = save_body(0, url);
    no_reason["reason"] = json!("  ");
    refused(
        w.admin.put_json(SMS, &no_reason).await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
    refused(
        w.admin.put_json(SMS, &save_body(4, url)).await,
        StatusCode::CONFLICT,
        "version_conflict",
    );
    let saved = save(&w.admin, &save_body(0, url)).await;
    assert!(saved.configured && !saved.available && saved.version == 1);
    assert_eq!(saved.url.as_deref(), Some(url));
    assert_eq!(saved.body_format.as_deref(), Some("JSON"));
    assert_eq!(saved.number_format.as_deref(), Some("NATIONAL"));
    assert!(saved.json_body.unwrap().contains("{to}"));
    refused(
        w.admin.put_json(SMS, &save_body(0, url)).await,
        StatusCode::CONFLICT,
        "version_conflict",
    );
}

#[tokio::test]
async fn test_sms_003_each_part_of_the_request_is_checked() {
    let w = world().await;
    let url = "https://sms.corp.example/send";
    let cases: Vec<(&str, &str, Value)> = vec![
        ("url", "url", json!("sms.corp.example")),
        ("url", "url", json!("https://user:pw@sms.corp.example")),
        ("url", "url", json!("https://sms.corp.example/{to}")),
        (
            "headers",
            "headers",
            json!([{ "name": "Host", "value": "x" }]),
        ),
        (
            "headers",
            "headers",
            json!([{ "name": "X-A", "value": "a\r\nX-B: b" }]),
        ),
        (
            "headers",
            "headers",
            json!([{ "name": "X-Key", "value": "{secret.missing}" }]),
        ),
        ("bodyFormat", "bodyFormat", json!("XML")),
        ("jsonBody", "jsonBody", json!("not json")),
        ("jsonBody", "jsonBody", json!(r#"{"to":"{to}"}"#)),
        (
            "jsonBody",
            "jsonBody",
            json!(r#"{"to":"{to}","m":"{text}","x":"{password}"}"#),
        ),
        ("successPointer", "successPointer", json!("/code")),
        ("countryCode", "countryCode", json!("korea")),
        ("numberFormat", "numberFormat", json!("LOCAL")),
        ("caPem", "caPem", json!("hello")),
        (
            "secrets",
            "secrets",
            json!([{ "name": "bad name", "value": "v" }]),
        ),
        ("secrets", "secrets", json!([{ "name": "key" }])),
    ];
    for (changed, reported, value) in cases {
        let mut body = save_body(0, url);
        body[changed] = value.clone();
        let err = refused(
            w.admin.put_json(SMS, &body).await,
            StatusCode::BAD_REQUEST,
            "validation_error",
        );
        assert_eq!(
            err.details.as_ref().and_then(|d| d["field"].as_str()),
            Some(reported),
            "{changed} = {value}"
        );
    }
    // A secret is only sent encrypted.
    let mut plain = save_body(0, "http://sms.corp.example/send");
    plain["secrets"] = json!([{ "name": "key", "value": "k-123" }]);
    let err = refused(
        w.admin.put_json(SMS, &plain).await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
    assert_eq!(err.details.unwrap()["field"], "url");
    assert!(!get(&w.admin).await.configured);
}

#[tokio::test]
async fn test_sms_004_secrets_are_sealed_never_returned_and_bound_to_the_server() {
    let w = world().await;
    let secret = "very-secret-gateway-key";
    let url = "https://sms.corp.example/send";
    let mut body = save_body(0, url);
    body["headers"] = json!([{ "name": "Authorization", "value": "Bearer {secret.key}" }]);
    body["secrets"] = json!([{ "name": "key", "value": secret }]);
    let resp = expect(w.admin.put_json(SMS, &body).await, StatusCode::OK);
    assert!(!text(&resp).contains(secret));
    let saved: AdminSmsSettingsDto = resp.json();
    assert_eq!(saved.secret_names, ["key"]);
    assert_eq!(saved.headers[0].value, "Bearer {secret.key}");
    assert!(!text(&expect(w.admin.get(SMS).await, StatusCode::OK)).contains(secret));
    let stored = || async {
        sqlx::query_scalar::<_, String>("SELECT secrets_sealed FROM sms_settings WHERE id = 1")
            .fetch_one(&w.server.db)
            .await
            .unwrap()
    };
    let sealed = stored().await;
    assert!(!sealed.contains(secret));

    // Another path on the same server keeps the saved value.
    let mut keep = body.clone();
    keep["version"] = json!(1);
    keep["url"] = json!("https://SMS.corp.example:443/v2/send");
    keep["secrets"] = json!([{ "name": "key" }]);
    keep["reason"] = json!("New path");
    save(&w.admin, &keep).await;
    assert_eq!(stored().await, sealed);

    // Another host, port or scheme needs the value typed again.
    for other in [
        "https://sms.other.example/send",
        "https://sms.corp.example:8443/send",
    ] {
        let mut moved = keep.clone();
        moved["version"] = json!(2);
        moved["url"] = json!(other);
        let err = refused(
            w.admin.put_json(SMS, &moved).await,
            StatusCode::BAD_REQUEST,
            "validation_error",
        );
        assert_eq!(err.details.unwrap()["field"], "secrets", "{other}");
    }
    let mut moved = keep.clone();
    moved["version"] = json!(2);
    moved["url"] = json!("https://sms.other.example/send");
    moved["secrets"] = json!([{ "name": "key", "value": "second-secret-key" }]);
    moved["reason"] = json!("New gateway");
    save(&w.admin, &moved).await;
    assert_ne!(stored().await, sealed);

    // Leaving a secret out removes it.
    let mut none = save_body(3, "https://sms.other.example/send");
    none["reason"] = json!("No key needed");
    assert!(save(&w.admin, &none).await.secret_names.is_empty());

    // The audit trail holds names of parts and reasons, never a value or an address.
    let rows: Vec<String> = sqlx::query_scalar(
        "SELECT metadata_json FROM audit_logs WHERE action LIKE 'settings.sms_%' ORDER BY rowid",
    )
    .fetch_all(&w.server.db)
    .await
    .unwrap();
    assert_eq!(rows.len(), 4);
    for row in &rows {
        for forbidden in [
            secret,
            "second-secret-key",
            "corp.example",
            "other.example",
            "Bearer",
            "0212345678",
        ] {
            assert!(!row.contains(forbidden), "{row}");
        }
    }
    assert!(rows[0].contains("First setup") && rows[0].contains("secrets"));
}

#[tokio::test]
async fn test_sms_005_the_gateway_receives_the_described_request_and_a_pass_marks_it_tested() {
    let w = world().await;
    let (port, seen) = fake_gateway(GatewayAnswer::status(200));
    let mut body = save_body(0, &local(port));
    body["headers"] = json!([{ "name": "X-Request-Id", "value": "{messageId}" }]);
    save(&w.admin, &body).await;

    refused(
        w.admin
            .post_json(SMS_TEST, &json!({ "version": 1, "to": "call me" }))
            .await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
    // A foreign number has no national form.
    refused(
        w.admin
            .post_json(SMS_TEST, &json!({ "version": 1, "to": "+1 415 555 0100" }))
            .await,
        StatusCode::BAD_REQUEST,
        "unsupported_number",
    );
    refused(
        w.admin
            .post_json(SMS_TEST, &json!({ "version": 0, "to": PHONE }))
            .await,
        StatusCode::CONFLICT,
        "version_conflict",
    );
    assert!(seen.lock().unwrap().is_empty());

    let result = send_test(&w.admin, 1, "+82 10 1234 5678").await;
    assert!(result.ok && result.failure.is_none());
    assert!(result.settings.available && result.settings.tested_at.is_some());
    {
        let requests = seen.lock().unwrap();
        assert_eq!(requests.len(), 1);
        let got = &requests[0];
        assert_eq!(got.line, "POST /send HTTP/1.1");
        assert_eq!(
            got.header("host"),
            Some(format!("127.0.0.1:{port}").as_str())
        );
        assert_eq!(
            got.header("content-type"),
            Some("application/json; charset=utf-8")
        );
        let sent: Value = serde_json::from_str(&got.body).unwrap();
        assert_eq!(sent["to"], "01012345678");
        assert_eq!(sent["from"], "0212345678");
        assert_eq!(sent["msg"], "[Synapse Lab] 문자 연결 시험입니다.");
        assert_eq!(sent["id"].as_str(), got.header("x-request-id"));
    }
    refused(
        w.admin
            .post_json(SMS_TEST, &json!({ "version": 1, "to": PHONE }))
            .await,
        StatusCode::TOO_MANY_REQUESTS,
        "too_many_attempts",
    );

    // A form body; any change clears the mark.
    w.server.clock.advance(11);
    let form = json!({
        "version": 1,
        "url": local(port),
        "bodyFormat": "FORM",
        "formFields": [
            { "name": "receiver", "value": "{to}" },
            { "name": "msg", "value": "{text}" }
        ],
        "countryCode": "82",
        "numberFormat": "INTERNATIONAL",
        "reason": "Form gateway"
    });
    let changed = save(&w.admin, &form).await;
    assert!(!changed.available && changed.tested_at.is_none());
    assert_eq!(changed.form_fields.len(), 2);
    assert!(changed.json_body.is_none());
    assert!(send_test(&w.admin, 2, PHONE).await.ok);
    {
        let requests = seen.lock().unwrap();
        let got = &requests[1];
        assert_eq!(
            got.header("content-type"),
            Some("application/x-www-form-urlencoded; charset=utf-8")
        );
        assert!(got
            .body
            .starts_with("receiver=%2B821012345678&msg=%5BSynapse+Lab%5D+"));
    }

    // The audit trail holds the result, never the number.
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT result, COALESCE(metadata_json, '') FROM audit_logs WHERE action = 'settings.sms_test'",
    )
    .fetch_all(&w.server.db)
    .await
    .unwrap();
    assert_eq!(rows.len(), 2);
    for (result, metadata) in &rows {
        assert_eq!(result, "SUCCESS");
        assert!(!metadata.contains("1234"), "{metadata}");
    }
}

#[tokio::test]
async fn test_sms_006_a_failed_test_reports_a_fixed_code_and_follows_nothing() {
    let w = world().await;
    refused(
        w.admin
            .post_json(SMS_TEST, &json!({ "version": 0, "to": PHONE }))
            .await,
        StatusCode::CONFLICT,
        "sms_not_configured",
    );

    let closed = {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let (target_port, redirected) = fake_gateway(GatewayAnswer::status(200));
    let mut moved = GatewayAnswer::status(302);
    moved.headers.push(("Location", local(target_port)));
    let mut slow = GatewayAnswer::status(200);
    slow.delay = Duration::from_secs(12);
    let (plain_port, _) = fake_gateway(GatewayAnswer::status(200));
    let cases: Vec<(String, &str)> = vec![
        (local(closed), "connect_failed"),
        // Link-local addresses, where cloud metadata services live, are never connected to.
        ("http://169.254.169.254/send".into(), "connect_failed"),
        (
            local(fake_gateway(GatewayAnswer::status(401)).0),
            "auth_failed",
        ),
        (
            local(fake_gateway(GatewayAnswer::status(400)).0),
            "rejected",
        ),
        (
            local(fake_gateway(GatewayAnswer::status(500)).0),
            "send_failed",
        ),
        (local(fake_gateway(moved).0), "send_failed"),
        (format!("https://127.0.0.1:{plain_port}/send"), "tls_failed"),
        (local(fake_gateway(slow).0), "timeout"),
    ];
    let mut version = 0;
    for (url, expected) in cases {
        let mut body = save_body(version, &url);
        body["reason"] = json!("Try another");
        version = save(&w.admin, &body).await.version;
        w.server.clock.advance(11);
        reauth(&w.admin).await;
        let result = send_test(&w.admin, version, PHONE).await;
        assert!(!result.ok, "{url}");
        assert_eq!(result.failure.as_deref(), Some(expected), "{url}");
        assert!(!result.settings.available);
    }
    assert!(redirected.lock().unwrap().is_empty());
    let results: Vec<String> = sqlx::query_scalar(
        "SELECT result FROM audit_logs WHERE action = 'settings.sms_test' ORDER BY rowid",
    )
    .fetch_all(&w.server.db)
    .await
    .unwrap();
    assert_eq!(results, ["FAILURE"; 8]);
}

#[tokio::test]
async fn test_sms_007_a_success_rule_is_applied_and_deleting_clears_everything() {
    let w = world().await;
    let (port, _) = fake_gateway(GatewayAnswer::body(r#"{"result":{"code":"0000"}}"#));
    let mut body = save_body(0, &local(port));
    body["successPointer"] = json!("/result/code");
    body["successValues"] = json!(["9000"]);
    save(&w.admin, &body).await;
    let failed = send_test(&w.admin, 1, PHONE).await;
    assert_eq!(failed.failure.as_deref(), Some("rejected"));

    body["version"] = json!(1);
    body["successValues"] = json!(["0000"]);
    let saved = save(&w.admin, &body).await;
    assert_eq!(saved.success_pointer.as_deref(), Some("/result/code"));
    assert_eq!(saved.success_values, ["0000"]);
    w.server.clock.advance(11);
    assert!(send_test(&w.admin, 2, PHONE).await.ok);

    refused(
        w.admin
            .delete_json(SMS, &json!({ "version": 9, "reason": "Retired" }))
            .await,
        StatusCode::CONFLICT,
        "version_conflict",
    );
    refused(
        w.admin
            .delete_json(SMS, &json!({ "version": 2, "reason": "" }))
            .await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
    let gone: AdminSmsSettingsDto = expect(
        w.admin
            .delete_json(SMS, &json!({ "version": 2, "reason": "Retired" }))
            .await,
        StatusCode::OK,
    )
    .json();
    assert!(!gone.configured && !gone.available && gone.version == 3);
    assert!(gone.url.is_none() && gone.json_body.is_none() && gone.secret_names.is_empty());
    refused(
        w.admin
            .delete_json(SMS, &json!({ "version": 3, "reason": "Again" }))
            .await,
        StatusCode::NOT_FOUND,
        "not_found",
    );
    assert_eq!(save(&w.admin, &save_body(3, &local(port))).await.version, 4);
}
