//! Shared set-up for tests that need a working SMS gateway: a fake gateway the settings pass their
//! test against, and the helpers to read the code out of what it received (issue #93, ADR-0056).

use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use http::StatusCode;
use serde_json::{json, Value};
use synapse_lab_api::dto::*;

use crate::fake_gateway::{fake_gateway, GatewayAnswer, GatewayRequest};
use crate::two_factor_fixtures::*;
use crate::TestClient;

/// What the fake gateway received.
pub type Texts = Arc<Mutex<Vec<GatewayRequest>>>;

pub const SMS: &str = "/admin/api/settings/sms";
const SMS_TEST: &str = "/admin/api/settings/sms/test";
pub const ACCOUNT: &str = "/admin/api/auth/account";
pub const PHONE_REQUEST: &str = "/admin/api/auth/account/phone-verification";
pub const PHONE_CONFIRM: &str = "/admin/api/auth/account/phone-verification/confirm";

/// The number the shared fixtures' accounts signed up with, as the gateway is sent it.
pub const NUMBER: &str = "01012345678";

/// The settings of a gateway on the loopback address taking the national number.
pub fn gateway_body(version: i64, port: u16) -> Value {
    json!({
        "version": version,
        "url": format!("http://127.0.0.1:{port}/send"),
        "bodyFormat": "JSON",
        "jsonBody": r#"{"to":"{to}","msg":"{text}","id":"{messageId}"}"#,
        "countryCode": "82",
        "numberFormat": "NATIONAL",
        "reason": "First setup"
    })
}

pub async fn sms_settings(admin: &TestClient) -> AdminSmsSettingsDto {
    expect(admin.get(SMS).await, StatusCode::OK).json()
}

/// A working SMS gateway. The test message is forgotten, so a test sees only what it causes.
pub async fn sms_ready(w: &World) -> Texts {
    let (port, seen) = fake_gateway(GatewayAnswer::status(200));
    reauth(&w.admin).await;
    expect(
        w.admin.put_json(SMS, &gateway_body(0, port)).await,
        StatusCode::OK,
    );
    let tested: AdminSmsTestResponse = expect(
        w.admin
            .post_json(SMS_TEST, &json!({ "version": 1, "to": "010-9999-0000" }))
            .await,
        StatusCode::OK,
    )
    .json();
    assert!(tested.ok);
    seen.lock().unwrap().clear();
    seen
}

/// Points the saved gateway at another port without touching its test mark, as if the gateway had
/// changed or gone away after it was tested.
pub async fn move_gateway(w: &World, port: u16) {
    sqlx::query("UPDATE sms_settings SET url = ? WHERE id = 1")
        .bind(format!("http://127.0.0.1:{port}/send"))
        .execute(&w.server.db)
        .await
        .unwrap();
}

/// A port nothing listens on.
pub fn closed_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// The six-digit code of a text the gateway received.
pub fn texted_code(request: &GatewayRequest) -> String {
    let body: Value = serde_json::from_str(&request.body).expect("a JSON body");
    let text = body["msg"].as_str().expect("the text");
    let after = text.split_once("인증번호 ").expect("a code in the text").1;
    after.chars().take(6).collect()
}

/// Asks for a code, lets the queue send it and returns the code that reached the gateway.
pub async fn texted(w: &World, client: &TestClient, seen: &Texts) -> String {
    let before = seen.lock().unwrap().len();
    expect(
        client.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::ACCEPTED,
    );
    assert_eq!(w.server.run_sms_outbox().await, 1);
    let messages = seen.lock().unwrap();
    assert_eq!(messages.len(), before + 1, "one text reached the gateway");
    texted_code(messages.last().unwrap())
}

/// Proves the number of `login_id` through the account screen, with the code the fake gateway
/// received, and forgets what was texted.
pub async fn verify_number(w: &World, seen: &Texts, login_id: &str, password: &str) {
    let console = console_login(&w.server, login_id, password).await;
    let code = texted(w, &console, seen).await;
    expect(
        console
            .post_json(PHONE_CONFIRM, &json!({ "code": code }))
            .await,
        StatusCode::OK,
    );
    seen.lock().unwrap().clear();
}

/// The words of a text the gateway received.
pub fn text_of(request: &GatewayRequest) -> String {
    let body: Value = serde_json::from_str(&request.body).expect("a JSON body");
    body["msg"].as_str().expect("the text").to_owned()
}

pub async fn account(client: &TestClient) -> AdminAccountResponse {
    expect(client.get(ACCOUNT).await, StatusCode::OK).json()
}

/// Changes the number on an account from its own screen.
pub async fn change_own_number(client: &TestClient, password: &str, phone: &str) {
    expect(
        client
            .patch_json(
                ACCOUNT,
                &json!({ "currentPassword": password, "phone": phone }),
            )
            .await,
        StatusCode::OK,
    );
}
