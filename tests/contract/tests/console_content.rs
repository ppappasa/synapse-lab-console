//! Reading shared skills in the console (ADR-0061): every signed-in account sees what its own
//! linked client would show it, and nothing more, whatever its roles.

use http::StatusCode;
use synapse_lab_api::dto::*;
use synapse_lab_api::error::ErrorBody;
use synapse_lab_contract_tests::skill_fixtures::{
    approve_version, build_valid_bundle_archive, setup_admin_and_users, ActiveUser,
};
use synapse_lab_contract_tests::{TestClient, TestResponse, TestServer};
use synapse_lab_skill_package::sha256_hex;

const CONTENT: &str = "/admin/api/content/skills";
const MARKER: &str = "CONSOLE_CONTENT_PLAINTEXT_MARKER";

fn expect_error(resp: &TestResponse, status: StatusCode, code: &str, what: &str) {
    let body = String::from_utf8_lossy(&resp.body);
    assert_eq!(resp.status, status, "{what}: {body}");
    assert_eq!(resp.json::<ErrorBody>().code, code, "{what}");
}

async fn console_login(server: &TestServer, login_id: &str, password: &str) -> TestClient {
    let resp = server
        .client()
        .post_json(
            "/admin/api/auth/login",
            &AdminLoginRequest {
                login_id: login_id.into(),
                password: password.into(),
            },
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    let cookie = resp.extract_cookie_pair().unwrap();
    let me: AdminMeResponse = resp.json();
    server
        .client()
        .with_admin_session(cookie, Some(me.csrf_token))
}

/// Uploads a skill for `groups` (or everyone) and leaves it waiting for approval.
async fn upload(client: &TestClient, name: &str, groups: Option<Vec<String>>) -> (String, String) {
    let reserve = client
        .post_json(
            "/v1/synapse-lab/skills/uploads",
            &SkillUploadReserveRequest {
                name: name.into(),
                target_scope: groups.as_ref().map(|_| ApiSkillScope::Groups),
                target_group_ids: groups,
                ..Default::default()
            },
        )
        .await;
    assert_eq!(
        reserve.status,
        StatusCode::CREATED,
        "{}",
        String::from_utf8_lossy(&reserve.body)
    );
    let res: SkillUploadReserveResponse = reserve.json();
    let archive = build_valid_bundle_archive(
        &res.skill_id,
        &res.version_id,
        name,
        &format!("#!/bin/sh\necho {MARKER}\n"),
    );
    let base = format!("/v1/synapse-lab/skills/uploads/{}", res.upload_id);
    let put = client
        .put_bytes(&format!("{base}/content"), archive.clone())
        .await;
    assert_eq!(put.status, StatusCode::NO_CONTENT);
    let fin = client
        .post_json(
            &format!("{base}/finalize"),
            &SkillUploadFinalizeRequest {
                archive_sha256: sha256_hex(&archive),
                compressed_bytes: archive.len() as u64,
                release_notes: None,
            },
        )
        .await;
    assert_eq!(fin.status, StatusCode::OK);
    (res.skill_id, res.version_id)
}

struct World {
    server: TestServer,
    admin: TestClient,
    alice: ActiveUser,
    alice_app: TestClient,
    bob: ActiveUser,
    /// Bob's console session: an approved user without any role.
    bob_console: TestClient,
}

async fn world() -> World {
    let server = TestServer::spawn().await;
    let (admin, alice, bob) = setup_admin_and_users(&server).await;
    let alice_app = server
        .client()
        .with_bearer(alice.session.access_token.clone());
    let bob_console = console_login(&server, "bob.dev", "BobSkillPass!2026").await;
    World {
        server,
        admin,
        alice,
        alice_app,
        bob,
        bob_console,
    }
}

async fn names(client: &TestClient) -> Vec<String> {
    let resp = client.get(&format!("{CONTENT}?sort=name")).await;
    assert_eq!(resp.status, StatusCode::OK);
    let list: SkillListResponse = resp.json();
    list.items.into_iter().map(|s| s.name).collect()
}

async fn file_views(server: &TestServer, actor: &str) -> i64 {
    let (count,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM audit_logs WHERE action = 'skill.file_view' AND actor_id = ?",
    )
    .bind(actor)
    .fetch_one(&server.db)
    .await
    .unwrap();
    count
}

async fn script_path(client: &TestClient, base: &str) -> String {
    let files: SkillFilesResponse = client.get(&format!("{base}/files")).await.json();
    files
        .skills
        .iter()
        .flat_map(|s| &s.files)
        .find(|f| f.path.ends_with(".sh"))
        .expect("script in the bundle")
        .path
        .clone()
}

/// TEST-CONTENT-001: a user without a role lists, opens and reads an approved skill in the
/// console, and only the read of a file is audited, as the reader.
#[tokio::test]
async fn test_content_001_user_reads_an_approved_skill_with_audit() {
    let w = world().await;
    let (skill, version) = upload(&w.alice_app, "drawing-check", None).await;
    let base = format!("{CONTENT}/{skill}/versions/{version}");

    // Waiting for approval: it does not exist for anyone else, the system administrator included.
    for client in [&w.bob_console, &w.admin] {
        assert!(names(client).await.is_empty());
        for path in [
            format!("{CONTENT}/{skill}"),
            format!("{base}/files"),
            format!("{base}/files/content?path=x"),
        ] {
            expect_error(
                &client.get(&path).await,
                StatusCode::NOT_FOUND,
                "not_found",
                &path,
            );
        }
    }

    approve_version(&w.admin, &skill, &version).await;
    assert_eq!(names(&w.bob_console).await, ["drawing-check"]);
    let detail: SkillDetailResponse = w
        .bob_console
        .get(&format!("{CONTENT}/{skill}"))
        .await
        .json();
    assert!(!detail.can_manage);
    assert_eq!(detail.versions.len(), 1);

    let path = script_path(&w.bob_console, &base).await;
    assert_eq!(file_views(&w.server, &w.bob.id).await, 0);
    let read = w
        .bob_console
        .get(&format!("{base}/files/content?path={path}"))
        .await;
    assert_eq!(read.status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&read.body).contains(MARKER));
    assert_eq!(file_views(&w.server, &w.bob.id).await, 1);

    // Reading is not a download, and an unknown sort is refused as in the app.
    let after: SkillDetailResponse = w
        .bob_console
        .get(&format!("{CONTENT}/{skill}"))
        .await
        .json();
    assert_eq!(after.stats.download_count, detail.stats.download_count);
    expect_error(
        &w.bob_console.get(&format!("{CONTENT}?sort=size")).await,
        StatusCode::UNPROCESSABLE_ENTITY,
        "validation_error",
        "unknown sort",
    );
}

/// TEST-CONTENT-002: group scope, a blocked version and switched-off skill access hold in the
/// console, and only a console cookie opens these routes.
#[tokio::test]
async fn test_content_002_scope_block_and_access_rules_hold() {
    let w = world().await;
    let group: GroupDetailResponse = w
        .admin
        .post_json(
            "/admin/api/groups",
            &GroupCreateRequest {
                name: "Design".into(),
                description: None,
                leader_user_id: Some(w.alice.id.clone()),
            },
        )
        .await
        .json();
    let (skill, version) = upload(
        &w.alice_app,
        "design-only",
        Some(vec![group.group.id.clone()]),
    )
    .await;
    let alice_console = console_login(&w.server, "alice.dev", "AliceSkillPass!26").await;
    let approve = alice_console
        .post_json(
            &format!("/admin/api/skills/{skill}/versions/{version}/approve"),
            &AdminSkillApproveRequest {
                version: 1,
                scope: None,
                group_id: Some(group.group.id.clone()),
                target_group_ids: None,
            },
        )
        .await;
    assert_eq!(
        approve.status,
        StatusCode::OK,
        "{}",
        String::from_utf8_lossy(&approve.body)
    );
    let base = format!("{CONTENT}/{skill}/versions/{version}");

    // Bob is outside the group. A role opens nothing here either.
    assert_eq!(names(&alice_console).await, ["design-only"]);
    for client in [&w.bob_console, &w.admin] {
        assert!(names(client).await.is_empty());
        for path in [format!("{CONTENT}/{skill}"), format!("{base}/files")] {
            expect_error(
                &client.get(&path).await,
                StatusCode::NOT_FOUND,
                "not_found",
                &path,
            );
        }
    }

    // The console never takes an app token.
    for path in [CONTENT.to_owned(), format!("{base}/files")] {
        expect_error(
            &w.alice_app.get(&path).await,
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            &path,
        );
    }

    let detail: AdminSkillDetailResponse = w
        .admin
        .get(&format!("/admin/api/skills/{skill}"))
        .await
        .json();
    let lock = detail.versions[0].version;
    let block = w
        .admin
        .post_json(
            &format!("/admin/api/skills/{skill}/versions/{version}/block"),
            &AdminStateTransitionRequest {
                version: lock,
                reason: Some("leak".into()),
            },
        )
        .await;
    assert_eq!(block.status, StatusCode::OK);
    for path in [
        format!("{base}/files"),
        format!("{base}/files/content?path=x"),
    ] {
        expect_error(
            &alice_console.get(&path).await,
            StatusCode::FORBIDDEN,
            "version_blocked",
            &path,
        );
    }
    assert_eq!(file_views(&w.server, &w.alice.id).await, 0);

    // Skill access off: every content route refuses, even for an unknown skill.
    let users: AdminUserListResponse = w.admin.get("/admin/api/users?q=bob.dev").await.json();
    let off = w
        .admin
        .post_json(
            &format!("/admin/api/users/{}/skill-access", w.bob.id),
            &AdminSkillAccessRequest {
                version: users.items[0].version,
                allowed: false,
                reason: Some("audit".into()),
            },
        )
        .await;
    assert_eq!(off.status, StatusCode::OK);
    for path in [
        CONTENT.to_owned(),
        format!("{CONTENT}/missing"),
        format!("{CONTENT}/missing/versions/v/files"),
        format!("{CONTENT}/missing/versions/v/files/content?path=x"),
    ] {
        expect_error(
            &w.bob_console.get(&path).await,
            StatusCode::FORBIDDEN,
            "skill_access_denied",
            &path,
        );
    }
}
