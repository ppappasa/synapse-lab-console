# 인수인계: 이슈 #149 4~6단계 (결재 화면 C안, 감사 로그·처리 이력, 나머지 점검)

> 작성: 2026-12-23, 브랜치 `ppappasa/issue-149-content-store-and-admin-redesign`. 새 세션이 별도 설명 없이 이어 갈 수 있게 쓴 자료다. 다르면 ADR, `CLAUDE.md`, [DESIGN.md](../DESIGN.md)가 우선한다.

## 1. 한 줄 요약

[DESIGN.md](../DESIGN.md) 7절의 1~3단계(ADR, 콘솔 읽기 API, 색 보완, 둘러보기·읽기 화면)는 구현과 시험이 끝났다. **다음은 4단계, 결재 화면을 C안(왼쪽 목록, 오른쪽 검토)으로 바꾸는 일이다.** 푸시와 PR은 아직 하지 않았다.

## 2. 먼저 읽을 것

1. [DESIGN.md](../DESIGN.md) 3.1절(색 보완), 5절, 5.1절, 6절(결정), 7절(순서)
2. 확정 시안 [issue-149-final.html](design/reference/issue-149-final.html)을 브라우저로 연다. 결재 화면은 이 파일의 `deskReq` 함수와 `.desk`, `.list`, `.pane2` 스타일이다. 시안의 색·구성은 참고용이며, 구현은 `tokens.css`의 토큰만 쓴다.
3. [ADR-0061](adr/0061-content-store-in-the-console.md)(결재 C안은 결정 3), [ADR-0062](adr/0062-render-user-markdown.md), [ADR-0063](adr/0063-grey-selection-and-filled-confirm-button.md)
4. `.claude/skills/ui-admin-custom/SKILL.md`, [design-console.md](design-console.md)

## 3. 사용자가 정한 것 (다시 묻지 않는다)

- 콘텐츠는 B안(유형별 서가), 결재는 C안이다.
- 색은 지금 색을 유지한다. 새 색 조합은 반려되었다. `신규`·`변경`·`폐기` 알약의 색도 그대로 둔다(보완 1번 제외).
- 선택은 회색 면(`--nav-selected`)만으로 나타낸다. **왼쪽 주황 선은 메뉴, 목록, 표 어디에도 두지 않는다.**
- shadcn/ui 라이브러리는 넣지 않는다. 조합 규칙만 참고한다.
- 감사 로그와 처리 이력은 34px 행, 체크박스와 버튼이 있는 표는 44px를 유지한다.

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

보완 6번(검토 화면 정리)은 **아직이다**. 4단계에서 함께 한다.

## 5. 남은 일

### 4단계: 결재 화면 C안

**동작**
- 왼쪽 340px(1199px 이하 300px)에 요청 목록, 오른쪽 나머지에 검토 화면. 본문 최대 780px, 결정 버튼은 아래에 고정한다.
- 승인하거나 반려하면 **다음 요청이 이어서 열린다.** 마지막이면 앞 요청, 없으면 빈 안내를 보인다. 처리하지 못했으면 넘어가지 않는다.
- 일괄 승인은 `여러 개 선택`을 눌렀을 때만 체크박스와 `선택 승인 (N)`을 보인다. `선택 끝내기`로 나간다.
- 검토 화면 순서(보완 6번): 요약 → 경고 → 두 열 정보 → 변경 내용 → 공유 범위.
- 비밀 정보 검사 경고는 왼쪽 목록에서도 보인다. 자리가 좁으면 다른 표시보다 경고를 먼저 남긴다.
- 아무것도 고르지 않았을 때의 안내: `검토할 요청을 고르세요` / `승인하거나 반려하면 다음 요청이 이어서 열립니다.`

**고칠 곳**
- `console/src/App.tsx`: `tab === "pending"` 블록(표와 상세), `handleApprove`, `handleBulkApprove`, `approveChosenPending`, `refreshPendingQueue`, `loadPending`. 줄 수가 많으므로 결재 화면을 별도 컴포넌트로 옮기는 것을 권한다.
- `console/src/components/SkillReviewPanel.tsx`: 목록·상세·일괄 승인. 처리 뒤는 `finish()`(선택을 지우고 목록을 다시 읽음)와 `recoverFromStale()`이다. 다음 요청 열기는 여기서 시작한다.
- 상세 부품: `GroupRequestDetail`, `ReactivationDetail`, `DeviceResetDetail`, `RecoveryRequestDetail`, `UserDeletionList`, `SkillDeletionList`.
- 관련 시험: `ApprovalInbox`, `SkillReview`, `SkillDeletion`, `UserDeletion`, `Groups`, `Deputy`, `DeviceReset`, `RecoveryRequest`, `ListFilters`, `BusyButtons`, `Failure`, `ScreenHistory`.

**지켜야 할 규칙**
- 그룹 관리자와 대리 승인자에게 보이는 요청과 버튼은 지금과 같아야 한다. 화면을 합치면서 권한 조건을 빠뜨리지 않는다.
- 폐기 승인의 비밀번호 재확인, 반려 사유 필수, 새로 고침 때 선택 해제, 서버 확인 전 완료 문구 금지는 그대로다.
- 스킬 파일 열람은 감사 기록을 남긴다. **다음 요청이 자동으로 열릴 때 파일 본문까지 자동으로 열지 않는다.** 보지도 않은 열람이 기록된다.
- 검토 화면의 파일은 일반 텍스트로만 보인다. Markdown 표시는 둘러보기의 읽기 화면에만 허용했다(ADR-0062).

**정할 것**: 메뉴 이름 `스킬 결재`를 시안의 `배포 결재`로 바꿀지. 지금 유형이 스킬뿐이라 바꾸지 않았다. 바꾸면 문구, 시험, 문서가 함께 바뀌므로 사용자에게 확인한다.

### 5단계: 감사 로그와 처리 이력

DESIGN.md 5절의 표대로 한다: 34px 행, 날짜로 묶고 초까지 표시, 한글 행위 이름(코드는 상세에), 구분 필터, 함께 기록된 값, `이 행위자의 기록만 보기`.
- 화면: `App.tsx`의 `tab === "audit"` 블록, `HistoryPanel.tsx`.
- 구분 필터는 서버 API에 없다. 계약(`openapi.rs`, `contract/openapi.json`)부터 바꾼다. 화면에서 받은 쪽만 거르면 결과가 빠진다.
- 상세에 기록된 값을 보일 때 연락처와 비밀 값이 없는지 먼저 확인한다(`audit_logs`에는 남기지 않는 규칙이다).
- 지금 44px를 기대하는 시험과 `docs/design-console.md`의 행 높이 규칙을 함께 고친다.

### 6단계

나머지 관리자 화면(사용자, 그룹, 스킬 관리, 설정)을 같은 기준으로 점검한다.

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

# 실제 서버와 Chrome으로 화면 확인(먼저 콘솔을 빌드한다)
SYNAPSE_LAB_REQUIRE_CONSOLE=1 cargo build -p synapse-lab-api --bin synapse-lab-console
node tools/console-check/check.mjs /tmp/console-shots
```

`check.mjs`는 18197 포트와 임시 폴더를 쓴다. 18090·18095에 시험판(`/test-board up`)이 떠 있을 수 있으니 끄지 않는다. 4단계 화면을 확인할 단계는 이 스크립트에 추가한다.

2026-12-23 결과: 서버 413개, 콘솔 434개 통과, clippy와 계약 검사 통과.

## 7. 주의할 것

- `cargo fmt --all`은 무관한 파일(`tests/contract/tests/two_factor_required.rs`)까지 바꾼다. 바꾼 파일만 `rustfmt --edition 2021`로 정리한다.
- `ButtonTone.test.tsx`는 `btn-primary`가 `App.tsx`(로그인)와 `AccountSettings.tsx`에만 있는지, 승인 버튼이 `btn-confirm`인지 소스 글자로 확인한다. 결재 화면을 다른 파일로 옮기면 이 시험도 고친다.
- 선택된 행 위의 상태 색은 대비를 맞추려고 `.ledger-row-selected`에서 따로 정했다. 왼쪽 목록을 표가 아닌 버튼으로 만들면 같은 색 보정이 필요하다.
- 테마를 바꾼 직후에는 색이 전환되는 중이므로 화면을 0.7초 뒤에 찍는다.
- 커밋, 푸시, PR은 사용자가 요청할 때만 한다.
