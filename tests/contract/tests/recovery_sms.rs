//! Finding a forgotten password or login ID by text message on the open pages (issue #93,
//! ADR-0056 decision 12; `TEST-RCVS-001` to `TEST-RCVS-007`).
//!
//! The first step answers the same `202` whatever matched and does its work after the answer, so a
//! test waits for it with `wait_recovery_requests_filed` and then lets the text queue run.

use http::StatusCode;
use serde_json::{json, Value};
use synapse_lab_api::dto::*;
use synapse_lab_api::entry_limit::{Entry, Rule, Scope};
use synapse_lab_contract_tests::mail_fixtures::{choose_method, connect_mail};
use synapse_lab_contract_tests::sms_fixtures::*;
use synapse_lab_contract_tests::two_factor_fixtures::*;
use synapse_lab_contract_tests::{TestClient, TestResponse, TestServer};

const PASSWORD_SMS: &str = "/v1/synapse-lab/recovery/password/sms";
const PASSWORD_CONFIRM: &str = "/v1/synapse-lab/recovery/password/sms/confirm";
const LOGIN_ID_SMS: &str = "/v1/synapse-lab/recovery/login-id/sms";
const NEW_PASSWORD: &str = "BrandNewPass!2027";

async fn ask_password(c: &TestClient, login_id: &str, name: &str) -> TestResponse {
    c.post_json(PASSWORD_SMS, &json!({ "loginId": login_id, "name": name }))
        .await
}

async fn ask_login_id(c: &TestClient, name: &str, department: Option<&str>) -> TestResponse {
    c.post_json(
        LOGIN_ID_SMS,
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

/// A tested gateway with `sms` chosen as the verification method.
async fn sms_chosen(w: &World) -> Texts {
    let seen = sms_ready(w).await;
    choose_method(w, "sms").await;
    seen
}

/// Waits for the work done after the answer, then lets the text queue send what it holds.
async fn settle(w: &World) -> usize {
    w.server.state().wait_recovery_requests_filed().await;
    w.server.run_sms_outbox().await
}

async fn count(server: &TestServer, sql: &str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(&server.db).await.unwrap()
}

/// Asks for alice's code, sends it and returns the six digits that reached the gateway.
async fn recovery_code(w: &World, seen: &Texts) -> String {
    let before = seen.lock().unwrap().len();
    accepted(ask_password(&w.server.client(), "alice.dev", "Alice Dev").await);
    assert_eq!(settle(w).await, 1, "one text was queued and sent");
    let messages = seen.lock().unwrap();
    assert_eq!(messages.len(), before + 1);
    texted_code(messages.last().unwrap())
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

async fn channels(server: &TestServer) -> Vec<String> {
    let settings: SignupSettingsResponse = expect(
        server.client().get("/v1/synapse-lab/signup-settings").await,
        StatusCode::OK,
    )
    .json();
    settings.recovery_channels
}

#[tokio::test]
async fn test_rcvs_001_every_input_gets_the_same_answer_and_only_a_proven_number_is_texted() {
    let w = world().await;
    let anon = w.server.client();

    // Without the method the step is closed for everybody alike, a tested gateway included.
    let seen = sms_ready(&w).await;
    for resp in [
        ask_password(&anon, "alice.dev", "Alice Dev").await,
        ask_password(&anon, "nobody.here", "Nobody").await,
        ask_login_id(&anon, "Alice Dev", None).await,
        confirm(&anon, "alice.dev", "123456", NEW_PASSWORD).await,
    ] {
        refused(resp, StatusCode::FORBIDDEN, "recovery_sms_unavailable");
    }
    choose_method(&w, "sms").await;
    assert_eq!(channels(&w.server).await, vec!["sms".to_owned()]);
    // One method at a time: the mail step is closed.
    refused(
        anon.post_json(
            "/v1/synapse-lab/recovery/password/email",
            &json!({ "loginId": "alice.dev", "name": "Alice Dev" }),
        )
        .await,
        StatusCode::FORBIDDEN,
        "recovery_mail_unavailable",
    );

    // The number is on file but nobody proved it yet: the same answer, and nothing queued.
    let unknown = accepted(ask_password(&anon, "nobody.here", "Nobody").await);
    assert_eq!(
        accepted(ask_password(&anon, "alice.dev", "Alice Dev").await),
        unknown,
        "an account with an unproven number looks like no account"
    );
    assert_eq!(settle(&w).await, 0);
    assert_eq!(
        count(&w.server, "SELECT COUNT(*) FROM mail_outbox").await,
        0
    );

    verify_number(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    verify_number(&w, &seen, "bob.dev", BOB_PASSWORD).await;
    grant_role(&w.admin, &w.bob_id, ApiAdminRole::UserAdmin).await;
    w.server.state().wait_recovery_requests_filed().await;
    let queued_before = count(&w.server, "SELECT COUNT(*) FROM mail_outbox").await;

    let answers = [
        accepted(ask_password(&anon, "nobody.here", "Alice Dev").await),
        accepted(ask_password(&anon, "alice.dev", "Not Alice").await),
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
        seen.lock().unwrap().is_empty(),
        "the answer came before anything was sent"
    );
    assert_eq!(w.server.run_sms_outbox().await, 1);
    {
        let messages = seen.lock().unwrap();
        assert_eq!(messages.len(), 1);
        // It went to the number on file, which nobody typed on the page.
        assert!(messages[0].body.contains(NUMBER));
        assert!(text_of(&messages[0]).contains("비밀번호 재설정 인증번호"));
    }

    // Asking again at once is the same answer and sends nothing more.
    assert_eq!(
        accepted(ask_password(&anon, "alice.dev", "Alice Dev").await),
        matched
    );
    assert_eq!(settle(&w).await, 0);
    assert_eq!(seen.lock().unwrap().len(), 1);

    // A number the gateway's format cannot write ends as silently.
    sqlx::query("UPDATE sms_settings SET number_format = 'NATIONAL', country_code = '1'")
        .execute(&w.server.db)
        .await
        .unwrap();
    w.server.clock.advance(61);
    assert_eq!(
        accepted(ask_password(&anon, "alice.dev", "Alice Dev").await),
        matched
    );
    assert_eq!(settle(&w).await, 0);
}

#[tokio::test]
async fn test_rcvs_002_the_texted_code_sets_a_new_password_once_and_ends_every_session() {
    let w = world().await;
    let seen = sms_chosen(&w).await;
    verify_number(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let console = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;
    let anon = w.server.client();
    let code = recovery_code(&w, &seen).await;

    // A password the person already has is refused, and the code is not spent.
    let same = refused(
        confirm(&anon, "alice.dev", &code, ALICE_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
    assert_eq!(same.details.unwrap()["field"], "newPassword");

    let done: RecoveryPasswordChanged = expect(
        confirm(&anon, "Alice.Dev", &code, NEW_PASSWORD).await,
        StatusCode::OK,
    )
    .json();
    assert!(done.changed);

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
    assert_eq!(
        count(
            &w.server,
            "SELECT must_change_password FROM users WHERE login_id = 'alice.dev'"
        )
        .await,
        0
    );
    refused(
        confirm(&anon, "alice.dev", &code, "AnotherNewPass!2028").await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );

    // The audit says how and for whom, and holds no password, code or number.
    let metadata: String = sqlx::query_scalar(
        "SELECT metadata_json FROM audit_logs WHERE action = 'user.password_recovery'",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&metadata).unwrap(),
        json!({ "method": "sms" })
    );
    let queued: (Option<String>, String) = sqlx::query_as(
        "SELECT actor_id, metadata_json FROM audit_logs WHERE action = 'user.recovery_sms_queued'",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    assert!(queued.0.is_none(), "nobody signed in");
    assert_eq!(
        serde_json::from_str::<Value>(&queued.1).unwrap(),
        json!({ "kind": "PASSWORD_CODE" })
    );
    let everything: String = sqlx::query_scalar(
        "SELECT COALESCE(group_concat(action || COALESCE(metadata_json, ''), ' '), '') FROM audit_logs",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    for secret in [code.as_str(), NEW_PASSWORD, NUMBER] {
        assert!(!everything.contains(secret), "the audit holds {secret}");
    }
    // The finished message keeps facts only.
    let (sealed, failure): (Option<String>, Option<String>) = sqlx::query_as(
        "SELECT message_sealed, failure FROM mail_outbox WHERE kind = 'RECOVERY_PASSWORD_CODE_SMS'",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    assert!(sealed.is_none() && failure.is_none());
}

#[tokio::test]
async fn test_rcvs_003_a_code_is_tied_to_its_purpose_and_to_the_number_it_went_to() {
    let w = world().await;
    let seen = sms_chosen(&w).await;
    verify_number(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let anon = w.server.client();
    let alice = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;

    // A code that proves a number does not reset a password.
    let bob = console_login(&w.server, "bob.dev", BOB_PASSWORD).await;
    let proof = texted(&w, &bob, &seen).await;
    refused(
        confirm(&anon, "bob.dev", &proof, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    // And the reverse.
    w.server.clock.advance(61);
    let recovery = recovery_code(&w, &seen).await;
    refused(
        alice
            .post_json(PHONE_CONFIRM, &json!({ "code": recovery }))
            .await,
        StatusCode::BAD_REQUEST,
        "verification_code_invalid",
    );

    // Five wrong tries delete the code.
    for _ in 0..5 {
        refused(
            confirm(&anon, "alice.dev", &wrong(&recovery), NEW_PASSWORD).await,
            StatusCode::BAD_REQUEST,
            "recovery_code_invalid",
        );
    }
    refused(
        confirm(&anon, "alice.dev", &recovery, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );

    // Ten minutes end one too.
    w.server.clock.advance(61);
    let stale = recovery_code(&w, &seen).await;
    w.server.clock.advance(601);
    refused(
        confirm(&anon, "alice.dev", &stale, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );

    // A code texted to the old number dies when the number changes, and the new one is unproven.
    w.server.clock.advance(24 * 3600);
    let alice = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;
    let fresh = recovery_code(&w, &seen).await;
    change_own_number(&alice, ALICE_PASSWORD, "010-5555-6666").await;
    refused(
        confirm(&anon, "alice.dev", &fresh, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );
    w.server.clock.advance(61);
    accepted(ask_password(&anon, "alice.dev", "Alice Dev").await);
    assert_eq!(settle(&w).await, 0);
}

#[tokio::test]
async fn test_rcvs_004_the_login_id_goes_only_to_the_proven_number_of_a_single_match() {
    let w = world().await;
    let seen = sms_chosen(&w).await;
    let anon = w.server.client();

    let unknown = accepted(ask_login_id(&anon, "Nobody At All", None).await);
    assert_eq!(
        accepted(ask_login_id(&anon, "Alice Dev", Some("Engineering")).await),
        unknown
    );
    assert_eq!(settle(&w).await, 0);

    verify_number(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    assert_eq!(
        accepted(ask_login_id(&anon, "Alice Dev", Some("Engineering")).await),
        unknown
    );
    assert_eq!(settle(&w).await, 1);
    {
        let messages = seen.lock().unwrap();
        assert_eq!(messages.len(), 1);
        assert_eq!(
            text_of(&messages[0]),
            "[Synapse Lab] 로그인 아이디: alice.dev"
        );
    }
    assert_eq!(unknown, json!({ "resendAfterSeconds": 60 }));

    // Another department is another person, and asking again within a minute sends nothing more.
    w.server.clock.advance(61);
    accepted(ask_login_id(&anon, "Alice Dev", Some("Sales")).await);
    assert_eq!(settle(&w).await, 0);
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
    assert_eq!(seen.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn test_rcvs_005_daily_send_limits_end_silently() {
    let w = world().await;
    let seen = sms_chosen(&w).await;
    let anon = w.server.client();

    // The proof used one of the account's five a day; four codes use the rest. Everything after
    // that is answered the same and texts nothing.
    verify_number(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let mut answers = Vec::new();
    let mut texted = 0;
    for _ in 0..7 {
        answers.push(accepted(
            ask_password(&anon, "alice.dev", "Alice Dev").await,
        ));
        texted += settle(&w).await;
        w.server.clock.advance(61);
    }
    assert_eq!(texted, 4);
    assert!(answers.windows(2).all(|pair| pair[0] == pair[1]));

    // The overall limit of the SMS settings ends the same way.
    w.server.clock.advance(24 * 3600);
    sqlx::query("UPDATE sms_settings SET daily_limit = 1")
        .execute(&w.server.db)
        .await
        .unwrap();
    accepted(ask_password(&anon, "alice.dev", "Alice Dev").await);
    assert_eq!(settle(&w).await, 1);
    w.server.clock.advance(61);
    assert_eq!(
        accepted(ask_login_id(&anon, "Alice Dev", None).await),
        json!({ "resendAfterSeconds": 60 })
    );
    assert_eq!(settle(&w).await, 0);
}

/// Starts from no limit on the three text entrances, then sets exactly the ones a test is about.
fn limits_only(server: &TestServer, set: &[(Entry, Scope, Option<Rule>)]) {
    let limiter = &server.state().entry_limiter;
    for entry in [
        Entry::PasswordRecoverySms,
        Entry::LoginIdRecoverySms,
        Entry::PasswordRecoverySmsCode,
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
async fn test_rcvs_006_the_entrances_have_limits_of_their_own() {
    let w = world().await;
    sms_chosen(&w).await;
    let anon = w.server.client();
    let rule = |max| {
        Some(Rule {
            max,
            window_secs: 3600,
        })
    };
    limits_only(
        &w.server,
        &[
            (Entry::PasswordRecoverySms, Scope::LoginId, rule(2)),
            (Entry::LoginIdRecoverySms, Scope::LoginId, rule(1)),
            (Entry::PasswordRecoverySmsCode, Scope::LoginId, rule(3)),
        ],
    );

    // Counted per ID whether or not the account exists.
    for id in ["alice.dev", "nobody.here"] {
        accepted(ask_password(&anon, id, "Alice Dev").await);
        accepted(ask_password(&anon, id, "Alice Dev").await);
        refused(
            ask_password(&anon, id, "Alice Dev").await,
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_attempts",
        );
    }
    accepted(ask_login_id(&anon, "Alice Dev", None).await);
    refused(
        ask_login_id(&anon, "Alice Dev", None).await,
        StatusCode::TOO_MANY_REQUESTS,
        "too_many_attempts",
    );
    // Typing a code counts apart from asking for one.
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
    w.server.state().wait_recovery_requests_filed().await;
}

#[tokio::test]
async fn test_rcvs_007_text_recovery_works_only_while_sms_is_the_method() {
    let w = world().await;
    let anon = w.server.client();

    // A method with no tested gateway cannot be chosen.
    reauth(&w.admin).await;
    let current: AdminTwoFactorSettingsDto =
        expect(w.admin.get(SETTINGS).await, StatusCode::OK).json();
    refused(
        w.admin
            .put_json(
                SETTINGS,
                &json!({ "version": current.version, "method": "sms", "reason": "Too early" }),
            )
            .await,
        StatusCode::CONFLICT,
        "verification_method_unavailable",
    );

    let seen = sms_chosen(&w).await;
    verify_number(&w, &seen, "alice.dev", ALICE_PASSWORD).await;
    let settings: AdminTwoFactorSettingsDto =
        expect(w.admin.get(SETTINGS).await, StatusCode::OK).json();
    assert_eq!(settings.effective_method, "sms");
    let sms = &settings.methods[2];
    assert!(sms.available);
    assert_eq!(sms.verified_accounts, Some(1));
    assert!(sms.eligible_accounts.unwrap() >= 2);

    // A number being proven when the method is left is not a recovery: its code stays.
    let bob = console_login(&w.server, "bob.dev", BOB_PASSWORD).await;
    let bobs_proof = texted(&w, &bob, &seen).await;
    let code = recovery_code(&w, &seen).await;
    w.server.clock.advance(61);
    accepted(ask_login_id(&anon, "Alice Dev", None).await);
    w.server.state().wait_recovery_requests_filed().await;

    connect_mail(&w).await;
    choose_method(&w, "email").await;
    assert_eq!(w.server.run_sms_outbox().await, 0);
    assert_eq!(
        count(
            &w.server,
            "SELECT COUNT(*) FROM verification_codes WHERE purpose = 'password_recovery'"
        )
        .await,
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
    expect(
        bob.post_json(PHONE_CONFIRM, &json!({ "code": bobs_proof }))
            .await,
        StatusCode::OK,
    );

    // Proven numbers are kept, and the old code is gone.
    choose_method(&w, "sms").await;
    let settings: AdminTwoFactorSettingsDto =
        expect(w.admin.get(SETTINGS).await, StatusCode::OK).json();
    assert_eq!(settings.methods[2].verified_accounts, Some(2));
    refused(
        confirm(&anon, "alice.dev", &code, NEW_PASSWORD).await,
        StatusCode::BAD_REQUEST,
        "recovery_code_invalid",
    );

    // Saving the gateway again clears its test, so the app applies until it passes another.
    reauth(&w.admin).await;
    expect(
        w.admin.put_json(SMS, &gateway_body(1, closed_port())).await,
        StatusCode::OK,
    );
    assert_eq!(channels(&w.server).await, vec!["app".to_owned()]);
    refused(
        ask_password(&anon, "alice.dev", "Alice Dev").await,
        StatusCode::FORBIDDEN,
        "recovery_sms_unavailable",
    );
}
