# 인수인계: 콘솔 shadcn/ui 전환, 나머지 화면

> 작성: 2026-12-23, 브랜치 `ppappasa/feat-shadcn-ui-components`. 새 세션이 별도 설명 없이 이어 갈 수 있게 쓴 자료다. 다르면 [ADR-0064](adr/0064-shadcn-ui-components.md)와 `CLAUDE.md`가 우선한다.

## 0. 시작하기 전에

- 구현은 로컬 커밋 `0398814`(결재 화면, 공용 부품), `841db6c`(사용자·그룹·스킬·사이드바), `56f04e0`(감사 로그, 처리 이력)에 있다. 그 아래에 이슈 #149 1~4단계 커밋 3개(`51a0896`, `9053d3c`, `c24866c`)가 있고, **모두 푸시와 PR 전이라 원격에 없다.**
- 사용자는 확정 시안의 남은 부분인 [스킬 화면의 `읽기`·`관리` 전환](handoff-skill-read-manage-switch.md)을 이 문서의 남은 일보다 먼저 하기로 했다.
- 작업 폴더는 `/Users/hoch/orca/workspaces/adehone-admin/bug-2`다. 다른 워크스페이스에서 하려면 `develop`이 아니라 이 브랜치에서 갈라야 한다. 두 창에서 이 폴더를 동시에 고치지 않는다.

새 창에 붙여 넣을 첫 요청:

> 콘솔 shadcn/ui 전환을 이어서 진행해줘. `docs/handoff-shadcn-ui-migration.md`와 `docs/adr/0064-shadcn-ui-components.md`를 먼저 읽어줘.

## 1. 한 줄 요약

결재 화면 2개, 사용자·그룹·스킬 화면, 감사 로그와 처리 이력, 왼쪽 메뉴, 공용 부품과 모든 배지는 옮겼다. **남은 것은 계정과 설정의 팝업, 설정 화면, 스킬 읽기 검색, 가입·로그인 화면이다.**

## 2. 사용자가 정한 것 (다시 묻지 않는다)

- 콘솔을 https://ui.shadcn.com/ 과 비슷하게 만든다. 부품에 관한 이전 합의보다 이 결정이 우선한다.
- 색은 라이트와 다크 모두 shadcn 기본 무채색이다. VS Code 회색과 주황은 쓰지 않는다.
- 상태 색도 shadcn을 따른다. 빨강만 쓰고 초록과 주황은 쓰지 않는다.
- 보조 글자색은 회색 면에서 4.35:1로 기준(4.5:1)에 못 미치는 것을 알고 shadcn 값을 골랐다.
- 본문은 14px이다. 감사 로그와 처리 이력만 34px 행이다.
- 목록 검색은 [Button Group 문서](https://ui.shadcn.com/docs/components/base/button-group)의 Input 예시 모양이다. 버튼은 돋보기만 보이고 이름과 툴팁이 `조회`다.

## 3. 이미 된 것

| 영역 | 위치 |
|---|---|
| 부품 원본(고치지 않는다) | `console/src/components/ui/`, 설정은 `console/components.json` |
| 테마와 옛 토큰 연결 | `console/src/styles/tokens.css`, `shadcn.css` |
| CSP 대응 | `main.tsx`와 `signup/main.tsx`의 `CSPProvider disableStyleElements` |
| 결재 화면 | `ApprovalDesk`, `ReviewPane`, `AccountReviewPanel`, `SkillReviewPanel`과 각 `*Detail` |
| 공용 부품 | `FilterMenu`, `PeriodFilter`, `ToolbarSearch`, `Pager`, `ActionConfirmModal` |
| 목록 화면 | `ListScreen.tsx`의 `ScreenHeader`, `LedgerTable`, `LedgerRow`, `LedgerCell`, `DETAIL_FACTS`. 사용자·그룹·스킬·감사 로그·처리 이력이 쓴다 |
| 팝업의 틀 | `ConsoleDialog`. `ActionConfirmModal`과 그룹 생성·수정 팝업이 쓴다. 남은 팝업도 이것으로 만든다 |
| 처리 중 버튼 | `BusyButton`에 `variant`와 `size`를 준다. `buttonVariants()`를 `className`에 넣지 않는다(외곽선이 투명해진다) |
| 상태 글자와 아이콘 | `StatusIndicator`, `SummaryHeaderStrip`, `DecisionTimeline`. 빨강만 남겼다 |
| 배지의 뜻 | `components/badge-variant.ts` |

## 4. 남은 일

순서는 제안이다. 화면 묶음마다 사용자에게 캡처를 보이고 확인받는다.

1. ~~상태 글자와 아이콘~~: 끝났다.
2. ~~사용자, 그룹, 스킬, 왼쪽 메뉴~~: 끝났다. `App.tsx`에 남은 옛 부품은 로그인 화면(6번에서 함께)이다.
3. **팝업**: `AvatarPickerDialog`, `ContactVerificationDialog`, `PasswordChangeDialog`, `ProfileEditDialog`, `TempPasswordDialog`와 `TermsSettings`, `RecoveryRequestDetail` 안의 팝업은 `ui/dialog`를 쓰지 않는다.
4. **설정**: `IntegrationSettings`, `SmsSettings`, `FilterRuleSettings`, `DelegateSettings`, `RetentionSettings`, `TermsSettings`, `TwoFactorSettings`, `PasswordSettings`, `AccountSettings`와 공용 `ToggleSwitch`, `InfoTip`.
5. **스킬의 `읽기`**: `ContentBrowser`의 큰 검색창. 버튼 없는 별도 모양이라 남겨 두었고, 바꿀지는 정해지지 않았다.
6. **가입 화면**: `signup/SignupPage.tsx`, `signup/RecoveryPage.tsx`, `LoginAccountParts.tsx`.
7. ~~이슈 #149 5단계(감사 로그와 처리 이력)~~: 끝났다. 34px 표는 `LedgerTable`의 `dense`, 날짜 줄은 `LedgerDay`다.
8. **정리**: 쓰는 곳이 없어지면 `.btn-*` 클래스와 옛 토큰(`--surface-*`, `--text-*`, `--status-*` 등)을 지운다.

남은 곳 찾기(`console/src`에서):

```sh
grep -rnE 'btn-(outline|primary|confirm|danger)|--status-|<(input|textarea|select)\b' --include='*.tsx' --exclude='*.test.tsx' App.tsx components signup
```

## 5. 지킬 것

- 버튼은 승인과 확정이 `default`, 위험이 `destructive`, 나머지는 `outline`이다.
- 왼쪽 메뉴는 shadcn `Sidebar`로 바꾸지 않는다. 모바일 메뉴로 바뀌고 겹쳐 뜨는 동작(ADR-0031)이 없다.
- 실패 알림은 손으로 닫는 지금 방식을 유지한다(ADR-0010). 토스트로 바꾸지 않는다. 토스트와 크기 조절 부품은 CSP 시험도 하지 않았다.
- 서버 CSP는 바꾸지 않는다. Geist 글꼴은 한글이 없어 넣지 않는다.
- 회색 행이 선택되면 `secondary` 배지는 바탕색 면으로 바뀐다(`tokens.css`의 `.ledger-row-selected`).

## 6. 명령과 함정

부품 추가(`console/`에서). 이 컴퓨터는 시스템 인증서를 써야 하며, 인증서 검증은 끄지 않는다. 이미 있는 파일을 덮어쓸지 물으면 `N`으로 답한다.

```sh
NODE_OPTIONS=--use-system-ca npm_config_strict_ssl=true npx shadcn@4.24.1 add <부품>
```

확인(저장소 맨 위에서). 콘솔을 먼저 빌드하지 않으면 서버에 옛 화면이 들어간다.

```sh
(cd console && npx tsc --noEmit && npx vitest run)
npm --prefix console run build && npm --prefix console run check:csp
SYNAPSE_LAB_REQUIRE_CONSOLE=1 cargo build --bin synapse-lab-console
node tools/console-check/check.mjs <캡처 폴더>
```

- 메뉴와 팝업은 `body` 끝에 그려진다. 팝업이 열리면 뒤 화면은 숨은 것으로 처리되므로 테스트에서 `hidden: true`가 필요할 수 있다.
- 배지와 버튼 테스트는 클래스 대신 `data-variant`를 본다.
- 사용자가 볼 때 쓴 시험 데이터는 커밋 전에 지운다.

## 7. 확인한 것과 못 한 것

- 2026-12-23: `56f04e0`에서 콘솔 테스트 447개, 서버 테스트 415개, 타입, 빌드, CSP, clippy, 계약 검사, `console-check` 통과.
- `console-check`는 스킬(읽기·관리), 결재, 감사 로그, 처리 이력만 본다. 사용자와 그룹은 임시 스크립트로 한 번 캡처했고 저장소에는 없다.
- 사용자, 그룹, 스킬은 라이트·다크·좁은 창(1100px)에서 임시 스크립트로 캡처해 확인했다(콘솔 오류와 가로 넘침 없음).
- 화면으로 보지 못한 것: 감사 결과 `거부`·`실패` 배지, 입력란이 더 있는 확인 창, 가입 화면, 새 모양의 실패 알림과 설정 메뉴 목록, 그룹 리더와 감사자 계정의 화면. 1100px에서 상세를 열면 사용자 목록의 역할 이름과 `스킬 차단` 배지가 잘린다.
- 콘솔 JavaScript는 약 172 kB에서 253 kB(gzip)로 늘었다(배지와 검색을 바꾸기 전 값).

## 8. 아직 정하지 않은 것

- **푸시와 PR**: 사용자가 요청할 때 한다. 이슈 #149 1~4단계를 먼저 병합하고 나머지를 별도 PR로 올리는 것을 권했으나 답은 받지 않았다. 5단계는 이 전환의 부품을 쓰므로 함께 올린다.
