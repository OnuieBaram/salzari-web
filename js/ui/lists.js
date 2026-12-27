// 공지 상세·전국 활터 정보·궁시장 정보·피드백 화면. 서버 글자는 모두 textContent로만 넣는다(innerHTML 없음).
import { h, icon } from '../dom.js';
import { btn, sub, card, pageHeader, seg, pickBox, field, label, copyright, modalFrame } from './parts.js';
import { cpTake, cpLen, pad2 } from '../util.js';
import { parseNotice, Notices, parseRange, parseBowmaker, orderRegions, ClubInfoRules, ListRequestRules, RequestErrors, FB_CATS, FB_STATUS, UrlRules, ClubPresence, Titles } from '../domain.js';
import { visibleNotices, openUrl, pullable, loadClubToday } from './home.js';
import { APP_VERSION } from '../version.js';

// ---------------- 공지 ----------------
/** 안전한 마크다운 부분집합: #~### 제목, -/* 목록, **굵게**, [글](http(s)://주소). 나머지는 글자 그대로. */
function safeUrl(raw) {
  const u = String(raw).trim();
  if (u.length > 500 || /[\s\u0000-\u001f]/.test(u)) return null;
  const l = u.toLowerCase(); const rest = l.startsWith('https://') ? u.substring(8) : l.startsWith('http://') ? u.substring(7) : null;
  if (!rest || /^[/?#]/.test(rest)) return null;
  return UrlRules.isSafeHttp(u) ? u : null;
}
function boldSpans(t) {
  const out = []; const re = /\*\*(.+?)\*\*/g; let pos = 0, m;
  while ((m = re.exec(t))) { if (m.index > pos) out.push(document.createTextNode(t.substring(pos, m.index))); out.push(h('b', { text: m[1] })); pos = m.index + m[0].length; }
  if (pos < t.length) out.push(document.createTextNode(t.substring(pos)));
  return out;
}
function inline(app, text) {
  const out = []; const re = /\[([^\]]+)\]\(([^)\s]+)\)/g; let pos = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > pos) out.push(...boldSpans(text.substring(pos, m.index)));
    const url = safeUrl(m[2]);
    out.push(url ? h('a', { href: url, rel: 'noopener noreferrer nofollow', target: '_blank', text: m[1], onclick: (e) => { e.preventDefault(); openUrl(app, url); } }) : document.createTextNode(m[1]));
    pos = m.index + m[0].length;
  }
  if (pos < text.length) out.push(...boldSpans(text.substring(pos)));
  return out;
}
function markdown(app, src, isMd) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  if (!isMd) return h('div.md', lines.filter((l) => l.trim()).map((l) => h('p', { text: l })));
  const out = []; let ul = null;
  for (const line of lines) {
    const b = /^\s*[-*] (.*)$/.exec(line);
    if (b) { if (!ul) { ul = h('ul'); out.push(ul); } ul.appendChild(h('li', inline(app, b[1]))); continue; }
    ul = null;
    const hd = /^(#{1,3}) (.*)$/.exec(line);
    if (hd) { out.push(h('h' + (hd[1].length + 2), inline(app, hd[2]))); continue; }
    if (line.trim()) out.push(h('p', inline(app, line)));
  }
  return h('div.md', out);
}
const catTag = (c, ended) => h('span', { class: 'ncat' + (ended ? ' ended' : ' c-' + Notices.CATEGORIES.indexOf(c)), text: c });
function allNotices(app) {
  const ex = app.data.ui('extras', {}) || {}; const v = app.view.noticeArc || {};
  return (v.rows || []).concat(ex.notices || []).map(parseNotice).filter(Boolean);
}
/** 0.510: 지난 공지까지 받는다(공지·공지 목록 화면에 들어올 때). */
async function loadNoticeArchive(app) {
  const v = (app.view.noticeArc ||= { rows: null, loading: false, failed: false, cat: null, q: '' }); if (v.loading) return;
  v.loading = true;
  try { const s = await app.cloud.server(); if (!s) throw new Error('offline'); v.rows = await s.api.fetchNoticeArchive(s.token); v.failed = false; }
  catch (e) { v.failed = true; } finally { v.loading = false; app.render(); }
}
export function notice(app) {
  if (!app.view.noticeArc) loadNoticeArchive(app);
  const n = allNotices(app).find((x) => x.id === app.dest.id) || visibleNotices(app)[0] || null; const ended = n && Notices.isEnded(n, app.todayKey);
  const body = n ? [h('div.row.gap', catTag(n.category, ended), ended ? h('span', { class: 'ended-t', text: '게시 종료' }) : null),
    h('div', { class: 'notice-h' + (ended ? ' ended' : ''), text: n.title }), sub(`${Notices.scopeLabel(n) || '전체'} 공지 · 게시 ${n.startsOn} ~ ${n.endsOn || '종료일 없음'}`, 'small'), markdown(app, Notices.detail(n), !!n.bodyMd.trim())]
    : sub('표시할 공지가 없습니다.');
  return [pageHeader(app, '공지사항', 'notice', { back: true }), h('div.stack', h('div.row.end', btn('☰ 공지 목록', () => app.go({ t: 'noticeList', id: n?.id ?? null }), { small: true, outlined: true })), card(null, null, body), copyright())];
}
/** 0.510 공지 목록 페이지: 분류·검색, 게시 중 먼저·등록 역순, 종료는 회색. 누르면 그 공지(뒤로가기는 목록). */
export function noticeList(app) {
  if (!app.view.noticeArc) loadNoticeArchive(app);
  const v = app.view.noticeArc || { cat: null, q: '' }; const p = app.data.profile();
  const list = Notices.archive(allNotices(app), app.todayKey, p.region, p.club, v.cat, v.q);
  const cats = [null, ...Notices.CATEGORIES];
  const rows = list.map((n) => { const ended = Notices.isEnded(n, app.todayKey);
    return h('button', { type: 'button', class: 'nrow' + (n.id === app.dest.id ? ' sel' : ''), onclick: () => app.go({ t: 'notice', id: n.id }) }, catTag(n.category, ended),
      h('div.grow', h('div', { class: 'nrow-t' + (ended ? ' ended' : ''), text: n.title }), h('div', { class: 'nrow-d' + (ended ? ' ended' : ''), text: `${n.startsOn} ~ ${n.endsOn || '종료일 없음'}` + (ended ? ' · 종료' : '') }))); });
  const empty = v.loading && !list.length ? sub('불러오는 중…') : !list.length ? sub(v.q.trim() || v.cat ? '조건에 맞는 공지가 없습니다.' : '공지가 없습니다.') : null;
  const body = [seg(cats.map((c) => c || '전체'), Math.max(0, cats.indexOf(v.cat)), (i) => { v.cat = cats[i]; app.render(); }),
    field(v.q, (x) => { v.q = cpTake(x, 40); app.render(); }, { placeholder: '제목·내용 검색', type: 'search', onenter: () => document.activeElement?.blur() }),
    empty, v.failed ? h('div', { class: 'warn', text: '지난 공지를 불러오지 못했습니다. 게시 중인 공지만 보입니다.' }) : null, ...rows];
  return [pageHeader(app, '공지 목록', 'notice', { back: true }), h('div.stack', card('공지 목록', 'notice', body, { trailing: `${list.length}건` }), copyright())];
}

// ---------------- 활터·궁시장 공통 ----------------
const ALL_REGION = '전체 지역', ALL_KIND = '전체', BOW_KINDS = ['각궁', '개량궁', '죽시', '개량시'];
const regionFilter = (all) => [ALL_REGION].concat(orderRegions(Array.from(new Set(all.map((x) => x.region)))));
const has = (q, ...f) => !q || f.some((x) => String(x || '').toLowerCase().includes(q));
function sorted(list, nameKey) {
  const order = orderRegions(Array.from(new Set(list.map((x) => x.region))));
  return list.slice().sort((a, b) => order.indexOf(a.region) - order.indexOf(b.region) || (nameKey(a) < nameKey(b) ? -1 : nameKey(a) > nameKey(b) ? 1 : 0));
}
/** 0.510 화면 캐시: 지난번 받은 목록을 먼저 그리고 새로 받는다(기기 저장소, 로그아웃·탈회 때 함께 지워짐). */
function lst(app, key) {
  if (!app.view[key]) {
    const c = app.data.ui('lc:' + key, null); const items = Array.isArray(c) ? c : null;
    app.view[key] = { items, state: items ? 'ready' : null, error: null, region: ALL_REGION, query: '', kind: ALL_KIND, loading: false, cached: !!items };
  }
  return app.view[key];
}
async function loadList(app, key, fetch, parse) {
  const v = lst(app, key); if (v.loading) return; v.loading = true; app.render();
  try {
    const srv = await app.cloud.server();
    if (!srv) { v.state = 'failed'; v.error = RequestErrors.OFFLINE; return; }
    const rows = await fetch(srv); v.items = rows.map((o, i) => parse(o, -(i + 1))).filter((x) => x && x.status !== 'hidden'); v.state = 'ready'; v.cached = false;
    app.data.setUi('lc:' + key, v.items);
  } catch (e) { v.state = RequestErrors.isMissingTable(e) ? 'unavailable' : 'failed'; v.error = '목록을 불러오지 못했습니다'; }
  finally { v.loading = false; app.render(); }
}
function stateText(v, shown, empty) {
  if (v.state == null || (v.loading && !v.items)) return sub('불러오는 중…');
  if (v.state === 'unavailable') return sub(RequestErrors.PREPARING);
  if (v.state === 'failed' && !v.items) return h('div', { class: 'err', text: v.error });
  if (!(v.items || []).length) return sub(empty);
  if (!shown) return sub('검색 결과가 없습니다.');
  return null;
}
function dial(num) { return ClubInfoRules.dial(num); }
function iconLink(href, ic, aria) { return h('a', { class: 'icon-btn', href, 'aria-label': aria }, icon(ic, 20, '#2C5A3F')); }
function iconBtn(ic, aria, onclick) { return h('button', { type: 'button', class: 'icon-btn', 'aria-label': aria, onclick: (e) => { e.stopPropagation(); onclick(); } }, icon(ic, 20, '#2C5A3F')); }
function personPhone(person, phone) {
  if (!person && !phone) return null;
  return h('div.pp', person ? [icon('me', 14, '#6B7780', 1.7), h('span', { text: ' ' + person })] : null, phone ? [icon('phone', 14, '#6B7780', 1.7), h('span', { text: ' ' + phone })] : null);
}
function shell(app, key, title, ic, hint, all, foot, filters, buildRows, onRefresh) {
  const v = lst(app, key);
  // 검색어 입력 중에는 전체 다시 그리기를 하지 않고(한글 조합이 끊기지 않게) 결과 줄만 바꾼다
  const box = h('div.rows-box', buildRows());
  const head = h('div.row.gap', pickBox(app, v.region === ALL_REGION ? '전체' : v.region, regionFilter(all), (t) => { v.region = t; app.render(); }, { compact: true, title: '지역', cols: 4, selected: v.region, class: 'region' }),
    field(v.query, (x) => { v.query = cpTake(x, 40); box.replaceChildren(buildRows()); }, { placeholder: hint, type: 'search', class: 'grow' }));
  return [pageHeader(app, title, ic, { back: true }), pullable(app, h('div.stack', card(null, null, [head, filters, box, sub(foot, 'small')]), copyright()), onRefresh)];
}
function detailModal(app, ic, title, editLabel, onEdit, rows) {
  app.openModal({ kind: 'detail', render: () => modalFrame(app, () => app.closeModal(),
    h('div.row.gap', icon(ic, 22, '#2C5A3F'), h('div', { class: 'm-title grow', text: title }), h('button', { type: 'button', class: 'mini', onclick: onEdit, text: '✎ ' + editLabel })),
    h('div.detail-list', rows.map(([l, val, act]) => h('div.d-row', h('span.d-l', { text: l }), h('span', { class: 'd-v' + (val ? '' : ' empty'), text: val || '등록된 정보가 없습니다' }),
      val && act === 'PHONE' && dial(val) ? iconLink(dial(val), 'phone', `${l} 전화 걸기`) : null,
      val && act === 'COPY' ? iconBtn('link', `${l} 복사`, () => navigator.clipboard?.writeText(val).then(() => app.toast('주소를 복사했습니다'), () => app.toast('복사하지 못했습니다'))) : null))),
    btn('닫기', () => app.closeModal(), { full: true })) });
}
function reqModal(app, title, intro, fields, onSend) {
  const f = Object.fromEntries(fields.map((x) => [x.k, x.v]));
  app.openModal({ kind: 'req', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: title }), sub(intro, 'small'),
    fields.map((x) => [label(x.l), field(f[x.k], (t) => { f[x.k] = cpTake(t, x.max); }, { type: x.tel ? 'tel' : 'text', inputmode: x.tel ? 'tel' : null, placeholder: x.ph || '' })]),
    h('div.m-actions', btn('취소', () => app.closeModal(), { outlined: true }), btn('요청 보내기', () => onSend(f)))) });
}
async function sendReq(app, call, okMsg) {
  const srv = await app.cloud.server(); if (!srv) { app.toast(RequestErrors.OFFLINE); return; }
  try { await call(srv); } catch (e) { app.toast(RequestErrors.message(e)); return; }
  app.closeModal(); app.toast(okMsg);
}

// ---------------- 전국 활터 정보 ----------------
const rangeMainPhone = (r) => (r.phone ? r.phone : r.mobile ? r.mobile : null);
export function ranges(app) {
  const v = lst(app, 'ranges'); const load = (force) => loadList(app, 'ranges', (s) => s.api.fetchRanges(s.token), parseRange);
  if (v.dest !== app.dest) { v.dest = app.dest; if ((v.state !== 'ready' || v.cached) && !v.loading) load(); } // 화면에 들어올 때마다(아직 못 받았으면) 다시 시도
  const all = v.items || [];
  const build = () => { const q = v.query.trim().toLowerCase();
  const shown = sorted(all.filter((r) => (v.region === ALL_REGION || r.region === v.region) && has(q, r.name, r.address, r.owner, r.region, r.assocName)), (r) => r.name);
  return h('div.list', shown.map((r) => {
    const main = rangeMainPhone(r); const kaa = r.kaaMember == null ? null : r.kaaMember ? '협회' : '미소속';
    return h('div', { class: 'l-row', role: 'button', tabindex: 0, onclick: () => rangeDetail(app, r) },
      h('div.grow', h('div.row.gap', h('span.chip', { text: r.region }), h('b.l-name', { text: r.name }), kaa ? h('span', { class: 'chip ' + (r.kaaMember ? 'green' : ''), text: kaa }) : null), personPhone(r.owner, main)),
      main && dial(main) ? iconLink(dial(main), 'phone', `${r.name} 전화 걸기`) : null, iconBtn('help', `${r.name} 상세 보기`, () => rangeDetail(app, r)));
  }), stateText(v, shown.length, '등록된 활터가 없습니다')); };
  return shell(app, 'ranges', '전국 활터 정보', 'club', '활터 이름·주소·사두 검색', all, '정보가 다르면 상세 보기에서 수정 요청(연필 아이콘)으로 알려 주세요.', null, build, () => load(true));
}
/**
 * 0.518 지금 습사중인 사우 목록(같은 소속정·공유 켠 회원). 전국 활터 정보·궁시장 정보와 같은 틀:
 * 머리글 · 당겨서 새로고침 · 카드 안 [검색] · 한 줄 행(이름·호칭 … 오늘 n순 m중) · 아래 안내 글.
 */
export function clubToday(app) {
  loadClubToday(app);
  const v = app.view; const st = (v.clubPage ||= { query: '' });
  if (st.dest !== app.dest) { st.dest = app.dest; st.query = ''; }
  const build = () => {
    const list = v.clubToday;
    if (!list) return sub(v.clubTodayLoading ? '불러오는 중…' : '사우 현황을 불러오지 못했습니다. 당겨서 새로고침하세요.');
    const all = ClubPresence.shootingNow(list, Date.now()); const q = st.query.replace(/\s/g, '').toLowerCase();
    const shown = q ? all.filter((m) => Titles.honorific(m.name, m.title).replace(/\s/g, '').toLowerCase().includes(q)) : all;
    return h('div.list', shown.map((m) => h('div', { class: 'l-row mate' }, h('b.l-name.grow.ell', { text: Titles.honorific(m.name, m.title) + (m.isMe ? ' (나)' : '') }),
      h('span.mate-score', { text: ClubPresence.todayScore(m) }))),
      !all.length ? sub('지금 습사중인 사우가 없습니다') : !shown.length ? sub('검색 결과가 없습니다.') : null);
  };
  const box = h('div.rows-box', build());
  const head = h('div.row.gap', field(st.query, (x) => { st.query = cpTake(x, 40); box.replaceChildren(build()); }, { placeholder: '사우 이름 검색', type: 'search', class: 'grow' }));
  const foot = `${app.data.profile().club || '우리 정'}에서 공유를 켠 사우만 보입니다. 시를 입력하면 습사중이 되고, 다음 시가 한동안 없거나 워치에서 습사종료하거나 활터에서 떠나면 빠집니다.`;
  return [pageHeader(app, '지금 습사중', 'club', { back: true }), pullable(app, h('div.stack', card(null, null, [head, box, sub(foot, 'small')]), copyright()), () => loadClubToday(app, true))];
}
function rangeDetail(app, r) {
  const kaa = ClubInfoRules.kaaText(r.kaaMember, r.assocName);
  const rows = [['지역', r.region], ['사두', r.owner], kaa ? ['협회', kaa] : null, r.kaaMember != null ? ['휴대폰', r.mobile, 'PHONE'] : null, [r.kaaMember != null ? '유선' : '연락처', r.phone, 'PHONE'], ['주소', r.address, 'COPY']].filter(Boolean);
  detailModal(app, 'club', r.name, '수정 요청', () => rangeReq(app, r), rows);
}
function rangeReq(app, r) {
  const two = r.kaaMember != null;
  const fields = [{ k: 'name', l: '이름', v: r.name, max: 40 }, { k: 'address', l: '주소', v: r.address, max: 150 }, { k: 'owner', l: '사두', v: r.owner, max: 20 }]
    .concat(two ? [{ k: 'mobile', l: '휴대폰', v: r.mobile, max: 30, tel: true }, { k: 'phone', l: '유선', v: r.phone, max: 30, tel: true }] : [{ k: 'phone', l: '연락처', v: r.phone, max: 30, tel: true }])
    .concat([{ k: 'memo', l: '메모(선택)', v: '', max: 300, ph: '예: 연락처가 바뀌었습니다' }]);
  reqModal(app, '활터 정보 수정 요청', `${r.name} · 바꿔야 할 항목을 고쳐서 보내 주세요. 관리자가 확인한 뒤 반영됩니다.`, fields, (f) => {
    const p = ListRequestRules.prepareRange(r, f.name, f.address, f.owner, two ? f.mobile : r.mobile, f.phone, f.memo);
    if (p.err) { app.toast(p.err); return; }
    sendReq(app, (s) => s.api.insertClubInfoRequest(s.token, r.region, r.name, p.fields, p.message), RequestErrors.SENT_RANGE);
  });
}

// ---------------- 궁시장 정보 ----------------
export function makers(app) {
  const v = lst(app, 'makers'); const load = () => loadList(app, 'makers', (s) => s.api.fetchBowmakers(s.token), parseBowmaker);
  if (v.dest !== app.dest) { v.dest = app.dest; if ((v.state !== 'ready' || v.cached) && !v.loading) load(); } // 화면에 들어올 때마다(아직 못 받았으면) 다시 시도
  const all = v.items || [];
  const kindIdx = (m) => { const i = BOW_KINDS.indexOf(m.kind); return i < 0 ? 9 : i; };
  const filters = seg([ALL_KIND, ...BOW_KINDS], [ALL_KIND, ...BOW_KINDS].indexOf(v.kind), (i) => { v.kind = [ALL_KIND, ...BOW_KINDS][i]; app.render(); }, 'small');
  const build = () => { const q = v.query.trim().toLowerCase();
  const shown = sorted(all.filter((m) => (v.region === ALL_REGION || m.region === v.region) && (v.kind === ALL_KIND || m.kind === v.kind) && has(q, m.name, m.address, m.items, m.region, m.owner, m.kind)), (m) => m.name + '\u0000' + kindIdx(m));
  return h('div.list', shown.map((m) => h('div', { class: 'l-row', role: 'button', tabindex: 0, onclick: () => makerDetail(app, m) },
    h('div.grow', h('div.row.gap', h('span.chip', { text: m.region }), h('b.l-name.one', { text: m.name }), m.kind ? h('span.chip.green', { text: m.kind }) : null), personPhone(m.owner, m.phone)),
    m.phone && dial(m.phone) ? iconLink(dial(m.phone), 'phone', `${m.name} 전화 걸기`) : null, iconBtn('help', `${m.name} 상세 보기`, () => makerDetail(app, m)))), stateText(v, shown.length, '등록된 궁시장이 없습니다')); };
  return shell(app, 'makers', '궁시장 정보', 'maker', '업체명·이름·주소 검색', all, '정보가 다르면 상세 보기에서 변경 요청(연필 아이콘)으로 알려 주세요.', filters, build, load);
}
function makerDetail(app, m) {
  const cert = m.certified == null ? null : m.certified ? '공인' : '미공인';
  const rows = [m.kind ? ['종류', m.kind] : null, ['지역', m.region], ['이름', m.owner], cert ? ['공인', cert] : null, ['취급', m.items], ['연락처', m.phone, 'PHONE'], ['주소', m.address, 'COPY']].filter(Boolean);
  detailModal(app, 'maker', m.name, '변경 요청', () => makerReq(app, m), rows);
}
function makerReq(app, m) {
  const fields = [{ k: 'name', l: '업체명', v: m.name, max: 40 }].concat(m.certified != null ? [{ k: 'owner', l: '이름', v: m.owner, max: 20 }] : [])
    .concat([{ k: 'address', l: '주소', v: m.address, max: 100 }, { k: 'phone', l: '연락처', v: m.phone, max: 30, tel: true }, { k: 'items', l: '취급', v: m.items, max: 200 }, { k: 'memo', l: '메모(선택)', v: '', max: 300, ph: '예: 주소가 바뀌었습니다' }]);
  reqModal(app, '궁시장 정보 변경 요청', `${m.kind ? `${m.name} · ${m.kind}` : m.name} · 바꿔야 할 항목을 고쳐서 보내 주세요. 궁시종류·공인여부는 관리자가 관리합니다.`, fields, (f) => {
    const p = ListRequestRules.prepareMaker(m, f.name, f.owner ?? m.owner, f.address, f.phone, f.items, f.memo);
    if (p.err) { app.toast(p.err); return; }
    sendReq(app, (s) => s.api.insertBowmakerRequest(s.token, m.id, p.fields, p.message), RequestErrors.SENT_MAKER);
  });
}

// ---------------- 피드백 ----------------
const FB_MAX = 1000;
const kst = (ms) => { const d = new Date(ms + 9 * 3600000); return `${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())}`; };
function deviceInfo() {
  const ua = navigator.userAgent; const ios = /iPhone|iPad|iPod/.exec(ua); const v = /OS (\d+)[_.](\d+)/.exec(ua);
  const os = ios ? `iOS ${v ? v[1] + '.' + v[2] : ''}`.trim() : /Android ([\d.]+)/.exec(ua)?.[0] || (navigator.platform || '웹');
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone ? ' · 홈 화면 앱' : '';
  return `${os} · ${ios ? ios[0] : '브라우저'}${standalone}`;
}
export function feedback(app) {
  const v = (app.view.fb ||= { cat: null, text: '', attach: true, sending: false, open: null, loaded: false });
  if (!v.loaded) { v.loaded = true; app.cloud.refreshFeedback().then(() => app.render()); }
  const count = cpLen(v.text.trim());
  const counter = h('span.counter', { text: `${count}/${FB_MAX}자` });
  const sendBtn = btn(v.sending ? '보내는 중…' : '보내기', async () => {
    if (v.sending) return;
    v.sending = true; app.render(true);
    const r = await app.cloud.submitFeedback(v.cat, v.text, v.attach ? APP_VERSION : '', v.attach ? deviceInfo() : '');
    v.sending = false;
    if (r.err) app.toast(r.err); else { v.text = ''; v.cat = null; app.toast('피드백이 접수되었습니다'); }
    app.render(true);
  }, { full: true });
  sendBtn.disabled = v.sending || count === 0; // 입력하면 켜지므로 핸들러는 항상 달아 둔다
  const form = card('관리자에게 보내기', 'send', [
    label('분류'), pickBox(app, v.cat || '분류를 선택하세요', FB_CATS, (t) => { v.cat = t; app.render(); }, { title: '분류', cols: 2, selected: v.cat }),
    label('내용'), field(v.text, (t, el) => { const c = cpTake(t, FB_MAX); if (c !== t) el.value = c; v.text = c; counter.textContent = `${cpLen(c.trim())}/${FB_MAX}자`; sendBtn.disabled = v.sending || !c.trim(); }, { multiline: true, rows: 5, placeholder: '오류 상황, 제안, 문의 내용을 적어 주세요' }),
    h('div.row.between', sub('이메일·이름 등 개인정보는 적지 마세요(로그인 계정으로 자동 연결됩니다)', 'small grow'), counter),
    h('label.check', h('input', { type: 'checkbox', checked: v.attach, onchange: (e) => { v.attach = e.target.checked; app.render(); } }), h('span', { text: '앱 버전·기기 정보 함께 보내기' })),
    v.attach ? h('div', { class: 'attach', text: `첨부: 앱 ${APP_VERSION} · ${deviceInfo()}` }) : null, sendBtn]);
  const items = app.data.feedback().slice().sort((a, b) => b.createdAt - a.createdAt || b.id - a.id).slice(0, 10);
  const hist = card('내 피드백 내역', 'hist', items.length ? items.map((x) => {
    const open = v.open === x.id; const first = (x.body.trim().split('\n')[0] || '').trim();
    return h('div.fb', h('button', { type: 'button', class: 'fb-row', 'aria-expanded': String(open), onclick: () => { v.open = open ? null : x.id; app.render(); } },
      h('span.sub', { text: x.createdAt > 0 ? kst(x.createdAt) : '' }), h('span.fb-cat', { text: x.category }), h('span.grow.ellipsis', { text: first }), h('span', { class: 'chip st-' + x.status, text: FB_STATUS[x.status] })),
      open ? h('div.fb-open', h('div.pre', { text: x.body }), x.deviceInfo || x.appVersion ? sub('기기 정보 첨부됨', 'small') : null,
        x.reply && x.reply.trim() ? h('div.reply', h('b', { text: '관리자 답변' }), h('div.pre', { text: x.reply })) : sub('아직 답변이 없습니다.', 'small')) : null);
  }) : sub('보낸 피드백이 없습니다.'), { trailing: `${app.data.feedback().length}건` });
  return [pageHeader(app, '피드백', 'notice', { back: true }), h('div.stack', form, hist, copyright())];
}
