# 살.자리 모바일웹 (PWA, 0.504.1-web)

안드로이드 폰앱(0.504)과 같은 기능을 브라우저에서 쓰는 웹앱(PWA)이다. 주로 아이폰 사용자가 쓰며, 안드로이드 폰은 앱(Play 스토어) 사용을 권장한다. 이름·아이콘·화면 디자인은 폰앱과 같다(아이콘은 폰앱 런처 아이콘, 화면 값은 폰앱 `ui/Components.kt` 등 기준). 안드로이드 브라우저로 열면 로그인 화면에 앱 설치 안내와 [Play 스토어에서 앱 받기] 버튼이 나오지만 웹도 그대로 쓸 수 있다(막지 않음). 단 **안드로이드에서는 웹앱으로 설치할 수 없다**(0.518-web.2, `js/install.js`가 manifest를 떼어 냄). 설치는 아이폰·아이패드·PC에서만 한다. 아이폰은 Safari에서 열고 **공유 → 홈 화면에 추가**로 설치해 쓴다.
빌드 도구·외부 라이브러리 없이 정적 파일(HTML·ES 모듈·CSS)만으로 동작한다. 서버는 폰앱과 같은 Supabase 프로젝트·테이블·RPC를 그대로 쓴다(스키마 변경 없음).

## 기능 범위
| 구분 | 내용 |
|---|---|
| 같음 | 이메일 로그인·가입·비밀번호 재설정, 홈(공지·날씨·당일/당월/올해/최근 습사·실험실·추천·활터·궁시장 카드, 카드 구성), 당일습사(단순/상세 입력·습사중단·순 메뉴·습사조건·활/화살 변경·날씨·습사일기), 습사일지(달력·년별·그래프), 순위비교, 회원정보(프로필·소속정·사대 조건·나침반·사수 조건·활/화살 목록·조건 이력·순위 공개·CSV·로그아웃·탈회), 피드백, 활터·궁시장 목록과 수정/변경 요청, 서버 동기화(전송 큐·충돌 규칙은 폰앱 이식) |
| 뺀 것 | 워치 연동, 앱 안 관리자 화면(관리자 웹 `admin-web/` 사용), 소셜 로그인(폰앱도 숨김) |
| 다른 점 | 나침반: 아이폰은 [방향 센서 켜기]를 눌러 권한을 허용해야 하고, 센서가 없으면 나침반을 끌어서 방향을 정한다. CSV: 공유 시트(지원 시) 또는 내려받기. 전화: `tel:` 링크 |

## 보안 설계
- **키**: `config.js`에는 Supabase 주소와 **공개(anon/publishable) 키만** 넣는다. 앱이 `service_role`·`sb_secret_` 키를 감지하면 실행을 거부한다. 데이터 보호는 서버 RLS가 담당한다. `config.js`는 커밋하지 않는다(`sal-zari/.gitignore`).
- **토큰**: 접근 토큰은 메모리에만 둔다. 갱신 토큰은 IndexedDB에 **추출 불가능한 AES-GCM 키로 암호화**해 저장한다(localStorage·쿠키 사용 안 함). 여러 탭이 동시에 갱신하지 않도록 Web Locks로 묶는다.
- **XSS**: 화면 글자는 전부 `textContent`로 넣는다(innerHTML 없음). 공지 마크다운은 제목·목록·굵게·http(s) 링크만 DOM으로 만들고 그 밖은 글자로 둔다. 엄격한 CSP(`script-src 'self'`, 인라인 스크립트·스타일 속성 없음, `connect-src`는 Supabase·Open-Meteo만), `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`(`_headers`).
- **계정 전환·로그아웃**: 다른 계정으로 로그인하면 이 기기 데이터를 지울지 묻고, 로그아웃은 미전송 기록을 먼저 보낸 뒤 이 기기 데이터를 지운다. 갱신 토큰이 거부되면 기록은 남기고 잠근다(같은 계정으로만 다시 열림).
- **재설정 링크**: 메일 링크의 토큰은 주소창에서 즉시 지우고(history.replaceState) 서버에서 확인한 뒤 새 비밀번호를 받는다. 변경 후 모든 세션을 끊는다. 가입 확인 링크로는 자동 로그인하지 않는다.
- **로그인 제한**: 5회 실패 시 30초 대기(서버 제한과 별개).
- **서비스 워커**: 앱 껍데기만 캐시한다. Supabase·날씨 응답은 캐시하지 않는다. `config.js`는 네트워크 우선, 오프라인일 때만 마지막 사본을 쓴다.

## 배포 (전용 저장소 `salzari-web` → Cloudflare Workers, 2026-12-27)
원본은 항상 `project-sal`의 `sal-zari/mobile-web`이다. `main`에 push하면 GitHub Action `.github/workflows/sal-zari-web-sync.yml`이 이 폴더를 `OnuieBaram/salzari-web`으로 옮기고, 그 저장소에 연결된 Cloudflare가 다시 배포한다. `salzari-web`에서 직접 고치면 다음 반영 때 덮어쓴다.
1. GitHub에 `salzari-web` 저장소(Private, README 포함, 분기 `main`)를 만든다. 배포 키 한 쌍을 만들어 공개 키는 `salzari-web` → Settings → Deploy keys(Allow write access), 개인 키는 `project-sal` → Settings → Secrets and variables → Actions의 `SALZARI_WEB_DEPLOY_KEY`에 넣는다.
2. Cloudflare → Workers & Pages에서 Worker `salzari-web`을 만들어 저장소 `salzari-web`에 연결한다. 루트 디렉터리 `/`, 빌드 명령 `bash tools/make-config.sh`, 배포 명령 `npx wrangler deploy`(`wrangler.jsonc`). 공개하지 않을 파일은 `.assetsignore`.
3. 설정 → 빌드 → 변수 및 암호: `SALZARI_SUPABASE_URL`(예: `https://xxxx.supabase.co`), `SALZARI_ANON_KEY`(공개 키), 선택 `SALZARI_REDIRECT`(배포 주소, 끝에 `/`). 스크립트가 형식을 검사하고 service_role·secret 키면 빌드를 실패시킨다.
4. `_headers`가 보안 헤더(CSP·HSTS 등)를 붙인다. 사용자 도메인을 쓰면 그 주소로 3·5단계 값을 맞춘다.
5. **Supabase 대시보드 → Authentication → URL Configuration**
   - Redirect URLs에 배포 주소를 **정확히** 추가(예: `https://salzari-web.onuiebaram.workers.dev/`, 와일드카드 금지). 기존 `salzari://auth-callback`은 그대로 둔다.
   - Site URL을 바꾸면 폰앱 메일 링크에도 영향이 있으니 바꾸지 말고 Redirect URLs만 추가한다.
6. 배포 후 아이폰 Safari로 열어 로그인 → 홈 화면에 추가.

로컬에서 직접 올리려면(대안): `config.example.js`를 `config.js`로 복사해 값을 넣고 `npx wrangler deploy`(Node 필요). 이때도 `config.js`는 커밋하지 않는다.

## 주의
- **아이폰 저장소**: Safari에서 홈 화면에 추가하지 않고 쓰면 오래 열지 않을 때(약 7일) 사이트 저장소가 지워질 수 있다. 기록은 서버로 보내지므로 로그인 상태에서 동기화되면 복원되지만, **보내지 못한 기록은 사라질 수 있다**. 홈 화면 앱으로 쓰고, 회원정보 [데이터]의 "보내지 않은 기록" 수가 0인지 확인한다. 앱은 시작할 때 영구 저장소를 요청한다.
- 0.517-web(폰 0.509·0.516과 같음): 브라우저 위치 권한을 허용하면 좌표를 소수 둘째 자리(약 1km)로 잘라 현재 날씨(Open-Meteo)와 근처 활터(3km, 오늘 활터·소속정은 6km)를 찾는다. 거부하면 회원정보 지역 대표 좌표로 날씨를 받고 근처 활터는 찾지 않는다. 좌표는 서버에 보내지 않는다. 웹에는 주소 변환기가 없어 활터 좌표는 폰 앱이 채운다. `_headers`의 `Permissions-Policy`는 `geolocation=(self)`여야 한다.
- 앱 버전은 `js/version.js`, 서비스 워커 캐시 이름은 `sw.js`의 `VERSION`. 파일을 바꿔 배포할 때 `VERSION`을 올려야 설치된 앱이 새 파일을 받는다.

## 파일
| 경로 | 내용 |
|---|---|
| `index.html`, `css/app.css`, `manifest.webmanifest`, `sw.js`, `icons/` | 껍데기·스타일·PWA |
| `js/domain.js` | 폰앱 core 로직 이식(세션·통계·순위·활/화살·조건 이력·CSV 등) |
| `js/store.js`, `js/outbox.js`, `js/data.js` | IndexedDB 저장소·전송 큐 |
| `js/api.js`, `js/secret.js`, `js/sync.js` | Supabase 호출·토큰 암호화 보관·동기화/인증 |
| `js/app.js`, `js/ui/*.js` | 화면 |
| `_headers`, `config.example.js`, `tools/make-config.sh` | 배포 설정 |
