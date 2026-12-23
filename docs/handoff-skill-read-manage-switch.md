# 인수인계: 스킬 화면의 `읽기`·`관리` 전환 (이슈 #149 7단계)

> 작성: 2026-12-23, 브랜치 `ppappasa/feat-shadcn-ui-components`. 새 세션이 별도 설명 없이 이어 갈 수 있게 쓴 자료다. 다르면 ADR, `CLAUDE.md`, [DESIGN.md](../DESIGN.md)가 우선한다.

> **완료 (2026-12-23).** `스킬` 메뉴 하나에 전환을 두는 4안으로 구현했다([ADR-0065](adr/0065-one-skill-screen-to-read-and-manage.md)). 아래는 시작 전의 기록이며, 다음 일은 7절을 본다.

## 0. 시작하기 전에

- 작업 폴더는 `/Users/hoch/orca/workspaces/adehone-admin/bug-2`다. 두 창에서 이 폴더를 동시에 고치지 않는다.
- 이 브랜치의 커밋은 **모두 푸시와 PR 전이라 원격에 없다.** 다른 워크스페이스에서 하려면 `develop`이 아니라 이 브랜치에서 갈라야 한다.

| 커밋 | 내용 |
|---|---|
| `51a0896`, `9053d3c`, `c24866c` | 이슈 #149 1~4단계: 둘러보기·읽기 화면(B안), 결재 화면(C안) |
| `0398814`, `013d78b` | shadcn/ui 도입(ADR-0064), 결재 화면과 공용 부품 |
| `841db6c` | 사용자·그룹·스킬 화면과 사이드바를 shadcn/ui로 |
| `56f04e0` | 이슈 #149 5단계: 감사 로그와 처리 이력 |

새 창에 붙여 넣을 첫 요청:

> 이슈 #149 7단계(스킬 화면의 읽기·관리 전환)를 진행해줘. `docs/handoff-skill-read-manage-switch.md`를 먼저 읽고, 메뉴 구성 시안을 세 가지 보여줘.

## 1. 한 줄 요약

확정 시안의 콘텐츠 B안은 `스킬` 화면 하나에서 `읽기`와 `관리`를 바꾼다. 지금은 `둘러보기`(읽기)와 `스킬`(관리)이 따로 있다. **메뉴 구성을 사용자에게 확인받은 뒤 합친다.**

## 2. 시안이 정한 것

확정 시안 [issue-149-final.html](design/reference/issue-149-final.html)을 브라우저로 열고 `그룹 관리자`나 `시스템 관리자`로 바꿔 `스킬` 메뉴를 본다. 역할별 규칙은 DESIGN.md 5.1절에도 있다.

| 항목 | 시안 |
|---|---|
| 전환 | 필터 줄 맨 앞의 `읽기`·`관리` 두 칸. 일반 사용자에게는 없다 |
| 관리 화면 | 지금의 `스킬` 화면과 같은 표와 오른쪽 상세. 상세에 `본문 읽기` 버튼이 있어 읽기 화면으로 간다 |
| 시스템 관리자 | 버전 차단·해제, 소유자 변경, 비활성화·활성화, 폐기 |
| 그룹 관리자 | 자기 그룹 배포 제외·포함만. 위의 네 가지는 보이지 않는다 |

시안의 `그룹 관리자`는 코드의 그룹 리더(`leaderGroups`)다. 지금 `SKILL_ADMIN`도 `스킬` 화면을 모두 쓴다(`canManageSkills`). 이 역할의 삭제는 ADR-0057의 제안일 뿐이므로 그대로 지원한다.

## 3. 아직 정하지 않은 것 (먼저 묻는다)

**스킬만 있는 동안의 메뉴 구성.** 문서가 서로 다르다.

- 시안의 메뉴는 `둘러보기`와 `스킬`(그리고 `규칙`, `설계 문서`)이다. 스킬만 있으면 `둘러보기`와 `스킬`의 읽기 화면이 거의 같아진다.
- DESIGN.md 4.1절은 스킬만 있는 동안 `둘러보기` 메뉴 하나로 시작한다고 적었다.

사용자는 시안을 **세 가지 이상** 비교해 고르기를 원한다. 출발점으로 쓸 안:

1. `둘러보기` 하나. 관리 권한이 있으면 그 안에 `읽기`·`관리` 전환이 보인다. 메뉴가 가장 적고 4.1절과 맞는다(추천).
2. `둘러보기`와 `스킬`. 전환은 `스킬`에 둔다. 확정 시안 그대로이고 유형이 늘어도 메뉴가 바뀌지 않지만, 지금은 읽기 화면이 둘이다.
3. 지금처럼 메뉴 둘을 두고, 읽기 화면과 관리 상세에 서로 가는 버튼만 둔다. 가장 작은 변경이다.

함께 물을 것: 관리 권한이 있는 사람이 메뉴를 열었을 때 `읽기`와 `관리` 중 무엇이 먼저 보이는지.

`규칙`과 `설계 문서` 화면은 이 작업에 넣지 않는다. 서버에 승인과 공유 범위가 먼저 필요하다(DESIGN.md 4.1절).

## 4. 지금 코드

| 영역 | 위치 |
|---|---|
| 메뉴와 권한 | `console/src/App.tsx`의 `NAV_ITEMS`(`browse`는 `allowAll`, `skills`는 `SKILL_ROLES`와 `allowLeader`), `canManageSkills`, `isGroupLeader` |
| 읽기 | `ContentBrowser.tsx`(목록), `ContentReader.tsx`(본문·파일·버전 이력) |
| 관리 | `SkillsPanel.tsx`. `canManageAll`이 거짓이면 그룹 배포 제외·포함 버튼만 보인다 |
| 두 칸 전환 부품 | `SegmentedControl.tsx`. 읽기 화면의 `읽기`·`원문`도 이것을 쓴다 |
| 화면 기록 | `App.tsx`의 `ScreenState`, `navigate`, `readSkill`, `panelViews`. 전환을 넣으면 뒤로 가기에서 어느 쪽이었는지도 되살린다 |
| 다른 화면에서 오는 링크 | 처리 이력의 `스킬 상세로 이동`이 `setLinkedSkillId`와 `navigate("skills")`로 관리 화면을 연다. 메뉴가 바뀌면 함께 고친다 |
| 읽기 API | `/admin/api/content/skills*`(`handlers/content.rs`, 권한은 `ConsoleSkillAuth`) |
| 관리 API | `/admin/api/skills*` |

## 5. 주의할 것

- **두 API의 범위가 다르다.** 읽기 API는 관리자라도 앱 사용자와 같은 규칙(승인 여부, 공유 범위, 스킬 사용 차단)을 따른다(DESIGN.md 6절 2번). 그래서 관리 목록에 있는 스킬이 읽기에서는 보이지 않을 수 있다. `본문 읽기`는 이 경우를 처리해야 하며, 읽기 API의 권한을 넓혀 해결하지 않는다.
- 본문이나 파일을 열면 열람 기록이 남는다. 전환만으로 본문이 저절로 열리지 않게 한다.
- `읽기`·`관리`와 읽기 화면 안의 `읽기`·`원문`은 이름이 겹친다. 테스트와 화면 읽기 프로그램이 구분할 수 있게 묶음 이름을 다르게 준다.
- 메뉴를 없애거나 이름을 바꾸면 `docs/design-console.md` 3장과 8장, `CLAUDE.md`, `ui-admin-custom` 스킬의 메뉴 설명도 고친다.
- 답변과 질문은 한국어로 한다. 커밋, 푸시, PR은 사용자가 요청할 때만 한다.

## 6. 확인 방법

저장소 맨 위에서 실행한다. 콘솔을 먼저 빌드하지 않으면 서버에 옛 화면이 들어간다.

```sh
(cd console && npx tsc --noEmit && npx vitest run)
npm --prefix console run build && npm --prefix console run check:csp
SYNAPSE_LAB_REQUIRE_CONSOLE=1 cargo build -p synapse-lab-api --bin synapse-lab-console
node tools/console-check/check.mjs <캡처 폴더>
```

- 관련 시험: `ContentBrowser.test.tsx`, `SkillGovernance.test.tsx`, `ScreenHistory.test.tsx`, `ListFilters.test.tsx`, `Groups.test.tsx`(그룹 리더). 새 규칙은 `TESTS.md`에 `TEST-UI-058`부터 올린다.
- `check.mjs`는 `둘러보기`와 결재, 감사 로그, 처리 이력을 메뉴 이름으로 찾는다. 메뉴가 바뀌면 함께 고친다. `스킬` 관리 화면은 아직 보지 않으므로 단계를 더한다.
- 서버를 고치면 `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, 계약 검사를 돌린다.

`56f04e0`에서 확인한 것(2026-12-23): 서버 테스트 415개, 콘솔 테스트 447개, clippy, 타입, CSP, 계약 검사, `check.mjs` 통과. 그룹 리더와 감사자 계정의 화면은 눈으로 보지 않았다.

## 7. 그다음 일

1. 남은 팝업, 설정, 가입·로그인 화면의 shadcn/ui 전환: [handoff-shadcn-ui-migration.md](handoff-shadcn-ui-migration.md) 4절 3번부터.
2. 푸시와 PR: 이슈 #149와 shadcn/ui 전환을 나눠 올릴지 정하지 않았다. 5단계(`56f04e0`)는 shadcn/ui 부품을 쓰므로 `0398814`보다 먼저 병합할 수 없다.
