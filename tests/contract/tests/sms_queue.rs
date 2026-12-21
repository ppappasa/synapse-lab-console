//! Text messages on the send queue (issue #93, ADR-0056 decisions 8 to 10): a task of their own,
//! no repeated send on a guess, and the limits with the overall one set in the settings
//! (`TEST-SMSQ-001` to `TEST-SMSQ-008`).

use std::time::Duration;

use http::StatusCode;
use serde_json::{json, Value};
use synapse_lab_contract_tests::fake_gateway::{fake_gateway, GatewayAnswer};
use synapse_lab_contract_tests::sms_fixtures::*;
use synapse_lab_contract_tests::two_factor_fixtures::*;
use synapse_lab_contract_tests::TestClient;
use synapse_lab_domain::Clock;

async fn alice(w: &World) -> TestClient {
    console_login(&w.server, "alice.dev", ALICE_PASSWORD).await
}

async fn bob(w: &World) -> TestClient {
    console_login(&w.server, "bob.dev", BOB_PASSWORD).await
}

async fn ask(client: &TestClient) {
    expect(
        client.post_json(PHONE_REQUEST, &json!({})).await,
        StatusCode::ACCEPTED,
    );
}

/// Refused for a daily limit; returns the `Retry-After` seconds.
async fn over_limit(client: &TestClient) -> u64 {
    let resp = client.post_json(PHONE_REQUEST, &json!({})).await;
    let wait = resp
        .headers
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok());
    refused(resp, StatusCode::TOO_MANY_REQUESTS, "too_many_attempts");
    wait.expect("Retry-After")
}

/// `(status, attempts, failure)` of the newest row.
async fn newest_row(w: &World) -> (String, i64, Option<String>) {
    sqlx::query_as("SELECT status, attempts, failure FROM mail_outbox ORDER BY rowid DESC LIMIT 1")
        .fetch_one(&w.server.db)
        .await
        .unwrap()
}

/// Saves the gateway as it is with another daily limit.
async fn set_limit(w: &World, limit: i64) {
    reauth(&w.admin).await;
    let saved = sms_settings(&w.admin).await;
    expect(
        w.admin
            .put_json(
                SMS,
                &json!({
                    "version": saved.version,
                    "url": saved.url,
                    "bodyFormat": saved.body_format,
                    "jsonBody": saved.json_body,
                    "countryCode": saved.country_code,
                    "numberFormat": saved.number_format,
                    "dailyLimit": limit,
                    "reason": "Another limit"
                }),
            )
            .await,
        StatusCode::OK,
    );
}

#[tokio::test]
async fn test_smsq_001_each_channel_has_its_own_pass() {
    let w = world().await;
    let seen = sms_ready(&w).await;
    let alice = alice(&w).await;
    ask(&alice).await;
    // The mail pass leaves texts alone.
    assert_eq!(w.server.run_mail_outbox().await, 0);
    assert_eq!(newest_row(&w).await, ("QUEUED".into(), 0, None));
    assert_eq!(w.server.run_sms_outbox().await, 1);
    assert_eq!(newest_row(&w).await, ("SENT".into(), 1, None));
    let (channel, kind): (String, String) = sqlx::query_as("SELECT channel, kind FROM mail_outbox")
        .fetch_one(&w.server.db)
        .await
        .unwrap();
    assert_eq!(
        (channel.as_str(), kind.as_str()),
        ("SMS", "PHONE_VERIFICATION")
    );
    assert_eq!(w.server.run_sms_outbox().await, 0);
    assert_eq!(seen.lock().unwrap().len(), 1);

    let settings = sms_settings(&w.admin).await;
    assert_eq!(settings.messages_last_24_hours, 1);
    assert_eq!(settings.outbox.sent_last_24_hours, 1);
    let mail: synapse_lab_api::dto::AdminMailSettingsDto = expect(
        w.admin.get("/admin/api/settings/mail").await,
        StatusCode::OK,
    )
    .json();
    assert_eq!(mail.outbox.sent_last_24_hours, 0);
}

#[tokio::test]
async fn test_smsq_002_only_a_message_that_certainly_did_not_go_out_is_sent_again() {
    let w = world().await;
    let seen = sms_ready(&w).await;
    let alice = alice(&w).await;

    // Busy gateways and an unreachable one took nothing.
    for (port, code) in [
        (fake_gateway(GatewayAnswer::status(429)).0, "rejected"),
        (fake_gateway(GatewayAnswer::status(503)).0, "send_failed"),
        (closed_port(), "connect_failed"),
    ] {
        w.server.clock.advance(61);
        move_gateway(&w, port).await;
        ask(&alice).await;
        assert_eq!(w.server.run_sms_outbox().await, 1);
        assert_eq!(
            newest_row(&w).await,
            ("QUEUED".into(), 1, Some(code.into()))
        );
        // Not due yet.
        assert_eq!(w.server.run_sms_outbox().await, 0);
        // The message goes out once the gateway takes it again.
        let (port, taken) = fake_gateway(GatewayAnswer::status(200));
        move_gateway(&w, port).await;
        w.server.clock.advance(30);
        assert_eq!(w.server.run_sms_outbox().await, 1);
        assert_eq!(newest_row(&w).await, ("SENT".into(), 2, None));
        assert_eq!(taken.lock().unwrap().len(), 1);
    }
    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn test_smsq_003_every_other_failure_ends_the_message() {
    let w = world().await;
    sms_ready(&w).await;
    let alice = alice(&w).await;
    for (status, code) in [
        (500, "send_failed"),
        (400, "rejected"),
        (401, "auth_failed"),
    ] {
        w.server.clock.advance(61);
        let (port, taken) = fake_gateway(GatewayAnswer::status(status));
        move_gateway(&w, port).await;
        ask(&alice).await;
        assert_eq!(w.server.run_sms_outbox().await, 1);
        assert_eq!(
            newest_row(&w).await,
            ("FAILED".into(), 1, Some(code.into()))
        );
        w.server.clock.advance(600);
        assert_eq!(w.server.run_sms_outbox().await, 0);
        assert_eq!(taken.lock().unwrap().len(), 1, "{status}");
    }
}

#[tokio::test]
async fn test_smsq_004_a_text_left_sending_by_a_stopped_process_is_not_sent_again() {
    let w = world().await;
    let seen = sms_ready(&w).await;
    let alice = alice(&w).await;
    ask(&alice).await;
    // As a process that stopped between taking the row and recording the answer leaves it.
    sqlx::query("UPDATE mail_outbox SET status = 'SENDING', attempts = 1, next_attempt_at = ?")
        .bind(w.server.clock.now_unix() + 120)
        .execute(&w.server.db)
        .await
        .unwrap();
    assert_eq!(w.server.run_sms_outbox().await, 0);
    assert_eq!(newest_row(&w).await.0, "SENDING");
    w.server.clock.advance(121);
    assert_eq!(w.server.run_sms_outbox().await, 0);
    assert_eq!(
        newest_row(&w).await,
        ("FAILED".into(), 1, Some("interrupted".into()))
    );
    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn test_smsq_005_the_number_is_written_and_the_gateway_read_when_sending() {
    let w = world().await;
    sms_ready(&w).await;
    let alice = alice(&w).await;
    change_own_number(&alice, ALICE_PASSWORD, "+1 415 555 0100").await;
    // Queued while the gateway takes international numbers, then it wants the national form.
    sqlx::query("UPDATE sms_settings SET number_format = 'INTERNATIONAL'")
        .execute(&w.server.db)
        .await
        .unwrap();
    ask(&alice).await;
    sqlx::query("UPDATE sms_settings SET number_format = 'NATIONAL'")
        .execute(&w.server.db)
        .await
        .unwrap();
    assert_eq!(w.server.run_sms_outbox().await, 1);
    assert_eq!(
        newest_row(&w).await,
        ("FAILED".into(), 1, Some("unsupported_number".into()))
    );

    // Queued, then the gateway is removed.
    change_own_number(&alice, ALICE_PASSWORD, "010-1234-5678").await;
    w.server.clock.advance(61);
    ask(&alice).await;
    reauth(&w.admin).await;
    let saved = sms_settings(&w.admin).await;
    expect(
        w.admin
            .delete_json(SMS, &json!({ "version": saved.version, "reason": "Gone" }))
            .await,
        StatusCode::OK,
    );
    assert_eq!(w.server.run_sms_outbox().await, 1);
    assert_eq!(
        newest_row(&w).await,
        ("FAILED".into(), 1, Some("not_configured".into()))
    );
}

#[tokio::test]
async fn test_smsq_006_five_an_account_and_five_a_number_in_a_day() {
    let w = world().await;
    sms_ready(&w).await;
    let (alice, bob) = (alice(&w).await, bob(&w).await);
    // Alice and Bob signed up with the same number, written one way or another.
    change_own_number(&bob, BOB_PASSWORD, "+82 10 1234 5678").await;
    for _ in 0..3 {
        ask(&alice).await;
        w.server.clock.advance(61);
    }
    for _ in 0..2 {
        ask(&bob).await;
        w.server.clock.advance(61);
    }
    over_limit(&bob).await;

    // Another number is free for Bob, but Alice has two left of her own five.
    change_own_number(&bob, BOB_PASSWORD, "010-2222-3333").await;
    ask(&bob).await;
    change_own_number(&alice, ALICE_PASSWORD, "010-4444-5555").await;
    for _ in 0..2 {
        ask(&alice).await;
        w.server.clock.advance(61);
    }
    let wait = over_limit(&alice).await;
    assert!(wait > 0 && wait <= 24 * 3600);
}

#[tokio::test]
async fn test_smsq_007_the_overall_limit_is_a_setting_that_keeps_the_test_result() {
    let w = world().await;
    sms_ready(&w).await;
    let saved = sms_settings(&w.admin).await;
    assert_eq!(saved.daily_limit, 200);
    let tested_at = saved.tested_at.clone().expect("tested");

    reauth(&w.admin).await;
    for bad in [0, 10_001, -1] {
        let mut body = gateway_body(saved.version, 1);
        body["dailyLimit"] = json!(bad);
        let error = refused(
            w.admin.put_json(SMS, &body).await,
            StatusCode::BAD_REQUEST,
            "validation_error",
        );
        assert_eq!(error.details.unwrap()["field"], "dailyLimit");
    }

    set_limit(&w, 2).await;
    let limited = sms_settings(&w.admin).await;
    assert_eq!(limited.daily_limit, 2);
    assert_eq!(limited.tested_at.as_deref(), Some(tested_at.as_str()));
    assert!(limited.available);
    let audit: String = sqlx::query_scalar(
        "SELECT metadata_json FROM audit_logs WHERE action = 'settings.sms_update'",
    )
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    let audit: Value = serde_json::from_str(&audit).unwrap();
    assert_eq!(audit["changed"], json!(["dailyLimit"]));

    let (alice, bob) = (alice(&w).await, bob(&w).await);
    ask(&alice).await;
    ask(&bob).await;
    w.server.clock.advance(61);
    over_limit(&alice).await;
    set_limit(&w, 3).await;
    ask(&alice).await;
    // A limit below what was already sent stops new messages until enough have left the window:
    // the third of three, not the first.
    set_limit(&w, 1).await;
    w.server.clock.advance(61);
    let wait = over_limit(&bob).await;
    assert_eq!(wait, 24 * 3600 - 61);
    assert_eq!(sms_settings(&w.admin).await.messages_last_24_hours, 3);

    // Changing anything else still asks for a new test.
    reauth(&w.admin).await;
    let current = sms_settings(&w.admin).await;
    let changed = fake_gateway(GatewayAnswer::status(200)).0;
    let mut body = gateway_body(current.version, changed);
    body["dailyLimit"] = json!(5);
    expect(w.admin.put_json(SMS, &body).await, StatusCode::OK);
    let after = sms_settings(&w.admin).await;
    assert!(after.tested_at.is_none() && !after.available && after.daily_limit == 5);

    // Removing the gateway goes back to the usual limit.
    expect(
        w.admin
            .delete_json(SMS, &json!({ "version": after.version, "reason": "Gone" }))
            .await,
        StatusCode::OK,
    );
    assert_eq!(sms_settings(&w.admin).await.daily_limit, 200);
}

#[tokio::test]
async fn test_smsq_008_the_running_task_sends_what_is_queued() {
    let w = world().await;
    let seen = sms_ready(&w).await;
    let task = synapse_lab_api::mail_outbox::spawn_sms(w.server.state().clone());
    let alice = alice(&w).await;
    ask(&alice).await;
    for _ in 0..100 {
        if !seen.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    task.abort();
    assert_eq!(seen.lock().unwrap().len(), 1);
}
