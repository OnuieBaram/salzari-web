// 당일습사(입력)·습사기록(지난 날 보기). 안드로이드 DayScreen·CellPopup·RoundMenu와 같은 규칙.
import { h, icon, pathIcon, tapOrLong, onSwipe, buzz } from '../dom.js';
import { btn, sub, pageHeader, pickBox, statA, seal, copyright, modalFrame, targetSvg, arrowGlyph, badgeDot, warnBox } from './parts.js';
import { cpLen, cpTake, dayKey } from '../util.js';
import {
  ARROWS, MAX_ROUND, SL, Edit, DayEntry, TodayRoute, combineDay, dayFigures, SummaryFormat, TodayFormat, GearChoices, GearBook, GearLogic, GearText, Bow, Arrow, specOf,
  Cond, snapOf, WX_NAMES, WX_ICONS, wxFromWmo, cleanDiary, emptyMeta, HomeClubCheck,
} from '../domain.js';
import { pin, openClubPick, openClubChange } from './club.js';

const BASE_ROUNDS = 9, ADD_STEP = 3;
const CIRCLED = '①②③④⑤';

// ---------------- 뷰 모델 ----------------
function todayTarget(app) {
  const st = TodayRoute.pickTarget(app.sessionsOn(app.todayKey), (x) => x.session);
  return st ? st.session : { id: DayEntry.sessionId(app.todayKey), startedAt: Date.now(), records: [] };
}
export function todayView(app) { return TodayRoute.view(app.sessionsOn(app.todayKey).map((x) => x.session), todayTarget(app), app.data.repo.allMeta()); }
export function todayMeta(app, v) {
  const m = app.data.repo.getMeta(v.session.id) || emptyMeta();
  if (v.offset === 0) return m;
  return { ...m, stopped: v.stopped, roundCond: v.roundCond, gears: m.gears.map((g) => ({ ...g, from: g.from + v.offset })) };
}
function gearState(app) {
  const book = app.data.gear(), p = app.data.profile(), hist = app.data.cond();
  const bows = GearChoices.bows(book, p, hist), arrows = GearChoices.arrows(book, p, hist);
  const b = GearChoices.selectedBow(bows, app.data.ui('selBow'), GearBook.defaultOf(book, 'bow')?.bow, p);
  const a = GearChoices.selectedArrow(arrows, app.data.ui('selArrow'), GearBook.defaultOf(book, 'arrow')?.arrow, p);
  return { bows, arrows, b, a };
}
const shownRounds = (base, s) => Math.min(MAX_ROUND, Math.max(base, BASE_ROUNDS, ...s.records.map((r) => r.round), 0));
function effShown(app, s) { return shownRounds(app.view.shown || BASE_ROUNDS, s); }
function lockedMessage(s, stopped = []) { const n = DayEntry.nextCell(s, stopped); if (!n) return '더 입력할 칸이 없습니다'; return DayEntry.lastIndex(s) < 0 ? '1순 1시부터 입력하세요' : `${n.round}순 ${n.arrow}시를 먼저 입력하세요`; }
function rejectMessage(r, s) {
  return { SKIPPED_CELL: lockedMessage(s), STOPPED_ROUND: '중단된 칸입니다', NOT_LAST: '뒤 발시가 있어 초기화할 수 없습니다. 마지막 발시부터 역순으로', NOTHING_TO_DELETE: '초기화할 값이 없습니다', READ_ONLY: '지난 기록은 보기만 가능합니다(입력·수정은 당일만)' }[r] || '입력할 수 없는 칸입니다';
}
const isMongi = (s, r, stopped) => !stopped.includes(r) && SL.isMongi(s, r);
function cellView(r, detail) {
  if (!r) return null;
  if (r.hit) return { glyph: '中', hit: true, far: false };
  if (!detail || !r.miss) return { glyph: '不', hit: false, far: r.far };
  return { glyph: null, hit: false, far: r.far, dir: r.miss };
}

// ---------------- 동작 ----------------
async function changeGearFrom(app, old, b, a, notify) {
  const nw = specOf(b, a); const same = JSON.stringify(old) === JSON.stringify(nw);
  if (same && app.data.ui('selBow') === Bow.full(b) && app.data.ui('selArrow') === Arrow.full(a)) return;
  const s = todayTarget(app); const lr = DayEntry.lastRound(s);
  await app.data.prefs.set('ui:selBow', Bow.full(b)); await app.data.prefs.set('ui:selArrow', Arrow.full(a));
  if (!same) await app.data.repo.updateMeta(s.id, (m) => ({ ...m, gears: GearLogic.applyChange(m.gears, old, nw, lr) }));
  else app.data.bump();
  if (notify && !same) app.toast(lr > 0 ? '다음 순부터 적용됩니다' : '오늘 습사에 적용됩니다');
}
/** 회원정보에서 기본 활·화살을 바꾸면 당일 선택도 따라간다. */
export async function followGearBook(app, old, prevDefBow, prevDefArrow) {
  const g = gearState(app); const book = app.data.gear();
  const defB = GearBook.defaultOf(book, 'bow')?.bow, defA = GearBook.defaultOf(book, 'arrow')?.arrow;
  const b = defB && !Bow.eq(defB, prevDefBow) && g.bows.some((x) => Bow.eq(x, defB)) ? defB : g.b;
  const a = defA && !Arrow.eq(defA, prevDefArrow) && g.arrows.some((x) => Arrow.eq(x, defA)) ? defA : g.a;
  await changeGearFrom(app, old, b, a, false);
}
export function currentSpec(app) { const g = gearState(app); return specOf(g.b, g.a); }

async function enter(app, pos, edit) {
  if (app.view.inputBusy) return; app.view.inputBusy = true;
  try {
    const v = todayView(app); const off = v.offset; const older = v.older[pos.round]; const now = Date.now();
    if (older) {
      const ok = await app.data.repo.edit(older.id, older.round, pos.arrow, edit);
      app.modal = null; app.render(); if (!ok) app.toast('이 칸은 고칠 수 없습니다'); return;
    }
    let h0 = app.data.cond(); let seq = Cond.current(h0)?.seq;
    if (seq == null) { const r = Cond.save(h0, snapOf(app.data.profile()), now); if (r.seq != null) { await app.data.saveCond(r.h); app.cloud.request(); } seq = r.seq ?? Cond.current(r.h)?.seq; }
    const wasOpen = !!app.modal;
    const out = await app.data.repo.enterToday(now, { round: pos.round - off, arrow: pos.arrow }, edit, seq, { ...currentSpec(app), c: app.here.startClub(app.todayKey) });
    if (!out.ok) { app.toast(rejectMessage(out.reason, todayView(app).session)); return; }
    // 0.509: 오늘 1순을 막 마쳤으면 소속정 정보 확인(하루 한 번)
    if (edit.t !== 'clear') { const s1 = todayView(app).session; if (HomeClubCheck.round1JustDone(pos.round, s1.records.filter((r) => r.round === pos.round).length)) app.here.checkHome(app, 'r1'); }
    const n = out.next;
    if (n.t === 'advance') openCell(app, n.pos.round + off, n.pos.arrow);
    else if (n.t === 'close') app.closeModal();
    else if (wasOpen) openCell(app, n.pos.round + off, n.pos.arrow); else app.closeModal();
    if (edit.t === 'clear') app.toast('마지막 시를 삭제했습니다');
  } finally { app.view.inputBusy = false; }
}
/** 0.509: 오늘 습사 활터를 바꾼다(다음 순부터). 쏘던 순이 끝나지 않았으면 먼저 중단 확인. */
export async function chooseTodayClub(app, lbl, confirmed = false) {
  const cur = app.here.todayClub(app);
  if (lbl === cur) { app.closeModal(); return; }
  const v = todayView(app); const s = v.session; const last = DayEntry.lastRound(s); const stopped = todayMeta(app, v).stopped;
  const n = s.records.filter((r) => r.round === last).length;
  const unfinished = last > 0 && !stopped.includes(last) && n >= 1 && n <= 4;
  if (unfinished && !confirmed) { openClubChange(app, lbl, last); return; }
  app.modal = null;
  if (unfinished) await app.data.repo.stopRound(Date.now(), last - v.offset, true);
  await app.data.setUi('todayClub:' + app.todayKey, lbl);
  const target = todayTarget(app); const lr = DayEntry.lastRound(target);
  const g = { ...currentSpec(app), c: cur };
  await app.data.repo.updateMeta(target.id, (m) => ({ ...m, gears: GearLogic.applyClub(m.gears, g, lbl, lr) }));
  app.render();
  app.toast(unfinished ? `${last}순을 중단하고 활터를 ${lbl}(으)로 바꿨습니다` : `습사 활터: ${lbl}`);
}
async function stopRound(app, round, stop) {
  app.modal = null;
  const off = todayView(app).offset;
  const ok = await app.data.repo.stopRound(Date.now(), round - off, stop);
  app.render();
  if (stop) app.toast(ok ? `${round}순 습사를 중단했습니다 · 남은 칸은 X 처리` : '이 순은 중단할 수 없습니다');
  else app.toast(ok ? `${round}순 중단을 취소했습니다 · 이어서 입력할 수 있습니다` : '마지막 순만 중단을 취소할 수 있습니다');
}
async function askDeleteShot(app, round, arrow, fromPopup) {
  const s = todayView(app).session;
  if (!DayEntry.canDeleteShot(s, { round, arrow })) { if (SL.find(s, round, arrow)) app.toast('마지막 시만 길게 눌러 삭제할 수 있습니다'); return; }
  const ok = await app.confirm({ title: `${round}순 ${arrow}시를 삭제할까요?`, body: '마지막 시만 삭제됩니다. 서버에도 반영됩니다.', ok: '삭제', danger: true });
  if (ok) { app.modal = null; await enter(app, { round, arrow }, Edit.CLEAR); }
  else if (fromPopup) openCell(app, round, arrow);
}
async function askDeleteRound(app, round) {
  const s = todayView(app).session;
  if (!DayEntry.canDeleteRound(s, round)) { app.toast(`마지막 순(${DayEntry.lastRound(s)}순)만 삭제할 수 있습니다`); return; }
  const ok = await app.confirm({ title: `${round}순을 삭제할까요?`, body: '마지막 순만 삭제됩니다. 서버에도 반영됩니다.', ok: '삭제', danger: true });
  if (!ok) return;
  const off = todayView(app).offset;
  const r = await app.data.repo.deleteRoundToday(Date.now(), round - off);
  app.toast(r ? '삭제되었습니다' : '삭제할 기록이 없습니다');
}
export async function askResetToday(app) {
  const ok = await app.confirm({ title: '오늘 습사를 초기화할까요?', body: '당일습사 페이지와 홈 당일습사 카드의 오늘 기록이 모두 삭제됩니다. 오늘 쓴 습사일기와 활·화살 변경 이력도 함께 지워지며 서버에도 삭제가 반영됩니다.', ok: '초기화', danger: true });
  if (!ok) return;
  await app.data.repo.resetDay(Date.now()); app.view.shown = BASE_ROUNDS;
  app.toast('오늘 기록을 초기화했습니다');
}
function tapCell(app, round, arrow) {
  const v = todayView(app); const st = DayEntry.cellState(v.session, { round, arrow }, false, v.stopped);
  if (st === 'FILLED' || st === 'NEXT') openCell(app, round, arrow);
  else if (st === 'STOPPED') app.toast('중단된 칸입니다 · 순 번호를 눌러 중단 취소');
  else app.toast(lockedMessage(v.session, v.stopped));
}
/** 입력 칸 명령 실행. 입력·지우기면 폰처럼 진동(지우기 두 번·먼 미관중 길게·그 밖 짧게). */
function runCmd(app, c) {
  if (c.t === 'delete') buzz('DELETE'); else if (c.t === 'enter') buzz(c.edit?.t === 'miss' && c.edit.far ? 'FAR' : 'TAP');
  if (c.t === 'open') openCell(app, c.pos.round, c.pos.arrow);
  else if (c.t === 'say') app.toast(c.msg);
  else if (c.t === 'enter') enter(app, c.pos, c.edit);
  else if (c.t === 'delete') askDeleteShot(app, c.pos.round, c.pos.arrow, true);
}

// ---------------- 습사조건 항목 ----------------
function lastArrowIn(s, round) { const a = s.records.filter((r) => r.round === round).map((r) => r.arrow); return a.length ? Math.max(...a) : ARROWS; }
function condItems(app, date, readOnly) {
  let s, rc, gears;
  if (readOnly) { const c = combined(app, date); s = c.session; rc = c.roundCond; gears = c.gears; }
  else { const v = todayView(app); s = v.session; rc = v.roundCond; gears = todayMeta(app, v).gears; }
  const hist = app.data.cond(); const p = app.data.profile();
  const applied = Cond.appliedOnDay(hist, rc, s.records.map((r) => r.round));
  const clubOf = (round) => { const lg = GearLogic.clubAt(gears, round); if (lg) return lg; const a = applied.filter((x) => x.startingRound <= round).pop() || applied[0]; const sn = a?.entry?.snap; const t = sn ? sn.region + sn.club : ''; return t.trim() ? t : p.region + p.club; };
  let fb = null;
  if (!readOnly) { const sp = currentSpec(app); fb = { from: 1, ...sp }; }
  else { const sn = applied[0]?.entry?.snap; if (sn) { const b = { type: sn.bowType, cls: sn.bowClass, cm: sn.bowCm, power: sn.bowPower }; const a = { type: sn.arrowType, weight: sn.arrowWeight, length: sn.arrowLength, thick: sn.arrowThick ?? null }; fb = { from: 1, ...specOf(b, a) }; } }
  const g0 = gears.length ? gears : (fb ? [{ ...fb, from: 1 }] : []);
  let g = g0;
  if (g0.length) {
    const froms = Array.from(new Set(g0.map((e) => e.from).concat(applied.map((a) => a.startingRound).filter((x) => x > 1)))).sort((a, b) => a - b);
    g = [];
    froms.forEach((f) => { const base = g0.filter((e) => e.from <= f).pop() || g0[0]; const e = { ...base, from: f }; const prev = g[g.length - 1]; if (!prev || prev.bf !== e.bf || prev.af !== e.af || clubOf(prev.from) !== clubOf(f)) g.push(e); });
  }
  const lr = DayEntry.lastRound(s);
  return g.map((e, k) => {
    let end;
    if (k < g.length - 1) { const er = g[k + 1].from - 1; end = `${er}순 ${lastArrowIn(s, er)}시`; }
    else if (!readOnly) end = '현재';
    else { const lp = DayEntry.lastPosition(s); end = lp ? `${lp.round}순 ${lp.arrow}시` : `1순 ${ARROWS}시`; }
    return { seq: k + 1, range: `${e.from}순 1시 ~ ${end}`, club: clubOf(e.from), bow: GearText.entryBow(e), arrow: GearText.entryArrow(e), planned: !readOnly && k > 0 && GearLogic.isPlanned(e.from, lr) };
  });
}
const condLine = (c, sep) => [c.club, c.bow, c.arrow].filter(Boolean).join(sep);
function condItemView(c) {
  return h('div.cond-item', h('div', h('b.green', { text: `#${c.seq} [${c.range}]` }), c.planned ? h('span.sub', { text: ' (적용 예정)' }) : null), h('div.small', { text: condLine(c, ', ') }));
}
export function combined(app, date) {
  const l = app.sessionsOn(date).map((x) => x.session);
  return combineDay(date, l, app.data.repo.allMeta());
}

// ---------------- 화면 ----------------
export function render(app, date, readOnly) {
  let s, stopped, gears, diary, wxName;
  if (readOnly) {
    const c = combined(app, date); s = c.session; stopped = c.stopped; gears = c.gears; diary = c.diary;
    wxName = c.wx ? normWx(c.wx) : (s.weather ? wxFromWmo(s.weather.code, s.weather.windMs) : '맑음');
  } else {
    const v = todayView(app); s = v.session; const m = todayMeta(app, v); stopped = m.stopped; gears = m.gears; diary = m.diary;
    wxName = m.wx ? normWx(m.wx) : (s.weather ? wxFromWmo(s.weather.code, s.weather.windMs) : '맑음');
  }
  const f = dayFigures(date, s.records.length ? [s] : [], () => stopped);
  const shown = readOnly ? shownRounds(BASE_ROUNDS, s) : effShown(app, s);
  const detail = readOnly || !!app.data.ui('precise', false);
  const lr = DayEntry.lastRound(s);
  const top = [];
  if (readOnly) {
    top.push(warnBox('지난 기록은 보기만 가능합니다. 입력·수정은 당일만 할 수 있습니다.'));
    top.push(roCondBox(app, condItems(app, date, true)));
  } else {
    const g = gearState(app);
    top.push(h('div.row.gap',
      pickBox(app, Bow.short(g.b), g.bows.map(Bow.short), (t, i) => changeGearFrom(app, specOf(g.b, g.a), g.bows[i], g.a, true), { compact: true, title: '활 선택' }),
      pickBox(app, Arrow.short(g.a), g.arrows.map(Arrow.short), (t, i) => changeGearFrom(app, specOf(g.b, g.a), g.b, g.arrows[i], true), { compact: true, title: '화살 선택' })));
    const chg = GearLogic.changes(gears, lr);
    top.push(chg.length ? h('div.gearbox', chg.map((t) => h('div.gear-chg', { text: '↳ ' + t })))
      : h('div', { class: 'sub gear-note', text: '활·화살을 바꾸면 그날 습사조건에만 다음 순부터 적용되고(회원정보 기본값은 그대로), 변경 이력이 [습사조건]에 남습니다.' }));
    // 0.509: 습사 활터(현재 위치 판정·변경). 바꾸면 다음 순부터 적용, 쏘던 순은 중단 확인
    const tc = app.here.todayClub(app); const near = app.here.hereClub(app);
    top.push(h('div.club-row', pin(16), h('span.club-now', { text: '활터 ' + (tc || '미지정') }),
      near && near.label !== tc ? h('span.sub.small', { text: '현재 위치: ' + near.club.name }) : null,
      btn('활터 변경', () => openClubPick(app), { outlined: true, small: true })));
  }
  top.push(h('div.row.gap',
    readOnly ? null : btn('[습사조건]', () => app.openModal({ kind: 'cond', render: () => condDayModal(app, date, false) }), { outlined: true, small: true }),
    pickBox(app, wxName, WX_NAMES, (t) => setWeather(app, t), { compact: true, disabled: readOnly, title: '날씨', lead: wxIcon(wxName), iconOf: (t) => wxIcon(t), cols: 5 }),
    readOnly ? null : h('div.mode', ['단순', '상세'].map((t, i) => h('button', { type: 'button', class: (i === 1) === detail ? 'on' : '', onclick: () => app.data.setUi('precise', i === 1), text: t })))));

  const table = scoreTable(app, s, stopped, shown, detail, readOnly, GearLogic.roundLines(gears, app.here.homeLabel()), readOnly ? MAX_ROUND : lr);
  const summary = h('div.summary', h('div.sum-box', f.shots === 0 ? sub('기록 없음') : statA(f)),
    h('div.time-row', h('div.grow', { text: '습사시간 ' + SummaryFormat.practiceTime(f) }),
      readOnly ? null : btn('추가습사', () => { if (!DayEntry.canAddRounds(s, shown, stopped)) return; app.view.shown = Math.min(MAX_ROUND, shown + ADD_STEP); app.toast('3순이 추가되었습니다'); app.render(); }, { small: true, disabled: !DayEntry.canAddRounds(s, shown, stopped) })));
  return [pageHeader(app, readOnly ? '습사기록' : '당일습사', readOnly ? 'rec' : 'today', { back: true, sub: readOnly ? TodayFormat.mdWithDow(date) : null, help: readOnly ? null : () => helpModal(app) }),
    h('div.day', top, table, summary, diaryBox(app, diary, readOnly), copyright())];
}
function normWx(w) { return WX_NAMES.includes(w) ? w : '맑음'; }
function wxIcon(name) { return pathIcon(WX_ICONS[name] || WX_ICONS['맑음'], 18, '#1F5A3A', 1.7); }
async function setWeather(app, name) { const id = todayView(app).session.id; await app.data.repo.updateMeta(id, (m) => ({ ...m, wx: name })); }

function roCondBox(app, items) {
  if (!items.length) return h('div.ro-cond', sub('저장된 조건 이력이 없습니다.', 'small'));
  if (items.length < 2) return h('div.ro-cond', h('div.small', { text: condLine(items[0], ' · ') }));
  const open = !!app.view.condOpen;
  return h('div.ro-cond', h('button', { type: 'button', class: 'fold', onclick: () => { app.view.condOpen = !open; app.render(); } },
    h('span.small.grow', open ? `습사조건 ${items.length}건` : [condLine(items[0], ' · '), ' ', h('b', { text: `외 ${items.length - 1}건` })]), h('span.sub', { text: open ? '▴' : '▾' })),
  open ? items.map(condItemView) : null);
}

function scoreTable(app, s, stopped, shown, detail, readOnly, lines = {}, lastRound = 0) {
  const head = h('tr', h('th', { text: '순' }), [1, 2, 3, 4, 5].map((a) => h('th', { text: `${a}시` })), h('th', { text: '순점' }));
  const rows = [];
  for (let r = 1; r <= shown; r++) {
    // 0.510: 활터·활·화살이 바뀐 순 앞에 습사조건 한 줄
    if (lines[r]) rows.push(h('tr.club-line', h('td', { colspan: 7 }, pin(13), h('b', { text: ' ' + lines[r] }), r > lastRound ? h('span.sub', { text: ' · 다음 순부터' }) : null)));
    const st = stopped.includes(r); const mg = isMongi(s, r, stopped);
    const rh = h('th', { class: 'rh' + (st ? ' stopped' : ''), scope: 'row' }, h('div', { text: `${r}순` }), st ? h('div.stop-tag', { text: '중단' }) : null);
    if (!readOnly) tapOrLong(rh, () => { if (s.records.some((x) => x.round === r) || st) app.openModal({ kind: 'round', render: () => roundMenu(app, r) }); }, () => askDeleteRound(app, r));
    const cells = [];
    for (let a = 1; a <= ARROWS; a++) {
      const rec = SL.find(s, r, a); const cs = DayEntry.cellState(s, { round: r, arrow: a }, readOnly, stopped);
      if (cs === 'STOPPED') { cells.push(h('td', { class: 'c stop', onclick: () => app.toast('중단된 칸입니다' + (readOnly ? '' : ' · 순 번호를 눌러 중단 취소')), text: '✕' })); continue; }
      const td = h('td', { class: 'c ' + cs.toLowerCase(), 'aria-label': `${r}순 ${a}시` }, cellMark(cellView(rec, detail)));
      if (readOnly) td.addEventListener('click', () => app.toast('지난 기록은 보기만 가능합니다(입력·수정은 당일만)'));
      else tapOrLong(td, () => tapCell(app, r, a), rec ? () => askDeleteShot(app, r, a, false) : null);
      cells.push(td);
    }
    const sc = s.records.some((x) => x.round === r) ? String(SL.roundScore(s, r)) : '';
    rows.push(h('tr', { class: mg ? 'mongi' : '' }, rh, cells, h('td', { class: 'score' }, h('span', { text: sc }), mg ? seal(11) : null)));
  }
  const sums = [0, 0, 0, 0, 0]; s.records.filter((r) => r.hit).forEach((r) => sums[r.arrow - 1]++);
  const foot = h('tr.foot', h('th', { text: '합계' }), sums.map((n) => h('td', { text: String(n) })), h('td', { class: 'score', text: String(SL.totalHits(s)) }));
  return h('table', { class: 'score-table' }, h('thead', head), h('tbody', rows), h('tfoot', foot));
}
function cellMark(v) {
  if (!v) return null;
  if (v.dir) return arrowGlyph(v.dir, v.far, 20, '#111111');      // 앱 CellMark: 미관중은 검정(먼 미관중은 화살표 머리 2개)
  return h('span', { class: 'mark ' + (v.hit ? 'hit' : v.far ? 'far' : 'miss'), text: v.glyph });
}

function diaryBox(app, saved, readOnly) {
  if (readOnly) return h('div.diary', h('div.diary-t', { text: '습사일기' }), saved ? h('div', { class: 'diary-ro', text: saved }) : h('div', { class: 'placeholder', text: '작성된 일기가 없습니다' }));
  const v = app.view; if (v.diaryDay !== app.todayKey || v.diaryDraft == null || (!v.diaryEditing && v.diaryDraft !== saved)) { v.diaryDraft = saved; v.diaryDay = app.todayKey; }
  const counter = h('span.sub.small', { text: `${cpLen(v.diaryDraft)}/500자` });
  const save = async () => {
    v.diaryEditing = false; const t = cleanDiary(v.diaryDraft); v.diaryDraft = t;
    const id = todayView(app).session.id; const cur = app.data.repo.getMeta(id)?.diary || '';
    if (t !== cur) await app.data.repo.updateMeta(id, (m) => ({ ...m, diary: t }));
  };
  const ta = h('textarea', { class: 'field diary-in', rows: 4, placeholder: '오늘 습사를 기록해 보세요 (여러 줄, 최대 500자)', value: v.diaryDraft, 'aria-label': '습사일기',
    oninput: (e) => { v.diaryEditing = true; let t = e.target.value; if (cpLen(t) > 500) { t = cpTake(t, 500); e.target.value = t; } v.diaryDraft = t; counter.textContent = `${cpLen(t)}/500자`; },
    onblur: save });
  return h('div.diary', h('div.row.between', h('div.diary-t', { text: '습사일기' }), counter), ta);
}

// ---------------- 입력 팝업 ----------------
function openCell(app, round, arrow) { app.openModal({ kind: 'cell', round, arrow, render: () => cellPopup(app, round, arrow) }); }
function gridCellOf(r) { return r.hit ? 'C' : r.miss || null; }
function model(s, round, arrow, detail, stopped) {
  const last = DayEntry.lastIndex(s); const idx = DayEntry.index({ round, arrow }); const cur = SL.find(s, round, arrow);
  const recs = s.records.filter((r) => r.round === round).sort((a, b) => a.arrow - b.arrow);
  const badges = {}; recs.forEach((r) => { const g = gridCellOf(r); if (g) (badges[g] ||= []).push({ n: r.arrow, kind: r.hit ? 'H' : r.far ? 'F' : 'M' }); });
  const isStopped = stopped.includes(round);
  const chips = [1, 2, 3, 4, 5].map((a) => { const r = recs.find((x) => x.arrow === a); const v = cellView(r, detail);
    return { arrow: a, glyph: !r && isStopped ? '✕' : v?.glyph || (v?.dir ? null : '·'), dir: v?.dir, hit: !!r?.hit, far: !!r?.far, filled: !!r, current: a === arrow, isLast: !!r && DayEntry.index({ round, arrow: a }) === last, stoppedCell: !r && isStopped }; });
  const cont = idx >= last;
  const hint = (cont ? '5시까지 연속 입력, 5시를 입력하면 닫힙니다' : '선택하면 값이 수정되고 다음 시로 넘어갑니다(5시는 닫힘)') +
    '\n마지막 입력 칸 또는 위 진행 표시의 마지막 시를 길게 누르면 삭제·초기화 · ' + (detail ? '화살표' : '不') + '를 길게 누르면 먼 미관중(빨강)\n바깥을 누르면 닫힙니다 · 좌우로 밀면 이전/다음 시, 위아래로 밀면 순 이동';
  return { round, arrow, detail, chips, cur, isLast: !!cur && idx === last, badges, selected: cur ? gridCellOf(cur) : null, hint,
    simpleHit: recs.filter((r) => r.hit).map((r) => ({ n: r.arrow, kind: 'H' })), simpleMiss: recs.filter((r) => !r.hit).map((r) => ({ n: r.arrow, kind: r.far ? 'F' : 'M' })),
    mongi: isMongi(s, round, stopped), canStop: DayEntry.canStop(s, round, stopped), canUnstop: DayEntry.canUnstop(s, round, stopped) };
}
const P = (m) => ({ round: m.round, arrow: m.arrow });
function move(s, round, arrow, d, stopped, shown) {
  let nr = round, na = arrow + d; if (na > ARROWS) { nr++; na = 1; } if (na < 1) { nr--; na = ARROWS; }
  if (nr < 1 || nr > shown) return { t: 'say', msg: '이동할 수 없습니다' };
  const filled = !!SL.find(s, nr, na);
  if (!filled && stopped.includes(nr)) return { t: 'say', msg: '중단된 칸입니다' };
  const next = DayEntry.nextCell(s, stopped);
  if (!filled && (!next || DayEntry.index({ round: nr, arrow: na }) !== DayEntry.index(next))) return { t: 'say', msg: '앞 시부터 입력하세요' };
  return { t: 'open', pos: { round: nr, arrow: na } };
}
function moveRound(s, round, arrow, d, stopped, shown) {
  const nr = round + d; if (!d || nr < 1 || nr > shown) return { t: 'say', msg: '이동할 수 없습니다' };
  if (SL.find(s, nr, arrow)) return { t: 'open', pos: { round: nr, arrow } };
  const next = DayEntry.nextCell(s, stopped); if (next && next.round === nr) return { t: 'open', pos: next };
  const li = s.records.filter((r) => r.round === nr).map((r) => r.arrow); if (li.length) return { t: 'open', pos: { round: nr, arrow: Math.max(...li) } };
  return { t: 'say', msg: stopped.includes(nr) ? '중단된 순입니다' : '앞 순부터 입력하세요' };
}
function chipTap(s, m, a, stopped) {
  const p = { round: m.round, arrow: a }; const filled = !!SL.find(s, m.round, a);
  if (!filled && stopped.includes(m.round)) return { t: 'say', msg: '중단된 칸입니다' };
  const next = DayEntry.nextCell(s, stopped);
  return filled || (next && DayEntry.index(p) === DayEntry.index(next)) ? { t: 'open', pos: p } : { t: 'say', msg: '앞 시부터 입력하세요' };
}

function cellPopup(app, round, arrow) {
  const v = todayView(app); const s = v.session; const stopped = v.stopped; const shown = effShown(app, s); const detail = !!app.data.ui('precise', false);
  const m = model(s, round, arrow, detail, stopped); const run = (c) => runCmd(app, c);
  const dots = h('div.dots', m.chips.map((c) => {
    const el = h('button', { type: 'button', class: 'dot' + (c.current ? ' cur' : '') + (c.filled ? (c.hit ? ' hit' : c.far ? ' far' : ' miss') : '') + (c.stoppedCell ? ' stop' : ''), 'aria-label': `${c.arrow}시` },
      c.stoppedCell ? h('span', { text: '✕' }) : c.filled ? (c.dir ? arrowGlyph(c.dir, c.far, 22, '#fff') : h('span', { text: c.hit ? '中' : '不' })) : h('span', { text: String(c.arrow) }));
    return tapOrLong(el, () => run(chipTap(s, m, c.arrow, stopped)), () => run(c.isLast ? { t: 'delete', pos: { round, arrow: c.arrow } } : chipTap(s, m, c.arrow, stopped)));
  }));
  const stopBtn = m.canStop ? h('button', { type: 'button', class: 'stop-btn', onclick: () => stopRound(app, round, true), text: `${round}순 습사중단` })
    : m.canUnstop ? h('button', { type: 'button', class: 'stop-btn undo', onclick: () => stopRound(app, round, false), text: `${round}순 중단 취소` }) : null;
  const pad = detail ? detailPad(app, m, stopBtn) : simplePad(app, m, stopBtn);
  const box = h('div', { class: 'modal cell-pop', role: 'dialog', 'aria-modal': 'true', onclick: (e) => e.stopPropagation() },
    h('div.pop-head',
      h('button', { type: 'button', class: 'mv', 'aria-label': '이전 시', onclick: () => run(move(s, round, arrow, -1, stopped, shown)), text: '−' }),
      h('div.pop-title', h('b', { text: `${round}순 ${arrow}시` })),
      h('button', { type: 'button', class: 'mv', 'aria-label': '다음 시', onclick: () => run(move(s, round, arrow, 1, stopped, shown)), text: '+' }),
      h('button', { type: 'button', class: 'icon-btn help', 'aria-label': '입력 도움말', onclick: () => app.toast(m.hint, 6000) }, icon('help', 20, '#2C5A3F', 1.9))),
    dots, pad);
  onSwipe(box, (dx, dy) => {
    if (Math.abs(dx) >= Math.abs(dy)) run(move(s, round, arrow, dx < 0 ? 1 : -1, stopped, shown));
    else run(moveRound(s, round, arrow, dy < 0 ? 1 : -1, stopped, shown));
  }, 50);
  return h('div', { class: 'backdrop', onclick: () => app.closeModal() }, box);
}
function badgeRow(list, size = 19) { return h('div.badges', list.map((b) => badgeDot(b, size))); }
function simplePad(app, m, stopBtn) {
  const run = (c) => runCmd(app, c);
  const side = (mark, mono, badges, seal_, onTap, onLong, lbl) => tapOrLong(h('button', { type: 'button', class: 'simple-side' + (m.cur && ((mark === 'O') === !!m.cur.hit) ? ' sel' : ''), 'aria-label': lbl },
    h('div.tw', targetSvg({ mono, mark: mark === 'O' ? 'O' : null }), mark === 'X' ? h('span', { class: 'big-x', text: '不' }) : null, seal_ ? h('span.seal-c', seal(46)) : null, seal_ ? null : h('div.tw-badges', badgeRow(badges, 24)))), onTap, onLong);
  return h('div.simple',
    h('div.simple-two',
      side('O', false, m.simpleHit, m.mongi, () => run({ t: 'enter', pos: P(m), edit: Edit.HIT }), () => run(m.isLast && m.cur?.hit ? { t: 'delete', pos: P(m) } : { t: 'enter', pos: P(m), edit: Edit.HIT }), '관중(中)'),
      side('X', true, m.simpleMiss, false, () => run({ t: 'enter', pos: P(m), edit: Edit.miss(null, false) }), () => run(m.isLast && m.cur && !m.cur.hit ? { t: 'delete', pos: P(m) } : { t: 'enter', pos: P(m), edit: Edit.miss(null, true) }), '미관중(不) · 길게 누르면 먼 미관중')),
    stopBtn ? h('div.center', stopBtn) : null);
}
function detailPad(app, m, stopBtn) {
  const run = (c) => runCmd(app, c);
  const order = ['NW', 'N', 'NE', 'W', 'C', 'E', 'SW', 'S', 'SE'];
  const grid = h('div.dgrid', order.map((c, k) => {
    const sel = m.selected === c; const isC = c === 'C'; const list = m.badges[c] || [];
    // 앱 DetailPad: 방향 칸은 흰 바탕·얇은 테두리, 화살표는 기록이 있으면 빨강·없으면 회색(먼 미관중이면 머리 2개). 가운데는 과녁이 칸을 채운다.
    const el = h('button', { type: 'button', class: 'dcell' + (isC ? ' center' : '') + (k >= 3 && k <= 5 ? ' mid' : ''), 'aria-label': isC ? '관중(中)' : `미관중 ${c}` },
      isC ? [targetSvg({ mark: null }), m.mongi ? h('span.seal-c', seal(40)) : null] : arrowGlyph(c, sel && !!m.cur?.far, 30, list.length ? '#D93025' : '#7B878E'),
      isC && m.mongi ? null : badgeRow(list, 18));
    return tapOrLong(el, () => run({ t: 'enter', pos: P(m), edit: isC ? Edit.HIT : Edit.miss(c, false) }),
      () => run(m.isLast && m.selected === c ? { t: 'delete', pos: P(m) } : { t: 'enter', pos: P(m), edit: isC ? Edit.HIT : Edit.miss(c, true) }));
  }));
  return h('div.detail', grid, h('div.row.gap.center', btn('不(방향 없음)', () => run({ t: 'enter', pos: P(m), edit: Edit.miss(null, false) }), { outlined: true, small: true }), stopBtn));
}

function roundMenu(app, round) {
  const v = todayView(app); const s = v.session; const stopped = v.stopped; const last = DayEntry.lastRound(s);
  const k = s.records.filter((r) => r.round === round).length; const isStopped = stopped.includes(round);
  const canStop = DayEntry.canStop(s, round, stopped), canUn = DayEntry.canUnstop(s, round, stopped);
  const note = round !== last ? `마지막으로 습사한 순(${last}순)만 중단·중단 취소·삭제할 수 있습니다.` : isStopped ? '중단된 순입니다. 취소하면 남은 칸에 이어서 입력할 수 있습니다.'
    : k >= ARROWS ? '5시를 모두 쏜 순은 중단 대상이 아닙니다.' : '활이 뒤집어지는 등 도중에 멈춘 순을 중단합니다. 쏜 화살 기록은 유지되고 남은 칸은 X·회색 처리됩니다.';
  return modalFrame(app, () => app.closeModal(), h('div.row', h('b.m-title', { text: `${round}순` }), sub(`  ${k}시 입력` + (isStopped ? ' · 습사 중단됨' : ''))), sub(note, 'm-body'),
    h('div.col.gap', btn(`${round}순 습사 중단`, () => stopRound(app, round, true), { outlined: true, full: true, disabled: !canStop }),
      isStopped ? btn('중단 취소', () => stopRound(app, round, false), { outlined: true, full: true, disabled: !canUn }) : null,
      btn(`${round}순 삭제`, () => { app.closeModal(); askDeleteRound(app, round); }, { outlined: true, danger: true, full: true, disabled: !DayEntry.canDeleteRound(s, round) }),
      btn('닫기', () => app.closeModal(), { full: true })));
}
function condDayModal(app, date, readOnly) {
  const items = condItems(app, date, readOnly);
  return modalFrame(app, () => app.closeModal(), h('div.row', h('b.m-title', { text: '[습사조건]' }), sub('  ' + date)),
    items.length ? items.map(condItemView) : sub('저장된 조건 이력이 없습니다. 회원정보에서 조건을 저장하세요.'), sub('바깥을 누르면 닫힙니다', 'center small'));
}
function helpModal(app) {
  app.openModal({ kind: 'help', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '당일습사 도움말' }),
    h('ul.help', ['노란 칸(다음 칸)을 눌러 입력합니다. 단순=관중/미관중, 상세=과녁 주변 8방향으로 빗나간 방향까지 기록합니다.',
      '입력 팝업에서 좌우로 밀면 이전·다음 시, 위아래로 밀면 이전·다음 순으로 이동합니다.',
      '미관중(不)·화살표를 길게 누르면 먼 미관중(빨강)으로 기록합니다.',
      '마지막으로 입력한 칸을 길게 누르면 삭제할 수 있습니다. 순 번호를 누르면 습사 중단·삭제 메뉴가 열립니다.',
      '9순을 모두 쏘면 [추가습사]로 3순씩 늘릴 수 있습니다.',
      '입력한 기록은 먼저 이 기기에 저장되고, 인터넷이 연결되면 서버로 보냅니다.'].map((t) => h('li', { text: t }))),
    h('div.m-actions', btn('닫기', () => app.closeModal()))) });
}
export { condDayModal, BASE_ROUNDS };
