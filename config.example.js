// 이 파일을 config.js로 복사해 값을 넣는다. config.js는 커밋하지 않는다(.gitignore).
// - url: Supabase 프로젝트 주소(https://<프로젝트>.supabase.co)
// - anonKey: 공개(anon 또는 sb_publishable_) 키만. service_role·sb_secret_ 키는 절대 넣지 않는다(앱이 거부한다).
// - redirect(선택): 비밀번호 재설정·가입 확인 메일 링크가 돌아올 주소. 비우면 현재 페이지 주소.
//   Supabase 대시보드 > Authentication > URL Configuration > Redirect URLs 에 같은 주소를 등록해야 한다.
window.SALZARI_CONFIG = Object.freeze({
  url: 'https://YOUR-PROJECT.supabase.co',
  anonKey: 'YOUR-ANON-OR-PUBLISHABLE-KEY',
  redirect: '',
});
