// 웹앱 설치는 아이폰·아이패드·PC에서만 한다. 안드로이드는 Play 스토어 앱을 쓰므로 설치 정보(manifest)를 떼어 설치를 막는다(브라우저로 쓰는 것은 그대로).
// index.html의 manifest 링크 바로 뒤에서 먼저 실행돼야 하므로 module이 아닌 일반 스크립트다.
(function () {
  var ua = navigator.userAgent || '';
  var android = /Android/i.test(ua) || (navigator.userAgentData && navigator.userAgentData.platform === 'Android');
  // "데스크톱 사이트"로 열면 Linux PC로 보인다: 터치만 되고 마우스가 없으면 안드로이드로 본다
  if (!android && /Linux/i.test(ua) && !/CrOS/i.test(ua) && navigator.maxTouchPoints > 0 && window.matchMedia) android = !window.matchMedia('(any-pointer: fine)').matches;
  if (!android) return;
  document.querySelectorAll('link[rel="manifest"], meta[name="mobile-web-app-capable"]').forEach(function (e) { e.remove(); });
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); });
})();
