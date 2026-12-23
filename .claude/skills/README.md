# 프로젝트 스킬 이름 규칙

폴더 이름은 `{영역}-{주제}-{출처}`이고, `SKILL.md`의 `name:`은 폴더 이름과 같게 유지한다.

| 영역 | 뜻 |
|---|---|
| `be` | 서버·API·백엔드 구현 |
| `ui` | 관리 콘솔 화면 |
| `test` | 테스트 방법과 레지스트리 |
| `doc` | 설계·결정·기획 문서 |

| 출처 | 뜻 |
|---|---|
| `ecc` | [everything-claude-code](https://github.com/affaan-m/everything-claude-code)에서 가져옴. 내용은 수정하지 않는다 ([ECC-NOTICE.md](ECC-NOTICE.md)) |
| `anthropic` | [anthropics/skills](https://github.com/anthropics/skills)에서 가져옴. 내용은 수정하지 않는다 ([ANTHROPIC-NOTICE.md](ANTHROPIC-NOTICE.md)) |
| `google` | [google-gemini/demolab](https://github.com/google-gemini/demolab)에서 가져옴. 내용은 수정하지 않는다 ([GOOGLE-NOTICE.md](GOOGLE-NOTICE.md)) |
| `custom` | 이 프로젝트에서 작성하거나 수정·병합한 것 |

**이름 규칙의 예외**: 아래 두 출처는 원본 폴더 이름을 그대로 쓴다. 내용은 수정하지 않는다.

- [jakubkrehel/skills](https://github.com/jakubkrehel/skills): 스킬끼리 이름으로 서로를 부르므로 이름을 바꾸면 연결이 끊긴다 ([JAKUBKREHEL-NOTICE.md](JAKUBKREHEL-NOTICE.md))
- [shadcn/ui](https://github.com/shadcn-ui/ui)의 `shadcn`: 불러올 때 `npx shadcn@latest`를 실행하므로 네트워크가 필요하다 ([SHADCN-NOTICE.md](SHADCN-NOTICE.md))

새 출처의 스킬을 추가할 때는 출처 이름을 그대로 붙인다(예: `be-api-superpowers`). 외부 스킬은 라이선스와 원본 커밋을 `ECC-NOTICE.md`처럼 기록한다.

## 현재 스킬

| 폴더 | 용도 | 원래 이름 |
|---|---|---|
| `be-rust-ecc` | Rust 관용구·소유권·오류 처리 | `rust-patterns` |
| `be-rust-custom` | 크레이트 구조, axum, sqlx, OpenAPI 흐름 | `synapse-lab-rust-backend` |
| `be-api-ecc` | OpenAPI 계약 우선 개발 | `contract-first` |
| `be-security-custom` | 인증·세션·RBAC·암호·아카이브 검증 규칙 | `synapse-lab-security` |
| `ui-admin-custom` | 관리 콘솔 디자인·CSP·한글 입력 규칙 | `synapse-lab-console-ui` |
| `ui-design-anthropic` | 새 UI의 미감·타이포그래피·문구 지침. 관리 콘솔에서는 `ui-admin-custom`이 우선 | `frontend-design` |
| `ui-design-google` | 웹 화면의 첫 화면 구성·색·글꼴·이미지·동작·문구 지침. 관리 콘솔에서는 `ui-admin-custom`이 우선 | `gemini-frontend-design` |
| `test-rust-ecc` | Rust 테스트 방법 | `rust-testing` |
| `test-registry-ecc` | 테스트 자산 목록과 `TEST-*` 관리 | `test-collaboration` |
| `doc-adr-ecc` | 아키텍처 결정 기록 | `architecture-decision-records` |
| `doc-capability-ecc` | 기능 범위·명세 정리 | `product-capability` |
| `better-layout`, `better-typography`, `better-colors`, `better-ui`, `better-motion`, `better-accessibility`, `better-writing` | 화면 품질을 영역별로 만들고 점검. 관리 콘솔에서는 `ui-admin-custom`이 우선 | 같음 |
| `better-interface` | 위 일곱 영역을 한 번에 검토 | 같음 |
| `build-design` | Figma 파일이나 시안 이미지를 화면으로 구현 | 같음 |
| `interface-review`, `explain-interface`, `break`, `state-machine`, `variant`, `viewport-audit`, `afk`, `upskill` | 사용자가 `/이름`으로 부를 때만 실행 | 같음 |
| `shadcn` | shadcn/ui 부품 조합 규칙과 CLI 사용법 | 같음 |
