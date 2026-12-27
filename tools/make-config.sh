#!/usr/bin/env bash
# Cloudflare Pages 빌드 명령: 환경변수로 config.js를 만든다(저장소에는 config.js를 두지 않는다).
#   빌드 명령: bash tools/make-config.sh     출력 디렉터리: .     루트 디렉터리: sal-zari/mobile-web
#   환경변수: SALZARI_SUPABASE_URL, SALZARI_ANON_KEY, (선택) SALZARI_REDIRECT
set -euo pipefail
url="${SALZARI_SUPABASE_URL:-}"
key="${SALZARI_ANON_KEY:-}"
redirect="${SALZARI_REDIRECT:-}"

if [[ ! "$url" =~ ^https://[a-z0-9-]+\.supabase\.co/?$ ]]; then echo "SALZARI_SUPABASE_URL 형식이 올바르지 않습니다" >&2; exit 1; fi
if [[ ! "$key" =~ ^[A-Za-z0-9._-]{20,}$ ]]; then echo "SALZARI_ANON_KEY 형식이 올바르지 않습니다" >&2; exit 1; fi
if [[ "$key" == sb_secret_* ]]; then echo "비밀(secret) 키는 쓸 수 없습니다. 공개 키를 넣으세요" >&2; exit 1; fi
if [[ "$key" == *.*.* ]]; then
  payload="$(cut -d. -f2 <<<"$key" | tr '_-' '/+')"
  while (( ${#payload} % 4 )); do payload="${payload}="; done
  if base64 -d <<<"$payload" 2>/dev/null | grep -q '"role" *: *"service_role"'; then echo "service_role 키는 쓸 수 없습니다" >&2; exit 1; fi
fi
if [[ -n "$redirect" && ! "$redirect" =~ ^https://[^\"\'\\[:space:]]+$ ]]; then echo "SALZARI_REDIRECT 형식이 올바르지 않습니다" >&2; exit 1; fi

cat > config.js <<EOF
// 배포 때 tools/make-config.sh가 만든 파일(커밋하지 않음)
window.SALZARI_CONFIG = Object.freeze({ url: '${url%/}', anonKey: '${key}', redirect: '${redirect}' });
EOF
echo "config.js 생성 완료"
