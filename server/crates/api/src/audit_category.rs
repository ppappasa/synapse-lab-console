//! The five groups the audit list is filtered by. One table decides both what the filter finds and
//! what each entry says it is, so the two cannot disagree.

use crate::dto::AuditCategory;

/// Action codes by group; the first rule that fits decides. A trailing `*` stands for any ending.
/// A new kind of action needs a rule here: `record_audit_tx` refuses one without it in debug builds.
const RULES: &[(AuditCategory, &[&str])] = &[
    // What people change about their own account, although the codes start like a sign-in.
    (
        AuditCategory::Account,
        &[
            "admin.password_change",
            "auth.password_change",
            "admin.account.*",
            "admin.avatar.*",
            "admin.idle_timeout.*",
        ],
    ),
    (
        AuditCategory::Login,
        &[
            "auth.*",
            "admin.*",
            "two_factor.challenge_*",
            "two_factor.locked",
            "access.*",
            "entry.*",
        ],
    ),
    (
        AuditCategory::Account,
        &["user.*", "account.*", "two_factor.*", "approval_delegate.*"],
    ),
    (
        AuditCategory::Skill,
        &["skill.*", "skill_share.*", "artifact.*"],
    ),
    (AuditCategory::Group, &["group.*"]),
    (
        AuditCategory::Settings,
        &[
            "settings.*",
            "scan_rule.*",
            "terms.*",
            "approval_history.*",
            "notification.*",
            "system.*",
            // Kept from releases that had a department list (ADR-0015).
            "department.*",
        ],
    ),
];

/// The group of an action, or `None` for a code no rule knows.
pub(crate) fn audit_category(action: &str) -> Option<AuditCategory> {
    RULES
        .iter()
        .find(|(_, patterns)| {
            patterns.iter().any(|p| match p.strip_suffix('*') {
                Some(prefix) => action.starts_with(prefix),
                None => action == *p,
            })
        })
        .map(|(category, _)| *category)
}

/// The same rules as an SQL expression over `l.action`, giving the group's query name or `NULL`.
/// It is built from the constants above only, never from a request.
pub(crate) fn audit_category_sql() -> String {
    let mut sql = String::from("CASE");
    for (category, patterns) in RULES {
        for pattern in *patterns {
            let test = match pattern.strip_suffix('*') {
                // `substr` rather than `LIKE`, which ignores case and reads `_` as any character.
                Some(prefix) => format!("substr(l.action, 1, {}) = '{prefix}'", prefix.len()),
                None => format!("l.action = '{pattern}'"),
            };
            sql.push_str(&format!(" WHEN {test} THEN '{}'", category.as_str()));
        }
    }
    sql.push_str(" END");
    sql
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_account_changes_are_not_sign_ins() {
        for (action, category) in [
            ("admin.login", AuditCategory::Login),
            ("auth.password_check", AuditCategory::Login),
            ("access.denied", AuditCategory::Login),
            ("entry.limit_reached", AuditCategory::Login),
            ("two_factor.challenge_used", AuditCategory::Login),
            ("two_factor.locked", AuditCategory::Login),
            ("admin.password_change", AuditCategory::Account),
            ("auth.password_change", AuditCategory::Account),
            ("admin.avatar.update", AuditCategory::Account),
            ("two_factor.device_reset", AuditCategory::Account),
            ("approval_delegate.grant", AuditCategory::Account),
            ("skill.version_approve", AuditCategory::Skill),
            ("skill_share.create", AuditCategory::Skill),
            ("group.create", AuditCategory::Group),
            ("scan_rule.update", AuditCategory::Settings),
            // Written straight into the table by the setup commands.
            ("system.bootstrap_admin", AuditCategory::Settings),
            ("system.init_keys", AuditCategory::Settings),
        ] {
            assert_eq!(audit_category(action), Some(category), "{action}");
        }
        assert_eq!(audit_category("users.approve"), None);
    }
}
