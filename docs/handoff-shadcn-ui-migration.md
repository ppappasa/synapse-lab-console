# 인수인계: 콘솔 shadcn/ui 전환 (완료)

> 2026-12-23, 브랜치 `ppappasa/feat-shadcn-settings-and-dialogs`. 이슈 #149의 6단계는 모두 끝났다. 이 문서는 정한 것과 함정을 남긴 것이다. 다르면 [ADR-0064](adr/0064-shadcn-ui-components.md)와 `CLAUDE.md`가 우선한다.

## 1. 한 줄 요약

콘솔과 가입·찾기 화면 전체가 shadcn/ui 부품을 쓴다. 옛 토큰과 `.btn-*` 클래스는 지웠고, 다시 쓰면 `TEST-UI-043`이 실패한다.

## 2. 사용자가 정한 것 (다시 묻지 않는다)

- 콘솔을 https://ui.shadcn.com/ 과 비슷하게 만든다. 부품에 관한 이전 합의보다 이 결정이 우선한다.
- 색은 라이트와 다크 모두 shadcn 기본 무채색이다. VS Code 회색과 주황은 쓰지 않는다.
- 상태 색도 shadcn을 따른다. 빨강만 쓰고 초록과 주황은 쓰지 않는다.
- 보조 글자색은 회색 면에서 4.35:1로 기준(4.5:1)에 못 미치는 것을 알고 shadcn 값을 골랐다.
- 본문은 14px이다. 감사 로그와 처리 이력만 34px 행이다.
- 줄마다 있는 삭제 버튼은 빨간 버튼이 아니라 회색 휴지통 아이콘이다(필터 규칙, 약관 관리). 빨강은 확인 팝업의 버튼에 쓴다.
- 스킬 읽기의 큰 검색창은 크기와 위치를 두고 모양만 맞췄다. 검색창의 지우기 표시는 회색이다.
- 카드 목록과 읽기 화면은 불러오는 동안 스켈레톤을 보인다.
- 코드 상자는 `CodeBlock`이고 `shiki`로 색칠한다(`CodeText`). 색 원칙의 유일한 예외다.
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
| 팝업의 틀 | `ConsoleDialog`. 모든 팝업이 쓴다. 요청이 실패하면 `failure`로 팝업 안에 알린다(뒤 화면은 흐려져 읽을 수 없다). 다시 볼 수 없는 내용이면 `keepOnEscape`를 준다. 한 번만 보이는 값은 `OneTimeValueDialog`다 |
| 설정 화면의 줄 | `SettingsList`의 `SettingsSection`(제목 오른쪽 조작은 `action`), `SettingsCard`, `SettingsRow` |
| 연동 카드 | `IntegrationCard`. 메일과 문자가 함께 쓴다 |
| 확인 팝업의 첫 포커스 | `ActionConfirmModal`의 `initialFocus`. 입력 칸이 있는 팝업은 첫 칸을 준다(`autoFocus`는 듣지 않는다) |
| 로그인과 열린 화면 | `BrandHeading`(로고와 제목), `FormAlert`(양식의 오류), `PageShell`. 바탕은 `bg-background`다(`bg-sidebar`는 다크에서 카드와 같은 색이다) |
| 양식의 선택 칸 | `FilterMenu`에 `fullWidth`, `id`, `describedBy`, `invalid`를 준다 |
| 처리 중 버튼 | `BusyButton`에 `variant`와 `size`를 준다. `buttonVariants()`를 `className`에 넣지 않는다(외곽선이 투명해진다) |
| 상태 글자와 아이콘 | `StatusIndicator`, `SummaryHeaderStrip`, `DecisionTimeline`. 빨강만 남겼다 |
| 배지의 뜻 | `components/badge-variant.ts` |

## 4. 남은 일

없다. `CodeBlock`의 복사 버튼은 문구가 영어로 고정돼 있어 `CodeCopyButton`을 쓴다.

## 5. 지킬 것

- 팝업이 열리면 뒤 화면이 흐려져 상단 알림을 읽을 수 없다. 팝업의 요청이 실패하면 팝업 안에 알린다.
- `SettingsCard`는 넘치는 것을 자르지 않는다(대리 승인의 사람 찾기 목록이 카드 밖으로 나온다).
- `Textarea`는 글 길이에 맞춰 늘어나 `rows`가 듣지 않는다. 높이는 `min-h-*`로 준다.
- 버튼은 승인과 확정이 `default`, 위험이 `destructive`, 나머지는 `outline`이다.
- 찾기처럼 버튼이 여러 개인 양식은 첫 번째 방법만 `default`다. 버튼처럼 보이는 링크는 `<a className={cn(buttonVariants(...))}>`로 만든다.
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
- `Checkbox`는 `<input>`이 아니다. 테스트에서는 `getByRole("checkbox")`로 찾고 `aria-checked`를 본다(`getByLabelText`는 숨은 입력까지 둘을 찾는다). `SegmentedControl`은 `aria-pressed`다.
- 배지와 버튼 테스트는 클래스 대신 `data-variant`를 본다.
- 사용자가 볼 때 쓴 시험 데이터는 커밋 전에 지운다.
- Escape 테스트는 `window`가 아니라 팝업이나 `document`에 보낸다. 포커스 이동은 `waitFor`로 기다린다.
- 캡처는 `tools/console-check/check.mjs`의 방식(임시 서버와 headless Chrome)을 본뜬 임시 스크립트로 했고 저장소에는 없다. 포트를 나눠 여러 개를 함께 돌리면 빠르다. 캡처 스크립트에서 `/admin/api/auth/me`를 따로 부르면 CSRF 토큰이 바뀌므로 페이지를 새로 고친다. 메일 서버가 필요한 화면은 페이지를 열기 전에 `window.fetch`를 바꿔 응답을 흉내 낸다.

## 7. 확인한 것과 못 한 것

- 2026-12-23: 마지막 변경에서 콘솔 테스트 457개, 타입, 빌드, CSP, `console-check` 통과. 서버 코드는 바꾸지 않아 서버 테스트는 돌리지 않았다.
- 필터 규칙·연동·문자와 로그인·가입·찾기도 라이트와 다크로 캡처했다. 등록된 연동, 로그인의 계정 상태 안내, 가입과 찾기는 흉내 낸 응답이었다.
- `console-check`는 스킬(읽기·관리), 결재, 감사 로그, 처리 이력만 본다. 팝업과 설정은 임시 스크립트로 라이트와 다크를 캡처했고 콘솔 오류가 없었다. 좁은 창(1100px)은 프로필 편집 팝업, 인증, 계정, 데이터 보존만 봤다.
- 화면으로 보지 못한 것: 전화번호 인증 팝업(이메일 인증과 같은 부품), 인증 화면의 안내 상자, 지정된 대리자가 있는 목록, `인증됨` 표시, 감사 결과 `거부`·`실패` 배지, 찾기의 마지막 화면(임시 비밀번호·아이디)과 시간 만료, 로그인·가입·찾기의 영문 화면, 스킬 관리자가 보는 필터 규칙(조회 전용), 그룹 리더와 감사자 계정의 화면. 1100px에서 상세를 열면 사용자 목록의 역할 이름과 `스킬 차단` 배지가 잘린다.
