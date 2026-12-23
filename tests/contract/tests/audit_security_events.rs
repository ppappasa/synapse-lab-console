//! What the audit log keeps about refused attempts (issue #137, ADR-0058; `TEST-AUDIT-001` to
//! `TEST-AUDIT-007`): wrong passwords, the lock they lead to and `403` answers to signed-in
//! callers, without anything the caller typed and without their address.

use http::{Method, StatusCode};
use serde_json::{json, Value};
use synapse_lab_api::dto::*;
use synapse_lab_contract_tests::two_factor_fixtures::*;
use synapse_lab_contract_tests::{TestClient, TestResponse};

const APP_LOGIN: &str = "/v1/synapse-lab/auth/login";
const CONSOLE_LOGIN: &str = "/admin/api/auth/login";
const WRONG: &str = "Wrong-guess-4471";

#[derive(Debug, sqlx::FromRow)]
struct Entry {
    actor_id: Option<String>,
    target_type: String,
    target_id: Option<String>,
    client_ip: Option<String>,
    result: String,
    metadata_json: Option<String>,
}

impl Entry {
    fn meta(&self) -> Value {
        self.metadata_json
            .as_deref()
            .map_or(Value::Null, |m| serde_json::from_str(m).unwrap())
    }
}

async fn entries(w: &World, action: &str) -> Vec<Entry> {
    sqlx::query_as(
        "SELECT actor_id, target_type, target_id, client_ip, result, metadata_json \
         FROM audit_logs WHERE action = ? ORDER BY rowid",
    )
    .bind(action)
    .fetch_all(&w.server.db)
    .await
    .unwrap()
}

/// Sign-ins that failed, leaving out the successful ones of the same action.
async fn failures(w: &World, action: &str) -> Vec<Entry> {
    let mut all = entries(w, action).await;
    all.retain(|e| e.result == "FAILURE");
    all
}

async fn login(
    client: &TestClient,
    path: &str,
    ip: &str,
    id: &str,
    password: &str,
) -> TestResponse {
    client
        .post_json_with_headers(
            path,
            &json!({ "loginId": id, "password": password }),
            &[("x-forwarded-for", ip)],
        )
        .await
}

async fn assert_nothing_typed_is_kept(w: &World) {
    let kept: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_logs WHERE COALESCE(metadata_json, '') LIKE ?1 \
         OR COALESCE(target_id, '') LIKE ?1 OR COALESCE(metadata_json, '') LIKE '%nobody.here%' \
         OR COALESCE(target_id, '') LIKE '%nobody.here%' OR client_ip LIKE '%198.51.100.%'",
    )
    .bind(format!("%{WRONG}%"))
    .fetch_one(&w.server.db)
    .await
    .unwrap();
    assert_eq!(kept, 0);
}

#[tokio::test]
async fn test_audit_001_each_wrong_app_password_is_kept_and_the_lock_once() {
    let w = world().await;
    let anon = w.server.client();
    for n in 1..=5 {
        refused(
            login(&anon, APP_LOGIN, "198.51.100.1", "alice.dev", WRONG).await,
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
        );
        let seen = failures(&w, "auth.login").await;
        assert_eq!(seen.len(), n);
        let last = &seen[n - 1];
        // Nobody has signed in, so there is no actor; the account guessed at is the target.
        assert_eq!(last.actor_id, None);
        assert_eq!(last.target_type, "user");
        assert_eq!(last.target_id.as_deref(), Some(w.alice_id.as_str()));
        assert_eq!(last.client_ip, None);
        assert_eq!(last.meta(), json!({ "attempts": n, "locked": n == 5 }));
    }
    let locks = entries(&w, "auth.locked").await;
    assert_eq!(locks.len(), 1);
    assert_eq!(locks[0].result, "FAILURE");
    assert_eq!(locks[0].target_id.as_deref(), Some(w.alice_id.as_str()));
    assert_eq!(locks[0].meta()["attempts"], 5);
    assert!(locks[0].meta()["lockedUntil"].is_string());

    // While it is locked the password is not even checked, and nothing is written.
    refused(
        login(&anon, APP_LOGIN, "198.51.100.1", "alice.dev", WRONG).await,
        StatusCode::TOO_MANY_REQUESTS,
        "too_many_attempts",
    );
    assert_eq!(failures(&w, "auth.login").await.len(), 5);

    // The next wrong password after the lock ran out locks again, which is a new lock.
    w.server.clock.advance(15 * 60 + 1);
    refused(
        login(&anon, APP_LOGIN, "198.51.100.1", "alice.dev", WRONG).await,
        StatusCode::UNAUTHORIZED,
        "invalid_credentials",
    );
    assert_eq!(failures(&w, "auth.login").await.len(), 6);
    assert_eq!(entries(&w, "auth.locked").await.len(), 2);
    assert_nothing_typed_is_kept(&w).await;
}

#[tokio::test]
async fn test_audit_002_an_unknown_login_id_leaves_nothing() {
    let w = world().await;
    let anon = w.server.client();
    let count = || async {
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM audit_logs")
            .fetch_one(&w.server.db)
            .await
            .unwrap()
    };
    let before = count().await;
    for path in [APP_LOGIN, CONSOLE_LOGIN] {
        refused(
            login(&anon, path, "198.51.100.1", "nobody.here", WRONG).await,
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
        );
    }
    assert_eq!(count().await, before);
}

#[tokio::test]
async fn test_audit_003_console_failures_are_kept_five_per_account_and_address() {
    let w = world().await;
    w.server.state().entry_limiter.set_enabled(true);
    let anon = w.server.client();
    let guess = |ip: &'static str| {
        let anon = &anon;
        async move {
            refused(
                login(anon, CONSOLE_LOGIN, ip, "alice.dev", WRONG).await,
                StatusCode::UNAUTHORIZED,
                "invalid_credentials",
            );
        }
    };
    for _ in 0..8 {
        guess("198.51.100.1").await;
    }
    let seen = failures(&w, "admin.login").await;
    assert_eq!(seen.len(), 5);
    assert_eq!(seen[0].actor_id, None);
    assert_eq!(seen[0].target_id.as_deref(), Some(w.alice_id.as_str()));
    assert_eq!(seen[0].client_ip, None);
    assert_eq!(seen[0].metadata_json, None);

    // Another address is counted apart, and so is the same one later.
    guess("198.51.100.2").await;
    assert_eq!(failures(&w, "admin.login").await.len(), 6);
    w.server.clock.advance(15 * 60 + 1);
    guess("198.51.100.1").await;
    assert_eq!(failures(&w, "admin.login").await.len(), 7);
    // The console has no account lock (ADR-0052).
    assert!(entries(&w, "auth.locked").await.is_empty());
    assert_nothing_typed_is_kept(&w).await;
}

#[tokio::test]
async fn test_audit_004_a_wrong_current_password_in_the_app_names_its_session_holder() {
    let w = world().await;
    refused(
        w.alice
            .post_json(
                "/v1/synapse-lab/auth/password",
                &json!({ "currentPassword": WRONG, "newPassword": "AnotherStrongPass!31" }),
            )
            .await,
        StatusCode::UNAUTHORIZED,
        "invalid_credentials",
    );
    let seen = failures(&w, "auth.password_check").await;
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].actor_id.as_deref(), Some(w.alice_id.as_str()));
    assert_eq!(seen[0].meta(), json!({ "attempts": 1, "locked": false }));
    assert_nothing_typed_is_kept(&w).await;
}

#[tokio::test]
async fn test_audit_005_a_refused_request_of_a_signed_in_caller_is_kept_once_in_ten_minutes() {
    let w = world().await;
    let member = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;
    let secret = "/admin/api/audit-logs?q=typed-secret";
    for _ in 0..3 {
        refused(member.get(secret).await, StatusCode::FORBIDDEN, "forbidden");
    }
    let seen = entries(&w, "access.denied").await;
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].actor_id.as_deref(), Some(w.alice_id.as_str()));
    assert_eq!(seen[0].target_type, "route");
    assert_eq!(seen[0].target_id.as_deref(), Some("/admin/api/audit-logs"));
    assert_eq!(seen[0].result, "DENIED");
    assert_eq!(seen[0].client_ip, None);
    assert_eq!(
        seen[0].meta(),
        json!({ "method": "GET", "code": "forbidden" })
    );

    // The route is kept by its shape, not by the path that was asked.
    let path = format!("/admin/api/users/{}", w.bob_id);
    refused(member.get(&path).await, StatusCode::FORBIDDEN, "forbidden");
    let seen = entries(&w, "access.denied").await;
    assert_eq!(seen.len(), 2);
    assert_eq!(seen[1].target_id.as_deref(), Some("/admin/api/users/:id"));

    // A request refused before its handler, for the missing CSRF header, counts too.
    let signed_in = expect(
        login(
            &w.server.client(),
            CONSOLE_LOGIN,
            "198.51.100.1",
            "alice.dev",
            ALICE_PASSWORD,
        )
        .await,
        StatusCode::OK,
    );
    let forged = w
        .server
        .client()
        .with_admin_session(signed_in.extract_cookie_pair().unwrap(), None);
    refused(
        forged
            .request(Method::POST, "/admin/api/auth/logout", None)
            .await,
        StatusCode::FORBIDDEN,
        "csrf_invalid",
    );
    let seen = entries(&w, "access.denied").await;
    assert_eq!(seen.len(), 3);
    assert_eq!(seen[2].meta()["code"], "csrf_invalid");

    // The linked client's refusals are kept the same way.
    sqlx::query("UPDATE users SET skill_access_revoked_at = '1' WHERE id = ?")
        .bind(&w.alice_id)
        .execute(&w.server.db)
        .await
        .unwrap();
    for _ in 0..2 {
        refused(
            w.alice.get("/v1/synapse-lab/skills").await,
            StatusCode::FORBIDDEN,
            "skill_access_denied",
        );
    }
    let seen = entries(&w, "access.denied").await;
    assert_eq!(seen.len(), 4);
    assert_eq!(seen[3].target_id.as_deref(), Some("/v1/synapse-lab/skills"));

    w.server.clock.advance(10 * 60 + 1);
    let member = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;
    refused(member.get(secret).await, StatusCode::FORBIDDEN, "forbidden");
    assert_eq!(entries(&w, "access.denied").await.len(), 5);

    // A `403` to someone who has not signed in is not one of these.
    sqlx::query("UPDATE users SET status = 'REVOKED' WHERE id = ?")
        .bind(&w.bob_id)
        .execute(&w.server.db)
        .await
        .unwrap();
    refused(
        login(
            &w.server.client(),
            APP_LOGIN,
            "198.51.100.1",
            "bob.dev",
            BOB_PASSWORD,
        )
        .await,
        StatusCode::FORBIDDEN,
        "account_revoked",
    );
    assert_eq!(entries(&w, "access.denied").await.len(), 5);
}

#[tokio::test]
async fn test_audit_006_the_list_filters_by_result_and_finds_an_account_by_its_login_id() {
    let w = world().await;
    let member = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;
    refused(
        member.get("/admin/api/audit-logs").await,
        StatusCode::FORBIDDEN,
        "forbidden",
    );
    refused(
        login(
            &w.server.client(),
            APP_LOGIN,
            "198.51.100.1",
            "bob.dev",
            WRONG,
        )
        .await,
        StatusCode::UNAUTHORIZED,
        "invalid_credentials",
    );
    let list = |query: &str| {
        let path = format!("/admin/api/audit-logs?{query}");
        let admin = &w.admin;
        async move { expect(admin.get(&path).await, StatusCode::OK).json::<AuditLogListResponse>() }
    };
    let failed = list("outcome=failure").await;
    assert_eq!(failed.total, 1);
    assert_eq!(failed.items[0].action, "auth.login");
    assert_eq!(failed.items[0].actor_id, None);
    assert_eq!(failed.items[0].target_name.as_deref(), Some("bob.dev"));
    let denied = list("outcome=denied").await;
    assert_eq!(denied.total, 1);
    assert_eq!(denied.items[0].action, "access.denied");
    assert_eq!(list("outcome=revoked").await.total, 0);
    // The failed sign-in has no actor, so the search has to find it by the account it was at.
    assert_eq!(list("outcome=failure&q=BOB.DEV").await.total, 1);
    refused(
        w.admin.get("/admin/api/audit-logs?outcome=other").await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
}

#[tokio::test]
async fn test_audit_007_the_list_filters_by_category_and_every_entry_says_its_own() {
    let w = world().await;
    let member = console_login(&w.server, "alice.dev", ALICE_PASSWORD).await;
    refused(
        member.get("/admin/api/audit-logs").await,
        StatusCode::FORBIDDEN,
        "forbidden",
    );
    // Their codes start like a sign-in, but they are about the account.
    for action in ["admin.avatar.update", "auth.password_change"] {
        seed_action(&w, action).await;
    }
    // One from an older release that no category covers.
    seed_action(&w, "retired.thing").await;

    let list = |query: String| {
        let path = format!("/admin/api/audit-logs?{query}");
        let admin = &w.admin;
        async move { expect(admin.get(&path).await, StatusCode::OK).json::<AuditLogListResponse>() }
    };
    let all = list(String::new()).await;
    assert!(all.next_cursor.is_none(), "the fixture fits on one page");
    let mut sorted = 0;
    for category in [
        AuditCategory::Login,
        AuditCategory::Account,
        AuditCategory::Skill,
        AuditCategory::Group,
        AuditCategory::Settings,
    ] {
        let found = list(format!("category={}", category.as_str())).await;
        // What the filter finds is what the entries of the whole list call themselves.
        let ids = |items: &[AuditLogItemDto]| {
            items
                .iter()
                .filter(|i| i.category == Some(category))
                .map(|i| i.id.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(ids(&found.items), ids(&all.items), "{category:?}");
        assert_eq!(found.items.len() as u64, found.total, "{category:?}");
        assert_eq!(ids(&found.items).len(), found.items.len(), "{category:?}");
        sorted += found.total;
    }
    let unsorted: Vec<_> = all.items.iter().filter(|i| i.category.is_none()).collect();
    assert_eq!(unsorted.len(), 1);
    assert_eq!(unsorted[0].action, "retired.thing");
    assert_eq!(sorted + 1, all.total);

    let account = list("category=account".to_owned()).await;
    for action in ["admin.avatar.update", "auth.password_change"] {
        assert!(account.items.iter().any(|i| i.action == action), "{action}");
    }
    // With the other filters: the refused member request is a sign-in matter, and only that.
    assert_eq!(list("category=login&outcome=denied".into()).await.total, 1);
    assert_eq!(list("category=skill&outcome=denied".into()).await.total, 0);
    refused(
        w.admin.get("/admin/api/audit-logs?category=other").await,
        StatusCode::BAD_REQUEST,
        "validation_error",
    );
}

async fn seed_action(w: &World, action: &str) {
    sqlx::query(
        "INSERT INTO audit_logs (id, created_at, action, target_type, result) \
         VALUES (?, '2026-12-01T00:00:00Z', ?, 'user', 'SUCCESS')",
    )
    .bind(format!("aud_{action}"))
    .bind(action)
    .execute(&w.server.db)
    .await
    .unwrap();
}
