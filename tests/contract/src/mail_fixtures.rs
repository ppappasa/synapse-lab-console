//! Shared set-up for tests that need a working mail connection and a proven address: a fake SMTP
//! server the connection passes its test against, and the account-screen flow that proves an
//! account's address (issue #93, ADR-0054).

use std::sync::{Arc, Mutex};

use http::StatusCode;
use serde_json::json;
use synapse_lab_api::dto::*;

use crate::fake_smtp::{fake_smtp, received_messages, six_digit_code};
use crate::two_factor_fixtures::*;
use crate::TestClient;

/// What the fake mail server was told, line by line.
pub type Seen = Arc<Mutex<Vec<String>>>;

const MAIL: &str = "/admin/api/settings/mail";
const MAIL_TEST: &str = "/admin/api/settings/mail/test";
const VERIFY: &str = "/admin/api/auth/account/email-verification";
const VERIFY_CONFIRM: &str = "/admin/api/auth/account/email-verification/confirm";

/// The address every account of the shared fixtures signed up with.
pub const ADDRESS: &str = "applicant@example.com";

/// Chooses the verification method (`설정 > 인증`, ADR-0055).
pub async fn choose_method(w: &World, method: &str) {
    reauth(&w.admin).await;
    let current: AdminTwoFactorSettingsDto =
        expect(w.admin.get(SETTINGS).await, StatusCode::OK).json();
    expect(
        w.admin
            .put_json(
                SETTINGS,
                &json!({ "version": current.version, "method": method, "reason": "Chosen for a test" }),
            )
            .await,
        StatusCode::OK,
    );
}

/// A working mail connection with `email` chosen as the verification method.
pub async fn mail_ready(w: &World) -> Seen {
    let seen = connect_mail(w).await;
    choose_method(w, "email").await;
    seen
}

/// Sets the mail connection up against a fake server and passes its test send, so the connection
/// counts as available. The test message is forgotten, so a test sees only what it causes.
pub async fn connect_mail(w: &World) -> Seen {
    let (port, seen) = fake_smtp(true);
    reauth(&w.admin).await;
    expect(
        w.admin
            .put_json(
                MAIL,
                &json!({
                    "version": 0, "host": "127.0.0.1", "port": port, "security": "NONE",
                    "fromAddress": "noreply@corp.example", "reason": "First setup"
                }),
            )
            .await,
        StatusCode::OK,
    );
    let tested: AdminMailTestResponse = expect(
        w.admin
            .post_json(
                MAIL_TEST,
                &json!({ "version": 1, "to": "admin@corp.example" }),
            )
            .await,
        StatusCode::OK,
    )
    .json();
    assert!(tested.ok);
    seen.lock().unwrap().clear();
    seen
}

/// Proves the address of `login_id` through the account screen, with the code the fake server
/// received, and forgets what was mailed.
pub async fn verify_address(w: &World, seen: &Seen, login_id: &str, password: &str) {
    let console: TestClient = console_login(&w.server, login_id, password).await;
    let before = received_messages(seen).len();
    expect(
        console.post_json(VERIFY, &json!({})).await,
        StatusCode::ACCEPTED,
    );
    assert_eq!(w.server.run_mail_outbox().await, 1);
    let messages = received_messages(seen);
    assert_eq!(messages.len(), before + 1);
    let code = six_digit_code(messages.last().unwrap()).expect("a code in the mail");
    expect(
        console
            .post_json(VERIFY_CONFIRM, &json!({ "code": code }))
            .await,
        StatusCode::OK,
    );
    seen.lock().unwrap().clear();
}
