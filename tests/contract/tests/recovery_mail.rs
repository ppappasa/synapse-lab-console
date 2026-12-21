//! Finding a forgotten password or login ID by mail on the open pages (issue #83, ADR-0055;
//! `TEST-RCVM-001` to `TEST-RCVM-007` and `TEST-RCVM-009`).
//!
//! The first step answers the same `202` whatever matched and does its work after the answer, so a
//! test waits for it with `wait_recovery_requests_filed` and then lets the mail queue run.

use http::StatusCode;
use serde_json::{json, Value};
use synapse_lab_api::dto::*;
use synapse_lab_api::entry_limit::{Entry, Rule, Scope};
use synapse_lab_contract_tests::fake_smtp::{received_messages, six_digit_code};
use synapse_lab_contract_tests::mail_fixtures::*;
use synapse_lab_contract_tests::two_factor_fixtures::*;
use synapse_lab_contract_tests::{TestClient, TestResponse, TestServer};

const PASSWORD_MAIL: &str = "/v1/synapse-lab/recovery/password/email";
const PASSWORD_CONFIRM: &str = "/v1/synapse-lab/recovery/password/email/confirm";
const LOGIN_ID_MAIL: &str = "/v1/synapse-lab/recovery/login-id/email";
const VERIFY: &str = "/admin/api/auth/account/email-verification";
const VERIFY_CONFIRM: &str = "/admin/api/auth/account/email-verification/confirm";
const ACCOUNT: &str = "/admin/api/auth/account";
const NEW_PASSWORD: &str = "BrandNewPass!2027";

async fn ask_password(c: &TestClient, login_id: &str, name: &str) -> TestResponse {
    c.post_json(PASSWORD_MAIL, &json!({ "loginId": login_id, "name": name }))
        .await
}

async fn ask_login_id(c: &TestClient, name: &str, department: Option<&str>) -> TestResponse {
    c.post_json(
        LOGIN_ID_MAIL,
        &json!({ "name": name, "department": department }),
    )
    .await
}

async fn confirm(c: &TestClient, login_id: &str, code: &str, password: &str) -> TestResponse {
    c.post_json(
        PASSWORD_CONFIRM,
        &json!({ "loginId": login_id, "code": code, "newPassword": password }),
    )
    .await
}

/// The JSON answer of an accepted first step.
#[track_caller]
fn accepted(resp: TestResponse) -> Value {
    expect(resp, StatusCode::ACCEPTED).json()
}

/// Waits for the work done after the answer, then lets the mail queue send what it holds.
async fn settle(w: &World) -> usize {
    w.server.state().wait_recovery_requests_filed().await;
    w.server.run_mail_outbox().await
}

async fn count(server: &TestServer, sql: &str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(&server.db).await.unwrap()
}

/// Asks for alice's code, sends it and returns the six digits that reached the mail server.
async fn mailed_code(w: &World, seen: &Seen) -> String {
    let before = received_messages(seen).len();
    accepted(ask_password(&w.server.client(), "alice.dev", "Alice Dev").await);
    assert_eq!(settle(w).await, 1, "one message was queued and sent");
    let messages = received_messages(seen);
    assert_eq!(messages.len(), before + 1);
    six_digit_code(messages.last().unwrap()).expect("a six-digit code in the mail")
}

fn wrong(code: &str) -> String {
    format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000)
}

async fn app_login(server: &TestServer, login_id: &str, password: &str) -> TestResponse {
    server
        .client()
        .post_json(
            "/v1/synapse-lab/auth/login",
            &LoginRequest {
                login_id: login_id.into(),
                password: password.into(),
                device_id: None,
            },
        )
        .await
}

/// Starts from no limit on the three mail entrances, then sets exactly the ones a test is about.
fn limits_only(server: &TestServer, set: &[(Entry, Scope, Option<Rule>)]) {
    let limiter = &server.state().entry_limiter;
    for entry in [
        Entry::PasswordRecoveryMail,
        Entry::LoginIdRecoveryMail,
        Entry::PasswordRecoveryCode,
    ] {
        for scope in [Scope::Ip, Scope::LoginId, Scope::All] {
            limiter.set_rule(entry, scope, None);
        }
    }
    for (entry, scope, r) in set {
        limiter.set_rule(*entry, *scope, *r);
    }
    limiter.set_enabled(true);
}

#[tokio::test]
async fn test_rcvm_001_every_input_gets_the_same_answer_and_only_a_proven_address_is_mailed() {
    let w = world().await;
    let anon = w.server.client();

    // Without a tested mail connection the step is closed for everybody alike.
    refused(
        ask_password(&anon, "alice.dev", "Alice Dev").await,
        StatusCode::FORBIDDEN,
        "recovery_mail_unavailable",
    );
    refused(
        ask_password(&anon, "nobody.here", "Nobody").await,
        StatusCode::FORBIDDEN,
        "recovery_mail_unavailable",
    );
    refused(
        ask_login_id(&anon, "Alice Dev", None).await,
        StatusCode::FORBIDDEN,
        "recovery_mail_unavailable",
    );

    let seen = mail_ready(&w).await;

    // The address is on file but nobody proved it yet: the same answer, and nothing queued.
    let unknown = accepted(ask_password(&anon, "nobody.here", "Nobody").await);
    assert_eq!(
        accepted(ask_password(&anon, "alice.dev", "Alice Dev").await),
        unknown,
        "an account with an unproven address looks like no account"
    );
    assert_eq!(settle(&w).await, 0);
    assert_eq!(
        count(&w.server, "SELECT COUNT(*) FROM mail_outbox").await,
        0
    );

    verify_address(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    verify_address(&w, &seen, "bob.dev", BOB_PASSWORD).await;
    grant_role(&w.admin, &w.bob_id, ApiAdminRole::UserAdmin).await;
    w.server.state().wait_recovery_requests_filed().await;
    let queued_before = count(&w.server, "SELECT COUNT(*) FROM mail_outbox").await;

    // Inputs that must queue nothing: unknown ID, wrong name, the name in another case, the
    // administrator of the installation, and an account that holds an administrator role.
    let answers = [
        accepted(ask_password(&anon, "nobody.here", "Alice Dev").await),
        accepted(ask_password(&anon, "alice.dev", "Not Alice").await),
        accepted(ask_password(&anon, "alice.dev", "alice dev").await),
        accepted(ask_password(&anon, "admin", "Administrator").await),
        accepted(ask_password(&anon, "bob.dev", "Bob Dev").await),
    ];
    assert_eq!(settle(&w).await, 0);
    assert_eq!(
        count(&w.server, "SELECT COUNT(*) FROM mail_outbox").await,
        queued_before
    );

    // The one that qualifies: the answer is the same, and it is queued, not yet sent.
    let matched = accepted(ask_password(&anon, "alice.dev", "Alice Dev").await);
    for answer in answers.iter().chain([&unknown]) {
        assert_eq!(&matched, answer);
    }
    assert_eq!(
        matched,
        json!({ "codeValidMinutes": 10, "resendAfterSeconds": 60 })
    );
    w.server.state().wait_recovery_requests_filed().await;
    assert!(
        received_messages(&seen).is_empty(),
        "the answer came before anything was sent"
    );
    assert_eq!(w.server.run_mail_outbox().await, 1);
    let messages = received_messages(&seen);
    assert_eq!(messages.len(), 1);
    assert!(six_digit_code(&messages[0]).is_some());
    // It went to the address on file, which nobody typed on the page.
    assert!(recipient_lines(&seen).iter().any(|l| l.contains(ADDRESS)));

    // Asking again at once is the same answer and sends nothing more.
    assert_eq!(
        accepted(ask_password(&anon, "alice.dev", "Alice Dev").await),
        matched
    );
    assert_eq!(settle(&w).await, 0);
    assert_eq!(received_messages(&seen).len(), 1);
}

/// The `RCPT TO` lines the fake mail server saw.
fn recipient_lines(seen: &Seen) -> Vec<String> {
    seen.lock()
        .unwrap()
        .iter()
        .filter(|l| l.to_ascii_uppercase().starts_with("RCPT TO"))
        .cloned()
        .collect()
}

#[tokio::test]
async fn test_rcvm_002_the_mailed_code_sets_a_new_password_once_and_ends_every_session() {
    let w = world().await;
    let seen = mail_ready(&w).await;
    verify_address(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let console = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;
    let anon = w.server.client();
    let code = mailed_code(&w, &seen).await;

    let done: RecoveryPasswordChanged = expect(
        confirm(&anon, "Alice.Dev", &code, NEW_PASSWORD).await,
        StatusCode::OK,
    )
    .json();
    assert!(done.changed);

    // The new password works, the old one does not, and no old session survives.
    expect(
        app_login(&w.server, "alice.dev", NEW_PASSWORD).await,
        StatusCode::OK,
    );
    refused(
        app_login(&w.server, "alice.dev", ALICE_PASSWORD).await,
        StatusCode::UNAUTHORIZED,
        "invalid_credentials",
    );
    expect(
        w.alice.get("/v1/synapse-lab/me").await,
        StatusCode::UNAUTHORIZED,
    );
    expect(console.get(ACCOUNT).await, StatusCode::UNAUTHORIZED);
    // The person chose it, so nothing forces a second change.
    assert_eq!(
        count(
            &w.server,
            "SELECT must_change_password FROM users WHERE login_id = 'alice.dev'"
        )
        .await,
        0
    );

    // A code works once.
    refused(
        confirm(&anon, "alice.dev", &code, "AnotherNewPass!2028").await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    assert_eq!(
        count(&w.server, "SELECT COUNT(*) FROM verification_codes").await,
        0
    );

    // The audit says how and for whom, and holds no password, code or address.
    let (target, metadata): (String, String) = sqlx::query_as(
        "SELECT target_id, metadata_json FROM audit_logs WHERE action = 'user.password_recovery'",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    assert_eq!(target, w.alice_id);
    assert_eq!(
        serde_json::from_str::<Value>(&metadata).unwrap(),
        json!({ "method": "email" })
    );
    let everything: String = sqlx::query_scalar(
        "SELECT COALESCE(group_concat(action || COALESCE(metadata_json, ''), ' '), '') FROM audit_logs",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    for secret in [code.as_str(), NEW_PASSWORD, ADDRESS] {
        assert!(!everything.contains(secret), "the audit holds {secret}");
    }
    // The finished message keeps facts only.
    let (sealed, failure): (Option<String>, Option<String>) = sqlx::query_as(
        "SELECT message_sealed, failure FROM mail_outbox WHERE kind = 'RECOVERY_PASSWORD_CODE'",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    assert!(sealed.is_none() && failure.is_none());
}

#[tokio::test]
async fn test_rcvm_003_a_code_that_does_not_work_is_one_answer_and_five_wrong_tries_end_it() {
    let w = world().await;
    let seen = mail_ready(&w).await;
    verify_address(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let anon = w.server.client();
    let code = mailed_code(&w, &seen).await;

    // Input that is not even shaped right is refused before anything is counted.
    let short = refused(
        confirm(&anon, "alice.dev", "12345", NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
    assert_eq!(short.details.unwrap()["field"], "code");
    refused(
        confirm(&anon, "alice.dev", &code, "short").await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
    // A password the person already has is refused, and the code is not spent.
    let same = refused(
        confirm(&anon, "alice.dev", &code, ALICE_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
    assert_eq!(same.details.unwrap()["field"], "newPassword");

    // A wrong code and an ID that has no code give the very same answer.
    let from_wrong = refused(
        confirm(&anon, "alice.dev", &wrong(&code), NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    let from_unknown = refused(
        confirm(&anon, "nobody.here", &wrong(&code), NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    assert_eq!(from_wrong.message, from_unknown.message);
    assert!(from_wrong.details.is_none() && from_unknown.details.is_none());

    // Four more wrong tries; the fifth one deletes the code, so even the right one is refused.
    for _ in 0..4 {
        refused(
            confirm(&anon, "alice.dev", &wrong(&code), NEW_PASSWORD).await,
            StatusCode::BAD_REQUEST,
            "recovery_code_invalid",
        );
    }
    refused(
        confirm(&anon, "alice.dev", &code, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    assert_eq!(
        count(&w.server, "SELECT COUNT(*) FROM verification_codes").await,
        0
    );

    // A new code is a new start, and an old one stops working when it expires.
    w.server.clock.advance(61);
    let fresh = mailed_code(&w, &seen).await;
    w.server.clock.advance(601);
    refused(
        confirm(&anon, "alice.dev", &fresh, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );

    // After a refusal that spent nothing, the right code still works.
    w.server.clock.advance(61);
    let third = mailed_code(&w, &seen).await;
    refused(
        confirm(&anon, "alice.dev", &wrong(&third), NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    expect(
        confirm(&anon, "alice.dev", &third, NEW_PASSWORD).await,
        StatusCode::OK,
    );
}

#[tokio::test]
async fn test_rcvm_004_a_code_is_tied_to_its_purpose_and_to_the_address_it_went_to() {
    let w = world().await;
    let seen = mail_ready(&w).await;
    verify_address(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let anon = w.server.client();
    let alice = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;

    // A code that proves an address does not reset a password, and the reverse.
    let bob = console_login(&w.server, "bob.dev", BOB_PASSWORD).await;
    expect(
        bob.post_json(VERIFY, &json!({})).await,
        StatusCode::ACCEPTED,
    );
    assert_eq!(w.server.run_mail_outbox().await, 1);
    let proof = six_digit_code(received_messages(&seen).last().unwrap()).unwrap();
    refused(
        confirm(&anon, "bob.dev", &proof, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    let recovery = mailed_code(&w, &seen).await;
    refused(
        alice
            .post_json(VERIFY_CONFIRM, &json!({ "code": recovery }))
            .await,
        StatusCode::BAD_REQUEST,
        "verification_code_invalid",
    );

    // A code mailed to the old address dies when the address changes.
    expect(
        alice
            .patch_json(
                ACCOUNT,
                &json!({ "currentPassword": ALICE_PASSWORD, "email": "alice@corp.example" }),
            )
            .await,
        StatusCode::OK,
    );
    refused(
        confirm(&anon, "alice.dev", &recovery, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    // The new address is unproven, so asking again mails nothing.
    w.server.clock.advance(61);
    accepted(ask_password(&anon, "alice.dev", "Alice Dev").await);
    assert_eq!(settle(&w).await, 0);
}

#[tokio::test]
async fn test_rcvm_005_the_login_id_goes_only_to_the_proven_address_of_a_single_match() {
    let w = world().await;
    let seen = mail_ready(&w).await;
    let anon = w.server.client();

    // Unproven address: the same answer, nothing sent.
    let unknown = accepted(ask_login_id(&anon, "Nobody At All", None).await);
    assert_eq!(
        accepted(ask_login_id(&anon, "Alice Dev", Some("Engineering")).await),
        unknown
    );
    assert_eq!(settle(&w).await, 0);

    verify_address(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    assert_eq!(
        accepted(ask_login_id(&anon, "Alice Dev", Some("Engineering")).await),
        unknown
    );
    assert_eq!(settle(&w).await, 1);
    let messages = received_messages(&seen);
    assert_eq!(messages.len(), 1);
    assert!(messages[0].contains("alice.dev"), "the mail carries the ID");
    // The answer said nothing of the ID: it is the one fixed answer.
    assert_eq!(unknown, json!({ "resendAfterSeconds": 60 }));

    // Another department is another person.
    w.server.clock.advance(61);
    accepted(ask_login_id(&anon, "Alice Dev", Some("Sales")).await);
    assert_eq!(settle(&w).await, 0);

    // Asking again within a minute sends nothing more; after it, one more.
    accepted(ask_login_id(&anon, "Alice Dev", None).await);
    assert_eq!(settle(&w).await, 1);
    accepted(ask_login_id(&anon, "Alice Dev", None).await);
    assert_eq!(settle(&w).await, 0);

    // Two people with one name cannot be told apart: nothing is sent to either.
    sqlx::query("UPDATE users SET name = 'Alice Dev' WHERE login_id = 'bob.dev'")
        .execute(&w.server.db)
        .await
        .unwrap();
    w.server.clock.advance(61);
    accepted(ask_login_id(&anon, "Alice Dev", None).await);
    assert_eq!(settle(&w).await, 0);
    assert_eq!(received_messages(&seen).len(), 2);
}

#[tokio::test]
async fn test_rcvm_006_daily_send_limits_end_silently_and_the_installation_state_shows_in_channels()
{
    let w = world().await;
    let anon = w.server.client();
    let channels = |server: &TestServer| {
        let client = server.client();
        async move {
            let settings: SignupSettingsResponse = expect(
                client.get("/v1/synapse-lab/signup-settings").await,
                StatusCode::OK,
            )
            .json();
            settings.recovery_channels
        }
    };
    assert_eq!(channels(&w.server).await, vec!["app".to_owned()]);
    let seen = mail_ready(&w).await;
    assert_eq!(channels(&w.server).await, vec!["email".to_owned()]);

    // The proof used one send of the account's five a day; four codes use the rest. Everything
    // after that is answered the same and mails nothing: a limit must not show up on the page.
    verify_address(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let mut answers = Vec::new();
    let mut mailed = 0;
    for _ in 0..7 {
        answers.push(accepted(
            ask_password(&anon, "alice.dev", "Alice Dev").await,
        ));
        mailed += settle(&w).await;
        w.server.clock.advance(61);
    }
    assert_eq!(mailed, 4);
    assert!(answers.windows(2).all(|pair| pair[0] == pair[1]));
}

#[tokio::test]
async fn test_rcvm_009_mail_recovery_works_only_while_email_is_the_method() {
    let w = world().await;
    let anon = w.server.client();
    // A connection on its own opens nothing: an administrator has to choose `email`.
    let seen = connect_mail(&w).await;
    refused(
        ask_password(&anon, "alice.dev", "Alice Dev").await,
        StatusCode::FORBIDDEN,
        "recovery_mail_unavailable",
    );

    choose_method(&w, "email").await;
    verify_address(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let settings: AdminTwoFactorSettingsDto =
        expect(w.admin.get(SETTINGS).await, StatusCode::OK).json();
    assert_eq!(settings.methods[1].verified_accounts, Some(1));
    assert!(settings.methods[1].eligible_accounts.unwrap() >= 2);

    // Leaving `email` drops the waiting code and what was not yet sent.
    let code = mailed_code(&w, &seen).await;
    w.server.clock.advance(61);
    accepted(ask_login_id(&anon, "Alice Dev", None).await);
    w.server.state().wait_recovery_requests_filed().await;
    choose_method(&w, "app").await;
    assert_eq!(w.server.run_mail_outbox().await, 0);
    assert_eq!(
        count(&w.server, "SELECT COUNT(*) FROM verification_codes").await,
        0
    );
    assert_eq!(
        count(
            &w.server,
            "SELECT COUNT(*) FROM mail_outbox WHERE failure = 'method_changed'"
        )
        .await,
        1
    );
    choose_method(&w, "email").await;
    refused(
        confirm(&anon, "alice.dev", &code, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
}

#[tokio::test]
async fn test_rcvm_007_the_entrances_have_limits_of_their_own() {
    let w = world().await;
    let seen = mail_ready(&w).await;
    verify_address(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let anon = w.server.client();
    limits_only(
        &w.server,
        &[
            (
                Entry::PasswordRecoveryMail,
                Scope::LoginId,
                Some(Rule {
                    max: 2,
                    window_secs: 3600,
                }),
            ),
            (
                Entry::PasswordRecoveryCode,
                Scope::LoginId,
                Some(Rule {
                    max: 3,
                    window_secs: 3600,
                }),
            ),
        ],
    );

    // Counted per ID whether or not the account exists; the third is refused alike for both.
    for id in ["alice.dev", "nobody.here"] {
        accepted(ask_password(&anon, id, "Alice Dev").await);
        accepted(ask_password(&anon, id, "Alice Dev").await);
        let blocked = refused(
            ask_password(&anon, id, "Alice Dev").await,
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_attempts",
        );
        assert!(
            blocked.details.unwrap()["retryAfterSeconds"]
                .as_u64()
                .unwrap()
                > 0
        );
    }
    // The code entrance counts apart from the asking one, and per ID: another ID is not blocked.
    for _ in 0..3 {
        refused(
            confirm(&anon, "alice.dev", "000000", NEW_PASSWORD).await,
            StatusCode::BAD_REQUEST,
            "recovery_code_invalid",
        );
    }
    refused(
        confirm(&anon, "alice.dev", "000000", NEW_PASSWORD).await,
        StatusCode::TOO_MANY_REQUESTS,
        "too_many_attempts",
    );
    refused(
        confirm(&anon, "nobody.here", "000000", NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    w.server.state().wait_recovery_requests_filed().await;
}
