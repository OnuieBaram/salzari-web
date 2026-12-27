// 홈: 공지(또는 한자성어)·날씨·당일/당월/올해/최근 습사·추천·실험실·활터·궁시장 카드. 카드 구성은 [+]로 바꾼다.
import { h, s, icon, pathIcon, onSwipe } from '../dom.js';
import { btn, sub, card, pageHeader, statLine, seal, copyright, modalFrame } from './parts.js';
import { hereChip } from './club.js';
import * as Pyeonsa from './pyeonsa.js';
import { noticeDecor, poemScene, sceneOf, POEM_SKY } from './decor.js';
import { fmtAvg, parseDay } from '../util.js';
import { periodFigures, SummaryFormat, TodayFormat, Notices, NoticeBg, parseNotice, parseLab, LinkScope, ClubPresence, Titles, UrlRules, Poems, WeatherFormat, weatherAge, cardIconName, WX_ICONS, resolveRegion, wmoKind } from '../domain.js';

export const HOME_CARDS = [['wx', '현재 날씨'], ['today', '당일습사'], ['month', '당월·올해 습사'], ['recent', '최근 습사'], ['lab', '실험실'], ['range', '전국 활터 정보'], ['maker', '궁시장 정보'], ['pyeonsa', '편사하기'], ['rec', '추천 채널·웹페이지'], ['club', '오늘 우리 정']];
const DEFAULT_CARDS = HOME_CARDS.map((c) => c[0]);
export function cards(app) {
  const v = app.data.ui('cards', null); if (v == null) return new Set(DEFAULT_CARDS);
  const keys = new Set(String(v).split(',').map((x) => x.trim()).filter(Boolean));
  const set = new Set(DEFAULT_CARDS.filter((k) => keys.has(k)));
  if (!keys.has('rec') && !keys.has('rec-off') && keys.size) set.add('rec');
  if (!keys.has('club') && !keys.has('club-off') && keys.size) set.add('club');      // 0.517: 카드 도입 전 저장값엔 켜져 나옴
  if (!keys.has('pyeonsa') && !keys.has('pyeonsa-off') && keys.size) set.add('pyeonsa');   // 0.509 편사하기 카드(도입 전 저장값엔 켜져 나옴)
  return set;
}
async function setCards(app, set) { const enc = DEFAULT_CARDS.filter((k) => set.has(k)).concat(set.has('rec') ? [] : ['rec-off'], set.has('pyeonsa') ? [] : ['pyeonsa-off'], set.has('club') ? [] : ['club-off']).join(','); await app.data.setUi('cards', enc); }

export function openUrl(app, url) {
  if (!UrlRules.isSafeHttp(url)) { app.toast('열 수 없는 주소입니다'); return; }
  const w = window.open(url, '_blank', 'noopener,noreferrer'); if (w) w.opener = null;
}

/** 서버 부가 목록(공지·실험실·추천·활터/궁시장 유무). 마지막 값은 기기에 남겨 오프라인에서도 보인다. */
export async function loadExtras(app, force = false) {
  const v = app.view; const now = Date.now();
  if (!force && v.extrasAt && now - v.extrasAt < 10 * 60000) return;
  if (v.extrasLoading) return; v.extrasLoading = true; v.extrasAt = now - 9 * 60000; // 실패(오프라인)해도 1분 동안은 다시 시도하지 않는다
  try {
    const srv = await app.cloud.server(); if (!srv) return;
    const safe = async (f) => { try { return { ok: true, rows: await f() }; } catch (e) { return { ok: false, missing: e.isApi && (e.code === 404 || ['42P01', 'PGRST205'].includes(e.sqlState)) }; } };
    const [n, l, r, rg, mk] = await Promise.all([safe(() => srv.api.fetchNotices(srv.token)), safe(() => srv.api.fetchLabs(srv.token)), safe(() => srv.api.fetchRecommends(srv.token)),
      safe(() => srv.api.fetchRanges(srv.token, 1)), safe(() => srv.api.fetchBowmakers(srv.token, 1))]);
    const prev = app.data.ui('extras', {}) || {};
    const ex = { notices: n.ok ? n.rows : prev.notices || [], labs: l.ok ? l.rows : l.missing ? [] : prev.labs || [], recs: r.ok ? r.rows : r.missing ? [] : prev.recs || [],
      ranges: rg.ok ? rg.rows.length > 0 : rg.missing ? false : !!prev.ranges, makers: mk.ok ? mk.rows.length > 0 : mk.missing ? false : !!prev.makers };
    v.extrasAt = Date.now();
    await app.data.setUi('extras', ex);
  } finally { v.extrasLoading = false; }
}
export function visibleNotices(app) {
  const ex = app.data.ui('extras', {}) || {}; const p = app.data.profile();
  return Notices.visible((ex.notices || []).map(parseNotice).filter(Boolean), app.todayKey, p.region, p.club);
}
function noticeIndex(app, n) {
  if (app.view.noticeIdx == null) { const t = (app.data.ui('noticeTurn', 0) || 0) + 1; app.view.noticeIdx = t; app.data.setUi('noticeTurn', t); }
  return n ? app.view.noticeIdx % n : 0;
}

export function render(app) {
  const set = cards(app); const p = app.data.profile();
  loadExtras(app);
  // 0.509·0.516: 날씨·당일습사 카드가 있으면 현재 위치(약 1km)로 날씨·근처 활터 확인(10분마다). 거부하면 회원정보 지역
  if ((set.has('wx') || set.has('today')) && app.cloud.signedIn && !app.cloud.state.restoring && Date.now() - (app.view.hereAt || 0) > 10 * 60000) {
    app.view.hereAt = Date.now(); app.here.check(app).then(() => { if (set.has('wx') || !visibleNotices(app).length) app.weather.load(p.region); });
  }
  if (set.has('wx') || !visibleNotices(app).length) app.weather.load(p.region);
  if (set.has('pyeonsa') && app.cloud.signedIn && !app.cloud.state.restoring) Pyeonsa.loadHome(app);     // 0.510 참가 중 / 참가 가능 편사(1분 간격)
  const ex = app.data.ui('extras', {}) || {};
  const body = h('div.stack',
    banner(app),
    set.has('wx') ? weatherCard(app) : null,
    set.has('today') ? todayCard(app) : null,
    set.has('club') && app.cloud.signedIn && ClubPresence.enabled(p) ? clubCard(app) : null,      // 0.517 오늘 우리 정
    set.has('month') ? monthCards(app) : null,
    set.has('pyeonsa') && app.cloud.signedIn ? Pyeonsa.homeCard(app) : null,      // 0.510: 편사하기 카드를 최근 습사 위로
    set.has('recent') ? recentCard(app) : null,
    set.has('rec') && linkCount(app, ex.recs) ? recCard(app, ex.recs) : null,
    set.has('lab') && linkCount(app, ex.labs) ? labCard(app, ex.labs) : null,
    // 0.509: 전국 활터·궁시장 카드를 가로로 나란히(하나만 켜져 있으면 전체 폭)
    (set.has('range') && ex.ranges) || (set.has('maker') && ex.makers) ? h('div.card-pair',
      set.has('range') && ex.ranges ? card('전국 활터 정보', 'club', sub('전국 활터 보기 ›'), { onclick: () => app.go({ t: 'ranges' }) }) : null,
      set.has('maker') && ex.makers ? card('궁시장 정보', 'maker', sub('궁시장 보기 ›'), { onclick: () => app.go({ t: 'makers' }) }) : null) : null,
    copyright());
  return [pageHeader(app, '국궁습사기록(살.자리)', 'home'), pullable(app, body)];
}

/** 맨 위에서 아래로 당기면 새로고침. */
export function pullable(app, body, onPull = () => app.pullRefresh()) {
  const wrap = h('div.pull', h('div', { class: 'pull-ind' + (app.refreshing ? ' on' : ''), text: app.refreshing ? '새로고침 중…' : '' }), body);
  let sy = null, dy = 0;
  wrap.addEventListener('touchstart', (e) => { sy = window.scrollY <= 0 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  wrap.addEventListener('touchmove', (e) => { if (sy == null) return; dy = e.touches[0].clientY - sy; const ind = wrap.firstChild; if (dy > 10) { ind.classList.add('on'); ind.textContent = dy > 80 ? '놓으면 새로고침' : '당겨서 새로고침'; } }, { passive: true });
  wrap.addEventListener('touchend', () => { if (sy != null && dy > 80) onPull(); else if (!app.refreshing) { const ind = wrap.firstChild; ind.classList.remove('on'); ind.textContent = ''; } sy = null; }, { passive: true });
  return wrap;
}

/** 맨 위 카드: 공지가 있으면 공지(앱 NoticeCard), 없으면 오늘의 한자성어(앱 PoemCard). */
function banner(app) {
  const list = visibleNotices(app);
  if (!list.length) {
    const d = parseDay(app.todayKey); const w = app.weather.current(app.data.profile().region);
    const sky = w ? wmoKind(w.info.code) : null;
    const base = Poems.forDay(d, sky); const p = app.view.poem && app.view.poemDay === app.todayKey ? app.view.poem : base;
    const label = Poems.seasonLabel(d.getMonth() + 1) + (w ? ' ' + WeatherFormat.condition(w.info.code) : '');
    const sc = sceneOf(p); const dark = sc === 'MOON'; const ink = dark ? '#F2EBD0' : '#3B2F14';
    const [c0, c1] = POEM_SKY[sc];
    return h('section', { class: 'poem-card tap' + (dark ? ' dark' : ''), style: { background: `linear-gradient(180deg, ${c0}, ${c1})` },
      onclick: () => { app.view.poem = Poems.cycle(p); app.view.poemDay = app.todayKey; app.render(); } },
      poemScene(sc),
      h('div.poem-in',
        h('div.row', h('div', { class: 'tbox poem-t' }, h('span.tbox-ic', icon('poem', 16, dark ? '#fff' : '#1F5A3A')), h('span.tbox-t', { text: '오늘의 한자성어' })), h('span.poem-season', { text: '  ' + label })),
        h('div.poem-hanja', { text: p.hanja, style: { color: ink } }), h('div.poem-mean', { text: `${p.hangul} — ${p.meaning}` })));
  }
  const i = noticeIndex(app, list.length); const n = list[i];
  const { grad, bg } = NoticeBg.resolve(n.bgStyle, n.id, parseDay(app.todayKey));
  const scope = Notices.scopeLabel(n);
  const hasImg = !!n.bannerUrl; const hasDetail = !!Notices.detail(n).trim();
  const sum = n.summary.trim() ? n.summary : n.endsOn ? `게시기간 ~ ${n.endsOn}` : '';
  const go = (k) => { app.view.noticeIdx = k; app.render(); };
  const el = h('section', { class: `notice-card ${hasImg ? 'img' : 'g' + grad}` + (hasDetail ? ' tap' : ''), onclick: hasDetail ? () => app.go({ t: 'notice', id: n.id }) : null },
    hasImg ? h('img', { class: 'notice-img ' + n.bannerFit, src: n.bannerUrl, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy', decoding: 'async', style: { opacity: String(n.bannerOpacity) } }) : noticeDecor(bg.key),
    h('div.notice-in',
      h('div.notice-top', h('div.notice-title', { text: n.title }), scope ? h('span.notice-scope', { text: scope }) : null),
      sum ? h('div.notice-sum', { text: sum }) : null,
      hasDetail || list.length > 1 ? h('div.notice-foot', h('span.grow', { text: hasDetail ? '눌러서 자세히 ›' : '' }),
        list.length > 1 ? h('span.ndots', list.map((_, k) => h('button', { type: 'button', class: k === i ? 'on' : '', 'aria-label': `공지 ${k + 1}`, onclick: (e) => { e.stopPropagation(); go(k); } }))) : null) : null));
  if (list.length > 1) onSwipe(el, (dx) => go((app.view.noticeIdx + (dx < 0 ? 1 : list.length - 1)) % list.length));
  return el;
}

/** 현재 날씨 카드(앱 WeatherCard): 날씨별 그라데이션 + 흰 글자. 누르면 구글 날씨 검색. */
function weatherCard(app) {
  const p = app.data.profile(); const r = resolveRegion(p.region); const w = app.weather.current(p.region);
  const here = app.weather.isHere();
  // 0.516: 현재 위치 날씨면 지역 이름 없이 "현재 날씨"(대략적 위치라 동 이름이 틀릴 수 있어서), 아니면 회원정보 지역
  const title = here ? '현재 날씨' : (p.region.trim() || r.label);
  const googl = () => openUrl(app, 'https://www.google.com/search?q=' + encodeURIComponent((!here && p.region ? p.region + ' ' : '') + '날씨'));
  const age = w ? Date.now() - w.at : 0;
  const status = w ? (age < 30 * 60000 ? `${weatherAge(age)} 갱신` : `새 정보를 받지 못해 ${weatherAge(age)} 값을 표시합니다`)
    : app.weather.loading ? '날씨를 불러오는 중…' : '날씨를 가져올 수 없습니다(인터넷 연결 확인)';
  const kind = w ? wmoKind(w.info.code) : 'NONE';
  // 0.509: 높이 축소 — 제목과 날씨(아이콘·기온)를 한 줄에
  const head = w ? h('div.wx-head', pathIcon(WX_ICONS[cardIconName(w.info.code, w.info.windMs)] || WX_ICONS['흐림'], 28, '#fff', 1.8), h('span', { text: `${Math.round(w.info.tempC)}°C · ${WeatherFormat.condition(w.info.code)}` }))
    : h('div.wx-none', { text: app.weather.loading ? '확인 중…' : '정보 없음' });
  const detail = w ? h('div.wx-detail', { text: `${WeatherFormat.windDir(w.info.windDeg)} ${w.info.windMs.toFixed(1)}m/s` + (w.hum != null ? ` · 습도 ${w.hum}%` : '') }) : h('div.wx-detail', { text: r.label });
  const denied = app.here.state === 'denied' ? h('div.wx-denied', { text: '위치 권한이 없어 회원정보 지역을 표시합니다 · 브라우저 설정에서 이 사이트의 위치를 허용하면 현재 위치 날씨를 보여 줍니다' }) : null;
  return h('section', { class: 'wx-card tap wx-' + kind.toLowerCase(), onclick: googl },
    h('div.wx-top', h('div', { class: 'tbox dark' }, h('span.tbox-ic', icon('wx', 16, '#fff')), h('span.tbox-t', { text: title })), head),
    detail, h('div.wx-status', { text: status + ' · 눌러서 구글 날씨 ›' }), denied);
}

function todayCard(app) {
  const f = app.figures(app.todayKey);
  return card('당일습사', 'today', f && f.shots > 0 ? [statLine(f), sub('눌러서 이어서 입력 ›')] : [h('div', { class: 'empty-big', text: '기록 없음' }), sub('눌러서 기록 시작 ›')], { onclick: () => app.goTab('today'), action: app.cloud.signedIn ? hereChip(app) : null });     // 0.509 오른쪽 위 = 현재 활터
}
function monthCards(app) {
  const t = app.todayKey; const m = periodFigures(app.days(), t.substring(0, 7)); const y = periodFigures(app.days(), t.substring(0, 4));
  const openDiary = (year) => { app.view.diary = { ...(app.view.diary || {}), year: Number(t.substring(0, 4)), month: Number(t.substring(5, 7)), yearMode: year }; app.goTab('diary'); };
  const mc = card('당월 습사', 'month', m.shots === 0 ? sub('기록 없음') : h('div.row.month',
    h('div', h('div', { class: 'big blue', text: `평 ${fmtAvg(m.average)}중` }), sub(`${Number(t.substring(5, 7))}월 · ${m.days}일`)),
    h('div.right', h('div', { text: `${m.rounds}순 · ${m.shots}시 중 ${m.hits}중` }), h('div.red.bold', m.mongi > 0 ? seal(11) : null, ' ' + SummaryFormat.mongiText(m.mongi, m.maxConsecutiveMongi)),
      m.stoppedRounds > 0 ? h('div', { class: 'amber small', text: `중단 ${m.stoppedRounds}순` }) : null)), { onclick: () => openDiary(false) });
  const cell = (v, l, c) => h('div.ycell', h('div', { class: 'yv ' + c, text: v }), h('div.yl', { text: l }));
  const yc = card('올해 습사', 'mg', y.shots === 0 ? sub('기록 없음') : [h('div.ygrid', cell(fmtAvg(y.average), '평(중)', 'blue'), cell(`${y.mongi}회`, '몰기', 'red'), cell(String(y.rounds), '습사량(순)', ''), cell(String(y.shots), '습사량(시)', '')),
    y.stoppedRounds > 0 ? h('div', { class: 'amber small', text: `중단 ${y.stoppedRounds}순` }) : null], { onclick: () => openDiary(true), trailing: y.shots > 0 ? `${y.days}일` : null });
  return [mc, yc];
}
/** 0.517 오늘 우리 정: 같은 소속정에서 공유를 켠 사우의 오늘 습사중·순·중(0.518 등정 없음). 2분마다(홈을 그릴 때) 다시 받는다. */
export async function loadClubToday(app, force = false) {
  const v = app.view; if (v.clubTodayLoading || (!force && v.clubTodayAt && Date.now() - v.clubTodayAt < 2 * 60000)) return;
  v.clubTodayLoading = true; v.clubTodayAt = Date.now();
  try { const r = await app.presence.list(); if (r) v.clubToday = r; } finally { v.clubTodayLoading = false; app.render(); }
}
function clubCard(app) {
  loadClubToday(app);
  const v = app.view; const list = v.clubToday;
  const open = () => app.go({ t: 'clubToday' });
  if (!list) return card('오늘 우리 정', 'club', sub(v.clubTodayLoading ? '불러오는 중…' : '사우 현황을 불러오지 못했습니다. 당겨서 새로고침하세요.'), { trailing: app.data.profile().club, onclick: open });
  const n = ClubPresence.shootingNow(list, Date.now()).length;     // 0.518: 홈에는 습사중 인원 수만, 누르면 목록 화면
  return card('오늘 우리 정', 'club', [h('div.club-count', h('b.grow', { text: '지금 습사중' }), h('span', { class: n > 0 ? 'club-n on' : 'club-n', text: `${n}명` })),
    sub('누르면 습사중인 사우를 봅니다', 'small')], { trailing: app.data.profile().club, onclick: open });
}
function recentCard(app) {
  const list = app.days().filter((f) => f.date !== app.todayKey && f.date < app.todayKey && f.shots > 0).slice(0, 5);
  return card('최근 습사', 'recent', list.length ? list.map((f) => h('button', { type: 'button', class: 'recent-row', onclick: () => app.go({ t: 'record', date: f.date }) },
    h('b', { text: TodayFormat.mdWithDow(f.date) }), h('span.grow'), h('b', { text: `${f.rounds}순 ${f.hits}중` }), h('span.sub', { text: `  (평 ${fmtAvg(f.average)}중)` }))) : sub('지난 습사 기록이 없습니다.'));
}
function linkRows(app, rows) {
  const p = app.data.profile();
  return LinkScope.forMember(rows.map(parseLab).filter(Boolean), p.region, p.club).map((l) => h('button', { type: 'button', class: 'link-row', onclick: () => (l.featureKey ? app.openFeature(l.featureKey) : openUrl(app, l.url)) },
    icon(l.featureKey ? 'lab' : 'link', 18, '#1F5A3A'), h('div.grow', h('div.bold', { text: l.title }), l.description ? sub(l.description, 'small') : null, l.adminOnly ? h('div.sub.small.red', { text: '관리자만' }) : null), h('span.sub', { text: '›' })));
}
/** 0.516: 이 회원 범위에 맞는 링크 수(0이면 카드 숨김). */
function linkCount(app, rows) { const p = app.data.profile(); return LinkScope.forMember((rows || []).map(parseLab).filter(Boolean), p.region, p.club).length; }
function recCard(app, rows) { return card('추천 채널·웹페이지', 'play', h('div.hscroll', linkRows(app, rows))); }
function labCard(app, rows) { return card('실험실', 'lab', [sub('개발 중인 기능을 먼저 써 볼 수 있습니다.', 'small'), ...linkRows(app, rows)]); }

export function addCardModal(app) {
  const set = cards(app);
  return modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '카드 추가' }), sub('홈에 보일 카드를 고르세요.'),
    h('div.check-list', HOME_CARDS.map(([k, l]) => h('label.check', h('input', { type: 'checkbox', checked: set.has(k), onchange: (e) => { const n = cards(app); if (e.target.checked) n.add(k); else n.delete(k); setCards(app, n); } }), h('span', { text: l })))),
    h('div.m-actions', btn('닫기', () => app.closeModal())));
}
