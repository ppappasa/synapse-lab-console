//! Proof that an account's phone number is its holder's, by a code texted to it (issue #93,
//! ADR-0056 decision 11): who may ask, the code's life and tries, what drops the mark, and that
//! neither the number nor the code is kept in the clear (`TEST-PHONE-001` to `TEST-PHONE-005`).

use http::StatusCode;
use serde_json::json;
use synapse_lab_api::dto::*;
use synapse_lab_contract_tests::sms_fixtures::*;
use synapse_lab_contract_tests::two_factor_fixtures::*;
use synapse_lab_contract_tests::TestClient;

async fn alice(w: &World) -> TestClient {
    console_login(&w.server, "alice.dev", ALICE_PASSWORD).await
}

fn wrong(code: &str) -> String {
    format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000)
}

async fn confirm_refused(client: &TestClient, code: &str, remaining: Option<i64>) {
    let error = refused(
        client
            .post_json(PHONE_CONFIRM, &json!({ "code": code }))
            .await,
        StatusCode::BAD_REQUEST,
        "verification_code_invalid",
    );
    let left = error.details.and_then(|d| d["remainingAttempts"].as_i64());
    assert_eq!(left, remaining);
}

async fn confirm(client: &TestClient, code: &str) -> AdminAccountResponse {
    expect(
        client
            .post_json(PHONE_CONFIRM, &json!({ "code": code }))
            .await,
        StatusCode::OK,
    )
    .json()
}

#[tokio::test]
async fn test_phone_001_asking_needs_a_usable_gateway_a_number_and_an_unproven_one() {
    let w = world().await;
    let alice = alice(&w).await;
    let a = account(&alice).await;
    assert!(!a.phone_verification.verified && !a.phone_verification.available);
    assert!(a.phone_verification.pending.is_none());
    refused(
        alice.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::CONFLICT,
        "sms_unavailable",
    );

    let seen = sms_ready(&w).await;
    assert!(account(&alice).await.phone_verification.available);
    // Mail proof is a different thing and stays unavailable.
    assert!(!account(&alice).await.email_verification.available);

    // The bootstrapped administrator has no number at all.
    assert!(!account(&w.admin).await.phone_verification.available);
    refused(
        w.admin.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::CONFLICT,
        "phone_not_registered",
    );

    // A number the gateway's national format cannot write is refused before anything is queued.
    change_own_number(&alice, ALICE_PASSWORD, "+1 415 555 0100").await;
    refused(
        alice.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::CONFLICT,
        "unsupported_number",
    );
    let (queued,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM mail_outbox")
        .fetch_one(&w.server.db)
        .await
        .unwrap();
    assert_eq!(queued, 0);

    change_own_number(&alice, ALICE_PASSWORD, "010-1234-5678").await;
    let code = texted(&w, &alice, &seen).await;
    assert!(confirm(&alice, &code).await.phone_verification.verified);
    refused(
        alice.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::CONFLICT,
        "phone_already_verified",
    );
}

#[tokio::test]
async fn test_phone_002_the_code_reaches_the_number_and_proves_it_once() {
    let w = world().await;
    let seen = sms_ready(&w).await;
    let alice = alice(&w).await;

    let asked: ContactVerificationRequestResponse = expect(
        alice.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::ACCEPTED,
    )
    .json();
    assert_eq!(asked.resend_after_seconds, 60);
    let pending = account(&alice).await.phone_verification.pending.unwrap();
    assert_eq!(pending.delivery, "QUEUED");
    assert!(seen.lock().unwrap().is_empty());

    assert_eq!(w.server.run_sms_outbox().await, 1);
    let request = seen.lock().unwrap()[0].clone();
    let body: serde_json::Value = serde_json::from_str(&request.body).unwrap();
    assert_eq!(body["to"], NUMBER);
    assert!(body["id"].as_str().unwrap().starts_with("mob_"));
    assert_eq!(
        account(&alice)
            .await
            .phone_verification
            .pending
            .unwrap()
            .delivery,
        "SENT"
    );

    let code = texted_code(&request);
    let verified = confirm(&alice, &code).await;
    assert!(verified.phone_verification.verified);
    assert!(verified.phone_verification.pending.is_none());
    // Used up.
    confirm_refused(&alice, &code, None).await;
    refused(
        alice
            .post_json(PHONE_CONFIRM, &json!({ "code": "12ab" }))
            .await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );

    let actions: Vec<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT action, result, metadata_json FROM audit_logs \
         WHERE action LIKE 'account.phone%' ORDER BY rowid",
    )
    .fetch_all(&w.server.db)
    .await
    .unwrap();
    let names: Vec<&str> = actions.iter().map(|a| a.0.as_str()).collect();
    assert_eq!(
        names,
        [
            "account.phone_verification_request",
            "account.phone_verified",
            "account.phone_verification_failed",
        ]
    );
    for (_, _, metadata) in &actions {
        let metadata = metadata.clone().unwrap_or_default();
        assert!(!metadata.contains("1234") && !metadata.contains(&code));
    }
}

#[tokio::test]
async fn test_phone_003_five_wrong_tries_and_ten_minutes_end_a_code() {
    let w = world().await;
    let seen = sms_ready(&w).await;
    let alice = alice(&w).await;

    let code = texted(&w, &alice, &seen).await;
    // A second code a moment later is refused, and the first still works.
    refused(
        alice.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::TOO_MANY_REQUESTS,
        "too_many_attempts",
    );
    for left in [4, 3, 2, 1] {
        confirm_refused(&alice, &wrong(&code), Some(left)).await;
    }
    confirm_refused(&alice, &wrong(&code), None).await;
    confirm_refused(&alice, &code, None).await;

    w.server.clock.advance(61);
    let code = texted(&w, &alice, &seen).await;
    w.server.clock.advance(600);
    confirm_refused(&alice, &code, None).await;
    assert!(!account(&alice).await.phone_verification.verified);

    // A newer code replaces the one before it.
    let old = texted(&w, &alice, &seen).await;
    w.server.clock.advance(61);
    let new = texted(&w, &alice, &seen).await;
    if old != new {
        confirm_refused(&alice, &old, Some(4)).await;
    }
    assert!(confirm(&alice, &new).await.phone_verification.verified);
}

#[tokio::test]
async fn test_phone_004_another_number_drops_the_mark_and_another_spelling_keeps_it() {
    let w = world().await;
    let seen = sms_ready(&w).await;
    let alice = alice(&w).await;
    let code = texted(&w, &alice, &seen).await;
    confirm(&alice, &code).await;

    for same in ["+82 10-1234-5678", "(010) 1234 5678"] {
        change_own_number(&alice, ALICE_PASSWORD, same).await;
        assert!(account(&alice).await.phone_verification.verified, "{same}");
    }
    change_own_number(&alice, ALICE_PASSWORD, "010-2222-3333").await;
    assert!(!account(&alice).await.phone_verification.verified);

    // A code asked for but not sent is dropped when the number changes; one sent to the old number
    // cannot prove the new one.
    w.server.clock.advance(61);
    let old_code = texted(&w, &alice, &seen).await;
    w.server.clock.advance(61);
    expect(
        alice.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::ACCEPTED,
    );
    change_own_number(&alice, ALICE_PASSWORD, "010-4444-5555").await;
    assert_eq!(
        w.server.run_sms_outbox().await,
        0,
        "nothing is texted to the old number"
    );
    let (status, failure, sealed): (String, Option<String>, Option<String>) = sqlx::query_as(
        "SELECT status, failure, message_sealed FROM mail_outbox ORDER BY rowid DESC LIMIT 1",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    assert_eq!(status, "FAILED");
    assert_eq!(failure.as_deref(), Some("account_changed"));
    assert!(sealed.is_none());
    confirm_refused(&alice, &old_code, None).await;

    // A number an administrator enters is unproven.
    w.server.clock.advance(61);
    let code = texted(&w, &alice, &seen).await;
    confirm(&alice, &code).await;
    reauth(&w.admin).await;
    let path = format!("/admin/api/users/{}", w.alice_id);
    let detail: AdminUserDetailResponse = expect(w.admin.get(&path).await, StatusCode::OK).json();
    expect(
        w.admin
            .patch_json(
                &path,
                &json!({ "version": detail.version, "phone": "010-6666-7777" }),
            )
            .await,
        StatusCode::OK,
    );
    assert!(!account(&alice).await.phone_verification.verified);
}

#[tokio::test]
async fn test_phone_005_neither_the_number_nor_the_code_is_kept_in_the_clear() {
    let w = world().await;
    let seen = sms_ready(&w).await;
    let alice = alice(&w).await;
    expect(
        alice.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::ACCEPTED,
    );

    // Waiting in the queue, the message is sealed.
    let queued: String = sqlx::query_scalar("SELECT message_sealed FROM mail_outbox")
        .fetch_one(&w.server.db)
        .await
        .unwrap();
    assert!(!queued.contains("1234"));
    w.server.run_sms_outbox().await;
    let code = texted_code(&seen.lock().unwrap()[0]);

    let (code_mac, destination): (String, String) =
        sqlx::query_as("SELECT code_mac, destination_mac FROM verification_codes")
            .fetch_one(&w.server.db)
            .await
            .unwrap();
    assert!(code_mac.len() == 64 && destination.len() == 64 && !code_mac.contains(&code));
    confirm(&alice, &code).await;

    let (sealed, recipient): (Option<String>, String) =
        sqlx::query_as("SELECT message_sealed, recipient_mac FROM mail_outbox")
            .fetch_one(&w.server.db)
            .await
            .unwrap();
    assert!(sealed.is_none() && !recipient.contains("1234"));
    // The mark is a keyed hash too, kept after the code is used up.
    let (mark,): (String,) = sqlx::query_as("SELECT phone_verified_mac FROM users WHERE id = ?")
        .bind(&w.alice_id)
        .fetch_one(&w.server.db)
        .await
        .unwrap();
    assert_eq!(mark, destination);
}
