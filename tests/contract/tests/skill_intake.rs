//! The administrator may stop accepting new skills (`설정 > 접근 정책 > 신규 스킬 접수`,
//! `docs/skill-registry-design.md`, ADR-0057 follow-up of issue #49).

use http::StatusCode;
use serde_json::json;
use synapse_lab_api::dto::*;
use synapse_lab_api::error::ErrorBody;
use synapse_lab_contract_tests::skill_fixtures::{
    approve_version, build_valid_bundle_archive, setup_admin_and_users,
};
use synapse_lab_contract_tests::{TestClient, TestServer};
use synapse_lab_skill_package::sha256_hex;

const SETTINGS: &str = "/admin/api/settings";

async fn settings(admin: &TestClient) -> AdminSettingsDto {
    let resp = admin.get(SETTINGS).await;
    assert_eq!(resp.status, StatusCode::OK);
    resp.json()
}

async fn set_intake(admin: &TestClient, enabled: bool) -> AdminSettingsDto {
    let current = settings(admin).await;
    let resp = admin
        .put_json(
            SETTINGS,
            &json!({
                "version": current.version,
                "signupEnabled": current.signup_enabled,
                "skillIntakeEnabled": enabled,
                "maxPendingSignups": current.max_pending_signups,
                "autoDeleteEnabled": current.auto_delete_enabled,
                "userApprovalRetentionDays": current.user_approval_retention_days,
                "skillApprovalRetentionDays": current.skill_approval_retention_days,
                "readNotificationRetentionDays": current.read_notification_retention_days,
                "unreadNotificationRetentionDays": current.unread_notification_retention_days,
            }),
        )
        .await;
    assert_eq!(
        resp.status,
        StatusCode::OK,
        "{}",
        String::from_utf8_lossy(&resp.body)
    );
    resp.json()
}

async fn reserve(
    client: &TestClient,
    skill_id: Option<&str>,
    name: &str,
) -> synapse_lab_contract_tests::TestResponse {
    client
        .post_json(
            "/v1/synapse-lab/skills/uploads",
            &SkillUploadReserveRequest {
                skill_id: skill_id.map(str::to_owned),
                name: name.into(),
                ..Default::default()
            },
        )
        .await
}

/// Uploads and finalizes a reserved version, then has the administrator approve it.
async fn finish(
    admin: &TestClient,
    client: &TestClient,
    res: &SkillUploadReserveResponse,
    name: &str,
) {
    let archive =
        build_valid_bundle_archive(&res.skill_id, &res.version_id, name, "#!/bin/sh\necho ok\n");
    let put = client
        .put_bytes(
            &format!("/v1/synapse-lab/skills/uploads/{}/content", res.upload_id),
            archive.clone(),
        )
        .await;
    assert_eq!(put.status, StatusCode::NO_CONTENT);
    let fin = client
        .post_json(
            &format!("/v1/synapse-lab/skills/uploads/{}/finalize", res.upload_id),
            &SkillUploadFinalizeRequest {
                archive_sha256: sha256_hex(&archive),
                compressed_bytes: archive.len() as u64,
                release_notes: None,
            },
        )
        .await;
    assert_eq!(fin.status, StatusCode::OK);
    approve_version(admin, &res.skill_id, &res.version_id).await;
}

#[tokio::test]
async fn test_skill_intake_001_default_is_on_and_a_change_is_saved_and_audited() {
    let server = TestServer::spawn().await;
    let (admin, _alice, _bob) = setup_admin_and_users(&server).await;
    let before = settings(&admin).await;
    assert!(
        before.skill_intake_enabled,
        "new skills are accepted by default"
    );
    assert!(
        before.signup_enabled,
        "the signup switch is a separate setting"
    );

    let off = set_intake(&admin, false).await;
    assert!(!off.skill_intake_enabled);
    assert!(
        off.signup_enabled,
        "turning skill intake off leaves signups alone"
    );
    assert!(!settings(&admin).await.skill_intake_enabled);

    // A request without the field is refused, not defaulted.
    let current = settings(&admin).await;
    let resp = admin
        .put_json(
            SETTINGS,
            &json!({
                "version": current.version,
                "signupEnabled": true,
                "maxPendingSignups": current.max_pending_signups,
                "autoDeleteEnabled": current.auto_delete_enabled,
                "userApprovalRetentionDays": current.user_approval_retention_days,
                "skillApprovalRetentionDays": current.skill_approval_retention_days,
                "readNotificationRetentionDays": current.read_notification_retention_days,
                "unreadNotificationRetentionDays": current.unread_notification_retention_days,
            }),
        )
        .await;
    assert!(resp.status.is_client_error());

    let logs: AuditLogListResponse = admin.get("/admin/api/audit-logs").await.json();
    let entry = logs
        .items
        .iter()
        .find(|l| l.action == "settings.update")
        .expect("the change is audited");
    let detail = serde_json::to_string(&entry.metadata).unwrap();
    assert!(detail.contains("skillIntakeEnabled"), "{detail}");
}

#[tokio::test]
async fn test_skill_intake_002_off_refuses_new_skills_but_not_new_versions() {
    let server = TestServer::spawn().await;
    let (admin, alice, bob) = setup_admin_and_users(&server).await;
    let alice_client = server.client().with_bearer(&alice.session.access_token);
    let bob_client = server.client().with_bearer(&bob.session.access_token);

    // A skill that exists before intake is turned off.
    let first = reserve(&alice_client, None, "corp.intake-existing").await;
    assert_eq!(first.status, StatusCode::CREATED);
    let first: SkillUploadReserveResponse = first.json();
    finish(&admin, &alice_client, &first, "corp.intake-existing").await;

    set_intake(&admin, false).await;

    // A new skill is refused, whoever asks, with a code that names the reason.
    for client in [&alice_client, &bob_client] {
        let resp = reserve(client, None, "corp.intake-new").await;
        assert_eq!(resp.status, StatusCode::FORBIDDEN);
        assert_eq!(resp.json::<ErrorBody>().code, "skill_intake_disabled");
    }

    // A new version of an existing skill still goes through.
    let again = reserve(&alice_client, Some(&first.skill_id), "corp.intake-existing").await;
    assert_eq!(
        again.status,
        StatusCode::CREATED,
        "{}",
        String::from_utf8_lossy(&again.body)
    );

    // Turning it back on accepts new skills again.
    set_intake(&admin, true).await;
    let resp = reserve(&bob_client, None, "corp.intake-new").await;
    assert_eq!(resp.status, StatusCode::CREATED);
}
