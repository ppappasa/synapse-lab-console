//! Reading shared content in the console (ADR-0061).
//!
//! Anyone who can sign in to the console sees what their own linked client would show them: the
//! same skills, versions and files, under the same scope, block and skill access rules. An admin
//! role widens nothing here; administration stays under `/admin/api/skills`.

use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::response::IntoResponse;
use axum::Json;
use serde::Deserialize;

use crate::auth_extractors::ConsoleSkillAuth;
use crate::dto::*;
use crate::error::ApiError;
use crate::handlers::skill_files::{list_version_files, read_version_file, FileContentQuery};
use crate::handlers::skills::{list_skills, skill_detail, SkillsCatalogQuery};
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct ContentSkillsQuery {
    pub q: Option<String>,
    pub sort: Option<String>,
    pub cursor: Option<String>,
}

/// Lists the approved skills the signed-in account may use.
#[utoipa::path(
    get,
    path = "/admin/api/content/skills",
    tag = "admin-content",
    params(
        ("q" = Option<String>, Query, description = "Case-insensitive bundle name search"),
        ("sort" = Option<String>, Query, description = "`recent` (default, newest first), `popular` or `name`. A `cursor` only works with the `sort` it came from"),
        ("cursor" = Option<String>, Query, description = "Opaque cursor from `nextCursor`")
    ),
    responses(
        (status = 200, description = "Paginated skill catalog", body = SkillListResponse),
        (status = 401, description = "Unauthorized", body = ErrorBody),
        (status = 403, description = "Skill access is switched off (`skill_access_denied`)", body = ErrorBody),
        (status = 422, description = "Unknown `sort`, or a `cursor` from another `sort` (`validation_error`)", body = ErrorBody)
    )
)]
pub async fn content_skills_list(
    State(state): State<Arc<AppState>>,
    auth: ConsoleSkillAuth,
    Query(query): Query<ContentSkillsQuery>,
) -> Result<Json<SkillListResponse>, ApiError> {
    let query = SkillsCatalogQuery {
        q: query.q,
        cursor: query.cursor,
        mine: None,
        sort: query.sort,
    };
    list_skills(&state, &auth.user_id, query).await.map(Json)
}

/// Returns a skill and the versions the signed-in account may see.
#[utoipa::path(
    get,
    path = "/admin/api/content/skills/{id}",
    tag = "admin-content",
    params(("id" = String, Path, description = "Skill package ID")),
    responses(
        (status = 200, description = "Skill details", body = SkillDetailResponse),
        (status = 401, description = "Unauthorized", body = ErrorBody),
        (status = 403, description = "Skill access is switched off (`skill_access_denied`)", body = ErrorBody),
        (status = 404, description = "Skill not found, or not visible to the caller", body = ErrorBody)
    )
)]
pub async fn content_skill_detail(
    State(state): State<Arc<AppState>>,
    auth: ConsoleSkillAuth,
    Path(skill_id): Path<String>,
) -> Result<Json<SkillDetailResponse>, ApiError> {
    skill_detail(&state, &auth.user_id, &skill_id)
        .await
        .map(Json)
}

/// Lists the files of an approved version. Nothing is decrypted.
#[utoipa::path(
    get,
    path = "/admin/api/content/skills/{id}/versions/{version_id}/files",
    tag = "admin-content",
    params(
        ("id" = String, Path, description = "Skill package ID"),
        ("version_id" = String, Path, description = "Skill version ID")
    ),
    responses(
        (status = 200, description = "Files grouped by bundled skill", body = SkillFilesResponse),
        (status = 401, description = "Unauthorized", body = ErrorBody),
        (status = 403, description = "Skill access is switched off (`skill_access_denied`), the version is blocked (`version_blocked`), or the publisher asked for a version not yet approved (`version_not_approved`)", body = ErrorBody),
        (status = 404, description = "Skill or version not found, or not visible to the caller", body = ErrorBody)
    )
)]
pub async fn content_skill_version_files(
    State(state): State<Arc<AppState>>,
    auth: ConsoleSkillAuth,
    Path((skill_id, version_id)): Path<(String, String)>,
) -> Result<Json<SkillFilesResponse>, ApiError> {
    list_version_files(&state, &auth.user_id, &skill_id, version_id)
        .await
        .map(Json)
}

/// Returns one text file of an approved version. Every successful read is audit logged as
/// `skill.file_view`; it is not a download.
#[utoipa::path(
    get,
    path = "/admin/api/content/skills/{id}/versions/{version_id}/files/content",
    tag = "admin-content",
    params(
        ("id" = String, Path, description = "Skill package ID"),
        ("version_id" = String, Path, description = "Skill version ID"),
        ("path" = String, Query, description = "File path inside the bundle, as listed by `files`")
    ),
    responses(
        (status = 200, description = "File text", content_type = "text/plain; charset=utf-8", body = String),
        (status = 401, description = "Unauthorized", body = ErrorBody),
        (status = 403, description = "Skill access is switched off, the version is blocked, or not yet approved (as for `files`)", body = ErrorBody),
        (status = 404, description = "Skill, version or file not found, or not visible to the caller", body = ErrorBody),
        (status = 413, description = "The file is larger than 4 MiB", body = ErrorBody),
        (status = 415, description = "The file is binary (`binary_file`)", body = ErrorBody)
    )
)]
pub async fn content_skill_version_file_content(
    State(state): State<Arc<AppState>>,
    auth: ConsoleSkillAuth,
    Path((skill_id, version_id)): Path<(String, String)>,
    Query(query): Query<FileContentQuery>,
) -> Result<impl IntoResponse, ApiError> {
    read_version_file(&state, &auth.user_id, &skill_id, &version_id, query.path).await
}
