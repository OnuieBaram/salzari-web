// 회원정보: 프로필·소속정(정보·사대 조건·나침반)·사수 조건·활/화살 목록·조건 이력·순위 공개·CSV·피드백·로그아웃/탈회.
import { h, s, icon } from '../dom.js';
import { btn, sub, card, pageHeader, seg, pickBox, field, label, warnBox, copyright, modalFrame } from './parts.js';
import { kd, ymdhms, cpTake, koCompare, pad2, todayKey } from '../util.js';
import {
  sanitizeProfile, snapOf, snapSummary, Cond, GearBook, GearLogic, GearForm, Bow, Arrow, BOW_CLASSES, bowClass, clampCls, adjustOnChange, Opt, lengthLabel, HeightDiff, sanitizeClubInfo, typeFor, CLUB_TYPES,
  orderRegions, KNOWN_REGIONS, parseClub, ClubInfoRules, RequestErrors, Csv, DayEntry, Titles, ClubChange,
} from '../domain.js';
import { followGearBook, currentSpec, todayView } from './today.js';
import { APP_VERSION } from '../version.js';

const OTHER_CLUB = '기타(직접 입력)';
const DAN = ['무단', '초단', '2단', '3단', '4단', '5단', '6단', '7단', '8단', '9단'];
const dirName = (d) => ['북', '북동', '동', '남동', '남', '남서', '서', '북서'][Math.floor(((((d % 360) + 360) % 360) + 22.5) / 45) % 8];
const compassLabel = (d) => `${dirName(d)} ${Math.round(((d % 360) + 360) % 360) % 360}°`;
const diffShort = (i) => (i.type === '평사' ? '0m' : i.type === '앙사' ? `+${HeightDiff.magnitude(i).toFixed(1)}m` : `−${HeightDiff.magnitude(i).toFixed(1)}m`);

function st(app) {
  const p = app.data.profile();
  if (!app.view.member) {
    app.view.member = { draft: p, other: 'NONE', otherRegion: '', otherClub: '', otherFields: { leader: '', address: '', phone: '', mobile: '' }, regionNames: [], clubs: [], serverClubInfo: null, clubFields: null, pending: [], loaded: false, note: null, open: null };
    loadDirectory(app); ensureGearBook(app); loadClubChange(app);
  }
  return app.view.member;
}
/** 0.517: 소속정 변경 횟수(모르면 null — 서버가 동기화 때 다시 확인). */
async function loadClubChange(app) {
  const srv = await app.cloud.server(); if (!srv) return;
  try { app.view.member.clubChange = ClubChange.parse(await srv.api.clubChangeStatus(srv.token)); app.render(); } catch (e) { /* 미적용 서버·오프라인 */ }
}
/** 횟수를 다 쓴 상태에서 소속정을 바꾸려 하면 막고 원래 소속정으로 되돌린다. */
function blockClubChange(app, next) {
  const v = app.view.member; const s = v.clubChange; const prof = app.data.profile();
  if (!s || !ClubChange.blocked(s) || !ClubChange.counts(prof, next)) return false;
  v.draft = { ...v.draft, region: prof.region, club: prof.club, clubPending: prof.clubPending, clubInfo: prof.clubInfo }; v.other = 'NONE';
  app.toast(ClubChange.toast(s)); app.render(); return true;
}
async function setShareClub(app, on) {
  const p = { ...app.data.profile(), shareClub: on }; await app.data.saveProfile(p);
  app.view.member.draft = { ...app.view.member.draft, shareClub: on };
  app.view.clubToday = null; app.view.clubTodayAt = 0;
  app.toast(on ? '소속정 사우와 공유합니다' : '공유를 껐습니다'); app.render();
}
async function ensureGearBook(app) {
  const b = app.data.gear(); if (b.seeded) return;
  const nb = await GearBook.seed(b, app.data.profile(), app.data.cond(), Date.now());
  await app.data.saveGear(nb);
}
async function loadDirectory(app) {
  const v = app.view.member; const region = v.draft.region, club = v.draft.club;
  const srv = await app.cloud.server();
  if (!srv) { v.note = '서버에 연결할 수 없어 소속정 목록을 불러오지 못했습니다'; app.render(); return; }
  try {
    v.regionNames = (await srv.api.fetchRegions(srv.token)).map((o) => String(o.name || '')).filter(Boolean);
    v.clubs = region ? (await srv.api.fetchClubs(srv.token, region)).map(parseClub).filter(Boolean) : [];
    v.note = null;
  } catch (e) { v.note = '소속정 목록을 불러오지 못했습니다'; }
  const sc = v.clubs.find((c) => c.name === club);
  v.serverClubInfo = sc?.info || null; if (sc) v.clubFields = ClubInfoRules.fieldsOf(sc);
  loadPending(app);
  if (sc && sc.status === 'APPROVED' && app.data.profile().clubPending) { const p = { ...app.data.profile(), clubPending: false }; await app.data.saveProfile(p); v.draft = { ...v.draft, clubPending: false }; }
  app.render();
}
async function loadPending(app) {
  const v = app.view.member; const srv = await app.cloud.server(); if (!srv) return;
  try { v.pending = await srv.api.fetchMyPendingClubInfoRequests(srv.token, srv.uid); } catch (e) { v.pending = []; }
  app.render();
}
function serverClub(v) { return v.clubs.find((c) => c.name === v.draft.club && c.region === v.draft.region) || null; }
async function selectRegion(app, name) {
  const v = app.view.member;
  if (name === '기타') { v.other = 'REGION_AND_CLUB'; app.render(); return; }
  v.other = 'NONE'; v.draft = { ...v.draft, region: name, club: '', clubPending: false }; app.render();
  const srv = await app.cloud.server();
  try { v.clubs = srv ? (await srv.api.fetchClubs(srv.token, name)).map(parseClub).filter(Boolean) : []; } catch (e) { v.clubs = []; }
  if (v.clubs[0]) applyClub(app, v.clubs[0]); else v.serverClubInfo = null;
  app.render();
}
function selectClub(app, name) {
  const v = app.view.member;
  if (name === OTHER_CLUB) { v.other = v.other === 'REGION_AND_CLUB' ? v.other : 'CLUB_ONLY'; app.render(); return; }
  v.other = 'NONE'; const c = v.clubs.find((x) => x.name === name); if (c) applyClub(app, c); app.render();
}
function applyClub(app, c) {
  const v = app.view.member;
  v.serverClubInfo = c.info; v.clubFields = ClubInfoRules.fieldsOf(c); loadPending(app);
  v.draft = { ...v.draft, region: c.region, club: c.name, clubPending: c.status === 'PENDING', clubInfo: sanitizeClubInfo(c.info || v.draft.clubInfo) };
}
async function submitOtherClub(app) {
  const v = app.view.member;
  const region = (v.other === 'REGION_AND_CLUB' ? v.otherRegion : v.draft.region).trim(); const name = v.otherClub.trim();
  if (!region || !name) { app.toast('지역과 소속정을 입력하세요'); return; }
  if (blockClubChange(app, { ...v.draft, region, club: name })) return;
  const verr = ClubInfoRules.validate(v.otherFields); if (verr) { app.toast(verr); return; }
  const srv = await app.cloud.server(); if (!srv) { app.toast(RequestErrors.OFFLINE); return; }
  let club = null;
  try {
    if (!v.regionNames.includes(region)) { try { await srv.api.createRegion(srv.token, region); } catch (e) { if (!(e.isApi && e.code === 409)) throw e; } }
    const info = sanitizeClubInfo(v.draft.clubInfo); const base = { club_type: info.type, bearing_deg: info.bearingDeg, height_diff_m: info.heightDiffM };
    const f = ClubInfoRules.clean(v.otherFields); const hasExtra = f.leader || f.address || f.phone || f.mobile;
    try { club = parseClub(await srv.api.createClub(srv.token, region, name, hasExtra ? { ...base, ...ClubInfoRules.directColumns(f, !!f.mobile) } : base)); }
    catch (e) { if (hasExtra && e.isApi && e.code === 400) club = parseClub(await srv.api.createClub(srv.token, region, name, base)); else throw e; }
  } catch (e) {
    if (e.isApi && e.code === 409) { club = (await srv.api.fetchClubs(srv.token, region)).map(parseClub).find((c) => c && c.name === name) || null; }
    else { app.toast('서버에 등록하지 못했습니다. 잠시 후 다시 시도하세요'); return; }
  }
  v.draft = { ...v.draft, region, club: name, clubPending: club ? club.status === 'PENDING' : false };
  v.other = 'NONE'; v.otherRegion = ''; v.otherClub = ''; v.otherFields = { leader: '', address: '', phone: '', mobile: '' };
  await saveProfile(app, true); app.toast('소속정을 등록했습니다'); loadDirectory(app);
}
async function saveProfile(app, silent = false) {
  const v = app.view.member; const clean = sanitizeProfile(v.draft); const now = Date.now();
  if (blockClubChange(app, clean)) return;
  if (ClubChange.counts(app.data.profile(), clean) && v.clubChange) v.clubChange = { ...v.clubChange, used: v.clubChange.used + 1 };   // 서버가 동기화 때 확정
  await app.data.saveProfile(clean);
  const r = Cond.save(app.data.cond(), snapOf(clean), now); if (r.seq != null) await app.data.saveCond(r.h);
  v.draft = clean; app.cloud.request(); app.weather.load(clean.region);
  if (!silent) app.toast('저장되었습니다');
  app.render();
}
async function setRankOptIn(app, on) {
  const p = { ...app.data.profile(), rankOptIn: on }; await app.data.saveProfile(p);
  app.view.member.draft = { ...app.view.member.draft, rankOptIn: on };
  app.toast(on ? '순위 공개에 동의했습니다' : '순위 공개를 껐습니다');
}

// ---- 활·화살 목록 ----
async function editGear(app, f, editedBow = null, editedArrow = null) {
  const old = currentSpec(app); const b0 = app.data.gear();
  const prevB = GearBook.defaultOf(b0, 'bow')?.bow, prevA = GearBook.defaultOf(b0, 'arrow')?.arrow;
  const nb = f(b0, Date.now()); await app.data.saveGear(nb);
  const v = app.view.member; v.draft = GearBook.applyDefaults(v.draft, nb);
  if (editedBow && GearBook.bows(nb).some((x) => Bow.eq(x, editedBow))) await app.data.prefs.set('ui:selBow', Bow.full(editedBow));
  if (editedArrow && GearBook.arrows(nb).some((x) => Arrow.eq(x, editedArrow))) await app.data.prefs.set('ui:selArrow', Arrow.full(editedArrow));
  await followGearBook(app, old, prevB, prevA);
}
function gearCard(app, kind) {
  const v = app.view.member; const book = app.data.gear(); const items = GearBook.active(book, kind); const bow = kind === 'bow';
  return card(bow ? '활' : '화살', bow ? 'bow' : 'arrow', [
    items.length ? null : sub(`등록된 ${bow ? '활' : '화살'}이 없습니다.`),
    items.map((g) => {
      const open = v.open === g.id; const t = bow ? Bow.short(g.bow) : Arrow.short(g.arrow); const full = bow ? Bow.full(g.bow) : Arrow.full(g.arrow);
      return h('div.gear-item', h('button', { type: 'button', class: 'gear-row', onclick: () => { v.open = open ? null : g.id; app.render(); } }, h('span.grow', h('b', { text: t }), h('span.sub.small', { text: '  ' + full })), g.isDefault ? h('span.chip.green', { text: '★ 기본' }) : null, h('span.sub', { text: open ? '▴' : '▾' })),
        open ? h('div.row.gap.end', g.isDefault ? null : btn('기본으로', async () => { await editGear(app, (b, now) => GearBook.setDefault(b, g.id, now)); app.toast(DayEntry.lastRound(todayView(app).session) > 0 ? '기본으로 지정했습니다 · 오늘은 다음 순부터 적용' : '기본으로 지정했습니다 · 오늘 습사에 적용'); }, { small: true, outlined: true }),
          btn('수정', () => gearForm(app, kind, g), { small: true, outlined: true }),
          btn('삭제', async () => {
            if (!GearBook.canDelete(app.data.gear(), g.id)) { app.toast(bow ? '활은 최소 1개가 필요합니다' : '화살은 최소 1종이 필요합니다'); return; }
            if (!(await app.confirm({ title: bow ? '이 활을 삭제할까요?' : '이 화살을 삭제할까요?', body: '습사 조건 이력에는 남습니다.', ok: '삭제', danger: true }))) return;
            v.open = null; await editGear(app, (b, now) => GearBook.delete(b, g.id, now)); app.toast('삭제했습니다');
          }, { small: true, outlined: true, danger: true })) : null);
    }),
    btn(bow ? '+ 활 추가' : '+ 화살 추가', () => gearForm(app, kind, null), { outlined: true, full: true })], { trailing: bow ? `${items.length}개` : `${items.length}종` });
}
function rangeRow(lbl, valueText, min, max, step, val, onInput) {
  const out = h('b', { text: valueText(val) });
  return h('div.range-row', h('div.row.between', h('span.label', { text: lbl }), out),
    h('input', { type: 'range', min, max, step, value: val, 'aria-label': lbl, oninput: (e) => { const x = Number(e.target.value); out.textContent = valueText(x); onInput(x); } }));
}
function gearForm(app, kind, item) {
  const bow = kind === 'bow';
  const f = bow ? { ...(item?.bow || { type: '개량궁', cls: '장궁', cm: 122, power: 40 }) } : { ...(item?.arrow || { type: '개량시', weight: 4.5, length: 27, thick: null }) };
  const draw = () => {
    const cls = bow ? bowClass(f.cls) : null;
    return modalFrame(app, () => app.closeModal(), h('div.m-title', { text: bow ? (item ? '활 수정' : '활 추가') : (item ? '화살 수정' : '화살 추가') }),
      bow ? [label('종류'), seg(Opt.BOW_TYPES, Opt.BOW_TYPES.indexOf(f.type), (i) => { f.type = Opt.BOW_TYPES[i]; rerender(); }),
        label('길이 구분'), seg(BOW_CLASSES.map((c) => c.label), BOW_CLASSES.findIndex((c) => c.label === f.cls), (i) => { const c = BOW_CLASSES[i]; f.cls = c.label; f.cm = adjustOnChange(c, f.cm); rerender(); }, 'small wrap'),
        rangeRow(`활 길이 (${cls.label} 범위)`, (x) => `${x} cm`, cls.min, cls.max, 1, f.cm, (x) => { f.cm = clampCls(cls, x); }),
        rangeRow('활의 세기', (x) => `${x} 파운드`, 30, 80, 1, f.power, (x) => { f.power = x; })]
        : [label('종류'), seg(Opt.ARROW_TYPES, Opt.ARROW_TYPES.indexOf(f.type), (i) => { f.type = Opt.ARROW_TYPES[i]; f.thick = f.type === Opt.BAMBOO ? (f.thick ?? 7.0) : null; rerender(); }),
          rangeRow('화살 무게', (x) => `${Number.isInteger(x) ? x : x.toFixed(1)}돈 (약 ${(x * 3.75).toFixed(1)}g)`, 4, 20, 0.5, f.weight, (x) => { f.weight = x; }),
          rangeRow('화살 길이 (5푼 단위)', (x) => `${lengthLabel(x, true)} (약 ${Math.round(x * 3.03)}cm)`, 24, 29.5, 0.5, f.length, (x) => { f.length = x; }),
          f.type === Opt.BAMBOO ? rangeRow('화살 굵기(죽시, mm, 5~10, 0.1 단위)', (x) => `${x.toFixed(1)} mm`, 5, 10, 0.1, f.thick ?? 7, (x) => { f.thick = Math.round(x * 10) / 10; }) : null],
      h('div.m-actions', btn('취소', () => app.closeModal(), { outlined: true }), btn('저장', async () => {
        const err = bow ? GearForm.validateBow(f.type, f.cls, f.cm, f.power) : GearForm.validateArrow(f.type, f.weight, f.length, f.thick);
        if (err) { app.toast(err); return; }
        const spec = bow ? { type: f.type, cls: f.cls, cm: f.cm, power: f.power } : { type: f.type, weight: f.weight, length: f.length, thick: f.type === Opt.BAMBOO ? f.thick : null };
        const book = app.data.gear();
        if (GearBook.hasSame(book, kind, spec, item?.id)) { app.toast(bow ? '같은 활이 이미 목록에 있습니다' : '같은 화살이 이미 목록에 있습니다'); return; }
        const cur = currentSpec(app); const isCur = item && (bow ? Bow.full(item.bow) === cur.bf : Arrow.full(item.arrow) === cur.af);
        app.closeModal(); app.view.member.open = null;
        await editGear(app, (b, now) => (item ? GearBook.update(b, item.id, spec, now) : (GearBook.add(b, kind, spec, GearBook.newId(kind), now)?.book || b)), bow && isCur ? spec : null, !bow && isCur ? spec : null);
        app.toast(bow ? '활을 저장했습니다' : '화살을 저장했습니다');
      })));
  };
  const rerender = () => app.openModal({ kind: 'gear', render: draw });
  rerender();
}

// ---- 나침반 ----
function compass(app, info, onAngle) {
  const v = app.view.member; const size = 180, c = size / 2, r = 72;
  const rad = (info.bearingDeg - 90) * Math.PI / 180;
  const head = v.heading;
  const svg = s('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'compass', role: 'slider', 'aria-label': '과녁 방향', 'aria-valuenow': info.bearingDeg },
    s('circle', { cx: c, cy: c, r, fill: '#F3F7F4', stroke: '#BCD6C4', 'stroke-width': 2 }),
    ['북', '동', '남', '서'].map((t, i) => { const a = (i * 90 - 90) * Math.PI / 180; return s('text', { x: c + (r - 12) * Math.cos(a), y: c + (r - 12) * Math.sin(a) + 4, 'text-anchor': 'middle', 'font-size': 11, fill: i === 0 ? '#D93025' : '#6B7780', 'font-weight': 700 }, t); }),
    head != null ? s('line', { x1: c, y1: c, x2: c + (r - 4) * Math.cos((head - 90) * Math.PI / 180), y2: c + (r - 4) * Math.sin((head - 90) * Math.PI / 180), stroke: '#1E63D6', 'stroke-width': 2, 'stroke-dasharray': '4 3' }) : null,
    s('line', { x1: c, y1: c, x2: c + (r - 6) * Math.cos(rad), y2: c + (r - 6) * Math.sin(rad), stroke: '#2FA05A', 'stroke-width': 4, 'stroke-linecap': 'round' }),
    s('circle', { cx: c + (r - 6) * Math.cos(rad), cy: c + (r - 6) * Math.sin(rad), r: 7, fill: '#2FA05A' }), s('circle', { cx: c, cy: c, r: 4, fill: '#1C2328' }));
  const setFrom = (e) => { const b = svg.getBoundingClientRect(); const dx = e.clientX - b.left - b.width / 2, dy = e.clientY - b.top - b.height / 2; if (dx * dx + dy * dy < 100) return; let d = Math.round(Math.atan2(dx, -dy) * 180 / Math.PI); d = ((d % 360) + 360) % 360; onAngle(d, false); };
  let drag = false;
  svg.addEventListener('pointerdown', (e) => { drag = true; svg.setPointerCapture(e.pointerId); setFrom(e); });
  svg.addEventListener('pointermove', (e) => { if (drag) setFrom(e); });
  svg.addEventListener('pointerup', () => { if (drag) { drag = false; onAngle(null, true); } });
  svg.style.touchAction = 'none';
  return h('div.compass-wrap', svg, h('div.col',
    h('div', { class: 'green bold small', text: '▲ 사대→과녁' }), h('b', { text: compassLabel(info.bearingDeg) }),
    h('div', { class: 'blue bold small', text: '▲ 지금 폰 방향' }), h('div', { text: head != null ? compassLabel(head) : v.sensor === 'none' ? '센서 없음' : '측정 안 함' }),
    v.sensor === 'on' ? btn('폰 방향으로 설정', () => { if (v.heading != null) { onAngle(Math.round(v.heading) % 360, true); } }, { small: true, outlined: true, disabled: v.heading == null })
      : btn('방향 센서 켜기', () => startSensor(app), { small: true, outlined: true })));
}
async function startSensor(app) {
  const v = app.view.member;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission(); if (r !== 'granted') { app.toast('방향 센서 권한이 거부되었습니다. 나침반을 끌어서 방향을 지정하세요.'); return; }
    }
  } catch (e) { app.toast('방향 센서를 쓸 수 없습니다'); return; }
  if (typeof DeviceOrientationEvent === 'undefined') { v.sensor = 'none'; app.toast('이 기기에서는 방향 센서를 쓸 수 없습니다. 나침반을 끌어서 방향을 지정하세요.'); app.render(); return; }
  v.sensor = 'on'; let last = 0;
  const on = (e) => {
    let hd = null;
    if (typeof e.webkitCompassHeading === 'number') hd = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === 'number') hd = (360 - e.alpha) % 360;
    if (hd == null) return;
    v.heading = v.heading == null ? hd : (() => { const d = ((hd - v.heading) % 360 + 540) % 360 - 180; return ((v.heading + 0.2 * d) % 360 + 360) % 360; })();
    const now = Date.now(); if (now - last > 300 && app.dest.t === 'member') { last = now; app.render(); }
  };
  window.addEventListener('deviceorientationabsolute', on); window.addEventListener('deviceorientation', on);
  v.stopSensor = () => { window.removeEventListener('deviceorientationabsolute', on); window.removeEventListener('deviceorientation', on); };
  app.render();
}

// ---- CSV ----
async function exportCsv(app) {
  const list = app.data.repo.list(); if (!list.length) { app.toast('내보낼 기록이 없습니다'); return; }
  const text = '﻿' + Csv.build(list, app.data.profile().name, app.data.repo.allMeta(), ymdhms);
  const name = `salzari_${todayKey().replace(/-/g, '')}.csv`;
  const file = new File([text], name, { type: 'text/csv' });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: '살.자리 기록' }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const url = URL.createObjectURL(file); const a = h('a', { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---- 화면 ----
export function render(app) {
  const v = st(app); const c = app.cloud.state; const p = v.draft; const prof = app.data.profile();
  const set = (patch) => { v.draft = { ...v.draft, ...patch }; };
  const setR = (patch) => { set(patch); app.render(); };
  const hist = app.data.cond(); const cur = Cond.current(hist)?.seq ?? null; const dirty = Cond.isDirty(hist, snapOf(sanitizeProfile(p)));

  // 회원정보
  const regionOpts = orderRegions((v.regionNames.length ? v.regionNames : KNOWN_REGIONS).concat(p.region ? [p.region] : [])).concat(['기타']);
  const clubOpts = Array.from(new Set(v.clubs.map((x) => x.name))).sort(koCompare).concat([OTHER_CLUB]);
  const otherBox = v.other === 'NONE' ? null : h('div.other',
    sub(`목록에 없는 ${v.other === 'REGION_AND_CLUB' ? '지역과 ' : ''}소속정을 입력합니다(협회 미소속 활터로 저장). 최초 등록자는 사두·주소·연락처를 함께 입력할 수 있습니다.`, 'small'),
    v.other === 'REGION_AND_CLUB' ? field(v.otherRegion, (x) => { v.otherRegion = cpTake(x, 20); }, { placeholder: '지역(예: 서울)' }) : null,
    field(v.otherClub, (x) => { v.otherClub = cpTake(x, 30); }, { placeholder: '소속정(예: 황학정)' }),
    field(v.otherFields.leader, (x) => { v.otherFields.leader = cpTake(x, 20); }, { placeholder: '사두' }),
    field(v.otherFields.address, (x) => { v.otherFields.address = cpTake(x, 150); }, { placeholder: '주소' }),
    field(v.otherFields.mobile, (x) => { v.otherFields.mobile = cpTake(x, 30); }, { placeholder: '연락처1(휴대폰)', type: 'tel', inputmode: 'tel' }),
    field(v.otherFields.phone, (x) => { v.otherFields.phone = cpTake(x, 30); }, { placeholder: '연락처2(유선)', type: 'tel', inputmode: 'tel' }),
    h('div.row.gap', btn('취소', () => { v.other = 'NONE'; app.render(); }, { outlined: true }), btn('등록', () => submitOtherClub(app))));
  const info = card('회원정보', 'me', [
    label('아이디(이메일·소셜 계정)'), h('div', { class: 'ro', text: c.email || '로그인 안 됨(기록은 이 기기에만 저장)' }),
    label('가입자명'), field(p.name, (x) => set({ name: cpTake(x, 20) }), { placeholder: '이름', autocomplete: 'name' }),
    label('비밀번호'), btn('비밀번호 변경', async () => { const r = await app.cloud.requestReset(c.email || ''); app.toast(r.err || '살자리에서 재설정 메일을 보냈습니다. 메일의 링크를 누르면 새 비밀번호를 정할 수 있습니다', 5000); }, { outlined: true, full: true }),
    label('성별'), seg(['남', '여', '선택 안 함'], p.gender === '남' ? 0 : p.gender === '여' ? 1 : 2, (i) => setR(Titles.retitle({ ...v.draft, gender: i === 0 ? '남' : i === 1 ? '여' : '' }))),
    label('소속정' + (v.other === 'CLUB_ONLY' ? ' (직접 입력 중에는 지역 변경 불가)' : '')),
    h('div.row.gap', pickBox(app, v.other === 'REGION_AND_CLUB' ? '기타' : p.region || '지역', regionOpts, (t) => selectRegion(app, t), { compact: true, title: '지역', cols: 4, disabled: v.other === 'CLUB_ONLY' }),
      pickBox(app, v.other !== 'NONE' ? OTHER_CLUB : p.club || '소속정 선택', clubOpts, (t) => selectClub(app, t), { compact: true, title: '소속정', cols: 2, disabled: !p.region && v.other !== 'REGION_AND_CLUB' })),
    v.note ? sub(v.note, 'small') : null, prof.club ? sub(ClubChange.note(v.clubChange), 'small') : null, otherBox,
    rangeRow('단수', (x) => DAN[x], 0, 9, 1, p.danN, (x) => {
      // 0.517: 호칭을 다시 정한다(단이 생기면 접장, 5단 미만이면 명궁 해제). 초몰기·명궁 줄이 바뀌면 다시 그림
      const before = p.danN; const n = Titles.retitle({ ...v.draft, danN: x });
      set({ danN: x, title: n.title, myung: n.myung }); if ((before === 0) !== (x === 0) || (before >= 5) !== (x >= 5) || n.title !== p.title) app.render();
    }),
    // 0.517: 호칭은 고르지 않는다(5단 이상 명궁 등록 → 명궁, 초몰기 또는 단 → 접장, 그 밖 성별로 선비·선녀)
    p.danN === 0 ? h('label.check', h('input', { type: 'checkbox', checked: !!p.chomolgi, onchange: (e) => setR(Titles.retitle({ ...v.draft, chomolgi: e.target.checked })) }), h('b', { text: '초몰기를 했습니다' })) : null,
    p.danN >= 5 ? h('label.check', h('input', { type: 'checkbox', checked: !!p.myung, onchange: (e) => setR(Titles.retitle({ ...v.draft, myung: e.target.checked })) }), h('b', { text: '명궁으로 등록' })) : null,
    sub('호칭: ' + Titles.note(p), 'small'),
    h('label.switch', h('b.grow', { text: '소속정 사우와 오늘 습사중·시수 공유' }), h('input', { type: 'checkbox', role: 'switch', checked: prof.shareClub, onchange: (e) => setShareClub(app, e.target.checked) })),
    sub('켜면(기본) 같은 소속정에서 공유를 켠 사우끼리 이름·호칭과 오늘 습사중 여부·순·중을 홈에서 봅니다. 끄면 내 오늘 기록이 서버에서 지워지고 사우 목록도 보이지 않습니다.', 'small'),
    btn('저장', () => saveProfile(app), { full: true, class: 'save-btn' })]);

  // 소속정 정보
  const sc = serverClub(v); const mode = ClubInfoRules.mode(sc, app.cloud.uid); const reqPending = v.pending.some((x) => x.region === p.region && x.club_name === p.club);
  const ci = sanitizeClubInfo(p.clubInfo);
  const setInfo = (i, rer = true) => { set({ clubInfo: sanitizeClubInfo(i) }); if (rer) app.render(); };
  const row = (ic, val, pre, act) => (val ? h('div.info-row', icon(ic, 16, '#2C5A3F'), h('span.grow', { text: (pre ? pre + ' ' : '') + val }), act || null) : null);
  const tel = (num) => { const d = ClubInfoRules.dial(num); return d ? h('a', { class: 'mini', href: d, text: '전화' }) : null; };
  let compare = null;
  if (p.club) {
    const svI = v.serverClubInfo;
    if (!svI) compare = [sub('서버에 이 소속정의 정보가 없습니다. 내 정보를 서버에 올릴 수 있습니다.', 'small'), btn('내 정보로 적용', () => overwriteServer(app), { small: true, outlined: true })];
    else if (svI.type === ci.type && svI.bearingDeg === ci.bearingDeg && svI.heightDiffM === ci.heightDiffM) compare = sub('서버 정보와 같습니다. 소속정을 바꾸면 해당 소속정의 서버 정보를 가져옵니다.', 'small');
    else compare = h('div.warn', h('b', { text: '서버에 등록된 소속정 정보와 내 정보가 다릅니다.' }), h('div', { text: `서버: ${svI.type} · ${compassLabel(svI.bearingDeg)} · 높이차 ${diffShort(svI)}` }), h('div', { text: `내 앱: ${ci.type} · ${compassLabel(ci.bearingDeg)} · 높이차 ${diffShort(ci)}` }),
      h('div.row.gap', btn('내 정보로 적용', () => overwriteServer(app), { small: true, outlined: true }), btn('서버 정보로 적용', () => { setInfo(svI); app.toast('서버 정보를 내 앱에 적용했습니다'); }, { small: true, outlined: true })),
      sub('내 정보로 적용 = 내 앱 값을 서버에 올립니다 · 서버 정보로 적용 = 서버 값으로 내 앱을 바꿉니다', 'small'));
  }
  const clubCard = card('소속정 정보', 'club', [
    h('div.row', h('b.club-name', { text: p.club || '소속정 없음' }), p.region ? h('span.chip', { text: p.region }) : null, h('span.grow'), reqPending ? h('span.chip.amber', { text: '변경 요청 중' }) : null,
      mode === 'APPROVED' && !reqPending ? btn('변경요청', () => clubReqModal(app, sc), { small: true, outlined: true }) : null),
    sc ? [row('arch', sc.leader, '사두'), row('club', sc.address, null, h('button', { type: 'button', class: 'mini', onclick: () => { navigator.clipboard?.writeText(sc.address).then(() => app.toast('주소를 복사했습니다'), () => {}); }, text: '복사' })),
      row('phone', sc.mobile, '휴대폰', tel(sc.mobile)), row('phone', sc.phone, sc.mobile ? '유선' : null, tel(sc.phone)),
      !sc.leader && !sc.address && !sc.phone && !sc.mobile ? sub('등록된 정보가 없습니다', 'small') : null,
      ClubInfoRules.kaaText(sc.kaaMember, sc.assocName) ? sub(ClubInfoRules.kaaText(sc.kaaMember, sc.assocName), 'small') : null] : null,
    mode === 'DIRECT_EDIT' && v.clubFields ? h('div.other', label('사두'), field(v.clubFields.leader, (x) => { v.clubFields.leader = cpTake(x, 20); }), label('주소'), field(v.clubFields.address, (x) => { v.clubFields.address = cpTake(x, 150); }),
      label('휴대폰'), field(v.clubFields.mobile, (x) => { v.clubFields.mobile = cpTake(x, 30); }, { type: 'tel' }), label('유선'), field(v.clubFields.phone, (x) => { v.clubFields.phone = cpTake(x, 30); }, { type: 'tel' }),
      sub('최초 등록한 정보는 관리자 승인 전까지 직접 수정할 수 있습니다.', 'small'), btn('정보 저장', () => saveClubDirect(app, sc), { small: true, outlined: true, full: true })) : null,
    h('div', { class: 'sec-t', text: '사대 조건' }),
    seg(CLUB_TYPES, CLUB_TYPES.indexOf(ci.type), (i) => { const t = CLUB_TYPES[i]; setInfo({ ...ci, type: t, heightDiffM: HeightDiff.signed(t, HeightDiff.magnitude(ci)) }); }),
    label('과녁 방향 · 나침반을 돌려 조절'),
    compass(app, ci, (deg, end) => { if (deg != null) set({ clubInfo: sanitizeClubInfo({ ...ci, bearingDeg: deg }) }); if (deg != null || end) app.render(); }),
    ci.type === '평사' ? sub('사대–과녁 높이 차이: 0 m (평사 고정)', 'small')
      : rangeRow('사대–과녁 높이 차이', (x) => (ci.type === '부사' ? `−${x.toFixed(1)} m (과녁이 낮음)` : `+${x.toFixed(1)} m (과녁이 높음)`), 0, 20, 0.5, HeightDiff.magnitude(ci), (x) => set({ clubInfo: sanitizeClubInfo({ ...ci, heightDiffM: HeightDiff.signed(ci.type, x) }) })),
    compare]);

  const archer = card('사수의 조건', 'arch', [
    rangeRow('키', (x) => `${x} cm`, 140, 200, 1, p.heightCm, (x) => set({ heightCm: x })),
    label('깍지'), seg(Opt.GRIPS, Opt.GRIPS.indexOf(p.grip), (i) => setR({ grip: Opt.GRIPS[i] })),
    label('방향'), seg(Opt.HANDS, Opt.HANDS.indexOf(p.hand), (i) => setR({ hand: Opt.HANDS[i] }))]);

  const condCard = card('조건 이력', 'hist', [
    dirty ? warnBox(`변경됨(저장 전). 저장하면 새 이력 #${(cur || 0) + 1}이 기록되고, 이후 습사기록에 이 번호가 붙습니다.`) : sub(cur != null ? `현재 조건은 이력 #${cur} 입니다.` : '아직 저장된 이력이 없습니다.'),
    h('div.row.gap', btn('조건 저장(이력 기록)', () => saveProfile(app), { small: true, class: 'grow' }), btn('전체 이력 보기', () => condAllModal(app), { small: true, outlined: true, class: 'grow' }))]);

  const rankCard = card('순위 공개 동의', 'rank', [h('label.switch', h('b.grow', { text: prof.rankOptIn ? '공개함' : '공개 안 함(기본)' }), h('input', { type: 'checkbox', role: 'switch', checked: prof.rankOptIn, onchange: (e) => setRankOptIn(app, e.target.checked) })),
    sub('켜면 이름·지역·소속정과 일별 요약(시수·관중·몰기)이 서버에 올라가 같은 앱을 쓰는 회원이 순위 비교에서 볼 수 있습니다. 습사 기록 자체는 올라가지 않습니다. 끄면 다음 동기화 때 서버의 내 요약이 삭제됩니다. 다른 회원의 순위를 보는 것은 동의 여부와 관계없이 가능합니다.', 'small')]);

  const prov = c.provider || 'email';
  const loginCard = card('로그인 연결', 'me', [h('div.row.gap.wrap', [['email', '이메일'], ['google', '구글'], ['kakao', '카카오'], ['naver', '네이버']].map(([k, l]) => h('span', { class: 'chip' + (prov === k ? ' green' : ''), text: l + (prov === k ? ' ✓' : '') }))),
    sub('현재 로그인 방식만 표시됩니다. 모바일웹은 이메일 로그인만 지원합니다.', 'small')]);

  const pend = app.cloud.pendingCount();
  const dataCard = card('데이터', 'rec', [btn('CSV 내보내기', () => exportCsv(app), { outlined: true, full: true }),
    ['기록은 이 기기(브라우저 저장소)에 먼저 저장됩니다', '서버에는 순 완료·완료된 순 수정·순 삭제·당일 초기화 때 보냅니다(오프라인이면 연결된 뒤 자동 전송)', '서버에서는 앱 시작과 새로고침 때 가져옵니다'].map((t) => sub('· ' + t, 'small ink')),
    sub(pend ? `서버에 아직 보내지 않은 기록: ${pend}건` : '서버와 동기화됨' + (c.lastSyncAt ? ` · 마지막 ${new Date(c.lastSyncAt).toLocaleTimeString('ko-KR')}` : ''), 'small'),
    c.message ? h('div', { class: 'err small', text: c.message }) : null]);

  const fb = app.data.feedback(); const answered = fb.filter((x) => x.status === 'answered').length;
  const fbCard = card('관리자에게 피드백', 'notice', sub(answered ? `답변 ${answered}건 · 눌러서 보내기·내역 보기 ›` : '오류 신고·개선 제안·문의 보내기, 내 내역·답변 보기 ›'), { onclick: () => app.go({ t: 'feedback' }), trailing: fb.length ? `${fb.length}건` : null });

  const foot = h('section.card', h('div.row.gap', btn('로그아웃', () => app.askLogout(), { outlined: true, class: 'grow' }), btn('탈회', () => leave(app), { outlined: true, danger: true, class: 'grow' })));
  return [pageHeader(app, '회원정보', 'me', { back: true }), h('div.stack', info, Object.assign(clubCard, { id: 'member-club' }), archer, gearCard(app, 'bow'), gearCard(app, 'arrow'), condCard, rankCard, loginCard, dataCard, fbCard, foot,
    sub(`살.자리 모바일웹 ${APP_VERSION}`, 'center small'), copyright())];
}
async function overwriteServer(app) {
  const v = app.view.member; const p = v.draft; const srv = await app.cloud.server(); const i = sanitizeClubInfo(p.clubInfo);
  let ok = false;
  try { ok = !!srv && await srv.api.updateClubInfo(srv.token, p.region, p.club, { club_type: i.type, bearing_deg: i.bearingDeg, height_diff_m: i.heightDiffM }); } catch (e) { ok = false; }
  if (ok) { v.serverClubInfo = i; app.toast('내 정보를 서버에 적용했습니다'); app.render(); } else app.toast('서버에 반영하지 못했습니다(권한 없음 또는 연결 실패)');
}
async function saveClubDirect(app, sc) {
  const v = app.view.member; const f = ClubInfoRules.clean(v.clubFields); const err = ClubInfoRules.validate(f); if (err) { app.toast(err); return; }
  const srv = await app.cloud.server(); let ok = false;
  try { ok = !!srv && await srv.api.updateClubInfo(srv.token, sc.region, sc.name, ClubInfoRules.directColumns(f, true)); } catch (e) { ok = false; }
  if (ok) { Object.assign(sc, { leader: f.leader, address: f.address, phone: f.phone, mobile: f.mobile }); v.clubFields = f; app.toast('소속정 정보를 저장했습니다'); app.render(); }
  else app.toast('저장하지 못했습니다(권한 없음 또는 연결 실패)');
}
function clubReqModal(app, sc) {
  const f = ClubInfoRules.fieldsOf(sc);
  app.openModal({ kind: 'clubReq', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '소속정 정보 변경요청' }), sub('승인되면 소속정 모든 회원에게 반영됩니다.'),
    label('사두'), field(f.leader, (x) => { f.leader = cpTake(x, 20); }), label('주소'), field(f.address, (x) => { f.address = cpTake(x, 150); }),
    label('휴대폰'), field(f.mobile, (x) => { f.mobile = cpTake(x, 30); }, { type: 'tel' }), label('유선'), field(f.phone, (x) => { f.phone = cpTake(x, 30); }, { type: 'tel' }),
    h('div.m-actions', btn('취소', () => app.closeModal(), { outlined: true }), btn('요청 보내기', async () => {
      const err = ClubInfoRules.validate(f); if (err) { app.toast(err); return; }
      const ch = ClubInfoRules.changes(ClubInfoRules.fieldsOf(sc), f); if (!ch) { app.toast('바뀐 내용이 없습니다'); return; }
      const srv = await app.cloud.server(); if (!srv) { app.toast(RequestErrors.OFFLINE); return; }
      try { await srv.api.insertClubInfoRequest(srv.token, sc.region, sc.name, ch, ''); } catch (e) { app.toast(RequestErrors.message(e, true)); return; }
      app.closeModal(); app.view.member.pending.push({ region: sc.region, club_name: sc.name, status: 'pending' }); app.toast(RequestErrors.SENT_CLUB);
    }))) });
}
function condAllModal(app) {
  const hist = app.data.cond(); const cur = Cond.current(hist)?.seq;
  app.openModal({ kind: 'condAll', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '활쏘기 조건 이력(전체)' }),
    hist.length ? h('div.hist-list', hist.slice().reverse().map((e) => { const d = new Date(e.at); return h('div.hist', h('b', { text: `#${e.seq} ${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}${e.seq === cur ? ' [현재]' : ''}` }), h('div.small', { text: snapSummary(e.snap) })); }))
      : sub('저장된 이력이 없습니다. 회원정보에서 조건을 저장하세요.'),
    sub('바깥을 누르면 닫힙니다', 'center small')) });
}
async function leave(app) {
  const ok = await app.confirm({ title: '정말 탈회하시겠습니까?', body: '탈회하면 서버 계정과 습사 기록, 조건 이력, 활·화살 목록, 피드백 내역이 서버와 이 기기에서 모두 삭제되며 되돌릴 수 없습니다.', ok: '탈회하기', danger: true });
  if (!ok) return;
  const err = await app.cloud.deleteAccount();
  if (err) { app.toast(err, 5000); return; }
  app.view = {}; app.dest = { t: 'home' }; app.stack = []; app.render(true); app.toast('탈회가 완료되었습니다');
}
export { rangeRow };
