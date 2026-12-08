# Screen Mark 데스크톱 앱 이어가기

알캡처 같은 윈도우 데스크톱 프로그램. 기존 크롬 확장(`../extension`)의 편집기를 그대로 재사용하고, 화면 캡처·클립보드·저장만 OS 레벨(Rust)로 새로 붙였다. 엔진은 윈도우 내장 WebView2라 Electron보다 가볍다.

상태: **첫 동작 버전 완성.** 브랜치 `feat/desktop-tauri`. 2026-12-08.

## 무엇이 되나 (검증 결과)

| 항목 | 상태 | 어떻게 확인했나 |
|---|---|---|
| Rust 백엔드 컴파일 | 됨 | `cargo build` 성공, exe 생성 |
| OS 화면 캡처(xcap) | 됨 | `cargo run --example capture_check` → 실제 화면 1920×1080 PNG 생성(열어서 실제 화면 확인) |
| 영역 크롭 | 됨 | 같은 예제에서 960×540 크롭 PNG 생성 |
| 클립보드 이미지(arboard) | 됨 | 같은 예제에서 set 후 get으로 읽기 재확인(왕복 960×540) |
| PNG 저장 | 됨 | 예제가 쓴 PNG를 열어 확인 |
| 편집기 UI·주석(재사용 코드) | 됨 | `dist`를 정적 서버로 띄워 브라우저에서 이미지 드롭→번호 라벨 추가→`Marks:1`, 저장·복사 버튼 활성 확인 |
| 설치 파일(NSIS) | 빌드 중/확인 필요 | `cargo tauri build` 산출물. 생성 경로는 아래 |

**아직 내가 직접 못 본 것:** 실제 Tauri 창에서 캡처 버튼을 눌러 오버레이→편집기→복사까지 이어지는 전체 클릭 흐름. 개발 빌드 창이 Start 메뉴에 없어 computer-use로 이름 매칭이 안 돼 GUI를 직접 조작하지 못했다. 구성 요소(캡처·크롭·클립보드·편집기)는 각각 위처럼 실증했다. **설치 후 한 번 직접 눌러 확인 필요.**

## 구조

```
desktop/
  scripts/sync-frontend.mjs   # ../extension 공유 파일 복사 + editor.html 패치 → dist/
  src/                        # 데스크톱 전용 프런트엔드
    desktop.js                #   Tauri 브리지(캡처 버튼·클립보드/저장 우회)
    desktop.css               #   캡처 버튼 레이아웃
    region.html / region.js   #   영역 선택 오버레이
  dist/                       # 조립 결과(gitignore). tauri가 이걸 번들
  src-tauri/
    src/main.rs               # 캡처(xcap)·클립보드(arboard)·저장(rfd) 명령
    examples/capture_check.rs # OS 레벨 동작 검증 하네스
    tauri.conf.json, Cargo.toml, capabilities/default.json
    icons/                    # gitignore. 없으면 `cargo tauri icon` 재생성
  HANDOFF.md
```

### 재사용 원칙 (중요)
- `../extension`이 편집기 코어의 **단일 정본**. editor.js·model.js·render.js·i18n.js·translations.js·storage.js·editor.css·language.css·selection.css는 전부 `chrome.*` 없는 순수 코드라 **그대로 복사**해 쓴다(손으로 맞춘 사본 아님).
- `sync-frontend.mjs`가 매 빌드 전 그 파일들을 `dist/`로 복사하고, `editor.html`만 문자열 패치(캡처 버튼 2곳·desktop.css·desktop.js 삽입). extension의 editor.html 구조가 바뀌면 이 패치의 marker 문자열을 맞춰야 한다.
- storage.js는 IndexedDB를 쓰는데 WebView2에서 그대로 영속·작동한다. 캡처→편집기 전달도 확장과 같은 `editor.html?id=...&copy` 경로를 재사용.

### 데스크톱이 OS에서 새로 하는 일
- 캡처 버튼 → Rust `capture_fullscreen` / `begin_region_capture`. 자기 창을 숨기고 주 모니터를 찍는다.
- 영역: 고정 스크린샷을 전체화면 오버레이(region.html)에 띄우고 드래그 → 화면 픽셀을 물리 픽셀로 환산해 Rust가 크롭 → `capture-ready` 이벤트로 주 창에 전달.
- 복사: WebView2의 이미지 클립booard 쓰기가 불안정해서 `navigator.clipboard.write`를 가로채 Rust `copy_png_to_clipboard`(arboard)로 보낸다. 편집기 코드는 안 건드림.
- 저장: 편집기의 `<a download>` 클릭을 가로채 네이티브 저장 대화상자(rfd)로.

## 빌드·실행

```powershell
# 개발 실행(창 띄움)
cd C:\Users\first\project\screen-mark\desktop
cargo tauri dev

# 설치 파일 만들기 (release + NSIS)
cargo tauri build
```

- 아이콘이 없으면(`src-tauri/icons/` 비었으면) 먼저: `cargo tauri icon ..\extension\icons\128.png`
- 설치 파일 경로: `src-tauri/target/release/bundle/nsis/Screen Mark_1.3.0_x64-setup.exe`
- 실행 exe(설치 없이): `src-tauri/target/release/screen-mark-desktop.exe`
- 전제: Rust·Node·WebView2 런타임(윈도우 11 기본 포함). 확인은 `rustc --version`, `cargo tauri --version`.

## 알려진 한계 / 다음 작업

- **멀티 모니터**: 주 모니터 1개만 캡처한다. 다중 모니터 전체 캡처·모니터 선택은 미구현.
- **영역 선택 UX**: 라이브 화면 위 투명 오버레이가 아니라, 고정 스크린샷을 창에 띄워 그 위에서 드래그하는 방식(확장의 선택 화면과 동일). 알캡처처럼 "찍기 전 실화면 위 드래그"를 원하면 투명 오버레이로 바꿔야 한다.
- **저장 상태 문구**: 저장 대화상자를 취소해도 편집기가 잠깐 "PNG 다운로드 시작됨"을 보일 수 있다(편집기 원본 문구). desktop.js가 실제 결과로 덮어쓰지만 순간 어긋날 수 있음.
- **전역 단축키**(예: PrintScreen로 캡처) 미구현. 트레이 아이콘·자동 시작도 없음.
- **아이콘**: 확장의 128px를 업스케일해 생성. 전용 1024px 아이콘을 만들면 선명해진다.
- **서명 없음**: 설치 시 윈도우 SmartScreen 경고가 뜰 수 있다(코드 서명 인증서 미적용).
- **최종 확인**: 설치 파일로 설치 → 전체 화면/영역 캡처 → 사각형·번호 → 복사(AI 채팅 붙여넣기)·저장을 한 번 눌러 끝까지 확인.

## 커밋
`screen-mark/` 안에서 커밋하면 soloandco 계정으로 처리된다. 기존 `extension/`은 건드리지 않았다.
