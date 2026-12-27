// 로그인 화면(로그인 필수). 이메일 로그인·가입, 비밀번호 재설정(메일 → 링크 → 새 비밀번호).
import { h, icon } from '../dom.js';
import { btn, sub, field, seg, copyright } from './parts.js';
import { SignupRules, orderRegions } from '../domain.js';
import { cpTake } from '../util.js';

function pwField(v, onInput, placeholder, autocomplete) {
  let shown = false;
  const inp = field(v, onInput, { type: 'password', placeholder, autocomplete });
  const b = h('button', { type: 'button', class: 'icon-btn eye', 'aria-label': '비밀번호 보기', onclick: () => { shown = !shown; inp.type = shown ? 'text' : 'password'; b.replaceChildren(icon(shown ? 'eyeOff' : 'eye', 20, '#6B7780')); b.setAttribute('aria-label', shown ? '비밀번호 숨기기' : '비밀번호 보기'); } }, icon('eye', 20, '#6B7780'));
  return h('div.pw', inp, b);
}

// 안드로이드 브라우저로 열면 앱 설치를 권한다(웹은 그대로 쓸 수 있다). 아이폰·PC에서는 표시하지 않는다.
const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.onuiebaram.hwal.salzari';
function androidNotice() {
  if (!/Android/i.test(navigator.userAgent || '')) return null;
  return h('div.app-notice', { role: 'note' },
    h('div', { text: '안드로이드 폰은 살.자리 앱 사용을 권장합니다. 워치 연동과 최신 기능은 앱에서만 쓸 수 있습니다.' }),
    h('a', { class: 'btn outlined full', href: PLAY_URL, target: '_blank', rel: 'noopener noreferrer', text: 'Play 스토어에서 앱 받기' }));
}

/** 0.509 가입 선택 항목: 성별·지역·소속정. 목록은 로그인 전 공개 이름 목록에서 받고, 못 받으면 가입 뒤 회원정보에서 입력. */
const NONE = '선택 안 함';
function signupOptional(app, v) {
  if (v.dir === undefined) { v.dir = null; v.dirFailed = false; app.cloud.signupDirectory().then((d) => { v.dir = d; app.render(); }, () => { v.dirFailed = true; app.render(); }); }
  const sel = (opts, cur, ph, onCh, disabled) => h('select', { class: 'sel', disabled, onchange: (e) => onCh(e.target.value) },
    [h('option', { value: '', text: ph })].concat(opts.map((o) => h('option', { value: o, text: o, selected: o === cur }))));
  const g = ['남', '여'];
  const d = v.dir; let dirPart;
  if (d) {
    const clubs = v.region ? d.clubsIn(v.region) : [];
    dirPart = [h('div.row.gap', sel(orderRegions(d.regions), v.region, '지역', (x) => { v.region = x; v.club = ''; app.render(); }, false),
      sel(clubs, v.club, v.region ? '소속정' : '지역 먼저', (x) => { v.club = x; }, !v.region || !clubs.length)),
      sub('목록에 없는 소속정은 가입 후 회원정보에서 [기타]로 등록하세요.', 'small')];
  } else if (v.dirFailed) dirPart = h('div.row', sub('지역·소속정 목록을 불러오지 못했습니다. 가입 후 회원정보에서 입력할 수 있습니다.', 'small grow'), h('button', { type: 'button', class: 'link', text: '다시', onclick: () => { v.dir = undefined; app.render(); } }));
  else dirPart = sub('지역·소속정 목록을 불러오는 중…', 'small');
  return h('div.signup-opt', sub('선택 입력(나중에 회원정보에서 바꿀 수 있습니다)', 'small'),
    seg([NONE, ...g], v.gender ? g.indexOf(v.gender) + 1 : 0, (i) => { v.gender = i === 0 ? '' : g[i - 1]; app.render(); }), dirPart);
}

/** 0.507 이름 필수 창(로그인·복원 뒤 이름이 비어 있으면). */
export function nameDialog(app) {
  const v = (app.view.reqName ||= { name: '', err: null, saving: false });
  return h('div.backdrop', h('div', { class: 'modal', role: 'dialog' }, h('div.m-title', { text: '이름을 입력하세요' }),
    sub('순위비교와 소속정 목록에 보일 이름입니다. 회원정보에서 언제든 바꿀 수 있습니다.', 'm-body'),
    field(v.name, (x) => { v.name = cpTake(x, SignupRules.NAME_MAX); v.err = null; }, { placeholder: '이름', autocomplete: 'name' }),
    v.err ? h('div', { class: 'err', role: 'alert', text: v.err }) : null,
    btn(v.saving ? '저장 중…' : '저장', async () => {
      v.saving = true; app.render(); const e = await app.cloud.saveRequiredName(v.name); v.saving = false; v.err = e;
      if (!e) { app.view.reqName = null; app.cloud.request(); app.toast('이름을 저장했습니다'); } app.render();
    }, { full: true, disabled: v.saving })));
}

export function render(app) {
  const c = app.cloud, st = c.state, v = (app.view.login ||= { mode: 'login', email: '', pw: '', np: '', np2: '', forgotMsg: null, sending: false });
  const box = h('div.card.login-card');
  const head = h('div.login-head', h('img', { class: 'login-logo', src: 'icons/app-logo.png', alt: '살.자리 로고' }), h('div.app-name', { text: '살.자리' }), sub('국궁습사기록'));
  const add = (...k) => box.append(...k.flat(Infinity).filter((x) => x != null && x !== false));
  const err = (t, cls = 'err') => (t ? h('div', { class: cls, role: 'alert', text: t }) : null);

  if (st.recovery === 'checking') add(sub('링크를 확인하는 중…'));
  else if (st.recovery === 'expired') {
    add(h('div.m-title', { text: '링크를 사용할 수 없습니다' }), sub('링크가 만료되었거나 이미 사용되었습니다. 재설정 메일을 다시 요청하세요.', 'm-body'),
      btn('재설정 메일 다시 요청', () => { c.leaveRecovery(); v.mode = 'forgot'; app.render(); }, { full: true }),
      btn('로그인으로 돌아가기', () => { c.leaveRecovery(); v.mode = 'login'; app.render(); }, { full: true, outlined: true }), err(st.message));
  } else if (st.recovery === 'done') {
    add(h('div.m-title', { text: '비밀번호를 변경했습니다' }), sub('새 비밀번호로 로그인하세요. 다른 기기의 로그인 세션은 종료됩니다.', 'm-body'),
      btn('로그인 화면으로', () => { c.leaveRecovery(); v.mode = 'login'; app.render(); }, { full: true }));
  } else if (st.recovery === 'need') {
    add(h('div.m-title', { text: '새 비밀번호 입력' }),
      sub(st.recoveryEmail ? `계정: ${st.recoveryEmail}` : '', 'small'),
      sub('새 비밀번호를 정하세요(8자 이상). 본인이 요청한 재설정 메일이 아니면 취소하세요.', 'm-body'),
      pwField(v.np, (x) => { v.np = x; }, '새 비밀번호(8자 이상)', 'new-password'),
      pwField(v.np2, (x) => { v.np2 = x; }, '새 비밀번호 확인', 'new-password'),
      err(st.recoveryError),
      btn(st.recoveryBusy ? '변경 중…' : '비밀번호 변경', () => c.submitNewPassword(v.np, v.np2).then(() => { v.np = v.np2 = ''; }), { full: true, disabled: st.recoveryBusy }),
      btn('취소', () => c.leaveRecovery(), { full: true, outlined: true, disabled: st.recoveryBusy }));
  } else if (v.mode === 'forgot') {
    add(h('div.m-title', { text: '비밀번호 재설정' }), sub('가입한 이메일을 입력하면 재설정 링크가 담긴 메일을 보냅니다.', 'm-body'),
      field(v.email, (x) => { v.email = x; }, { type: 'email', placeholder: '이메일', autocomplete: 'email', inputmode: 'email' }),
      err(v.forgotMsg),
      btn(v.sending ? '보내는 중…' : '재설정 메일 보내기', async () => {
        v.sending = true; v.forgotMsg = null; app.render(true);
        const r = await c.requestReset(v.email); v.sending = false;
        if (r.ok) { v.mode = 'sent'; v.sentMsg = r.ok; } else v.forgotMsg = r.err;
        app.render(true);
      }, { full: true, disabled: v.sending }),
      btn('로그인으로 돌아가기', () => { v.mode = 'login'; v.forgotMsg = null; app.render(true); }, { full: true, outlined: true }));
  } else if (v.mode === 'sent') {
    add(h('div.m-title', { text: '재설정 메일을 보냈습니다' }), sub(v.sentMsg, 'm-body'),
      btn('로그인으로 돌아가기', () => { v.mode = 'login'; app.render(true); }, { full: true, outlined: true }));
  } else {
    const create = v.mode === 'signup';
    const submit = () => c.signIn(v.email, v.pw, create, v.name || '', { gender: v.gender, region: v.region, club: v.club }).then(() => { if (c.signedIn) { v.pw = ''; app.view.login = null; } });
    add(
      st.locked ? h('div', { class: 'warn', text: '로그인이 만료되었습니다. 이 기기의 기록은 그대로 보존되어 있습니다. 같은 계정으로 다시 로그인하세요.' }) : null,
      field(v.email, (x) => { v.email = x; }, { type: 'email', placeholder: '이메일(아이디)', autocomplete: 'username', inputmode: 'email' }),
      pwField(v.pw, (x) => { v.pw = x; }, create ? '비밀번호(8자 이상)' : '비밀번호', create ? 'new-password' : 'current-password'),
      create ? field(v.name || '', (x) => { v.name = cpTake(x, SignupRules.NAME_MAX); }, { placeholder: '이름(필수)', autocomplete: 'name' }) : null,
      create ? signupOptional(app, v) : null,
      err(st.message), st.info ? h('div', { class: 'info', text: st.info }) : null,
      btn(st.busy ? '처리 중…' : create ? '가입하고 시작' : '로그인', submit, { full: true, disabled: st.busy }),
      h('div.login-links',
        h('button', { type: 'button', class: 'link', text: create ? '로그인으로 돌아가기' : '가입하기', onclick: () => { v.mode = create ? 'login' : 'signup'; c.clearMessage(); } }),
        create ? null : h('button', { type: 'button', class: 'link', text: '비밀번호를 잊으셨나요?', onclick: () => { v.mode = 'forgot'; c.clearMessage(); } })));
    // Enter 키로 제출
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT') submit(); });
  }
  return h('div.login', head, androidNotice(), box, copyright());
}
