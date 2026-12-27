// 앱 진입점: 저장소·로그인 상태를 준비하고 화면(탭·하위 화면·팝업·안내)을 그린다.
import { h, clear, icon } from './dom.js';
import { Data } from './data.js';
import { Cloud, MSG } from './sync.js';
import { WeatherSvc } from './weather.js';
import { PresenceSvc } from './presence.js';
import { HereSvc } from './here.js';
import * as Club from './ui/club.js';
import { todayKey, dayKey } from './util.js';
import { figuresByDay } from './domain.js';
import { btn, sub, modalFrame } from './ui/parts.js';
import * as Login from './ui/login.js';
import * as Home from './ui/home.js';
import * as Today from './ui/today.js';
import * as Diary from './ui/diary.js';
import * as Rank from './ui/rank.js';
import * as Member from './ui/member.js';
import * as Lists from './ui/lists.js';
import * as Pyeonsa from './ui/pyeonsa.js';

import { APP_VERSION } from './version.js';
export { APP_VERSION };
const TABS = [['home', '홈', 'home'], ['today', '당일습사', 'today'], ['diary', '습사일지', 'diary'], ['rank', '순위비교', 'rank'], ['member', '회원정보', 'me']];

class App {
  constructor() {
    this.data = new Data(); this.cloud = new Cloud(this.data); this.weather = new WeatherSvc(this.data);
    this.here = new HereSvc(this.data, this.cloud); this.weather.here = this.here;     // 0.509·0.516 현재 위치(약 1km)
    this.presence = new PresenceSvc(this.data, this.cloud); this.data.onSessionChange = () => this.presence.onLocalChange();   // 0.517
    this.dest = { t: 'home' }; this.stack = []; this.modal = null; this.toastText = null; this.toastTimer = null;
    this.refreshing = false; this.pending = false; this._days = null; this._daysVer = -1; this.view = {};
    this.root = document.getElementById('app');
  }
  async start() {
    try { await navigator.storage?.persist?.(); } catch (e) { /* 지원 안 함 */ } // 오프라인 기록이 저장소 정리로 지워지지 않게 요청
    await this.data.load();
    await this.cloud.init();
    this.data.subscribe(() => this.render());
    this.cloud.subscribe(() => this.render());
    window.addEventListener('popstate', () => this.onPop());
    history.replaceState({ salzari: 0 }, '');
    document.addEventListener('focusout', () => setTimeout(() => { if (this.pending && !this.typing()) this.render(); }, 0));
    // 날짜가 바뀌면(자정) 화면을 다시 그린다
    this.day = todayKey(); setInterval(() => { if (todayKey() !== this.day) { this.day = todayKey(); this.render(true); } }, 30000);
    this.render(true);
    if (this.cloud.signedIn) this.cloud.onForeground();
    // 0.509: 앱을 켰을 때(다시 볼 때) 소속정 정보 확인(하루 한 번)
    const homeCheck = () => setTimeout(() => { if (this.cloud.signedIn && document.visibilityState === 'visible') this.here.checkHome(this, 'open'); }, 4000);
    homeCheck(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') homeCheck(); });
  }
  /** 오늘(합친) 습사와 그 장비·활터 이력. */
  todayGear() { const v = Today.todayView(this); return { session: v.session, gears: Today.todayMeta(this, v).gears }; }
  openClubHere(near) { Club.openClubHere(this, near); }
  openHomeClub(m) { Club.openHomeClub(this, m); }
  /** 0.509: 홈 소속정 칩 → 회원정보의 소속정 정보 카드. */
  /** 0.507 실험실 "앱 내 기능" 카드: 기능 키로 화면을 연다(폰 openLabFeature와 같은 키). */
  openFeature(key) {
    if (key === 'ranges' || key === 'makers' || key === 'feedback') this.go({ t: key });
    else if (key === 'pyeonsa') this.go({ t: 'pyeonsa' });
    else this.toast('이 버전에서는 열 수 없는 기능입니다. 화면을 새로 고치세요');
  }
  openMemberClub() { this.goTab('member'); requestAnimationFrame(() => document.getElementById('member-club')?.scrollIntoView({ block: 'start' })); }

  // ---- 공용 계산(데이터 버전별 캐시) ----
  get todayKey() { return todayKey(); }
  days() { if (this._daysVer !== this.data.ver) { this._days = figuresByDay(this.data.repo.list(), this.data.repo.allMeta()); this._daysVer = this.data.ver; } return this._days; }
  figures(date) { return this.days().find((f) => f.date === date) || null; }
  sessionsOn(date) { return this.data.repo.list().filter((st) => dayKey(st.session.startedAt) === date); }

  // ---- 이동 ----
  isTab(d) { return TABS.some((t) => t[0] === d.t); }
  go(dest) { this.stack.push(this.dest); this.dest = dest; this.modal = null; history.pushState({ salzari: this.stack.length }, ''); this.render(true); window.scrollTo(0, 0); }
  goTab(t) { if (this.dest.t === t) return; this.stack = t === 'home' ? [] : [{ t: 'home' }]; this.dest = { t }; this.modal = null; history.pushState({ salzari: 1 }, ''); this.render(true); window.scrollTo(0, 0); }
  back() { if (this.stack.length) history.back(); }
  onPop() {
    if (this.modal) { this.modal = null; history.pushState({ salzari: this.stack.length }, ''); this.render(); return; }
    if (this.stack.length) { this.dest = this.stack.pop(); this.render(true); }
  }

  // ---- 팝업·안내 ----
  openModal(m) { this.modal = m; this.render(); }
  closeModal() { this.modal = null; this.render(); }
  toast(t, ms = 2600) {
    this.toastText = t; if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastText = null; this.renderToast(); }, ms);
    this.renderToast();
  }
  confirm({ title, body, ok = '확인', cancel = '취소', danger = false }) {
    return new Promise((res) => this.openModal({ kind: 'confirm', render: () => modalFrame(this, () => { this.closeModal(); res(false); },
      h('div.m-title', { text: title }), body ? sub(body, 'm-body') : null,
      h('div.m-actions', btn(cancel, () => { this.closeModal(); res(false); }, { outlined: true }), btn(ok, () => { this.closeModal(); res(true); }, { danger }))) }));
  }
  /** 격자 선택 창. */
  pick(title, options, sel, onPick, o = {}) {
    this.openModal({ kind: 'pick', render: () => modalFrame(this, () => this.closeModal(),
      title ? h('div.m-title', { text: title }) : null,
      h('div', { class: 'pick-grid' + (o.cols ? ' c' + o.cols : '') }, options.map((t, i) => h('button', { type: 'button', class: 'pick-item' + (i === sel ? ' on' : ''), onclick: () => { this.closeModal(); onPick(t, i); } }, o.iconOf ? o.iconOf(t) : null, h('span', { text: t })))),
      sub('바깥을 누르면 닫힙니다', 'center small')) });
  }
  async pullRefresh() {
    if (this.refreshing) return;
    this.refreshing = true; this.render();
    try { const r = await this.cloud.pullToRefresh(); if (!r.ok && r.message) this.toast(r.message); this.view.extrasAt = 0; await Home.loadExtras(this, true); }
    finally { this.refreshing = false; this.render(); }
  }

  // ---- 그리기 ----
  typing() { const a = document.activeElement; return !!a && ((a.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(a.type)) || a.tagName === 'TEXTAREA') && this.root.contains(a); }   // 스위치·체크박스는 입력 중이 아님
  render(force = false) {
    if (!force && this.typing()) { this.pending = true; return; }
    this.pending = false;
    const st = this.cloud.state;
    const gated = !st.email || st.recovery !== 'none';
    const scrollY = window.scrollY;
    clear(this.root);
    Pyeonsa.onRender(this);
    if (!st.configured) { this.root.appendChild(configError(st.configReason)); return; }
    if (gated) { this.root.appendChild(Login.render(this)); }
    else {
      this.root.appendChild(h('main', { class: 'screen', id: 'screen' }, this.screen()));
      if (this.isTab(this.dest)) {
        if (this.dest.t === 'home') this.root.appendChild(h('button', { type: 'button', class: 'fab', 'aria-label': '카드 추가', onclick: () => this.openModal({ kind: 'addCard', render: () => Home.addCardModal(this) }) }, icon('plus', 26)));
        this.root.appendChild(bottomBar(this));
      }
      if (this.modal) this.root.appendChild(this.modal.render());
      if (st.restoring) this.root.appendChild(h('div', { class: 'banner', text: '서버에서 기록을 불러오는 중…' }));
    }
    if (st.switchPrompt) this.root.appendChild(switchDialog(this));
    else if (!gated && this.cloud.needName()) this.root.appendChild(Login.nameDialog(this));     // 0.507
    if (this.logoutUi) this.root.appendChild(logoutDialog(this));
    if (st.syncNotice) { const n = st.syncNotice; this.cloud.clearNotice(); this.toast(n, 5000); }
    this.root.appendChild(h('div', { id: 'toast-layer' }));
    this.renderToast();
    if (!force) window.scrollTo(0, scrollY);
  }
  renderToast() { const l = document.getElementById('toast-layer'); if (!l) return; clear(l); if (this.toastText) l.appendChild(h('div', { class: 'toast', role: 'status', 'aria-live': 'polite', text: this.toastText })); }
  screen() {
    switch (this.dest.t) {
      case 'home': return Home.render(this);
      case 'today': return Today.render(this, this.todayKey, false);
      case 'record': return Today.render(this, this.dest.date, true);
      case 'diary': return Diary.render(this);
      case 'rank': return Rank.render(this);
      case 'member': return Member.render(this);
      case 'notice': return Lists.notice(this);
      case 'noticeList': return Lists.noticeList(this);
      case 'ranges': return Lists.ranges(this);
      case 'makers': return Lists.makers(this);
      case 'feedback': return Lists.feedback(this);
      case 'clubToday': return Lists.clubToday(this);         // 0.518 지금 습사중
      case 'pyeonsa': return Pyeonsa.render(this);          // 0.509~0.517 편사방
      default: return Home.render(this);
    }
  }

  // ---- 로그아웃·탈회 ----
  async askLogout() {
    const ok = await this.confirm({ title: MSG.LOGOUT_TITLE, body: this.cloud.pendingCount() > 0 ? `서버에 아직 보내지 않은 기록 ${this.cloud.pendingCount()}건을 먼저 저장합니다.` : null, ok: '로그아웃', danger: true });
    if (ok) this.doLogout();
  }
  async doLogout() {
    this.logoutUi = { step: 'SAVING', error: null }; this.render();
    const r = await this.cloud.logout((step) => { this.logoutUi = { step, error: null }; this.render(); });
    if (r.ok) { this.logoutUi = null; this.view = {}; this.dest = { t: 'home' }; this.stack = []; this.modal = null; this.render(true); }
    else { this.logoutUi = { step: null, error: r.message }; this.render(); }
  }
}

function bottomBar(app) {
  const sel = app.dest.t;
  return h('nav', { class: 'tabbar', 'aria-label': '주 메뉴' }, TABS.map(([t, l, ic]) => h('button', { type: 'button', class: sel === t ? 'on' : '', 'aria-current': sel === t ? 'page' : null, onclick: () => app.goTab(t) }, icon(ic, 21, '#111', sel === t ? 2.6 : 2), h('span', { text: l }))));
}
function switchDialog(app) {
  return h('div.backdrop', h('div', { class: 'modal', role: 'alertdialog' }, h('div.m-title', { text: MSG.SWITCH_TITLE }), sub(MSG.SWITCH_BODY, 'm-body'),
    btn(MSG.SWITCH_WIPE, () => app.cloud.resolveSwitch(true), { danger: true, full: true }), btn('취소', () => app.cloud.resolveSwitch(false), { outlined: true, full: true })));
}
function logoutDialog(app) {
  const u = app.logoutUi;
  if (u.error) return h('div.backdrop', h('div.modal', h('div', { class: 'm-title red', text: '로그아웃하지 않았습니다' }), sub(u.error, 'm-body'),
    h('div.m-actions', btn('취소(로그인 유지)', () => { app.logoutUi = null; app.render(); }, { outlined: true }), btn('다시 시도', () => app.doLogout()))));
  const steps = [['SAVING', '서버에 기록 저장'], ['WIPING', '이 기기의 데이터 삭제'], ['SIGNING_OUT', '로그아웃']];
  const at = steps.findIndex((x) => x[0] === u.step);
  return h('div.backdrop', h('div.modal', h('div.m-title', { text: '로그아웃 중' }),
    h('ol.steps', steps.map(([, t], i) => h('li', { class: i < at ? 'done' : i === at ? 'now' : '', text: (i < at ? '✓ ' : i === at ? '… ' : '') + t }))),
    sub('완료될 때까지 앱을 닫지 마세요.', 'small')));
}
function configError(reason) {
  return h('div.login', h('div.card', h('div.m-title', { text: '설정이 필요합니다' }), sub(reason || '서버 주소·공개 키가 설정되지 않았습니다(config.js)'),
    sub('관리자: mobile-web/config.example.js를 config.js로 복사해 Supabase 주소와 공개(anon) 키를 넣으세요. service_role 키는 넣지 마세요.', 'small')));
}

const app = new App();
window.addEventListener('DOMContentLoaded', () => {
  app.start().catch((e) => { console.error(e); document.getElementById('app').textContent = '앱을 시작하지 못했습니다. 브라우저의 개인정보 보호 모드에서는 저장소를 쓸 수 없습니다.'; });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
});
