// 0.509~0.517 편사방(팀 대항전) 화면 — 폰 PyeonsaScreens·PyeonsaModel과 같은 흐름·문구.
// 목록 {t:'pyeonsa'} / 만들기·수정 {t:'pyeonsa', wiz} / 상세·점수판 {t:'pyeonsa', id} / 내 비회원 명단 {t:'pyeonsa', roster}.
// 상세를 보는 동안 끝나지 않은 편사는 5초마다 다시 읽는다(폰은 Realtime 우선, 웹은 새로고침만).
import { h, icon, tapOrLong } from '../dom.js';
import { btn, sub, card, pageHeader, seg, pickBox, field, modalFrame, seal, copyright } from './parts.js';
import { pullable } from './home.js';
import { PyeonsaApi, P, T, Rules, Scope, DEFAULT_RULES, KEY, TIE_KEYS, COMPARE_KINDS, SCORE_INPUTS, isOpenStatus, isActiveEntry, assigned, participantOf, hasCustomRules,
  cmpLabel, cmpArrows, tieLabel, Rows, iso, MIN_TEAMS, GUEST_NAME_MAX, GUEST_BATCH_MAX, DAEDAE_BAR } from '../pyeonsa.js';
import { Bow, Arrow, orderRegions, KNOWN_REGIONS, parseClub } from '../domain.js';

const POLL_MS = 5000;
const MANUAL_ID = -1;
const HOME_TTL = 60000;

// ---------------------------------------------------------------- 상태·서버
export function st(app) {
  return app.view.ps || (app.view.ps = { tab: 'PREP', list: { state: 'loading' }, items: [], adminAll: false, isAdmin: false, adminChecked: null, uid: null, dest: null,
    boardId: null, board: { state: 'loading' }, cache: {}, stale: false, composer: null, presets: [], busy: false, wizard: null, roster: { state: 'loading' },
    regionNames: [], clubsByRegion: {}, clubFail: new Set(), home: null, homeAt: 0, timer: null, hx: 0 });
}
async function srvCall(app, f) {
  const s = await app.cloud.server(); if (!s) throw Object.assign(new Error('로그인이 필요합니다'), { login: true });
  st(app).uid = s.uid; return f(new PyeonsaApi(s.api), s.token, s);
}
function notReady(e) { return !!e && e.isApi && (e.code === 404 || /PGRST2/i.test((e.sqlState || '') + ' ' + (e.message || ''))); }
function failText(e) {
  if (e && e.login) return e.message;
  if (e && e.isApi) {
    if (e.code === 404 || (e.code === 400 && /PGRST/i.test((e.sqlState || '') + ' ' + (e.message || '')))) return T.NOT_READY;
    if (e.code >= 500) return '서버 오류입니다. 잠시 뒤 다시 시도하세요';
    if (e.code === 400) return T.serverText(e.message);
    if (e.isAuth) return '다시 로그인하세요';
    return `처리하지 못했습니다(${e.code})`;
  }
  return '네트워크에 연결할 수 없습니다';
}
function me(app) { const p = app.data.profile(); const S = st(app); return S.uid ? { userId: S.uid, name: p.name, region: p.region, club: p.clubPending ? '' : p.club } : null; }
const myId = (app) => st(app).uid;
const isCreator = (app, m) => !!m.creatorId && m.creatorId === myId(app);
const boardOf = (app) => (st(app).board.state === 'ready' ? st(app).board.value : null);
function actionsOf(app, b) { const m = me(app); if (!m) return new Set(); return P.actions(b.match, participantOf(b, m.userId), isCreator(app, b.match), Scope.includes(b.match.scope, m.region, m.club)); }
const applicantIds = (b) => b.participants.filter((p) => p.status === 'APPLIED' || p.status === 'ASSIGNED').map((p) => p.id);
/** RPC 한 번 + 결과 처리(폰 PyeonsaModel.rpc). ok면 onOk, 거절이면 사유 문구. 끝나면 상세를 다시 읽는다. */
async function rpc(app, okText, f, o = {}) {
  const S = st(app); if (S.busy) return; S.busy = true; app.render();
  try {
    const r = await srvCall(app, f);
    if (r.ok) { if (okText) app.toast(okText); if (o.onOk) await o.onOk(r); } else app.toast(r.message);
  } catch (e) { app.toast(failText(e)); }
  finally { S.busy = false; if (o.reload !== false && S.boardId) await loadBoard(app, S.boardId); app.render(); }
}
async function ask(app, title, body, ok, danger = false) { return app.confirm({ title, body, ok, cancel: '아니요', danger }); }
function dt(ms) { return new Date(ms); }

// ---------------------------------------------------------------- 들어가기·나가기·새로고침
/** 앱이 다른 화면으로 가면 새로고침을 멈추고, 돌아오면 다시 읽게 한다. */
export function onRender(app) {
  const S = app.view.ps; if (!S) return;
  if (app.dest.t !== 'pyeonsa') { S.dest = null; stopPoll(S); }
}
function stopPoll(S) { if (S.timer) { clearInterval(S.timer); S.timer = null; } }
function startPoll(app, id) {
  const S = st(app); stopPoll(S);
  S.timer = setInterval(async () => {
    if (app.dest.t !== 'pyeonsa' || app.dest.id !== id) { stopPoll(S); return; }
    if (document.hidden || S.busy) return;
    const b = boardOf(app); if (b && !isOpenStatus(b.match.status)) { stopPoll(S); return; }
    await loadBoard(app, id); app.render();
  }, POLL_MS);
}
async function ensureAdmin(app) {
  const S = st(app); if (S.adminChecked === S.uid && S.uid) return;
  try { const v = await srvCall(app, (a, t) => a.a.json('POST', '/rest/v1/rpc/is_admin', t, {})); S.isAdmin = v === true; S.adminChecked = S.uid; } catch (e) { S.isAdmin = false; }
}
async function loadList(app) {
  const S = st(app);
  if (S.list.state !== 'ready') S.list = { state: 'loading' };
  try {
    const items = await srvCall(app, (a, t, s) => a.list(t, s.uid));
    S.items = items; S.list = { state: 'ready' }; setHome(app, items);
  } catch (e) {
    const msg = failText(e);
    if (S.list.state === 'ready') app.toast(msg); else S.list = { state: 'failed', msg, notReady: notReady(e) };
  }
  ensureAdmin(app).then(() => app.render());
  app.render();
}
async function loadBoard(app, id) {
  const S = st(app);
  try {
    const b = await srvCall(app, (a, t) => a.board(t, id));
    if (S.boardId !== id) return;
    S.stale = false;
    if (!b) { S.board = { state: 'failed', msg: '볼 수 없는 편사입니다(작성 중이거나 참여 범위 밖)' }; return; }
    S.board = { state: 'ready', value: b }; S.cache[id] = b;
    if (b.match.status === 'TEAMING' && isCreator(app, b.match)) ensureComposer(app, b);
    if (!isOpenStatus(b.match.status)) stopPoll(S);
  } catch (e) {
    if (S.boardId !== id) return;
    S.stale = false;
    if (S.board.state !== 'ready') S.board = { state: 'failed', msg: failText(e), notReady: notReady(e) }; else if (e.login || e.isAuth) app.toast(failText(e));
  }
}
function enterDetail(app, id) {
  const S = st(app);
  if (S.composer && S.composer.matchId !== id) S.composer = null;
  S.boardId = id; S.hx = 0;
  const c = S.cache[id]; S.board = c ? { state: 'ready', value: c } : { state: 'loading' }; S.stale = !!c;
  loadBoard(app, id).then(() => app.render());
  startPoll(app, id);
}
async function pull(app, f) { app.refreshing = true; app.render(); try { await f(); } finally { app.refreshing = false; app.render(); } }

// ---------------------------------------------------------------- 홈 카드(0.510)
function setHome(app, items) { const m = me(app); if (!m) return; const S = st(app); S.home = P.homePick(items, m.userId, m.region, m.club); S.homeAt = Date.now(); }
export async function loadHome(app, force = false) {
  const S = st(app); if (!app.cloud.signedIn || S.homeLoading || (!force && Date.now() - S.homeAt < HOME_TTL)) return;
  S.homeLoading = true;
  try { const items = await srvCall(app, (a, t, s) => a.list(t, s.uid)); S.items = items; setHome(app, items); } catch (e) { /* 이전 값 유지 */ }
  finally { S.homeLoading = false; app.render(); }
}
export function homeCard(app) {
  const S = st(app); const pick = S.home;
  const subt = pick?.kind === 'MINE' ? '참가 중' : pick?.kind === 'JOIN' ? '참가 신청 가능' : null;
  const list = pick ? pick.matches : [];
  return card('편사하기', 'pyeonsa', [
    list.length ? null : sub('팀 대항전 만들기·참가·실시간 점수판 ›'),
    ...list.map((m) => h('button', { type: 'button', class: 'ps-home-row', onclick: (e) => { e.stopPropagation(); app.go({ t: 'pyeonsa', id: m.id }); } },
      statusChip(m.status), h('div.grow', h('div.ps-ell.bold', { text: m.title }), sub(T.period(m) + (m.status === 'RECRUITING' ? ' · 마감 ' + T.deadlineText(m.entryDeadline) : ''), 'small')), h('span.sub', { text: '›' }))),
  ], { onclick: () => app.go({ t: 'pyeonsa' }), trailing: subt ? `${subt} · 편사방 ›` : '편사방 ›' });
}

// ---------------------------------------------------------------- 공통 조각
function chip(text, cls = '') { return h('span', { class: 'ps-chip ' + cls, text }); }
function statusChip(s) { return chip((s === 'IN_PROGRESS' ? '● ' : '') + T.statusLabel(s), 'st-' + s); }
function kv(k, v, cls = '') { return h('div.ps-kv', h('span.sub', { text: k }), h('b', { class: 'grow ' + cls, text: v })); }
function hint(text, ok = false) { return h('div', { class: 'ps-hint' + (ok ? ' ok' : ''), text }); }
function section(t) { return h('div.ps-sec', { text: t }); }
function pickChips(options, isOn, onTap, labelOf = (x) => x, check = true) {
  return h('div.ps-chips', options.map((o) => { const on = isOn(o); return h('button', { type: 'button', class: 'ps-pick' + (on ? ' on' : ''), onclick: () => onTap(o), text: (on && check ? '✓ ' : '') + labelOf(o) }); }));
}
function loadState(app, load, retry) {
  if (load.state === 'loading') return sub('불러오는 중…', 'center ps-pad');
  if (load.state === 'failed') return h('div.center.ps-pad', h('div', { class: 'sub ' + (load.notReady ? '' : 'red'), text: load.msg }), load.notReady ? null : btn('다시 시도', retry, { outlined: true, small: true }));
  return null;
}
function frame(app, title, body, o = {}) {
  return [pageHeader(app, title, 'pyeonsa', { back: true, help: o.help }),
    pullable(app, h('div', { class: 'stack' + (o.foot ? ' ps-with-foot' : '') }, st(app).stale && !app.refreshing && o.staleNote ? h('div.ps-upd', { text: '업데이트 중…' }) : null, ...body, o.foot ? null : copyright()), o.onPull || (() => {})),
    o.foot ? h('div.ps-foot', o.foot) : null];
}
function helpModal(app, title, lines) {
  app.openModal({ kind: 'help', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: title }), h('ul.help', lines.map((t) => h('li', { text: t }))), h('div.m-actions', btn('닫기', () => app.closeModal()))) });
}
function rulesCard(app, r, note, o = {}) {
  const trailing = o.trailing || (o.onEdit ? '눌러서 고치기' : !Rules.isDefault(r) || note.trim() ? '별도 규칙 있음' : '기본 규칙');
  return card(o.title || '편사 규칙', 'rec', [
    ...T.ruleLines(r).map((l) => { const v = l.value + (l.changed ? ' (변경)' : ''); const row = kv(l.label, o.onEdit ? v + ' ›' : v, l.changed ? 'red' : '');
      return o.onEdit ? h('button', { type: 'button', class: 'ps-kv-btn', onclick: () => o.onEdit(l.key) }, row) : row; }),
    note.trim() ? h('div.ps-note', { text: '📝 ' + note }) : null], { trailing });
}
function guestBadge() { return chip('非', 'guest'); }
function mark(t, cls) { return h('span', { class: 'ps-mark ' + cls, text: t }); }

// ---------------------------------------------------------------- 화면 나누기
export function render(app) {
  const S = st(app); const d = app.dest;
  if (S.dest !== d) {
    S.dest = d;
    if (d.id) enterDetail(app, d.id);
    else if (d.roster) loadRoster(app);
    else if (d.wiz === undefined) { stopPoll(S); loadList(app); }
    else stopPoll(S);
  }
  if (d.id) return detailScreen(app);
  if (d.roster) return rosterScreen(app);
  if (d.wiz !== undefined) return wizardScreen(app);
  return listScreen(app);
}

// ---------------------------------------------------------------- ② 편사방 목록
function listScreen(app) {
  const S = st(app); const m = me(app);
  const all = S.list.state === 'ready' ? S.items.filter((it) => !m || P.visible(it.match, m.userId, it.mine, m.region, m.club, S.isAdmin && S.adminAll)) : [];
  const ofTab = (t) => all.filter((it) => P.tab(it.match.status) === t);
  const tabs = h('div.ps-tabs', ['PREP', 'LIVE', 'END'].map((t) => h('button', { type: 'button', class: t === S.tab ? 'on' : '', onclick: () => { S.tab = t; app.render(); } },
    h('b', { text: T.tabLabel(t) }), h('span', { text: ' ' + ofTab(t).length }))));
  let body;
  if (S.list.state === 'ready') {
    const items = ofTab(S.tab); const order = P.sortForTab(items.map((x) => x.match), S.tab).map((x) => x.id);
    items.sort((a, c) => order.indexOf(a.match.id) - order.indexOf(c.match.id));
    body = [items.length ? null : sub(T.EMPTY, 'center ps-pad'), ...items.map((it) => matchCard(app, it)),
      S.isAdmin ? btn(S.adminAll ? '관리자: 전체 편사 보는 중 (범위만 보기)' : '관리자: 범위 밖 편사도 보기', () => { S.adminAll = !S.adminAll; app.render(); }, { outlined: !S.adminAll, small: true, class: 'ps-wide' }) : null,
      btn('내 비회원 명단 ›', () => app.go({ t: 'pyeonsa', roster: 1 }), { outlined: true, small: true, class: 'ps-wide' })];
  } else body = [loadState(app, S.list, () => loadList(app))];
  return frame(app, T.TITLE, [tabs, ...body], { foot: btn('＋ 편사 만들기', () => openWizard(app, null), { class: 'grow' }), help: () => helpModal(app, '편사방 도움말', T.listHelp()), onPull: () => pull(app, () => loadList(app)) });
}
function matchCard(app, it) {
  const m = it.match; const mine = it.mine && isActiveEntry(it.mine.status) ? it.mine : null; const own = isCreator(app, m); const u = me(app);
  const canApply = u && P.actions(m, it.mine, own, Scope.includes(m.scope, u.region, u.club)).has('APPLY');
  return card(null, null, [
    h('div.ps-chips', statusChip(m.status), own ? chip('개설', 'own') : null, mine && m.status !== 'RECRUITING' ? chip(T.entryLabel(mine.status), 'dark') : null, hasCustomRules(m) ? chip('별도 규칙') : null),
    h('div.ps-title', { text: m.title }),
    h('div.sub.ps-pre', { text: `${T.period(m)}\n범위 ${T.scopeText(m.scope)} · ${T.roundsText(m.rules.rounds)}` }),
    m.status === 'RECRUITING' ? h('div.row.gap.ps-mt', h('span.sub.grow', { text: '마감 ' + T.deadlineText(m.entryDeadline) }),
      mine ? chip('✓ 신청함', 'ok') : canApply ? btn('참가 신청', (e) => { e.stopPropagation(); rpc(app, '참가 신청했습니다', (a, t) => a.by(t, 'zari_apply_match', m.id), { reload: false, onOk: () => loadList(app) }); }, { small: true }) : null) : null,
    m.status === 'DRAFT' ? sub('아직 공지하지 않았습니다(나만 보임)', 'ps-mt') : m.status === 'CANCELED' ? sub('취소된 편사입니다', 'ps-mt') : null,
    m.status === 'TEAMING' ? h('div', { class: 'sub ps-mt' + (own ? ' ink' : ''), text: own ? '신청 마감 · 눌러서 팀을 구성하고 시작하세요 ›' : '신청 마감 · 개설자가 팀을 구성하고 있습니다' }) : null,
    m.status === 'IN_PROGRESS' || m.status === 'COMPLETED' ? h('div.sub.ink.ps-mt', { text: '눌러서 점수판 보기 ›' }) : null,
  ], { onclick: () => app.go({ t: 'pyeonsa', id: m.id }) });
}

// ---------------------------------------------------------------- ③ 만들기·수정
const pad2 = (n) => String(n).padStart(2, '0');
const dayStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
function epoch(day, t) { const d = parseDay(day); d.setHours(t.h, t.m, 0, 0); return d.getTime(); }
function wTimes(w) {
  const s = epoch(w.date, w.start); const endDay = w.end.h * 60 + w.end.m <= w.start.h * 60 + w.start.m ? dayStr(new Date(parseDay(w.date).getTime() + 86400000 + 3600000)) : w.date;
  return [s, epoch(endDay, w.end), w.deadlineDate ? epoch(w.deadlineDate, w.deadlineTime) : null];
}
const wScope = (w) => (w.scopeMode === 2 ? { all: true, regions: [], clubs: [] } : { all: false, regions: w.regions.slice(), clubs: w.clubs.slice() });
const wRules = (w) => (w.custom ? w.rules : { ...DEFAULT_RULES, tieOrder: [], compare: [] });
const wNote = (w) => (w.custom ? w.note.trim() : '');
const wScopeLocked = (w) => w.editStatus != null && w.editStatus !== 'DRAFT' && w.editStatus !== 'RECRUITING';
const wStarted = (w) => w.editStatus != null && w.editStatus !== 'DRAFT';
function openWizard(app, b) {
  const S = st(app); const m = me(app) || { region: '', club: '' };
  if (!b) {
    const s = T.nextHalfHour(Date.now() + 3600000); const e = new Date(s.getTime() + 3 * 3600000);
    const clubs = m.club ? [{ region: m.region, club: m.club }] : [];
    S.wizard = { editId: null, editStatus: null, step: 1, title: '', date: dayStr(s), start: { h: s.getHours(), m: s.getMinutes() }, end: { h: e.getHours(), m: e.getMinutes() }, deadlineDate: null, deadlineTime: { h: 18, m: 0 },
      scopeMode: 0, regions: !clubs.length && m.region ? [m.region] : [], clubs, clubRegion: m.region || '', custom: false, rules: { ...DEFAULT_RULES, tieOrder: [], compare: [] }, note: '', busy: false, error: null };
  } else {
    const x = b.match; const s = dt(x.startAt), e = dt(x.endAt), d = x.entryDeadline != null ? dt(x.entryDeadline) : null;
    S.wizard = { editId: x.id, editStatus: x.status, step: 1, title: x.title, date: dayStr(s), start: { h: s.getHours(), m: s.getMinutes() }, end: { h: e.getHours(), m: e.getMinutes() },
      deadlineDate: d ? dayStr(d) : null, deadlineTime: d ? { h: d.getHours(), m: d.getMinutes() } : { h: 18, m: 0 }, scopeMode: x.scope.all ? 2 : 0, regions: x.scope.regions.slice(), clubs: x.scope.clubs.slice(),
      clubRegion: x.scope.clubs[0]?.region || '', custom: hasCustomRules(x), rules: { ...x.rules, tieOrder: x.rules.tieOrder.slice(), compare: x.rules.compare.slice() }, note: x.rulesNote, busy: false, error: null };
  }
  stopPoll(S);
  app.go({ t: 'pyeonsa', wiz: b ? b.match.id : null });
  loadScopeOptions(app);
}
async function loadScopeOptions(app) {
  const S = st(app); const w = S.wizard;
  if (S.regionNames.length) { if (w?.clubRegion) loadClubs(app, w.clubRegion); return; }
  let regs = [];
  try { regs = await srvCall(app, (a, t, s) => s.api.fetchRegions(t)); regs = regs.filter((o) => !o.status || o.status === 'approved').map((o) => String(o.name || '')).filter(Boolean); } catch (e) { regs = []; }
  S.regionNames = orderRegions(regs.length ? regs : KNOWN_REGIONS);
  if (w) { if (!w.clubRegion) w.clubRegion = S.regionNames[0] || ''; loadClubs(app, w.clubRegion); }
  app.render();
}
async function loadClubs(app, region) {
  const S = st(app); if (!region || S.clubsByRegion[region]) return;
  S.clubFail.delete(region);
  try { const l = await srvCall(app, (a, t, s) => s.api.fetchClubs(t, region)); S.clubsByRegion[region] = l.map(parseClub).filter((c) => c && c.status === 'APPROVED').map((c) => c.name).sort(); }
  catch (e) { S.clubFail.add(region); }
  app.render();
}
function toggleClub(app, w, region, club) {
  const i = w.clubs.findIndex((c) => c.region === region && c.club === club);
  if (i >= 0) w.clubs.splice(i, 1); else if (w.clubs.length + w.regions.length >= Scope.MAX) app.toast(`참여 범위는 ${Scope.MAX}개까지입니다`); else w.clubs.push({ region, club });
  app.render();
}
function toggleRegion(app, w, region) {
  const i = w.regions.indexOf(region);
  if (i >= 0) w.regions.splice(i, 1); else if (w.clubs.length + w.regions.length >= Scope.MAX) app.toast(`참여 범위는 ${Scope.MAX}개까지입니다`); else w.regions.push(region);
  app.render();
}
function wizardNext(app, w) {
  const [s, e, d] = wTimes(w);
  w.error = w.step === 1 ? T.validate(w.title, s, e, d, { all: true, regions: [], clubs: [] }, DEFAULT_RULES, '', Date.now(), wStarted(w))
    : w.step === 2 ? (Scope.isEmpty(wScope(w)) ? '참여 범위를 하나 이상 고르세요' : null)
      : w.step === 3 ? (!Rules.isValid(wRules(w)) ? '규칙 값이 올바르지 않습니다' : wNote(w).length > T.NOTE_MAX ? `별도 규칙(글)은 ${T.NOTE_MAX}자까지입니다` : null) : null;
  if (!w.error && w.step < 4) w.step++;
  app.render(true); window.scrollTo(0, 0);
}
async function submitWizard(app, w, announce) {
  if (w.busy) return;
  const [s, e, d] = wTimes(w);
  const err = T.validate(w.title, s, e, d, wScope(w), wRules(w), wNote(w), Date.now(), wStarted(w));
  if (err) { w.error = err; app.render(); return; }
  w.busy = true; w.error = null; app.render();
  try {
    const r = await srvCall(app, (a, t) => {
      if (!w.editId) return a.create(t, { title: w.title, startAt: s, endAt: e, entryDeadline: d, scope: wScope(w), rules: wRules(w), rulesNote: wNote(w), announce });
      const p = { title: w.title.trim(), start_at: iso(s), end_at: iso(e), entry_deadline: d != null ? iso(d) : null, rules: Rows.rulesJson(wRules(w)), rules_note: wNote(w) };
      if (!wScopeLocked(w)) p.scope = Rows.scopeJson(wScope(w));
      return a.update(t, w.editId, p);
    });
    w.busy = false;
    if (!r.ok) { w.error = r.message; app.render(); return; }
    const id = w.editId || String(r.body.id || r.body.match_id || '');
    app.toast(w.editId ? '저장했습니다' : announce ? '공지했습니다. 범위 안 회원의 편사방에 나타납니다' : '임시 저장했습니다(나만 보임)');
    const S = st(app); S.tab = 'PREP'; S.wizard = null; if (id) delete S.cache[id];
    app.dest = id ? { t: 'pyeonsa', id } : { t: 'pyeonsa' }; app.render(true); window.scrollTo(0, 0);
  } catch (ex) { w.busy = false; w.error = failText(ex); app.render(); }
}
function wizardScreen(app) {
  const S = st(app); const w = S.wizard;
  if (!w) { setTimeout(() => app.back(), 0); return [pageHeader(app, '편사 만들기', 'pyeonsa', { back: true })]; }
  const prev = () => { if (w.step > 1) { w.step--; w.error = null; app.render(true); } else app.back(); };
  const foot = w.step === 1 ? [btn('다음 · 참여 범위', () => wizardNext(app, w), { class: 'grow' })]
    : w.step === 2 ? [btn('이전', prev, { outlined: true, class: 'grow' }), btn('다음 · 규칙', () => wizardNext(app, w), { class: 'grow2' })]
      : w.step === 3 ? [btn('이전', prev, { outlined: true, class: 'grow' }), btn('다음 · 확인', () => wizardNext(app, w), { class: 'grow2' })]
        : w.editId ? [btn('이전', prev, { outlined: true, class: 'grow' }), btn(w.busy ? '저장 중…' : '저장', () => submitWizard(app, w, false), { class: 'grow2', disabled: w.busy })]
          : [btn('임시 저장', () => submitWizard(app, w, false), { outlined: true, class: 'grow', disabled: w.busy }), btn(w.busy ? '보내는 중…' : '공지하기', () => submitWizard(app, w, true), { class: 'grow', disabled: w.busy })];
  const bar = h('div.ps-steps', [1, 2, 3, 4].map((i) => h('span', { class: i <= w.step ? 'on' : '' })));
  const body = w.step === 1 ? wizardBasics(app, w) : w.step === 2 ? wizardScope(app, w) : w.step === 3 ? wizardRules(app, w) : wizardConfirm(app, w);
  return frame(app, w.editId ? '편사 수정' : '편사 만들기', [bar, sub(`${w.step}/4 · ${T.STEP_LABELS[w.step - 1]}`), w.error ? hint(w.error) : null, ...body],
    { foot, help: () => helpModal(app, '편사 만들기 도움말', T.wizardHelp(!w.editId)) });
}
function timeRow(app, t, onPick) {
  const mins = Array.from(new Set(Array.from({ length: 12 }, (_, i) => i * 5).concat(t.m))).sort((a, b) => a - b);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  return h('div.row.gap', h('div.grow', pickBox(app, pad2(t.h) + '시', hours.map((x) => pad2(x) + '시'), (_, i) => onPick({ h: hours[i], m: t.m }), { cols: 6, title: '시' })),
    h('div.grow', pickBox(app, pad2(t.m) + '분', mins.map((x) => pad2(x) + '분'), (_, i) => onPick({ h: t.h, m: mins[i] }), { cols: 4, title: '분' })));
}
function dateBox(app, value, onPick, allowNone = false) {
  const today = new Date(); today.setHours(0, 0, 0, 0); const last = new Date(today.getTime() + 89 * 86400000 + 3600000); last.setHours(0, 0, 0, 0);
  return h('button', { type: 'button', class: 'pick grow', onclick: () => calendar(app, value, today, last, onPick) },
    h('span', { class: 'pick-t' + (value ? '' : ' sub'), text: value ? T.dateLabel(parseDay(value)) : allowNone ? '날짜 선택' : '' }), h('span', { text: '📅' }));
}
function calendar(app, value, min, max, onPick) {
  const v = { y: (value ? parseDay(value) : min).getFullYear(), m: (value ? parseDay(value) : min).getMonth() };
  const ym = (d) => d.getFullYear() * 12 + d.getMonth();
  app.openModal({ kind: 'calendar', render: () => {
    const cur = v.y * 12 + v.m; const canPrev = cur > ym(min), canNext = cur < ym(max);
    const first = new Date(v.y, v.m, 1); const n = new Date(v.y, v.m + 1, 0).getDate();
    const cells = Array.from({ length: first.getDay() }, () => null).concat(Array.from({ length: n }, (_, i) => new Date(v.y, v.m, i + 1)));
    const move = (k) => { const t = new Date(v.y, v.m + k, 1); v.y = t.getFullYear(); v.m = t.getMonth(); app.render(); };
    return modalFrame(app, () => app.closeModal(),
      h('div.row.gap', btn('‹', () => canPrev && move(-1), { outlined: true, small: true, disabled: !canPrev }), h('b.grow.center', { text: `${v.y}년 ${v.m + 1}월` }), btn('›', () => canNext && move(1), { outlined: true, small: true, disabled: !canNext })),
      h('div.ps-cal', ['일', '월', '화', '수', '목', '금', '토'].map((d, i) => h('span', { class: 'dow' + (i === 0 ? ' sun' : i === 6 ? ' sat' : ''), text: d })),
        cells.map((d, i) => { if (!d) return h('span');
          const ok = d >= min && d <= max; const sel = value && dayStr(d) === value; const dw = i % 7;
          return h('button', { type: 'button', class: 'day' + (sel ? ' sel' : '') + (!ok ? ' off' : dw === 0 ? ' sun' : dw === 6 ? ' sat' : ''), disabled: !ok, onclick: () => { app.closeModal(); onPick(dayStr(d)); }, text: String(d.getDate()) }); })),
      h('div.m-actions', btn('닫기', () => app.closeModal(), { outlined: true })));
  } });
}
function wizardBasics(app, w) {
  return [card(null, null, [
    section('편사명'), field(w.title, (x) => { w.title = x.slice(0, T.TITLE_MAX); w.error = null; }, { placeholder: '예) 12월 정기 토요 편사', maxlength: T.TITLE_MAX }),
    section('날짜'), h('div.row', dateBox(app, w.date, (d) => { w.date = d; app.render(); })),
    section('시작 예정'), timeRow(app, w.start, (t) => { w.start = t; app.render(); }),
    section('종료 예정'), timeRow(app, w.end, (t) => { w.end = t; app.render(); }),
    w.end.h * 60 + w.end.m <= w.start.h * 60 + w.start.m ? sub('종료가 시작보다 이르면 다음 날로 봅니다') : null,
    section('참가 신청 마감'),
    h('div.row.gap', dateBox(app, w.deadlineDate, (d) => { w.deadlineDate = d; app.render(); }, true), btn(T.DIRECT_DEADLINE, () => { w.deadlineDate = null; app.render(); }, { outlined: w.deadlineDate != null, small: true })),
    w.deadlineDate ? h('div.ps-mt', timeRow(app, w.deadlineTime, (t) => { w.deadlineTime = t; app.render(); })) : null])];
}
function wizardScope(app, w) {
  const S = st(app);
  const top = [h('b', { text: '누가 이 편사를 보고 신청할 수 있나요?' })];
  if (wScopeLocked(w)) return [card(null, null, [...top, hint('참가 신청 마감 후에는 범위를 바꿀 수 없습니다.'), sub(T.scopeText(wScope(w)))])];
  top.push(seg(['소속정', '지역', '전체'], w.scopeMode, (i) => { w.scopeMode = i; w.error = null; app.render(); }));
  if (w.scopeMode === 2) top.push(hint('살.자리 회원 누구나 편사방에서 보고 신청할 수 있습니다. 소속정·지역 선택은 쓰지 않습니다.', true));
  else if (w.scopeMode === 0) {
    const clubs = S.clubsByRegion[w.clubRegion];
    top.push(section('지역'), pickBox(app, w.clubRegion || '지역 선택', S.regionNames, (r) => { w.clubRegion = r; loadClubs(app, r); app.render(); }, { cols: 4, title: '지역' }),
      !w.clubRegion ? sub('지역을 고르세요') : S.clubFail.has(w.clubRegion) ? h('div.row.gap', h('span.sub.red.grow', { text: '소속정 목록을 불러오지 못했습니다' }), btn('다시', () => loadClubs(app, w.clubRegion), { small: true, outlined: true }))
        : !clubs ? sub('소속정 목록을 불러오는 중…') : !clubs.length ? sub('이 지역에 등록된 소속정이 없습니다')
          : pickChips(clubs, (c) => w.clubs.some((x) => x.region === w.clubRegion && x.club === c), (c) => toggleClub(app, w, w.clubRegion, c)));
  } else top.push(pickChips(S.regionNames, (r) => w.regions.includes(r), (r) => toggleRegion(app, w, r)));
  const out = [card(null, null, top)];
  if (w.scopeMode !== 2) {
    const keys = w.clubs.map((c) => ['C', c.region, c.club]).concat(w.regions.map((r) => ['R', r]));
    out.push(card('선택한 범위', 'pin', [keys.length ? pickChips(keys, () => true, (k) => (k[0] === 'C' ? toggleClub(app, w, k[1], k[2]) : toggleRegion(app, w, k[1])), (k) => (k[0] === 'C' ? `🏹 ${k[2]} ×` : `📍 ${k[1]} 전체 ×`), false) : sub('아직 고르지 않았습니다'),
      sub('소속정 탭과 지역 탭에서 각각 여러 개를 고를 수 있습니다. 예) 황학정 + 석호정 + 경기 전체', 'ps-mt')], { trailing: '소속정·지역 함께 가능' }));
  }
  return out;
}
function tieButtons(app, r, set) {
  return h('div.ps-chips', TIE_KEYS.map(([k, l]) => { const i = r.tieOrder.indexOf(k); return btn((i >= 0 ? `${i + 1}. ` : '') + l, () => { set(Rules.toggleTie(r, k)); }, { small: true, outlined: i < 0 }); }));
}
function compareButtons(app, r, set) {
  return h('div.ps-chips', COMPARE_KINDS.map(([k, l]) => { const on = r.compare.includes(k); return btn((on ? '✓ ' : '') + l, () => set(Rules.withCompare(r, on ? r.compare.filter((x) => x !== k) : r.compare.concat(k))), { small: true, outlined: !on }); }));
}
function wizardRules(app, w) {
  const out = [rulesCard(app, DEFAULT_RULES, '', { title: '기본 규칙', trailing: '살.자리 편사 공통' })];
  const set = (r) => { w.rules = r; app.render(); };
  const r = w.rules; const rounds = [3, 5, 7, 10, null];
  out.push(card(null, null, [
    h('label.switch', h('div.grow', h('b', { text: '별도 규칙 지정' }), sub('이 편사만 규칙을 바꾸거나 글로 덧붙입니다')),
      h('input', { type: 'checkbox', role: 'switch', checked: w.custom, onchange: (e) => { w.custom = e.target.checked; w.error = null; app.render(); } })),
    ...(w.custom ? [
      section('진행 순수'), seg(rounds.map((x) => T.roundsText(x).replace('시간 내 ', '')), rounds.indexOf(r.rounds), (i) => set({ ...r, rounds: rounds[i] })),
      section('점수 입력'), seg(SCORE_INPUTS.map((x) => x[2]), SCORE_INPUTS.findIndex((x) => x[0] === r.scoreInput), (i) => set({ ...r, scoreInput: SCORE_INPUTS[i][0] }), 'small'), sub(T.scoreInputHint(r.scoreInput), 'small'),
      section('몰기 가산점'), seg(['없음', '+1', '+2', '+3'], Math.min(3, r.mongiBonus), (i) => set({ ...r, mongiBonus: i })),
      section('동점 처리 (누른 순서대로 적용)'), sub('순위는 평균(팀 합계÷인원)으로 정하고, 같으면 고른 기준을 차례로 봅니다.', 'small'), tieButtons(app, r, set),
      sub('각죽 우선 = 각궁·죽시를 함께 쓰는 사람 비율이 높은 팀 · 선다시수 = 1순부터 비교해 먼저 앞선 팀', 'small'),
      section('비교사 (1·2등, 3·4등 동점일 때)'), compareButtons(app, r, set),
      sub('1순 비교 = 5발 한 번 · 대대걸이 = 1발씩, 같으면 계속 · 둘 다 고르면 1순 비교 후 대대걸이 · 안 고르면 공동 순위', 'small'),
      section('중간 참가'), seg(['허용', '불가'], r.lateEntry ? 0 : 1, (i) => set({ ...r, lateEntry: i === 0 })),
      section('별도 규칙(글)'), field(w.note, (x) => { w.note = x.slice(0, T.NOTE_MAX); }, { multiline: true, rows: 3, maxlength: T.NOTE_MAX, placeholder: '예) 각 정 사두님 시사 후 시작합니다. 우천 시 순연.' }),
    ] : [])]));
  return out;
}
function wizardConfirm(app, w) {
  const [s, e, d] = wTimes(w); const r = wRules(w); const custom = w.custom && (!Rules.isDefault(r) || wNote(w));
  return [card(null, null, [h('div.ps-title', { text: w.title.trim() }),
    kv('일시', `${T.dateTime(s)} ~ ${T.timeLabel(dt(e))}`), kv('신청 마감', T.deadlineText(d)), kv('참여 범위', T.scopeText(wScope(w))),
    kv('규칙', (custom ? '별도 규칙' : '기본 규칙') + ' · ' + T.rulesSummary(r)), wNote(w) ? kv('별도 규칙', wNote(w)) : null,
    w.editId ? null : kv('참가자', `나(${app.data.profile().name.trim() || '이름 없음'}) 자동 참가`)]),
  w.editId ? null : hint('📣 [공지하기]를 누르면 범위 안 회원의 편사방 목록에 나타나고 참가 신청을 받습니다. [임시 저장]은 나만 봅니다.', true)];
}

// ---------------------------------------------------------------- ④~⑥ 상세
function detailScreen(app) {
  const S = st(app); const b = boardOf(app);
  const onPull = () => pull(app, () => loadBoard(app, S.boardId));
  if (!b) return frame(app, '편사', [loadState(app, S.board, () => loadBoard(app, S.boardId).then(() => app.render()))], { onPull });
  const acts = actionsOf(app, b); const m = b.match; const own = isCreator(app, m);
  const mineRow = participantOf(b, myId(app) || ''); const mine = mineRow && isActiveEntry(mineRow.status) ? mineRow : null;
  let foot = null;
  if (m.status === 'DRAFT' && own) foot = [btn('취소', () => cancelMatch(app, m.id), { danger: true, outlined: true, class: 'grow' }), btn('수정', () => openWizard(app, b), { outlined: true, class: 'grow' }), btn('공지하기', () => announce(app, m.id), { class: 'grow2', disabled: S.busy })];
  else if (m.status === 'RECRUITING') {
    if (own) foot = [btn('취소', () => cancelMatch(app, m.id), { danger: true, outlined: true, class: 'grow' }), btn('수정', () => openWizard(app, b), { outlined: true, class: 'grow' }), btn('신청 마감 · 팀 구성', () => closeEntry(app, m.id), { class: 'grow2', disabled: S.busy })];
    else if (acts.has('WITHDRAW')) foot = [btn('✓ 신청함 · 신청 취소', () => withdraw(app, m.id), { outlined: true, class: 'grow', disabled: S.busy })];
    else if (acts.has('APPLY')) foot = [btn('참가 신청', () => apply(app, m.id), { class: 'grow', disabled: S.busy })];
  } else if (m.status === 'TEAMING' && own) {
    const c = S.composer;
    foot = [btn('신청 다시 받기', () => reopenEntry(app, m.id), { outlined: true, class: 'grow' }), btn('팀 확정 · 시작', () => confirmStart(app), { class: 'grow2', disabled: S.busy || !c || c.busy || !c.drafts.length })];
  }
  const boardView = m.status === 'IN_PROGRESS' || m.status === 'COMPLETED'; const live = m.status === 'IN_PROGRESS';
  const helpLines = T.detailHelp({ board: boardView, guestScore: b.participants.some((p) => p.isGuest && P.canScore(b, p, myId(app), own)), gear: b.participants.some((p) => canEditGear(app, b, p)),
    exclude: assigned(b).some((p) => canExclude(app, b, p)), input: m.rules.scoreInput, live, own, canKick: acts.has('REJECT') && m.status === 'RECRUITING',
    canAdd: m.status === 'RECRUITING' && P.guestAdd(b, myId(app), own).kind === 'APPLICANT' });
  let body;
  if (m.status === 'DRAFT') body = [infoHead(app, b), rulesCard(app, m.rules, m.rulesNote), hint('아직 공지하지 않아 나만 볼 수 있습니다.')];
  else if (m.status === 'RECRUITING') body = [infoHead(app, b), rulesCard(app, m.rules, m.rulesNote), applicants(app, b, acts.has('REJECT'))];
  else if (m.status === 'TEAMING') body = own ? teamingBody(app, b) : [infoHead(app, b), hint('신청이 마감되어 개설자가 팀을 구성하고 있습니다. 편사가 시작되면 점수판이 열립니다.', true),
    rulesCard(app, m.rules, m.rulesNote), applicants(app, b, false), acts.has('WITHDRAW') ? btn('신청 취소', () => withdraw(app, m.id), { outlined: true, class: 'ps-wide' }) : null];
  else if (m.status === 'CANCELED') body = [infoHead(app, b), hint('취소된 편사입니다.')];
  else body = scoreboard(app, b, acts, mine);
  return frame(app, m.title, body, { foot, onPull, staleNote: true, help: () => helpModal(app, '편사 도움말', helpLines) });
}
function infoHead(app, b) {
  const m = b.match; const cr = b.participants.find((p) => p.isCreator);
  const club = cr ? (cr.club || m.homeClub) : '';
  return card(null, null, [h('div.ps-chips', statusChip(m.status), isCreator(app, m) ? chip('내가 개설', 'own') : null), h('div.ps-title', { text: m.title }),
    kv('일시', T.period(m)), kv('신청 마감', T.deadlineText(m.entryDeadline)), kv('참여 범위', T.scopeText(m.scope)), kv('개설자', cr ? cr.displayName + (club ? ` (${club})` : '') : '—')]);
}
function applicants(app, b, canKick) {
  const S = st(app); const list = b.participants.filter((p) => p.status === 'APPLIED' || p.status === 'ASSIGNED'); const uid = myId(app); const own = isCreator(app, b.match);
  const guests = list.filter((p) => p.isGuest).length; const canAdd = P.guestAdd(b, uid, own).kind === 'APPLICANT';
  return card(`참가 신청 ${list.length}명` + (guests ? ` (비회원 ${guests})` : ''), 'arch', [list.length ? null : sub('아직 신청자가 없습니다'),
    h('div.ps-chips', list.map((p) => { const mine = p.userId && p.userId === uid; const kick = p.isGuest ? P.canRemoveGuest(b, p, uid, own) : canKick && !p.isCreator;
      return h('span', { class: 'ps-person' + (mine ? ' me' : p.isGuest ? ' guest' : '') }, h('b', { text: p.displayName }), h('span.sub', { text: ' ' + p.club + (p.isCreator ? ' · 개설' : '') }), p.isGuest ? guestBadge() : null,
        kick ? h('button', { type: 'button', class: 'ps-x', 'aria-label': p.displayName + ' 빼기', onclick: () => (p.isGuest ? removeGuest(app, p) : reject(app, b.match.id, p.id, p.displayName)), text: '×' }) : null); })),
    canAdd ? btn('＋ 비회원 추가', () => openGuestSheet(app, b), { outlined: true, class: 'ps-wide', disabled: S.busy }) : null]);
}

// ---- 상세 동작 ----
async function announce(app, id) { if (await ask(app, '편사를 공지할까요?', '공지하면 참여 범위 안 회원의 편사방 목록에 나타나고 참가 신청을 받습니다.', '공지하기')) rpc(app, '공지했습니다. 범위 안 회원의 편사방에 나타납니다', (a, t) => a.by(t, 'zari_announce_match', id)); }
async function cancelMatch(app, id) { if (await ask(app, '편사를 취소할까요?', '취소하면 되돌릴 수 없습니다. 참가자 목록과 기록 반영이 멈춥니다.', '편사 취소', true)) rpc(app, '편사를 취소했습니다', (a, t) => a.by(t, 'zari_cancel_match', id)); }
function apply(app, id) {
  rpc(app, null, (a, t) => a.by(t, 'zari_apply_match', id), { onOk: (r) => app.toast(r.body.status === 'REQUESTED' ? '참가 요청을 보냈습니다. 개설자가 추가 신청을 열면 신청됩니다'
    : r.body.status === 'APPLIED' && boardOf(app)?.match.status === 'IN_PROGRESS' ? '참가 신청했습니다. 개설자가 팀에 배정하면 다음 순 1시부터 반영됩니다' : '참가 신청했습니다') });
}
async function withdraw(app, id) { if (await ask(app, '참가 신청을 취소할까요?', '언제든 다시 신청할 수 있습니다(모집 중일 때).', '신청 취소')) rpc(app, '참가 신청을 취소했습니다', (a, t) => a.by(t, 'zari_withdraw_match', id)); }
async function reject(app, id, pid, name) { if (await ask(app, `${name} 님을 참가자에서 뺄까요?`, '뺀 회원은 이 편사에 다시 신청할 수 없습니다.', '빼기', true)) rpc(app, `${name} 님을 참가자에서 뺐습니다`, (a, t) => a.reject(t, id, pid), { onOk: () => recomposeIfTeaming(app) }); }
async function closeEntry(app, id) { if (await ask(app, '참가 신청을 마감할까요?', '마감하면 팀 구성 단계로 넘어갑니다. 필요하면 다시 신청을 받을 수 있습니다.', '신청 마감')) rpc(app, '신청을 마감했습니다. 팀을 구성하세요', (a, t) => a.by(t, 'zari_close_entry', id)); }
async function reopenEntry(app, id) { if (await ask(app, '신청을 다시 받을까요?', '모집 중으로 돌아갑니다. 지금 만든 팀 구성안은 사라집니다.', '다시 받기')) { st(app).composer = null; rpc(app, '참가 신청을 다시 받습니다', (a, t) => a.by(t, 'zari_reopen_entry', id)); } }
function setPrimary(app, id) { rpc(app, '주 편사로 정했습니다. 진행 중 편사가 겹치면 기록이 여기에 들어갑니다', (a, t) => a.by(t, 'zari_set_primary_match', id)); }
async function finish(app, id) { if (await ask(app, '편사를 종료할까요?', '지금까지의 점수로 고정되고 이후 기록은 반영되지 않습니다.', '종료', true)) rpc(app, '편사를 종료했습니다', (a, t) => a.by(t, 'zari_finish_match', id)); }

// ---------------------------------------------------------------- ⑤ 팀 구성(개설자, TEAMING)
function ensureComposer(app, b) {
  const S = st(app); if (S.composer?.matchId === b.match.id) return;
  const c = { matchId: b.match.id, teamCount: T.stepTeams(2, 0, applicantIds(b).length) ?? 2, selected: null, drafts: [], picked: null, edited: false, busy: false };
  S.composer = c;
  srvCall(app, (a, t) => a.presets(t)).then((list) => {
    S.presets = list;
    if (S.composer === c && c.selected == null) choosePreset(app, list.find((p) => p.system && p.spec.method === 'SNAKE' && p.spec.basis === 'AVG60' && p.spec.mix === 'NONE')?.id ?? MANUAL_ID);
  }, (e) => { app.toast(failText(e)); if (S.composer === c) choosePreset(app, MANUAL_ID); });
}
const presetById = (app, id) => st(app).presets.find((p) => p.id === id) || null;
function choosePreset(app, id) { const c = st(app).composer; if (!c) return; c.selected = id; recompose(app); }
function stepTeamCount(app, d) {
  const S = st(app); const c = S.composer; const b = boardOf(app); if (!c || !b) return;
  const k = T.stepTeams(c.teamCount, d, applicantIds(b).length); if (k == null) { app.toast('팀은 2~8팀, 신청 인원 이하입니다'); return; }
  c.teamCount = k; recompose(app);
}
async function recompose(app) {
  const S = st(app); const c = S.composer; const b = boardOf(app); if (!c || !b) return;
  c.picked = null; c.edited = false; const ids = applicantIds(b);
  const p = c.selected === MANUAL_ID ? null : presetById(app, c.selected);
  if (!p) { c.drafts = P.roundRobin(ids, c.teamCount); app.render(); return; }
  c.busy = true; app.render();
  try {
    const r = await srvCall(app, (a, t) => a.compose(t, b.match.id, p.spec, p.spec.method === 'CLUB' ? null : c.teamCount));
    if (!r.ok) {
      app.toast(p.spec.method === 'CLUB' ? '참가자의 소속정이 2곳 이상이어야 소속정 대항을 쓸 수 있습니다' : r.message);
      if (p.spec.method === 'CLUB') { c.selected = MANUAL_ID; c.drafts = P.roundRobin(ids, c.teamCount); }
    } else c.drafts = Rows.drafts(r.body.teams);
  } catch (e) { app.toast(failText(e)); }
  finally { c.busy = false; app.render(); }
}
function pickMember(app, pid) {
  const c = st(app).composer; if (!c) return; const p = c.picked;
  if (p == null) c.picked = pid; else if (p === pid) c.picked = null;
  else { const a = c.drafts.findIndex((t) => t.members.includes(p)), bi = c.drafts.findIndex((t) => t.members.includes(pid));
    if (a === bi) c.picked = pid; else { c.drafts = P.swap(c.drafts, p, pid); c.picked = null; c.edited = true; } }
  app.render();
}
function moveTo(app, team) {
  const c = st(app).composer; if (!c || c.picked == null) return; const p = c.picked;
  const from = c.drafts.findIndex((t) => t.members.includes(p));
  if (from === team) { c.picked = null; app.render(); return; }
  if (from >= 0 && c.drafts[from].members.length <= 1) { app.toast('팀에는 한 명 이상 있어야 합니다'); return; }
  c.drafts = P.move(c.drafts, p, team); c.picked = null; c.edited = true; app.render();
}
const nextPresetName = (app) => P.nextPresetName(st(app).presets.filter((p) => !p.system).map((p) => p.name));
function openNewPreset(app) {
  const ns = { spec: { method: 'SNAKE', basis: 'AVG60', mix: 'CLUB', teamCount: null }, name: '' };
  const segRow = (title, labels, vals, key, enabled) => [section(title), h('div', { class: enabled ? '' : 'ps-dim' }, seg(labels, vals.indexOf(ns.spec[key]), (i) => { if (!enabled) return; ns.spec = { ...ns.spec, [key]: vals[i] }; app.render(); }))];
  app.openModal({ kind: 'psPreset', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '새 팀 구성 조건' }), sub('저장하면 "내 조건"에 남아 다음 편사에서도 고를 수 있습니다.'),
    ...segRow('나누는 방식', ['무작위', '스네이크', '소속정 대항'], ['RANDOM', 'SNAKE', 'CLUB'], 'method', true),
    ...segRow('실력 기준', ['평균 시수', '단', '없음'], ['AVG60', 'DAN', 'NONE'], 'basis', ns.spec.method === 'SNAKE'),
    ...segRow('고르게 섞기', ['없음', '소속정', '성별'], ['NONE', 'CLUB', 'GENDER'], 'mix', ns.spec.method !== 'CLUB'),
    section('이름'), field(ns.name, (x) => { ns.name = x.slice(0, 30); }, { placeholder: nextPresetName(app), maxlength: 30 }), sub(P.describe(ns.spec)),
    h('div.m-actions', btn('닫기', () => app.closeModal(), { outlined: true }), btn('저장하고 적용', () => saveNewPreset(app, ns), { disabled: st(app).busy }))) });
}
function saveNewPreset(app, ns) {
  const name = ns.name.trim();
  rpc(app, null, (a, t) => a.savePreset(t, null, name, ns.spec, P.describe(ns.spec)), { reload: false, onOk: async (r) => {
    app.closeModal(); const saved = String(r.body.name || '') || name || nextPresetName(app); app.toast(`「${saved}」을 저장하고 적용했습니다`);
    const newId = r.body.id != null ? Number(r.body.id) : null;
    try { const list = await srvCall(app, (a, t) => a.presets(t)); st(app).presets = list; const id = newId ?? list.filter((p) => !p.system && p.name === saved).pop()?.id; if (id != null) choosePreset(app, id); } catch (e) { /* 다음에 */ }
  } });
}
async function deletePreset(app, p) {
  if (!(await ask(app, `「${p.name}」을 지울까요?`, '저장해 둔 내 조건만 지웁니다. 이미 만든 편사에는 영향이 없습니다.', '지우기', true))) return;
  rpc(app, '지웠습니다', (a, t) => a.deletePreset(t, p.id), { reload: false, onOk: () => { const S = st(app); S.presets = S.presets.filter((x) => x.id !== p.id); if (S.composer?.selected === p.id) choosePreset(app, MANUAL_ID); } });
}
async function confirmStart(app) {
  const S = st(app); const c = S.composer; const b = boardOf(app); if (!c || !b) return;
  const problem = T.draftProblem(P.validate(c.drafts, applicantIds(b))); if (problem) { app.toast(problem); return; }
  const p = presetById(app, c.selected);
  const how = (c.selected === MANUAL_ID ? '수작업' : p?.name || '') + (c.edited ? '(직접 수정)' : '');
  const body = c.drafts.map((t) => `${t.name} ${t.members.length}명`).join(' · ') + ` · ${how}\n\n시작하면 각자 다음 순 1시부터 편사 점수에 들어갑니다. 습사 중인 회원은 현재 순을 중단할지 마칠지 고릅니다.`;
  if (!(await ask(app, '팀을 확정하고 편사를 시작할까요?', body, '시작'))) return;
  if (S.busy) return; S.busy = true; app.render();
  const method = c.selected === MANUAL_ID || !p ? 'MANUAL' : p.system ? 'PRESET' : 'CUSTOM';
  const spec = method === 'MANUAL' ? null : { ...p.spec, teamCount: p.spec.method === 'CLUB' ? null : c.teamCount };
  try {
    const r = await srvCall(app, async (a, t) => { const saved = await a.saveTeams(t, b.match.id, c.drafts, method, spec); return saved.ok ? a.by(t, 'zari_start_match', b.match.id) : saved; });
    if (r.ok) { app.toast('편사를 시작했습니다'); S.composer = null; S.tab = 'LIVE'; startPoll(app, b.match.id); } else app.toast(r.message);
  } catch (e) { app.toast(failText(e)); }
  finally { S.busy = false; await loadBoard(app, b.match.id); app.render(); }
}
function methodRow(name, desc, on, onTap, onLong) {
  const el = h('div', { class: 'ps-method' + (on ? ' on' : ''), role: 'button', tabindex: 0 }, h('span.ps-radio'), h('div.grow', h('b', { text: name }), sub(desc, 'small')));
  return tapOrLong(el, onTap, onLong || null);
}
function teamingBody(app, b) {
  const S = st(app); const c = S.composer; const n = applicantIds(b).length; const names = Object.fromEntries(b.participants.map((p) => [p.id, p]));
  const out = [h('div.ps-band', h('b.grow', { text: '팀 구성' }), h('span', { text: '신청 마감 · ' }), h('b.big', { text: String(n) }), h('span', { text: ' 명' }))];
  if (!c) return out.concat(sub('불러오는 중…'));
  const sel = presetById(app, c.selected); const club = sel?.spec.method === 'CLUB';
  out.push(card(null, null, [h('div.row', h('b.grow', { text: '팀 수' }), h('div.ps-stepper', h('button', { type: 'button', disabled: club, onclick: () => stepTeamCount(app, -1), text: '−' }),
    h('b', { text: `${club ? c.drafts.length : c.teamCount}팀` }), h('button', { type: 'button', disabled: club, onclick: () => stepTeamCount(app, 1), text: '＋' }))),
  club ? sub('소속정 대항은 참가자의 소속정 수만큼 팀이 생깁니다.') : null]));
  out.push(card('구성 방법', 'rank', [h('div.ps-sec', { text: '기본 방법' }), ...S.presets.filter((p) => p.system).map((p) => methodRow(p.name, p.description, c.selected === p.id, () => choosePreset(app, p.id))),
    h('div.ps-sec', { text: '내 조건 (저장해 두고 다시 씀)' }), ...S.presets.filter((p) => !p.system).map((p) => methodRow(p.name, p.description || P.describe(p.spec), c.selected === p.id, () => choosePreset(app, p.id), () => deletePreset(app, p))),
    methodRow('＋ 새 조건 만들기', `방식·기준·섞기를 골라 "${nextPresetName(app)}"로 저장`, false, () => openNewPreset(app)),
    S.presets.some((p) => !p.system) ? sub('내 조건을 길게 누르면 지울 수 있습니다.', 'small') : null,
    h('div.ps-sec', { text: '직접' }), methodRow('수작업', '신청 순서대로 나눈 뒤 회원을 눌러 옮기거나 맞바꿈', c.selected === MANUAL_ID, () => choosePreset(app, MANUAL_ID))]));
  if (c.busy) out.push(sub('팀을 나누는 중…', 'center'));
  if (c.drafts.length) {
    out.push(h('div.ps-sum-row', c.drafts.map((t, i) => h('div.ps-sum', h('b', { class: 'ps-ell', style: { color: T.teamColor(i) }, text: t.name }), h('b.big', { text: `${t.members.length}명` }), t.avg != null ? sub(`평균 ${t.avg.toFixed(1)}`, 'small') : null))));
    if (c.edited) out.push(hint('직접 수정함 — 팀 평균은 저장 후 서버가 다시 계산합니다.'));
    out.push(hint(c.picked ? `「${names[c.picked]?.displayName || ''}」 선택 → 옮길 팀 머리 또는 맞바꿀 회원을 누르세요` : '회원을 누르면 옮기거나 맞바꿀 수 있습니다(어떤 방법이든 결과를 손볼 수 있음).', c.picked == null));
    c.drafts.forEach((t, i) => {
      const target = c.picked != null && !t.members.includes(c.picked);
      out.push(h('div', { class: 'ps-draft' + (target ? ' target' : '') },
        h('div', { class: 'ps-draft-head', style: { background: T.teamColor(i) }, onclick: (e) => { if (e.target.tagName !== 'INPUT') moveTo(app, i); } },
          h('input', { class: 'ps-team-name', value: t.name, maxlength: 20, 'aria-label': '팀 이름', oninput: (e) => { c.drafts = c.drafts.map((x, k) => (k === i ? { ...x, name: e.target.value.slice(0, 20) } : x)); } }),
          h('span.grow'), h('b', { text: `${t.members.length}명` + (t.avg != null ? ` · 평균 ${t.avg.toFixed(1)}` : '') })),
        h('div.ps-chips.ps-draft-body', t.members.map((uid) => { const p = names[uid]; return h('button', { type: 'button', class: 'ps-member' + (c.picked === uid ? ' on' : ''), onclick: () => pickMember(app, uid) },
          h('b', { text: p?.displayName || '?' }), p?.club ? h('span.sub', { text: ' ' + p.club }) : null, p?.isGuest ? h('span.ps-gu', { text: ' 비' }) : null); }))));
    });
    out.push(btn('↻ 다시 구성', () => recompose(app), { outlined: true, class: 'ps-wide', disabled: c.busy }));
  }
  if (P.guestAdd(b, myId(app), true).kind === 'APPLICANT') {
    out.push(btn('＋ 비회원 추가', () => openGuestSheet(app, b), { outlined: true, class: 'ps-wide', disabled: S.busy || c.busy }),
      sub('비회원을 넣으면 팀을 다시 나눕니다. 비회원은 명단의 "평소 시수"로 실력 균형을 맞춥니다.', 'small'));
  }
  out.push(infoHead(app, b), rulesCard(app, b.match.rules, b.match.rulesNote));
  return out;
}

// ---------------------------------------------------------------- ⑥ 점수판
function scoreboard(app, b, acts, mine) {
  const S = st(app); const m = b.match; const live = m.status === 'IN_PROGRESS'; const own = isCreator(app, m);
  const st0 = P.standings(b); const byOrder = st0.slice().sort((a, c) => a.team.order - c.team.order); const [done, total] = P.progress(b);
  const myTeam = mine?.teamId ? b.teams.find((t) => t.id === mine.teamId) : null; const r = m.rules;
  const out = [];
  out.push(h('div.ps-head',
    h('div.row.gap', statusChip(m.status), h('span.grow.ps-ell', { text: T.period(m) }), live ? h('button', { type: 'button', class: 'ps-live', onclick: () => loadBoard(app, m.id).then(() => app.render()), text: '↻ 5초 새로고침' }) : null),
    h('div.ps-head-t', { text: m.title }),
    h('div.ps-head-s', { text: byOrder.map((x) => `${x.team.name} ${x.sum}중·${T.avgText(x.avg)}`).join(' : ') }),
    h('div.ps-head-m', { text: `${b.teams.length}팀 · ${assigned(b).length}명 · ${T.rulesSummary(r)} · ` + (myTeam ? `나는 ${myTeam.name}` : mine ? '팀 배정 대기' : '관전 중') }),
    total ? h('div.ps-prog', h('span', { style: { width: Math.max(0, Math.min(100, (done / total) * 100)) + '%' } })) : null,
    total ? h('div.ps-head-m', { text: `모든 팀 ${done}/${total}순 완료` + (live ? ` · 종료 예정 ${T.timeLabel(dt(m.endAt))}` : '') }) : null));
  if (!own && live && !mine && (acts.has('APPLY') || acts.has('REQUEST'))) {
    out.push(card(null, null, [h('b', { text: '이 편사에 참가하고 싶나요?' }), sub((m.lateEntryOpen ? '지금 추가 신청을 받고 있습니다.' : '개설자에게 참가 요청을 보냅니다.') + ' 배정되면 다음 순 1시부터 반영됩니다.'),
      btn(m.lateEntryOpen ? '참가 신청' : '참가 요청', () => apply(app, m.id), { full: true, disabled: S.busy })]));
  }
  if (live && mine && mine.status !== 'ASSIGNED') {
    out.push(hint(mine.status === 'REQUESTED' ? '참가 요청을 보냈습니다. 개설자가 추가 신청을 열면 신청됩니다.' : '신청했습니다. 개설자가 팀을 배정하면 다음 순 1시부터 반영됩니다.', true));
    if (acts.has('WITHDRAW')) out.push(btn('신청 취소', () => withdraw(app, m.id), { outlined: true, class: 'ps-wide' }));
  }
  const maxScore = Math.max(1, ...st0.map((x) => x.score));
  st0.forEach((x) => {
    const color = T.teamColor(x.team.order); const first = x.rank === 1 && x.score > 0;
    out.push(h('div.ps-rank',
      h('div.row', h('span', { class: 'ps-rk' + (first ? ' first' : ''), text: String(x.rank) }), h('b', { class: 'ps-rank-name', style: { color }, text: ' ' + x.team.name + (m.status === 'COMPLETED' && x.rank === 1 ? ' 🏆' : '') }), h('span.grow'),
        h('span.sub.b', { text: '합계 ' }), h('b.n20', { text: String(x.sum) }), h('span.sub.b', { text: '중   평균 ' }), h('b.n22', { text: x.avg.toFixed(1) }), h('span.sub.b', { text: '중' })),
      h('div.ps-bar', h('span', { style: { width: Math.max(0, Math.min(100, (x.score / maxScore) * 100)) + '%', background: color } })),
      h('div.row', h('span.sub.small.grow', { text: `${x.members}명 · ${x.roundsDone}${x.roundsTarget != null ? '/' + x.roundsTarget : ''}순 완료` }), h('span.sub.small', { text: `몰기 ${x.mongi}` }))));
  });
  if (st0.length > 1) out.push(h('div.ps-lead', { text: T.leadText(st0[0].team.name, st0[0].score, st0[1].score, P.isTied(st0), r, m.status === 'COMPLETED') }));
  const cc = compareCard(app, b, st0, own, live); if (cc) out.push(cc);
  const top = boardTopRow(app, b, st0, own, live); if (top) out.push(top);
  out.push(membersGrid(app, b));
  out.push(rulesCard(app, r, m.rulesNote, { onEdit: own && isOpenStatus(m.status) ? (key) => openRuleEdit(app, b, key) : null }));
  if (live && mine?.status === 'ASSIGNED' && (acts.has('SET_PRIMARY') || mine.isPrimary)) out.push(card(null, null, h('div.row.end', acts.has('SET_PRIMARY') ? btn('☆ 주 편사', () => setPrimary(app, m.id), { outlined: true }) : chip('★ 주 편사', 'ok'))));
  if (own && live) out.push(card(null, null, btn('편사 종료하기', () => finish(app, m.id), { danger: true, outlined: true, class: 'ps-wide', disabled: S.busy })));
  return out;
}
function boardTopRow(app, b, st0, own, live) {
  const S = st(app); const lateBtn = own && live && b.match.rules.lateEntry; const need = live ? P.compareButton(b, st0) : null;
  if (!lateBtn && !need) return null;
  const waiting = b.participants.filter((p) => p.status === 'REQUESTED' || p.status === 'APPLIED').length;
  const kind = need?.next; const label = kind === 'ROUND1' ? '비교사' : '대대걸이';
  return h('div.row.gap', lateBtn ? btn('추가참가' + (waiting ? ' ' + waiting : ''), () => openLate(app), { small: true, outlined: !b.match.lateEntryOpen, disabled: S.busy }) : null, h('span.grow'),
    need && kind ? (own ? btn(label, () => addCompare(app, b, need), { small: true, disabled: S.busy }) : chip(label + ' 대기', 'wait')) : null);
}
function compareCard(app, b, st0, own, live) {
  const S = st(app); const r = b.match.rules; if (!r.compare.length || !b.compares.length) return null;
  const needs = P.compareNeeds(b, st0); const open = b.compares.filter((c) => !P.isCompareComplete(b, c));
  const names = (ids) => ids.map((id) => b.teams.find((t) => t.id === id)?.name).filter(Boolean).join(' · ');
  return card('비교사', 'rec', [
    ...open.map((c) => h('div.sub.warn-ink', { text: `비교${c.seq}(${cmpLabel(c.kind)}) 진행 중: ${names(c.teamIds)} · 팀원마다 ${c.arrows}발을 점수판 비교사 칸에 입력하세요` })),
    ...needs.map((n) => { const l = `${n.from}·${n.to}등 동점: ${names(n.teamIds)}`;
      return !n.next ? sub(l + ' · 더 할 비교사가 없어 공동 순위입니다') : P.allRoundsDone(b) ? sub(l + ` · 점수판 위 [${n.next === 'ROUND1' ? '비교사' : '대대걸이'}]로 이어 갑니다`) : null; }),
    !needs.length && !open.length ? h('div.sub.ink', { text: '비교사로 순위가 정해졌습니다.' }) : null,
    own && live ? btn('마지막 비교사 지우기', () => deleteLastCompare(app, b), { outlined: true, danger: true, small: true, class: 'ps-wide', disabled: S.busy }) : null,
  ], { trailing: r.compare.map(cmpLabel).join(' → ') });
}
function membersGrid(app, b) {
  const S = st(app); const uid = myId(app); const own = isCreator(app, b.match);
  const myTeam = P.myTeamId(b, uid); const grids = P.mineFirst(P.grid(b), myTeam); const tops = P.topScorers(grids); const r = b.match.rules;
  const cols = grids[0]?.rows[0]?.cells.length || Math.max(r.rounds || 1, 1);
  const compares = b.compares.slice().sort((a, c) => a.seq - c.seq); const cmpIndex = Object.fromEntries(compares.map((c, i) => [c.id, i]));
  const groups = P.compareGroups(compares); let dd = 0; const titles = groups.map((g) => (g[0].kind === 'DAEDAE' ? `대대${++dd}` : `비교${g[0].seq}`));
  const wide = groups.map((g) => g[0].arrows > 1 || g[0].kind === 'DAEDAE');
  const add = P.guestAdd(b, uid, own); const addTeams = add.kind === 'TEAMS' ? add.teamIds : [];
  const canLeader = own && b.match.status === 'IN_PROGRESS' && r.scoreInput !== 'ADMIN';
  const mids = [];
  const sync = (src) => { S.hx = src.scrollLeft; mids.forEach((e) => { if (e !== src && e.scrollLeft !== src.scrollLeft) e.scrollLeft = src.scrollLeft; }); };
  const wrap = h('div.ps-grids', grids.map((g) => {
    const t = g.standing.team; const color = T.teamColor(t.order); const mineT = t.id === myTeam;
    const head = h('div', { class: 'ps-g-head', style: { background: color } },
      h('div.grow.row', h('b.ps-ell', { text: t.name }), mineT ? h('span', { class: 'ps-g-tag', style: { color }, text: '우리팀' }) : null,
        addTeams.includes(t.id) ? h('button', { type: 'button', class: 'ps-g-tag', style: { color }, disabled: S.busy, onclick: () => openGuestSheet(app, b, t.id), text: '＋팀원' }) : null),
      h('b', { text: T.scorePair(g.standing.sum, g.standing.avg) }));
    const nameCol = h('div.ps-g-name', h('div.ps-g-hd', h('span', { text: '이름' }), canLeader ? h('button', { type: 'button', class: 'ps-g-lead', disabled: S.busy, onclick: () => openLeader(app, b, t.id), text: P.leaderOf(b, t.id) ? '팀장 변경' : '팀장 지정' }) : null),
      g.rows.length ? g.rows.map((row) => nameCell(app, b, row, uid, tops.has(row.participant.id))) : h('div.ps-g-row', sub('팀원 없음', 'small')));
    const mid = h('div.ps-g-mid', { onscroll: (e) => sync(e.currentTarget) },
      h('div.ps-g-in', h('div.ps-g-hd', Array.from({ length: cols }, (_, i) => h('span.c', { text: `${i + 1}순` })), titles.map((tt, i) => h('span', { class: 'c blue' + (wide[i] ? ' w' : ''), text: tt }))),
        g.rows.length ? g.rows.map((row) => gridRow(app, b, row, uid, groups, cmpIndex, wide, tops.has(row.participant.id))) : h('div.ps-g-row')));
    mids.push(mid);
    const sumCol = h('div.ps-g-sum', h('div.ps-g-hd.center', { text: '합계' }), g.rows.length ? g.rows.map((row) => sumCell(app, b, row, tops.has(row.participant.id))) : h('div.ps-g-row'));
    return h('div', { class: 'ps-grid' + (mineT ? ' mine' : '') }, head, h('div.ps-g-body', nameCol, mid, sumCol));
  }));
  requestAnimationFrame(() => mids.forEach((e) => { e.scrollLeft = S.hx; }));
  return wrap;
}
function nameCell(app, b, row, uid, top) {
  const p = row.participant; const own = isCreator(app, b.match); const canGear = canEditGear(app, b, p); const canRemove = p.isGuest && P.canRemoveGuest(b, p, uid, own);
  const isMe = p.userId && p.userId === uid;
  const el = h('div', { class: 'ps-g-row ps-nm' + (top ? ' top' : '') + (canGear || canRemove ? ' tap' : '') },
    h('div.row', h('b', { class: 'ps-ell' + (isMe ? ' me' : p.scoreExcluded ? ' sub' : canGear ? ' ink' : ''), text: p.displayName }),
      p.isGuest ? mark('非', 'gu') : null, p.gakjuk === true ? mark('角', 'gk') : null, b.teams.some((t) => t.leaderId === p.id && t.id === p.teamId) ? mark('長', 'ld') : null, top ? mark('최다', 'tp') : null),
    row.lateJoin && p.entryAt ? h('span.ps-join', { text: T.timeLabel(dt(p.entryAt)) + ' 합류' }) : null);
  if (canGear || canRemove) tapOrLong(el, () => { if (canGear) openGear(app, b, p); }, canRemove ? () => removeGuest(app, p) : null);
  return el;
}
function gridRow(app, b, row, uid, groups, cmpIndex, wide, top) {
  const p = row.participant; const own = isCreator(app, b.match);
  const self = !p.isGuest && uid && p.userId === uid && p.status === 'ASSIGNED' && b.match.status === 'IN_PROGRESS' && b.match.rules.scoreInput === 'SELF';
  const edit = !self && P.canScore(b, p, uid, own); const next = edit || self ? P.nextRound(b, p.id) : 0;
  const cells = row.cells.map((cell, i) => { const round = i + 1;
    if (self) return gridCell(cell, cell == null && round === next, cell == null && round === next, () => app.go({ t: 'today' }));
    return gridCell(cell, edit && (cell != null || round === next), edit && cell == null && round === next, () => openScore(app, b, p, round)); });
  const cmps = groups.map((grp, gi) => { const head = grp[0];
    if (head.kind === 'DAEDAE') { const cs = grp.map((c) => row.compareCells[cmpIndex[c.id]]); const target = grp.find((c) => row.compareCells[cmpIndex[c.id]] === '') || grp[grp.length - 1];
      return daedaeBar(cs, P.canCompare(b, target, p, uid, own), () => openCompare(app, b, target, p)); }
    return compareCell(row.compareCells[cmpIndex[head.id]], head.arrows, wide[gi], P.canCompare(b, head, p, uid, own), () => openCompare(app, b, head, p)); });
  return h('div', { class: 'ps-g-row' + (top ? ' top' : '') }, ...cells, ...cmps);
}
function gridCell(cell, editable, plus, onTap) {
  let inner;
  if (cell == null) inner = plus ? h('span.ps-plus', { text: '＋' }) : h('span.ps-miss', { text: '–' });
  else { const full = cell.hits === 5 && cell.counted;
    inner = h('span', { class: 'ps-shot' + (!cell.counted ? ' over' : '') }, full ? seal(15) : h('b', { class: cell.hits === 0 || !cell.counted ? 'sub' : '', text: String(cell.hits) }), !cell.counted ? h('span.ps-over', { text: '초과' }) : null); }
  return editable ? h('button', { type: 'button', class: 'c ps-cell ed' + (plus ? ' plus' : ''), onclick: onTap }, inner) : h('span.c.ps-cell', inner);
}
function compareCell(shots, arrows, wide, editable, onTap) {
  const cls = 'c ps-cell' + (wide ? ' w' : '');
  if (shots == null) return h('span', { class: cls });
  const inner = shots === '' ? h('span', { class: editable ? 'ps-plus' : 'ps-miss', text: editable ? '＋' : '–' }) : h('b.ps-marks', { text: P.compareMarks(shots, arrows) });
  return editable ? h('button', { type: 'button', class: cls + ' ed' + (shots.length === arrows ? ' plus' : ''), onclick: onTap }, inner) : h('span', { class: cls }, inner);
}
function daedaeBar(cells, editable, onTap) {
  if (cells.every((c) => c == null)) return h('span.c.ps-cell.w');
  const pending = cells.some((c) => c === '');
  const segs = Array.from({ length: DAEDAE_BAR }, (_, i) => { const c = cells[i];
    return h('span', { class: 'ps-seg' + (i >= cells.length ? ' none' : c == null ? '' : c.startsWith('1') ? ' hit' : c.startsWith('0') ? ' miss' : ' wait') }); });
  const bar = h('span.ps-dd', segs);
  return editable ? h('button', { type: 'button', class: 'c ps-cell w ed' + (pending ? '' : ' plus'), onclick: onTap }, bar) : h('span.c.ps-cell.w', bar);
}
function sumCell(app, b, row, top) {
  const p = row.participant; const can = canExclude(app, b, p);
  const inner = p.scoreExcluded ? [h('b.sub.strike', { text: String(row.sum) }), h('span.ps-ex', { text: '제외' })] : [h('b', { text: String(row.sum) })];
  return can ? h('button', { type: 'button', class: 'ps-g-row ps-sm' + (top ? ' top' : ''), disabled: st(app).busy, onclick: () => toggleExclude(app, b, p) }, ...inner) : h('div', { class: 'ps-g-row ps-sm' + (top ? ' top' : '') }, ...inner);
}

// ---- 0.510 추가 참가 팝업 ----
function openLate(app) {
  app.openModal({ kind: 'psLate', render: () => {
    const S = st(app); const b = boardOf(app); if (!b) return modalFrame(app, () => app.closeModal());
    const m = b.match; const req = b.participants.filter((p) => p.status === 'REQUESTED'); const appl = b.participants.filter((p) => p.status === 'APPLIED');
    const add = P.guestAdd(b, myId(app), true);
    return modalFrame(app, () => app.closeModal(),
      h('div.row.gap', h('div.m-title', { text: '추가 참가' }), req.length ? chip(`요청 ${req.length}`, 'req') : null),
      h('label.switch', h('div.grow', h('b', { text: '추가 신청 받기' }), sub(m.lateEntryOpen ? '신청을 받고 있습니다. 신청자를 팀에 배정하세요.' : req.length ? '참가 요청이 왔습니다. 켜면 요청자가 신청자로 바뀝니다.' : '켜면 범위 안 회원이 진행 중에도 신청할 수 있습니다.')),
        h('input', { type: 'checkbox', role: 'switch', checked: m.lateEntryOpen, disabled: S.busy, onchange: (e) => { const open = e.target.checked; rpc(app, open ? '추가 신청을 받습니다' : '추가 신청을 닫았습니다', (a, t) => a.setLate(t, m.id, open)); } })),
      req.length ? h('div.ps-chips', req.map((p) => chip(`${p.displayName} 요청`, 'req'))) : null,
      ...appl.map((p) => h('div.ps-late', h('b', { text: p.displayName }), sub(`${p.club} · 신청`, 'small'),
        h('div.ps-chips', b.teams.slice().sort((x, y) => x.order - y.order).map((t) => btn(t.name, () => assignLate(app, m.id, p, t), { small: true, outlined: true, disabled: S.busy })),
          btn('자동', () => assignLate(app, m.id, p, null), { small: true, disabled: S.busy })))),
      add.kind === 'TEAMS' ? [section('비회원 넣기'), sub('앱이 없는 사우를 팀에 넣고 순마다 관중 수를 직접 입력합니다.', 'small'),
        h('div.ps-chips', b.teams.filter((t) => add.teamIds.includes(t.id)).sort((x, y) => x.order - y.order).map((t) => btn('＋ ' + t.name, () => { app.closeModal(); openGuestSheet(app, b, t.id); }, { small: true, outlined: true, disabled: S.busy })))] : null,
      h('div.m-actions', btn('닫기', () => app.closeModal(), { outlined: true })));
  } });
}
function assignLate(app, id, p, t) { rpc(app, `${p.displayName} 님 → ${t ? t.name : '자동'} 배정. 다음 순 1시부터 반영됩니다`, (a, tk) => a.assignLate(tk, id, p.id, t ? t.id : null)); }

// ---- 0.510 규칙 항목 고치기 ----
function openRuleEdit(app, b, key) {
  if (!isCreator(app, b.match) || !isOpenStatus(b.match.status)) return;
  const live = b.match.status === 'IN_PROGRESS'; const minRounds = b.scores.length ? Math.max(...b.scores.map((x) => x.roundNumber)) : 0;
  const lock = T.ruleLock(key, live, b.compares.length > 0); if (lock) { app.toast(lock); return; }
  const original = b.match.rules; const e = { rules: { ...original, tieOrder: original.tieOrder.slice(), compare: original.compare.slice() } };
  const set = (r) => { e.rules = r; app.render(); };
  app.openModal({ kind: 'psRule', render: () => {
    const r = e.rules; const line = T.ruleLines(r).find((l) => l.key === key); let body;
    if (key === KEY.ROUNDS) { const opts = T.roundOptions(original.rounds, live, minRounds);
      body = [seg(opts.map((x) => T.roundsText(x).replace('시간 내 ', '')), opts.indexOf(r.rounds), (i) => set({ ...r, rounds: opts[i] })), live && minRounds > 0 ? sub(`이미 ${minRounds}순까지 쐈으므로 그보다 적게 줄일 수 없습니다.`, 'small') : null]; }
    else if (key === KEY.MONGI) body = [seg(['없음', '+1', '+2', '+3'], Math.min(3, r.mongiBonus), (i) => set({ ...r, mongiBonus: i }))];
    else if (key === KEY.SCORE_INPUT) body = [seg(SCORE_INPUTS.map((x) => x[2]), SCORE_INPUTS.findIndex((x) => x[0] === r.scoreInput), (i) => set({ ...r, scoreInput: SCORE_INPUTS[i][0] }), 'small'), sub(T.scoreInputHint(r.scoreInput), 'small')];
    else if (key === KEY.TIE) body = [sub('순위는 평균(팀 합계÷인원)으로 정하고, 같으면 누른 순서대로 봅니다.', 'small'), tieButtons(app, r, set)];
    else if (key === KEY.COMPARE) body = [compareButtons(app, r, set), sub('1순 비교 = 5발 한 번 · 대대걸이 = 1발씩, 같으면 계속 · 안 고르면 공동 순위', 'small')];
    else body = [seg(['허용', '불가'], r.lateEntry ? 0 : 1, (i) => set({ ...r, lateEntry: i === 0 })), live ? sub('불가로 바꾸면 받고 있던 추가 신청도 닫힙니다.', 'small') : null];
    const changed = !Rules.same(r, original);
    return modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '규칙 고치기 · ' + (line?.label || '') }),
      live ? sub('진행 중에는 지금 결과에 영향을 주지 않는 범위에서만 바꿀 수 있습니다.', 'small') : null, ...body,
      h('div.m-actions', btn('닫기', () => app.closeModal(), { outlined: true }), btn('저장', () => {
        if (!changed) { app.closeModal(); return; } if (!Rules.isValid(r)) { app.toast('규칙 값이 올바르지 않습니다'); return; }
        app.closeModal(); rpc(app, '규칙을 바꿨습니다', (a, t) => a.update(t, b.match.id, { rules: Rows.rulesJson(r) }));
      }, { disabled: st(app).busy || !changed })));
  } });
}

// ---------------------------------------------------------------- 비회원
function recomposeIfTeaming(app) {
  const S = st(app); const c = S.composer; if (!c) return;
  const b = boardOf(app);
  if (b && S.composer === c && b.match.status === 'TEAMING') { c.teamCount = T.stepTeams(c.teamCount, 0, applicantIds(b).length) ?? 2; recompose(app); }
}
function guestForm(f, showSave, app) {
  return [section('이름 *'), field(f.name, (x) => { f.name = x.slice(0, GUEST_NAME_MAX); }, { placeholder: '예) 김철수(대전)', maxlength: GUEST_NAME_MAX }),
    section('소속정'), field(f.club, (x) => { f.club = x.slice(0, 30); }, { placeholder: '모르면 비워 두세요', maxlength: 30 }),
    section('평소 순당 시수 (선택)'), field(f.avg, (x) => { f.avg = x.slice(0, 4); }, { placeholder: '0.0 ~ 5.0 · 팀 실력 균형에만 씁니다', maxlength: 4, inputmode: 'decimal' }),
    showSave ? h('label.check', h('input', { type: 'checkbox', checked: f.save, onchange: (e) => { f.save = e.target.checked; } }), h('span', { text: '내 명단에 저장(다음 편사에서 다시 고름)' })) : null];
}
function avgValue(s) { const t = String(s).trim().replace(',', '.'); if (!t) return null; const v = Number(t); return Number.isFinite(v) && v >= 0 && v <= 5 && /^[0-9.]+$/.test(t) ? v : NaN; }
function openGuestSheet(app, b, teamId = null) {
  const uid = myId(app); const own = isCreator(app, b.match); const mode = P.guestAdd(b, uid, own); if (mode.kind === 'NONE') return;
  const mineTeam = participantOf(b, uid || '')?.teamId;
  const g = { matchId: b.match.id, beforeStart: mode.kind === 'APPLICANT', teamChoices: mode.kind === 'TEAMS' ? mode.teamIds : [],
    teamId: mode.kind === 'TEAMS' ? (mode.teamIds.includes(teamId) ? teamId : mode.teamIds.includes(mineTeam) ? mineTeam : mode.teamIds[0]) : null,
    tab: 0, roster: { state: 'loading' }, picked: new Set(), form: { name: '', club: me(app)?.club || '', avg: '', save: true }, error: null };
  app.openModal({ kind: 'psGuest', render: () => guestSheetView(app, g) });
  srvCall(app, (a, t) => a.guests(t)).then((list) => { g.roster = { state: 'ready', value: list }; if (!list.length) g.tab = 1; app.render(); },
    (e) => { g.roster = { state: 'failed', msg: failText(e), notReady: notReady(e) }; g.tab = 1; app.render(); });
}
function guestSheetView(app, g) {
  const S = st(app); const b = boardOf(app);
  const inMatch = new Set((b?.participants || []).filter((p) => p.isGuest && isActiveEntry(p.status)).map((p) => p.displayName.trim().toLowerCase()));
  let tabBody;
  if (g.tab === 0) {
    tabBody = g.roster.state === 'ready' ? [g.roster.value.length ? null : sub('저장한 비회원이 없습니다. "새로 입력"에서 넣으면 명단에 남습니다.', 'ps-pad'),
      h('div.ps-roster-pick', g.roster.value.map((x) => { const taken = inMatch.has(x.name.trim().toLowerCase()); const on = g.picked.has(x.id);
        return h('label.check', h('input', { type: 'checkbox', checked: on || taken, disabled: taken, onchange: () => {
          if (g.picked.has(x.id)) g.picked.delete(x.id); else if (g.picked.size >= GUEST_BATCH_MAX) app.toast(`한 번에 ${GUEST_BATCH_MAX}명까지 넣을 수 있습니다`); else g.picked.add(x.id);
          g.error = null; app.render(); } }), h('b', { class: taken ? 'sub' : '', text: x.name }),
        h('span.sub.ps-ell', { text: [x.club || null, x.avgHint != null ? `평소 ${x.avgHint.toFixed(1)}` : null, taken ? '참가 중' : null].filter(Boolean).join(' · ') })); })),
      sub('명단은 내 계정에만 저장되고 다른 회원에게 보이지 않습니다.', 'small')] : [loadState(app, g.roster, () => {})];
  } else tabBody = guestForm(g.form, true, app);
  return modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '비회원 추가' }),
    sub(g.beforeStart ? '앱을 쓰지 않는 사우를 신청자로 넣습니다. 팀 구성에 함께 들어갑니다.' : '넣은 순간부터 이 팀 점수에 들어갑니다. 관중 수는 점수판에서 직접 입력합니다.'),
    g.teamChoices.length > 1 && b ? [section('넣을 팀'), pickChips(g.teamChoices, (id) => id === g.teamId, (id) => { g.teamId = id; app.render(); }, (id) => b.teams.find((t) => t.id === id)?.name || '?', false)]
      : g.teamChoices.length === 1 && b ? h('div.sub.ink', { text: '넣을 팀: ' + (b.teams.find((t) => t.id === g.teamId)?.name || '') }) : null,
    seg(['내 명단', '새로 입력'], g.tab, (i) => { g.tab = i; g.error = null; app.render(); }), ...tabBody,
    g.error ? h('div.ps-err', { text: g.error }) : null,
    h('div.m-actions', btn('닫기', () => app.closeModal(), { outlined: true }), btn(g.tab === 0 && g.picked.size > 1 ? `${g.picked.size}명 추가` : '추가', () => submitGuests(app, g), { disabled: S.busy })));
}
function submitGuests(app, g) {
  const b = boardOf(app); if (!b) return; let entries;
  if (g.tab === 0) { if (!g.picked.size) { g.error = '넣을 사람을 고르세요'; app.render(); return; } entries = Array.from(g.picked).map((id) => ({ guestId: id })); }
  else {
    const f = g.form; const prob = P.guestNameProblem(f.name, b); if (prob) { g.error = prob; app.render(); return; }
    const avg = avgValue(f.avg); if (Number.isNaN(avg)) { g.error = '평소 시수는 0~5 사이 숫자로 적으세요(모르면 비움)'; app.render(); return; }
    const m = me(app); entries = [{ name: f.name.trim(), region: f.club.trim() === m?.club ? m.region : '', club: f.club.trim(), avg, save: f.save }];
  }
  if (!g.beforeStart && !g.teamId) { g.error = '넣을 팀을 고르세요'; app.render(); return; }
  g.error = null; const teamName = b.teams.find((t) => t.id === g.teamId)?.name;
  rpc(app, null, (a, t) => a.addGuests(t, g.matchId, entries, g.teamId), { onOk: (r) => { const n = Number(r.body.added ?? entries.length);
    app.toast(g.beforeStart ? `비회원 ${n}명을 신청자로 넣었습니다` : `비회원 ${n}명을 ${teamName || '팀'}에 넣었습니다. 점수를 직접 입력하세요`);
    if (app.modal?.kind === 'psGuest') app.closeModal(); } }).then(() => recomposeIfTeaming(app));
}
async function removeGuest(app, p) {
  if (!(await ask(app, `${p.displayName}(비회원)을 뺄까요?`, '편사에서만 빠지고 내 명단에는 남습니다.', '빼기', true))) return;
  await rpc(app, `${p.displayName} 님을 뺐습니다`, (a, t) => a.removeGuest(t, p.id)); recomposeIfTeaming(app);
}
function openScore(app, b, p, round) {
  if (!P.canScore(b, p, myId(app), isCreator(app, b.match))) return;
  const next = P.nextRound(b, p.id); if (round > next) { app.toast('앞 순을 먼저 입력하세요'); return; }
  const cur = b.scores.find((x) => x.participantId === p.id && x.roundNumber === round);
  const by = cur?.enteredBy ? b.participants.find((x) => x.userId === cur.enteredBy)?.displayName : null;
  const canDelete = !!cur && round === next - 1; const S = st(app);
  const set = (v) => { app.closeModal(); rpc(app, `${p.displayName} ${round}순 ${v === 5 ? '몰기(5중)' : v + '중'} 입력`, (a, t) => a.setGuestScore(t, p.id, round, v)); };
  app.openModal({ kind: 'psScore', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: `${p.displayName}${p.isGuest ? '(비회원)' : ''} · ${round}순` }),
    sub(by ? `입력 ${by} · 숫자를 누르면 바로 고칩니다` : '관중 수를 누르면 바로 저장됩니다'),
    h('div.ps-pad6', [0, 1, 2, 3, 4, 5].map((v) => h('button', { type: 'button', class: 'ps-num' + (cur?.hits === v ? ' on' : '') + (v === 5 ? ' five' : ''), disabled: S.busy, onclick: () => set(v), text: String(v) }))),
    h('div.m-actions', btn('닫기', () => app.closeModal(), { outlined: true, class: 'grow' }),
      canDelete ? btn('이 순 지우기', () => { app.closeModal(); rpc(app, `${p.displayName} ${round}순을 지웠습니다`, (a, t) => a.setGuestScore(t, p.id, round, null)); }, { outlined: true, danger: true, class: 'grow', disabled: S.busy }) : null)) });
}

// ---- 0.509 각죽·장비 ----
function gearChoices(app) {
  return app.data.gear().items.filter((g) => !g.deleted).sort((a, c) => a.sort - c.sort).map((g) => (g.kind === 'bow' ? { id: g.id, bow: true, label: Bow.short(g.bow), type: g.bow.type, isDefault: g.isDefault }
    : { id: g.id, bow: false, label: Arrow.short(g.arrow), type: g.arrow.type, isDefault: g.isDefault }));
}
function gakjukOf(app, bowId, arrowId) {
  const g = gearChoices(app);
  const bw = g.find((x) => x.bow && x.id === bowId) || g.find((x) => x.bow && x.isDefault) || g.find((x) => x.bow);
  const ar = g.find((x) => !x.bow && x.id === arrowId) || g.find((x) => !x.bow && x.isDefault) || g.find((x) => !x.bow);
  return bw?.type === '각궁' && ar?.type === '죽시';
}
function canEditGear(app, b, p) {
  if (!isOpenStatus(b.match.status) || !isActiveEntry(p.status)) return false; const uid = myId(app); if (!uid) return false;
  if (!p.isGuest) return p.userId === uid;
  return isCreator(app, b.match) || p.addedBy === uid || (!!p.teamId && b.participants.some((x) => x.userId === uid && x.status === 'ASSIGNED' && x.teamId === p.teamId));
}
function openGear(app, b, p) {
  if (!canEditGear(app, b, p)) return;
  const s = { gakjuk: p.gakjuk === true, bowId: p.bowGearId, arrowId: p.arrowGearId };
  app.openModal({ kind: 'psGear', render: () => {
    let body;
    if (p.isGuest) body = [sub('각궁과 죽시를 함께 쓰면 각죽입니다. 동점 기준 "각죽 우선"에 쓰입니다.'), seg(['각죽', '각죽 아님'], s.gakjuk ? 0 : 1, (i) => { s.gakjuk = i === 0; app.render(); })];
    else { const g = gearChoices(app); const gk = gakjukOf(app, s.bowId, s.arrowId);
      body = [sub('이 편사에서 쓰는 본인 활·화살을 고르세요. 각궁 + 죽시면 각죽으로 표시됩니다.'),
        section('활'), h('div.ps-chips', g.filter((x) => x.bow).map((x) => btn(x.label, () => { s.bowId = x.id; app.render(); }, { small: true, outlined: s.bowId !== x.id }))),
        section('화살'), h('div.ps-chips', g.filter((x) => !x.bow).map((x) => btn(x.label, () => { s.arrowId = x.id; app.render(); }, { small: true, outlined: s.arrowId !== x.id }))),
        g.length ? null : h('div.sub.warn-ink', { text: '등록된 활·화살이 없습니다. 회원정보에서 활·화살을 추가하세요.' }),
        h('b', { class: gk ? 'blue' : 'sub', text: gk ? '→ 각죽 [角]' : '→ 각죽 아님' })]; }
    return modalFrame(app, () => app.closeModal(), h('div.m-title', { text: p.isGuest ? `${p.displayName}(비회원) 각죽 여부` : `편사 장비 (${p.displayName})` }), ...body,
      h('div.m-actions', btn('닫기', () => app.closeModal(), { outlined: true }), btn('저장', () => {
        app.closeModal(); const gk = p.isGuest ? s.gakjuk : gakjukOf(app, s.bowId, s.arrowId);
        rpc(app, `${p.displayName} · ` + (gk ? '각죽' : '각죽 아님'), (a, t) => (p.isGuest ? a.setGear(t, p.id, s.gakjuk, null, null) : a.setGear(t, p.id, null, s.bowId, s.arrowId)));
      }, { disabled: st(app).busy })));
  } });
}

// ---- 0.510 점수 제외 ----
function canExclude(app, b, p) { return isCreator(app, b.match) && b.match.status !== 'CANCELED' && p.status === 'ASSIGNED'; }
async function toggleExclude(app, b, p) {
  if (!canExclude(app, b, p)) return;
  if (!p.scoreExcluded) { if (await ask(app, `${p.displayName} 님 점수를 합계에서 뺄까요?`, '점수판에는 그대로 보이고, 팀 합계·평균(인원)에서 빠집니다. 다시 누르면 넣습니다.', '빼기')) rpc(app, `${p.displayName} 님 점수를 합계에서 뺐습니다`, (a, t) => a.setExcluded(t, p.id, true)); }
  else if (await ask(app, `${p.displayName} 님 점수를 합계에 다시 넣을까요?`, '팀 합계·평균에 다시 들어갑니다.', '넣기')) rpc(app, `${p.displayName} 님 점수를 합계에 넣었습니다`, (a, t) => a.setExcluded(t, p.id, false));
}

// ---- 0.509 비교사 ----
function addCompare(app, b, need) {
  const kind = need.next; if (!kind) return;
  const names = need.teamIds.map((id) => b.teams.find((t) => t.id === id)?.name).filter(Boolean).join(' · ');
  rpc(app, `${names} ${cmpLabel(kind)} 추가 · 팀원마다 ${cmpArrows(kind)}발을 점수판 비교사 칸에 입력하세요`, (a, t) => a.addCompare(t, b.match.id, kind, need.teamIds));
}
async function deleteLastCompare(app, b) {
  const last = b.compares.reduce((x, c) => (!x || c.seq > x.seq ? c : x), null); if (!last) return;
  if (await ask(app, `비교${last.seq}을 지울까요?`, '입력한 발 기록도 함께 지워집니다.', '지우기', true)) rpc(app, `비교${last.seq}을 지웠습니다`, (a, t) => a.deleteCompare(t, b.match.id));
}
function openCompare(app, b, c, p) {
  if (!P.canCompare(b, c, p, myId(app), isCreator(app, b.match))) return;
  const pad = { shots: b.compareShots.find((x) => x.compareId === c.id && x.participantId === p.id)?.shots || '' };
  const title = `비교${c.seq} · ${cmpLabel(c.kind)}`;
  const save = (clear) => {
    if (!clear && pad.shots.length !== c.arrows) { app.toast(`${c.arrows}발을 모두 입력하세요`); return; }
    app.closeModal(); const shots = clear ? '' : pad.shots;
    rpc(app, clear ? `${p.displayName} 기록을 지웠습니다` : `${p.displayName} ${P.compareMarks(shots, c.arrows)}`, (a, t) => a.setCompareShots(t, c.id, p.id, shots));
  };
  app.openModal({ kind: 'psCompare', render: () => { const full = pad.shots.length >= c.arrows; const S = st(app);
    return modalFrame(app, () => app.closeModal(), h('div.m-title', { text: `${p.displayName} · ${title}` }), sub(`${c.arrows}발을 차례로 누르세요.`),
      h('div.ps-marks-big', { text: P.compareMarks(pad.shots, c.arrows) }),
      h('div.row.gap', btn('● 관중', () => { if (!full) { pad.shots += '1'; app.render(); } }, { class: 'grow', disabled: full }), btn('○ 불', () => { if (!full) { pad.shots += '0'; app.render(); } }, { class: 'grow', outlined: true, disabled: full }),
        btn('←', () => { pad.shots = pad.shots.slice(0, -1); app.render(); }, { outlined: true, disabled: !pad.shots })),
      h('div.m-actions', btn('기록 지우기', () => save(true), { outlined: true, danger: true, disabled: S.busy }), btn('닫기', () => app.closeModal(), { outlined: true }), btn('저장', () => save(false), { disabled: S.busy || pad.shots.length !== c.arrows })));
  } });
}

// ---- 0.510 팀장 ----
function openLeader(app, b, teamId) {
  const team = b.teams.find((t) => t.id === teamId); if (!team) return;
  const members = assigned(b).filter((p) => p.teamId === teamId && !p.isGuest).sort((x, y) => (x.displayName < y.displayName ? -1 : x.displayName > y.displayName ? 1 : 0));
  if (!members.length) { app.toast('팀장으로 지정할 회원이 없습니다(비회원은 팀장이 될 수 없음)'); return; }
  const cur = P.leaderOf(b, teamId)?.id || null;
  const setL = (pid) => { app.closeModal(); if (pid === cur) return; const name = members.find((x) => x.id === pid)?.displayName;
    rpc(app, name ? `${team.name} 팀장: ${name}` : `${team.name} 팀장을 해제했습니다`, (a, t) => a.setLeader(t, team.id, pid)); };
  app.openModal({ kind: 'psLeader', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: `${team.name} 팀장` }),
    sub('팀장은 팀원(비회원 포함)의 순 점수와 비교사를 입력할 수 있습니다. 비회원은 팀장이 될 수 없습니다.'),
    h('div.ps-chips', members.map((p) => btn(p.displayName, () => setL(p.id), { small: true, outlined: cur !== p.id, disabled: st(app).busy }))),
    h('div.m-actions', cur ? btn('팀장 해제', () => setL(null), { outlined: true, danger: true, disabled: st(app).busy }) : null, btn('닫기', () => app.closeModal(), { outlined: true }))) });
}

// ---------------------------------------------------------------- 내 비회원 명단
async function loadRoster(app) {
  const S = st(app); if (S.roster.state !== 'ready') S.roster = { state: 'loading' };
  try { S.roster = { state: 'ready', value: await srvCall(app, (a, t) => a.guests(t)) }; } catch (e) { S.roster = { state: 'failed', msg: failText(e), notReady: notReady(e) }; }
  app.render();
}
function rosterScreen(app) {
  const S = st(app); const r = S.roster;
  const body = r.state === 'ready' ? [r.value.length ? null : sub('아직 저장한 비회원이 없습니다.', 'center ps-pad'), ...r.value.map((g) => {
    const el = card(null, null, h('div.row.gap', h('b', { text: g.name }), guestBadge(), h('span.grow'), sub([g.club || null, g.avgHint != null ? `평소 ${g.avgHint.toFixed(1)}` : null].filter(Boolean).join(' · ') || '—')), { class: 'tap' });
    return tapOrLong(el, () => editRoster(app, g), () => deleteRoster(app, g)); })] : [loadState(app, r, () => loadRoster(app))];
  return frame(app, '내 비회원 명단', body, { foot: btn('＋ 명단에 추가', () => editRoster(app, null), { class: 'grow' }), help: () => helpModal(app, '비회원 명단 도움말', T.rosterHelp()), onPull: () => pull(app, () => loadRoster(app)) });
}
function editRoster(app, g) {
  const e = { id: g?.id || null, form: { name: g?.name || '', club: g ? g.club : me(app)?.club || '', avg: g?.avgHint != null ? g.avgHint.toFixed(1) : '', save: true }, error: null };
  app.openModal({ kind: 'psRoster', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: e.id ? '비회원 고치기' : '명단에 추가' }), ...guestForm(e.form, false, app),
    e.error ? h('div.ps-err', { text: e.error }) : null,
    h('div.m-actions', btn('닫기', () => app.closeModal(), { outlined: true }), btn('저장', () => saveRoster(app, e), { disabled: st(app).busy }))) });
}
function saveRoster(app, e) {
  const f = e.form; const name = f.name.trim();
  if (!name) { e.error = '이름을 입력하세요'; app.render(); return; }
  if (name.length > GUEST_NAME_MAX) { e.error = `이름은 ${GUEST_NAME_MAX}자까지입니다`; app.render(); return; }
  const avg = avgValue(f.avg); if (Number.isNaN(avg)) { e.error = '평소 시수는 0~5 사이 숫자로 적으세요(모르면 비움)'; app.render(); return; }
  const club = f.club.trim(); const m = me(app); const region = club && club === m?.club ? m.region : '';
  e.error = null;
  rpc(app, e.id ? '저장했습니다' : '명단에 추가했습니다', (a, t) => a.saveGuest(t, e.id, name, region, club, avg), { reload: false, onOk: () => { if (app.modal?.kind === 'psRoster') app.closeModal(); return loadRoster(app); } });
}
async function deleteRoster(app, g) {
  if (await ask(app, `${g.name}을 명단에서 지울까요?`, '이미 참가한 편사의 이름과 점수는 그대로 남습니다.', '지우기', true)) rpc(app, '지웠습니다', (a, t) => a.deleteGuest(t, g.id), { reload: false, onOk: () => loadRoster(app) });
}

