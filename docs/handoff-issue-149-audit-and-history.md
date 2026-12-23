# 인수인계: 이슈 #149 5~7단계 (감사 로그·처리 이력, 나머지 점검, 읽기·관리 전환)

> 작성: 2026-12-23, 브랜치 `ppappasa/issue-149-content-store-and-admin-redesign`. 새 세션이 별도 설명 없이 이어 갈 수 있게 쓴 자료다. 다르면 ADR, `CLAUDE.md`, [DESIGN.md](../DESIGN.md)가 우선한다.

## 0. 시작하기 전에

- 1~4단계는 이 브랜치의 로컬 커밋 3개다. 푸시와 PR은 아직 하지 않았으므로 원격에는 없다.
- 작업 폴더는 `/Users/hoch/orca/workspaces/adehone-admin/bug-2`다. 다른 워크스페이스에서 하려면 `develop`이 아니라 이 브랜치에서 갈라야 한다.
- 두 창에서 이 폴더를 동시에 고치지 않는다.
- 이 뒤에 shadcn/ui 전환이 `ppappasa/feat-shadcn-ui-components` 브랜치에 쌓였다. 5단계도 그 브랜치에서 한다. [전환 인수인계](handoff-shadcn-ui-migration.md)를 먼저 읽는다.

새 창에 붙여 넣을 첫 요청:

> 이슈 #149 5단계(감사 로그와 처리 이력)를 진행해줘. `docs/handoff-issue-149-audit-and-history.md`와 `DESIGN.md` 5절을 먼저 읽어줘.

## 1. 한 줄 요약

[DESIGN.md](../DESIGN.md) 7절의 1~5단계는 구현과 시험이 끝났다. 아래 5절의 `5단계`는 기록으로 남긴다. 구현은 `AuditPanel.tsx`, `HistoryPanel.tsx`, `server/crates/api/src/audit_category.rs`, 시험은 `TEST-AUDIT-007`, `TEST-UI-057`이다. **다음은 7단계(스킬 화면의 `읽기`·`관리` 전환)와 6단계(나머지 화면, shadcn/ui 전환과 함께)다.**

## 2. 먼저 읽을 것

1. [DESIGN.md](../DESIGN.md) 3.1절(색 보완), 5절의 `감사 로그에서 바뀌는 것` 표, 6절(결정), 7절(순서)
2. 시안 [issue-149-store-and-audit.html](design/reference/issue-149-store-and-audit.html)의 감사 로그 화면을 브라우저로 연다. 색과 나머지 화면은 확정 시안 [issue-149-final.html](design/reference/issue-149-final.html)이 우선한다. 구현은 `tokens.css`의 토큰만 쓴다.
3. [ADR-0063](adr/0063-grey-selection-and-filled-confirm-button.md)(회색 선택), [ADR-0058](adr/0058-audit-refused-attempts.md)(감사 로그에 남기는 거부 기록)
4. `.claude/skills/ui-admin-custom/SKILL.md`, [design-console.md](design-console.md)

## 3. 사용자가 정한 것 (다시 묻지 않는다)

- 콘텐츠는 B안(유형별 서가), 결재는 C안이다.
- 색은 지금 색을 유지한다. 새 색 조합은 반려되었다. 다만 구분과 상태 표시는 ADR-0064에 따라 모두 shadcn/ui `Badge`이고 초록·주황을 쓰지 않는다(뜻은 `components/badge-variant.ts`).
- 선택은 회색 면(`--nav-selected`)만으로 나타낸다. **왼쪽 주황 선은 메뉴, 목록, 표 어디에도 두지 않는다.**
- shadcn/ui 라이브러리를 넣기로 바꿨다([ADR-0064](adr/0064-shadcn-ui-components.md)). 5단계는 공용 부품을 옮긴 뒤에 새 부품으로 만든다. 색에 관한 위 항목도 이 ADR이 대신한다.
- 감사 로그와 처리 이력은 34px 행, 체크박스와 버튼이 있는 표는 44px를 유지한다.
- 메뉴 이름은 `스킬 결재`도 시안의 `배포 결재`도 아닌 `콘텐츠 결재`(영문 `Content Approvals`)다. 설정의 `스킬 결재 보존 기간`은 스킬 기록에만 적용되므로 그대로 둔다.

## 4. 이미 된 것

| 영역 | 위치 |
|---|---|
| 콘솔 읽기 API `/admin/api/content/skills*` | `server/crates/api/src/handlers/content.rs`, `ConsoleSkillAuth`(`auth_extractors.rs`) |
| 앱 API와 공유하는 함수 | `handlers/skills.rs`의 `list_skills`·`skill_detail`, `handlers/skill_files.rs`의 `list_version_files`·`read_version_file` |
| 둘러보기, 읽기 화면 | `console/src/components/ContentBrowser.tsx`, `ContentReader.tsx` |
| Markdown 표시 | `console/src/lib/markdown.tsx`(HTML·이미지·위험한 링크 차단), 스타일은 `tokens.css`의 `.md` |
| 화면 기록 | `App.tsx`의 `ScreenState.reading`, `readSkill`. 둘러보기는 `key={visit}`를 쓰지 않아 뒤로 가면 목록이 그대로다 |
| 색 보완 2~5번 | `tokens.css`의 `.ledger-row-selected`, `--text-muted`, `.btn-confirm` |
| 시험 | `TEST-CONTENT-001`·`002`, `TEST-UI-053`·`054`, 바뀐 규칙은 `TEST-UI-043` |
| 결재 화면 C안, 보완 6번 | `AccountReviewPanel.tsx`, `SkillReviewPanel.tsx`가 공용 `ApprovalDesk.tsx`, `ReviewPane.tsx`, `useReviewQueue.ts`, `useBulkApproval.ts`를 쓴다. 규칙은 [design-console.md](design-console.md) 3.1절 |
| shadcn 방식의 공용 부품 | `console/src/components/ui/`(shadcn/ui, ADR-0064) |
| 4단계 시험 | `TEST-UI-055`, `tools/console-check/check.mjs`의 결재 단계 |

## 5. 남은 일

### 5단계: 감사 로그와 처리 이력 (완료)

DESIGN.md 5절의 항목별로 지금 있는 것과 할 일이다. 줄 번호는 2026-12-23 기준이다.

| 항목 | 지금 있는 것 | 할 일 |
|---|---|---|
| 34px 행 | `App.tsx:2187`, `HistoryPanel.tsx:683`이 `h-[44px]` | 두 곳만 34px. 사용자(`App.tsx:1507`), `GroupsPanel.tsx`, `SkillsPanel.tsx`의 44px는 그대로 둔다 |
| 날짜로 묶고 초까지 표시 | `Timestamp`, `lib/datetime.ts` | 서버 시각은 UTC이므로 **화면의 지역 날짜로** 묶는다. 쪽이 날짜 중간에서 나뉘어도 새 쪽 첫 줄에 날짜를 보인다 |
| 한글 행위 이름 | `lib/i18n.ts`의 `actions`(한글은 3135줄부터, 영문도 있음). 지금은 `AccountSettings.tsx:481`만 쓴다 | **새로 만들지 말고 이것을 함께 쓴다.** 빠진 이름은 아래 3개다. 모르는 코드는 코드 그대로 보인다 |
| 구분 필터 | 서버에 없음 | 계약부터 추가한다(아래) |
| 함께 기록된 값 | 목록 응답의 `metadata`에 이미 있음. 상세 화면만 쓰지 않는다 | 상세에 이름과 값으로 표시한다. 서버 변경은 없다 |
| `이 행위자의 기록만 보기` | 서버에 `actor`(사용자 ID) 필터가 이미 있음 | `auditFilters`에 행위자를 넣고, 걸린 상태와 푸는 방법을 필터 줄에 보인다. `actorId`가 없는 기록(시스템 등)에는 버튼을 두지 않는다 |

**이름이 빠진 감사 코드**: `approval_history.auto_delete`, `notification.auto_delete`, `skill.version_auto_reject`. `skill.version_approved`, `user.deletion_rejected`, `group.create_approved`처럼 비슷하게 생긴 코드는 알림 종류로 보이며, 이름을 더하기 전에 `record_audit_tx`로 남기는지 확인한다.

**구분 필터**
- 계약 먼저: `handlers/admin.rs`의 `AuditLogsQuery`(3607줄), `AUDIT_FILTERS`, `admin_audit_logs_list`의 `params`와 두 쿼리(목록, 개수)를 고친다. 이어서 `contract/openapi.json`과 콘솔 타입을 다시 만든다. 받은 쪽만 화면에서 거르면 결과와 전체 개수가 틀린다.
- 허용하지 않은 값은 `outcome`처럼 `parse_choice`로 `400`을 돌려준다.
- 승인된 구분은 로그인, 계정, 스킬, 그룹, 설정 다섯 개다. 어느 코드가 어디에 드는지는 **정해지지 않았다**. 아래는 제안이다.

| 구분 | 제안하는 코드 |
|---|---|
| 로그인 | `auth.*`, `admin.*`, `two_factor.challenge_*`, `two_factor.locked`, `access.denied`, `entry.limit_reached` |
| 계정 | `user.*`, `account.*`, `two_factor.device_*`, `approval_delegate.*` |
| 스킬 | `skill.*`, `artifact.*`, 지난 기록의 `skill_share.*` |
| 그룹 | `group.*` |
| 설정 | `settings.*`, `scan_rule.*`, `terms.*`, `approval_history.*`, `notification.*` |

`admin.password_change`, `auth.password_change`는 접두사로는 로그인이지만 뜻으로는 계정에 가깝다. 어느 구분에도 들지 않는 코드가 생기지 않게 시험으로 막는다.

**기록된 값을 보일 때**
- 자주 쓰는 키는 `reason`, `requestId`, `skillId`, `kind`, `scope`, `method`, `from`·`to`, `name`이다. 이름표가 있는 키만 번역하고 나머지는 키 그대로 보인다. 값은 일반 글자로만 그린다.
- 코드에서 `record_audit_tx`에 바로 적은 키를 훑었을 때 연락처, 비밀번호, 토큰 값을 담는 이름은 없었다(`emailChanged`, `phoneChanged`는 바뀌었는지만 남긴다). 따로 만들어 넘기는 값과 옛 기록까지는 확인하지 않았으므로 구현할 때 마저 확인한다.

**화면 코드**
- 감사 로그는 `App.tsx`에 있다: 상태 313~323줄, `loadAudits` 648줄 무렵, 화면은 `tab === "audit"` 블록(2103~2300줄 무렵). 결재 화면처럼 별도 부품(예: `AuditPanel.tsx`)으로 옮기는 것을 권한다. 뒤로·다음 화면 기록(`ScreenHistory.test.tsx`)이 깨지지 않게 한다.
- 처리 이력은 `HistoryPanel.tsx` 한 파일이다. 표에서 바꿀 것은 행 높이와 밀도뿐이다.
- 부품은 `components/ui/`와 `FilterMenu`를 쓴다.

**함께 고칠 것**
- 시험: `AuditLogNames.test.tsx`, `ListFilters.test.tsx`, `App.test.tsx`, `ScreenHistory.test.tsx`, 서버는 `tests/contract/tests/audit_security_events.rs`(`TEST-AUDIT-006`). 새 규칙은 `TESTS.md`에 `TEST-*`로 올린다.
- 문서: `docs/design-console.md`의 행 높이 규칙(34px 예외), `DESIGN.md` 머리말과 7절, `CLAUDE.md`의 `steps 5–6 still to build`.
- `tools/console-check/check.mjs`에 감사 로그와 처리 이력 단계를 더한다(완료).

### 6단계: 나머지 관리자 화면 점검

사용자, 그룹, 스킬 관리, 설정을 같은 기준으로 점검한다. 회색 선택, 배지 모양, 확인 버튼 모양, 공용 부품 사용, 폭 1100·1440, 다크 모드를 본다. 44px 표는 유지한다.

### 7단계: 스킬 화면의 `읽기`·`관리` 전환

시안의 콘텐츠 관리(DESIGN.md 5.1절 B안)는 유형 화면 하나에서 `읽기`와 `관리`를 바꾼다. 지금은 `둘러보기`(읽기)와 `스킬`(관리) 메뉴가 따로 있다. 합칠 때의 메뉴 구성과 그룹 관리자에게 보일 버튼은 아직 정하지 않았다.

## 6. 확인 방법

느린 시험은 나눠서 동시에 돌린다. 저장소 루트에서 실행한다.

```sh
# 콘솔: 타입 검사와 시험을 셋으로 나눠 동시에(약 15초). --minWorkers가 없으면 오류가 난다
(cd console && npx tsc --noEmit &
 for i in 1 2 3; do (cd console && npx vitest run --shard=$i/3 --minWorkers=1 --maxWorkers=3) & done; wait)

# 콘솔 빌드와 CSP
(cd console && npm run build && npm run check:csp)

# 서버
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo run -p synapse-lab-api --bin export-openapi -- --check contract/openapi.json

# 계약을 바꿨을 때: 계약 파일과 콘솔 타입을 다시 만든다
cargo run -p synapse-lab-api --bin export-openapi -- contract/openapi.json
npm --prefix console run generate:api-types

# 실제 서버와 Chrome으로 화면 확인(먼저 콘솔을 빌드한다)
SYNAPSE_LAB_REQUIRE_CONSOLE=1 cargo build -p synapse-lab-api --bin synapse-lab-console
node tools/console-check/check.mjs /tmp/console-shots
```

`check.mjs`는 18197 포트와 임시 폴더를 쓴다. 18090·18095에 시험판(`/test-board up`)이 떠 있을 수 있으니 끄지 않는다. 결재 화면 확인도 이 스크립트에 들어 있다. 5단계 화면을 확인할 단계는 여기에 추가한다.

2026-12-23 결과: 콘솔 444개, 타입 검사, 빌드와 CSP, `check.mjs` 통과(메뉴 이름 변경 뒤). 서버 413개, clippy, 계약 검사는 4단계 전에 통과했고, 4단계에서 서버 코드를 바꾸지 않아 다시 돌리지 않았다.

## 7. 주의할 것

- `cargo fmt --all`은 무관한 파일(`tests/contract/tests/two_factor_required.rs`)까지 바꾼다. 바꾼 파일만 `rustfmt --edition 2021`로 정리한다.
- `ButtonTone.test.tsx`는 `btn-primary`가 `App.tsx`(로그인)와 `AccountSettings.tsx`에만 있는지, 승인 버튼이 `confirm` 모양인지 소스 글자로 확인한다.
- 선택된 행 위의 상태 색은 대비를 맞추려고 `.ledger-row-selected`에서 따로 정했다. 결재 목록의 고른 항목도 같은 클래스를 쓴다.
- 테마를 바꾼 직후에는 색이 전환되는 중이므로 화면을 0.7초 뒤에 찍는다.
- 커밋, 푸시, PR은 사용자가 요청할 때만 한다.
