// 도메인 규칙: core/domain, phone/data 의 Kotlin 코드를 그대로 옮긴 순수 로직.
import { kd, halfUp1, fmtAvg, cleanText, cpLen, cpTake, take, stripCtl, sha256, randomId, dayKey, parseDay, isoDow, addDays, keyOf, daysIn, koCompare, pad2, hm } from './util.js';

export const MAX_ROUND = 99;
export const ARROWS = 5;
export const MISS_DIRS = ['NW', 'N', 'NE', 'W', 'E', 'SW', 'S', 'SE'];
export const GLYPH = { NW: '↖', N: '↑', NE: '↗', W: '←', E: '→', SW: '↙', S: '↓', SE: '↘' };

// ---------------- 세션 JSON ----------------
export function sortRecs(list) { return list.slice().sort((a, b) => a.round - b.round || a.arrow - b.arrow); }
function plausibleWeather(w) {
  return w && Number.isInteger(w.code) && w.code >= 0 && w.code <= 99 && Number.isFinite(w.tempC) && w.tempC >= -90 && w.tempC <= 60 &&
    Number.isFinite(w.windDeg) && w.windDeg >= 0 && w.windDeg <= 360 && Number.isFinite(w.windMs) && w.windMs >= 0 && w.windMs <= 120;
}
export const Weather = { plausible: plausibleWeather };
/** 서버·저장소에서 받은 객체를 세션으로(깨지면 null). */
export function parseSession(o) {
  try {
    if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !Number.isFinite(Number(o.startedAt)) || !Array.isArray(o.records)) return null;
    const records = o.records.map((r) => {
      if (!Number.isInteger(r.round) || !Number.isInteger(r.arrow) || typeof r.hit !== 'boolean') throw new Error('bad');
      const miss = r.miss == null ? null : (MISS_DIRS.includes(r.miss) ? r.miss : (() => { throw new Error('bad dir'); })());
      const rec = { round: r.round, arrow: r.arrow, hit: r.hit, miss, far: r.far === true };
      const at = Number(r.at);
      if (Number.isFinite(at) && at > 0) rec.at = at;
      return rec;
    });
    const s = { id: o.id, startedAt: Number(o.startedAt), records };
    if (o.weather && typeof o.weather === 'object') {
      const w = { code: Number(o.weather.code), tempC: Number(o.weather.tempC), windDeg: Number(o.weather.windDeg), windMs: Number(o.weather.windMs) };
      if (plausibleWeather(w)) s.weather = w;
    }
    return s;
  } catch (e) { return null; }
}
/** 세션 -> 저장/전송 JSON 객체(키 순서 고정: Kotlin SessionJson과 같은 모양). */
export function sessionJson(s) {
  const o = { id: s.id, startedAt: s.startedAt, records: s.records.map((r) => { const x = { round: r.round, arrow: r.arrow, hit: r.hit, miss: r.miss ?? null, far: !!r.far }; if (r.at) x.at = r.at; return x; }) };
  if (s.weather) o.weather = { code: s.weather.code, tempC: s.weather.tempC, windDeg: s.weather.windDeg, windMs: s.weather.windMs };
  return o;
}
export function canon(s) { return { ...s, records: sortRecs(s.records) }; }
export function sameRecs(a, b) { return JSON.stringify(sessionJson(canon(a)).records) === JSON.stringify(sessionJson(canon(b)).records); }

// ---------------- SessionLogic ----------------
export const SL = {
  find(s, round, arrow) { return s.records.find((r) => r.round === round && r.arrow === arrow) || null; },
  record(s, r) { return { ...s, records: sortRecs(s.records.filter((x) => !(x.round === r.round && x.arrow === r.arrow)).concat([r])) }; },
  remove(s, round, arrow) { return { ...s, records: s.records.filter((x) => !(x.round === round && x.arrow === arrow)) }; },
  totalHits(s) { return s.records.filter((r) => r.hit).length; },
  roundScore(s, round) { return s.records.filter((r) => r.round === round && r.hit).length; },
  averageShots(hits, entered) { return entered === 0 ? 0 : halfUp1(hits * ARROWS, entered); },
  isMongi(s, round) { const r = s.records.filter((x) => x.round === round); return r.length === ARROWS && r.every((x) => x.hit); },
};

// ---------------- 편집 ----------------
/** e: {t:'clear'} | {t:'hit'} | {t:'miss', dir:null|'N'.., far:bool} */
export const Edit = { CLEAR: { t: 'clear' }, HIT: { t: 'hit' }, miss: (dir, far) => ({ t: 'miss', dir: dir ?? null, far: !!far }) };
export function applyEdit(s, round, arrow, e) {
  if (round < 1 || round > MAX_ROUND || arrow < 1 || arrow > ARROWS) return null;
  const at = SL.find(s, round, arrow)?.at;
  if (e.t === 'clear') return SL.remove(s, round, arrow);
  const rec = e.t === 'hit' ? { round, arrow, hit: true, miss: null, far: false } : { round, arrow, hit: false, miss: e.dir, far: e.far };
  if (at) rec.at = at;
  return SL.record(s, rec);
}
export const SessionMerge = {
  isSafeId(id) { return typeof id === 'string' && id.length > 0 && id.length <= 64 && /^[A-Za-z0-9_-]+$/.test(id); },
  isValid(s) {
    const keys = new Set();
    for (const r of s.records) {
      if (r.round < 1 || r.round > MAX_ROUND || r.arrow < 1 || r.arrow > ARROWS) return false;
      const k = r.round * 10 + r.arrow; if (keys.has(k)) return false; keys.add(k);
    }
    return true;
  },
};

// ---------------- SessionMeta ----------------
export function cleanDiary(raw) {
  const t = stripCtl(String(raw ?? '').replace(/\r/g, ''), true).trim();
  return cpTake(t, 500).trim();
}
export function emptyMeta() { return { place: '', note: '', roundCond: {}, diary: '', stopped: [], gears: [], wx: '' }; }
export function sanitizeMeta(m) {
  m = m || {};
  const rc = {};
  Object.keys(m.roundCond || {}).map(Number).filter((r) => r >= 1 && r <= 99).sort((a, b) => a - b).forEach((r) => { const s = Number(m.roundCond[r]); if (Number.isInteger(s) && s >= 1) rc[r] = s; });
  const stopped = Array.from(new Set((m.stopped || []).map(Number).filter((r) => Number.isInteger(r) && r >= 1 && r <= 99))).sort((a, b) => a - b);
  const gears = (m.gears || []).filter((g) => g && Number.isInteger(g.from) && g.from >= 1 && g.from <= 99)
    .map((g) => ({ from: g.from, b: String(g.b ?? ''), bf: String(g.bf ?? ''), a: String(g.a ?? ''), af: String(g.af ?? ''), c: take(String(g.c ?? ''), 40) }))   // 0.509 c = 그 순부터 습사한 활터
    .sort((a, b) => a.from - b.from);
  return {
    place: take(cleanText(m.place, false), 30), note: take(cleanText(m.note, true), 200), roundCond: rc,
    diary: cleanDiary(m.diary), stopped, gears, wx: take(cleanText(m.wx, false), 10),
  };
}
export function metaIsEmpty(m) { return !m || (!m.place && !m.note && Object.keys(m.roundCond || {}).length === 0 && !m.diary && !(m.stopped || []).length && !(m.gears || []).length && !m.wx); }
export function metaEq(a, b) { return JSON.stringify(sanitizeMeta(a)) === JSON.stringify(sanitizeMeta(b)); }

// ---------------- DayEntry ----------------
export const DayEntry = {
  sessionId(dk) { return 'phone-' + dk.replace(/-/g, ''); },
  index(p) { return (p.round - 1) * ARROWS + (p.arrow - 1); },
  fromIndex(i) { return { round: Math.floor(i / ARROWS) + 1, arrow: (i % ARROWS) + 1 }; },
  lastIndex(s) { let m = -1; for (const r of s.records) m = Math.max(m, (r.round - 1) * ARROWS + (r.arrow - 1)); return m; },
  lastPosition(s) { const i = DayEntry.lastIndex(s); return i >= 0 ? DayEntry.fromIndex(i) : null; },
  nextCell(s, stopped = []) {
    let n = DayEntry.lastIndex(s) + 1;
    while (n < MAX_ROUND * ARROWS && stopped.includes(Math.floor(n / ARROWS) + 1)) n = (Math.floor(n / ARROWS) + 1) * ARROWS;
    return n >= MAX_ROUND * ARROWS ? null : DayEntry.fromIndex(n);
  },
  cellState(s, p, readOnly, stopped = []) {
    const filled = SL.find(s, p.round, p.arrow) != null;
    const next = DayEntry.nextCell(s, stopped);
    if (!filled && stopped.includes(p.round)) return 'STOPPED';
    if (readOnly) return 'READ_ONLY';
    if (filled) return 'FILLED';
    if (next && DayEntry.index(p) === DayEntry.index(next)) return 'NEXT';
    return 'LOCKED';
  },
  lastRound(s) { let m = 0; for (const r of s.records) m = Math.max(m, r.round); return m; },
  canStop(s, round, stopped) { const k = s.records.filter((r) => r.round === round).length; return round === DayEntry.lastRound(s) && k >= 1 && k <= ARROWS - 1 && !stopped.includes(round); },
  canUnstop(s, round, stopped) { return round === DayEntry.lastRound(s) && stopped.includes(round); },
  canAddRounds(s, shown, stopped = []) {
    if (shown < 9 || shown >= MAX_ROUND) return false;
    for (let r = 1; r <= shown; r++) if (!stopped.includes(r) && s.records.filter((x) => x.round === r).length !== ARROWS) return false;
    return true;
  },
  /** 반환: {ok:true, session, next:{t:'advance'|'close'|'stay', pos}} | {ok:false, reason} */
  apply(s, pos, e, nowMs, stopped = []) {
    if (pos.round < 1 || pos.round > MAX_ROUND || pos.arrow < 1 || pos.arrow > ARROWS) return { ok: false, reason: 'OUT_OF_RANGE' };
    const existing = SL.find(s, pos.round, pos.arrow);
    if (!existing && stopped.includes(pos.round)) return { ok: false, reason: 'STOPPED_ROUND' };
    const last = DayEntry.lastIndex(s); const idx = DayEntry.index(pos);
    if (e.t === 'clear') {
      if (!existing) return { ok: false, reason: 'NOTHING_TO_DELETE' };
      if (idx !== last) return { ok: false, reason: 'NOT_LAST' };
      return { ok: true, session: SL.remove(s, pos.round, pos.arrow), next: { t: 'stay', pos } };
    }
    if (!existing) { const n = DayEntry.nextCell(s, stopped); if (!n || idx !== DayEntry.index(n)) return { ok: false, reason: 'SKIPPED_CELL' }; }
    const at = existing?.at ?? nowMs;
    const rec = e.t === 'hit' ? { round: pos.round, arrow: pos.arrow, hit: true, miss: null, far: false, at } : { round: pos.round, arrow: pos.arrow, hit: false, miss: e.dir, far: e.far, at };
    const cont = idx >= last;
    const hasNext = pos.arrow < ARROWS && (SL.find(s, pos.round, pos.arrow + 1) != null || (cont && !stopped.includes(pos.round)));
    return { ok: true, session: SL.record(s, rec), next: hasNext ? { t: 'advance', pos: { round: pos.round, arrow: pos.arrow + 1 } } : { t: 'close' } };
  },
  canDeleteRound(s, round) { return round === DayEntry.lastRound(s) && s.records.some((r) => r.round === round); },
  canDeleteShot(s, pos) { return SL.find(s, pos.round, pos.arrow) != null && DayEntry.index(pos) === DayEntry.lastIndex(s); },
  deleteRound(s, round) { return { ...s, records: sortRecs(s.records.filter((r) => r.round !== round).map((r) => r.round > round ? { ...r, round: r.round - 1 } : r)) }; },
  shiftStopped(st, d) { return Array.from(new Set(st.filter((x) => x !== d).map((x) => x > d ? x - 1 : x))).sort((a, b) => a - b); },
  shiftGears(g, d) { if (!g.length) return g; return GearLogic.normalize(g.map((e, i) => i === 0 ? e : { ...e, from: e.from > d ? e.from - 1 : e.from })); },
  shiftRoundCond(rc, d) { const o = {}; for (const k of Object.keys(rc)) { const r = Number(k); if (r === d) continue; o[r > d ? r - 1 : r] = rc[k]; } return o; },
};

// ---------------- TodayRoute ----------------
export const TodayRoute = {
  pickTarget(list, get = (x) => x) {
    const withRec = list.filter((x) => get(x).records.length > 0);
    const pool = withRec.length ? withRec : list;
    let best = null; for (const x of pool) if (!best || get(x).startedAt > get(best).startedAt) best = x;
    return best;
  },
  view(today, target, metas) {
    const tm = metas[target.id];
    const older = today.filter((s) => s.id !== target.id && s.records.length > 0).sort((a, b) => a.startedAt - b.startedAt);
    if (!older.length) return { session: target, roundCond: { ...(tm?.roundCond || {}) }, stopped: (tm?.stopped || []).slice(), offset: 0, older: {} };
    const recs = []; const rc = {}; const stop = new Set(); const map = {}; let n = 0;
    for (const s of older) {
      const m = metas[s.id];
      const rounds = Array.from(new Set(s.records.map((r) => r.round))).sort((a, b) => a - b);
      for (const r of rounds) {
        n++;
        s.records.filter((x) => x.round === r).forEach((x) => recs.push({ ...x, round: n }));
        if (m?.roundCond?.[r] != null) rc[n] = m.roundCond[r];
        if (m?.stopped?.includes(r)) stop.add(n);
        map[n] = { id: s.id, round: r };
      }
    }
    const off = n;
    target.records.forEach((x) => recs.push({ ...x, round: x.round + off }));
    Object.keys(tm?.roundCond || {}).forEach((k) => { rc[Number(k) + off] = tm.roundCond[k]; });
    (tm?.stopped || []).forEach((x) => stop.add(x + off));
    const s = { id: target.id, startedAt: target.startedAt, records: sortRecs(recs) };
    if (target.weather) s.weather = target.weather;
    return { session: s, roundCond: rc, stopped: Array.from(stop).sort((a, b) => a - b), offset: off, older: map };
  },
};

// ---------------- RoundDiff ----------------
export const RoundDiff = {
  byRound(s) { const m = {}; if (!s) return m; for (const r of s.records) (m[r.round] ||= []).push(r); for (const k of Object.keys(m)) m[k].sort((a, b) => a.arrow - b.arrow); return m; },
  changed(old, nw) {
    const a = RoundDiff.byRound(old), b = RoundDiff.byRound(nw);
    const keys = new Set([...Object.keys(a), ...Object.keys(b)].map(Number));
    return Array.from(keys).filter((k) => JSON.stringify(a[k] || null) !== JSON.stringify(b[k] || null)).sort((x, y) => x - y);
  },
  isComplete(s, round, stopped) { const n = s ? s.records.filter((r) => r.round === round).length : 0; return n === 0 || n >= ARROWS || stopped.includes(round); },
  split(s, changed, stopped) { const done = changed.filter((r) => RoundDiff.isComplete(s, r, stopped)); return [done, changed.filter((r) => !done.includes(r))]; },
  roundsJson(s, rounds) {
    const by = RoundDiff.byRound(s); const out = {};
    Array.from(new Set(rounds)).sort((a, b) => a - b).forEach((r) => { out[String(r)] = (by[r] || []).map((x) => { const o = { round: x.round, arrow: x.arrow, hit: x.hit, miss: x.miss ?? null, far: !!x.far }; if (x.at) o.at = x.at; return o; }); });
    return out;
  },
  parseRounds(o) {
    const out = {};
    if (!o || typeof o !== 'object') return out;
    for (const k of Object.keys(o)) {
      const r = Number(k); if (!Number.isInteger(r) || !Array.isArray(o[k])) continue;
      out[r] = o[k].map((x) => parseSession({ id: 'x', startedAt: 0, records: [x] })?.records?.[0]).filter((x) => x && x.round === r);
    }
    return out;
  },
  merge(local, server, keep) {
    const recs = server.records.filter((r) => !keep.includes(r.round)).concat(local.records.filter((r) => keep.includes(r.round)));
    const s = { id: server.id, startedAt: server.startedAt > 0 ? server.startedAt : local.startedAt, records: sortRecs(recs) };
    const w = local.weather || server.weather; if (w) s.weather = w;
    return s;
  },
};

// ---------------- 활·화살 ----------------
export const BOW_CLASSES = [
  { label: '단궁', min: 100, max: 109 }, { label: '중궁', min: 110, max: 114 }, { label: '중장궁', min: 115, max: 119 },
  { label: '장궁', min: 120, max: 124 }, { label: '장장궁', min: 125, max: 129 }, { label: '특장궁', min: 130, max: 140 },
];
export const bowClass = (label) => BOW_CLASSES.find((c) => c.label === label) || null;
export const clampCls = (cls, cm) => Math.min(cls.max, Math.max(cls.min, Math.round(cm)));
export const adjustOnChange = (cls, cm) => (cm >= cls.min && cm <= cls.max) ? cm : Math.round((cls.min + cls.max) / 2);
export const Opt = {
  GRIPS: ['암깍지', '수깍지'], HANDS: ['좌궁', '우궁'], BOW_TYPES: ['개량궁', '각궁'], ARROW_TYPES: ['개량시', '죽시'], GENDERS: ['남', '여'],
  DAN_MAX: 9, MYUNG_MIN_DAN: 5, HEIGHT: [140, 200], BOW_POWER: [30, 80], WEIGHT: [4, 20], LENGTH: [24, 29.5], THICK: [5, 10], BAMBOO: '죽시',
};
export function snapHalf(v, lo, hi, fb) { v = Number(v); if (!Number.isFinite(v)) return fb; return Math.round(Math.min(hi, Math.max(lo, v)) * 2) / 2; }
export function snapThick(type, v) { if (type !== Opt.BAMBOO || v == null || !Number.isFinite(Number(v))) return null; return Math.round(Math.min(10, Math.max(5, Number(v))) * 10) / 10; }
export function lengthLabel(chi, spaced = false) {
  const halves = Math.round(chi * 2); const whole = Math.floor(halves / 2); const sp = spaced ? ' ' : '';
  return `${Math.floor(whole / 10)}자${sp}${whole % 10}치` + (halves % 2 === 1 ? `${sp}5푼` : '');
}
export const GearText = {
  bowLabel(type, clsLabel, power) { return `${type}(${clsLabel}) ${power} lb`; },
  lengthCode(l) { return Math.round(l * 10) - 200; },
  weightCode(w) { return Math.round(w * 10); },
  arrowLabel(type, w, l, th) { return `${type} ${GearText.lengthCode(l)} x ${GearText.weightCode(w)}` + (type === Opt.BAMBOO && th != null ? ` (굵기 ${Number.isInteger(th) ? th : th}mm)` : ''); },
  bowFromFull(bf, fb) {
    const m = /^(\S+) (\S+) (\d+)cm (\d+)파운드$/.exec(String(bf).trim()); if (!m) return fb;
    if (!bowClass(m[2])) return fb; return GearText.bowLabel(m[1], m[2], Number(m[4]));
  },
  arrowFromFull(af, fb) {
    const m = /^(\S+) ([0-9.]+)돈 (\d+)자 ?(\d+)치(?: ?(\d+)푼)?(?: 굵기 ([0-9.]+))?$/.exec(String(af).trim()); if (!m) return fb;
    const w = Number(m[2]); if (!Number.isFinite(w)) return fb;
    const len = Number(m[3]) * 10 + Number(m[4]) + (m[5] ? 0.5 : 0);
    const th = m[6] ? Number(m[6]) : null;
    return GearText.arrowLabel(m[1], w, len, th);
  },
  entryBow(e) { return GearText.bowFromFull(e.bf, e.b); },
  entryArrow(e) { return GearText.arrowFromFull(e.af, e.a); },
  splitBow(label) { const m = /^(.*? )(\d+ lb)$/.exec(label); return m ? [m[1], m[2], ''] : [label, '', '']; },
  splitArrow(label) { const m = /^(\S+ )(-?\d+ x \d+)(.*)$/.exec(label); return m ? [m[1], m[2], m[3]] : [label, '', '']; },
};
/** 활 사양 {type, cls(label), cm, power} */
export const Bow = {
  short: (b) => GearText.bowLabel(b.type, b.cls, b.power),
  full: (b) => `${b.type} ${b.cls} ${b.cm}cm ${b.power}파운드`,
  eq: (a, b) => a && b && a.type === b.type && a.cls === b.cls && a.cm === b.cm && a.power === b.power,
};
/** 화살 사양 {type, weight, length(치), thick|null} */
export const Arrow = {
  short: (a) => GearText.arrowLabel(a.type, a.weight, a.length, a.thick),
  full: (a) => `${a.type} ${Number.isInteger(a.weight) ? a.weight : a.weight}돈 ${lengthLabel(a.length, true)}` + (a.thick != null ? ` 굵기 ${kd(a.thick)}` : ''),
  eq: (a, b) => a && b && a.type === b.type && a.weight === b.weight && a.length === b.length && (a.thick ?? null) === (b.thick ?? null),
};
export const GearLogic = {
  bowOf: (p) => ({ type: p.bowType, cls: p.bowClass, cm: p.bowCm, power: p.bowPower }),
  arrowOf: (p) => ({ type: p.arrowType, weight: p.arrowWeight, length: p.arrowLength, thick: p.arrowThick ?? null }),
  withBow: (p, b) => ({ ...p, bowType: b.type, bowClass: b.cls, bowCm: b.cm, bowPower: b.power }),
  withArrow: (p, a) => ({ ...p, arrowType: a.type, arrowWeight: a.weight, arrowLength: a.length, arrowThick: a.thick ?? null }),
  bowOptions(p, hist) { return distinctBy([GearLogic.bowOf(p)].concat(hist.slice().reverse().map((e) => ({ type: e.snap.bowType, cls: e.snap.bowClass, cm: e.snap.bowCm, power: e.snap.bowPower }))), Bow.full); },
  arrowOptions(p, hist) { return distinctBy([GearLogic.arrowOf(p)].concat(hist.slice().reverse().map((e) => ({ type: e.snap.arrowType, weight: e.snap.arrowWeight, length: e.snap.arrowLength, thick: e.snap.arrowThick ?? null }))), Arrow.full); },
  nextFrom: (lr) => lr <= 0 ? 1 : lr + 1,
  normalize(list) {
    const out = [];
    list.slice().sort((a, b) => a.from - b.from).forEach((e) => {
      if (out.length && out[out.length - 1].from === e.from) out.pop();
      if (!out.length || out[out.length - 1].bf !== e.bf || out[out.length - 1].af !== e.af || (out[out.length - 1].c || '') !== (e.c || '')) out.push(e);
    });
    if (out.length && out[0].from !== 1) out[0] = { ...out[0], from: 1 };
    return out;
  },
  applyChange(list, old, nw, lastRound) {
    const base = list.length ? list : [{ from: 1, b: old.b, bf: old.bf, a: old.a, af: old.af, c: old.c || '' }];
    const from = GearLogic.nextFrom(lastRound);
    const kept = base.filter((e) => e.from < from);
    const prev = kept[kept.length - 1];
    // 0.509: 활터(c)는 장비 변경과 무관하게 이어받는다(예약된 활터 변경이 있으면 그것)
    const later = base.filter((e) => e.from >= from); const club = nw.c || (later.length ? later[later.length - 1].c : prev?.c) || old.c || '';
    if (!prev) kept.push({ from: 1, b: nw.b, bf: nw.bf, a: nw.a, af: nw.af, c: club });
    else if (prev.bf !== nw.bf || prev.af !== nw.af || (prev.c || '') !== club) kept.push({ from, b: nw.b, bf: nw.bf, a: nw.a, af: nw.af, c: club });
    return (!list.length && lastRound <= 0) ? [] : GearLogic.normalize(kept);
  },
  /** 0.509: 습사 활터를 바꿨을 때의 새 이력(장비는 그대로, 다음 순부터 활터만). 아직 한 발도 안 쐈으면 이력을 남기지 않는다. */
  applyClub(list, old, club, lastRound) {
    if (!list.length && lastRound <= 0) return [];
    const base = list.length ? list : [{ from: 1, b: old.b, bf: old.bf, a: old.a, af: old.af, c: old.c || '' }];
    const from = GearLogic.nextFrom(lastRound);
    const kept = base.filter((e) => e.from < from); const prev = kept[kept.length - 1] || base[0];
    const later = base.filter((e) => e.from >= from); const g = later.length ? later[later.length - 1] : prev;
    kept.push({ from, b: g.b, bf: g.bf, a: g.a, af: g.af, c: club });
    return GearLogic.normalize(kept);
  },
  gearAt: (list, round) => list.filter((e) => e.from <= round).pop() || null,
  clubAt: (list, round) => GearLogic.gearAt(list, round)?.c || '',
  /** 0.510: 순 앞에 넣는 습사조건 한 줄(활터·활·화살이 바뀐 것만). 순 번호 -> 문장. */
  roundLines(list, home) {
    const o = {};
    for (let k = 1; k < list.length; k++) {
      const p = list[k - 1], c = list[k]; const parts = [];
      const pc = p.c || home, cc = c.c || home;
      if (pc !== cc && cc) parts.push(`활터 ${pc} → ${cc}`);
      const bc = p.bf !== c.bf, ac = p.af !== c.af;
      if (bc || ac) parts.push(`활 ${bc ? `${GearText.entryBow(p)} → ${GearText.entryBow(c)}` : GearText.entryBow(c)} / 화살 ${ac ? `${GearText.entryArrow(p)} → ${GearText.entryArrow(c)}` : GearText.entryArrow(c)}`);
      if (parts.length) o[c.from] = parts.join(' · ');
    }
    return o;
  },
  isPlanned: (from, lr) => from > lr,
  changes(list, lr) {
    const o = [];
    for (let k = 1; k < list.length; k++) {
      const p = list[k - 1], c = list[k];
      const t = `(${c.from}순부터${GearLogic.isPlanned(c.from, lr) ? ' · 적용 예정' : ''})`;
      if (p.bf !== c.bf) o.push(`활 ${GearText.entryBow(p)} → ${GearText.entryBow(c)} ${t}`);
      if (p.af !== c.af) o.push(`화살 ${GearText.entryArrow(p)} → ${GearText.entryArrow(c)} ${t}`);
    }
    return o;
  },
};
function distinctBy(list, key) { const seen = new Set(); return list.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; }); }
export const specOf = (b, a, c = '') => ({ b: Bow.short(b), bf: Bow.full(b), a: Arrow.short(a), af: Arrow.full(a), c });

// ---------------- 프로필 ----------------
export const CLUB_TYPES = ['평사', '앙사', '부사'];
export function clampDiff(v) { v = Number(v); if (!Number.isFinite(v)) return 0; return Math.round(Math.min(20, Math.max(-20, v)) * 2) / 2; }
export function typeFor(type, d) { if (type === '평사') return '평사'; if (d > 0) return '앙사'; if (d < 0) return '부사'; return type; }
export function sanitizeClubInfo(i) {
  const type = CLUB_TYPES.includes(i?.type) ? i.type : '앙사';
  const diff = type === '평사' ? 0 : clampDiff(i?.heightDiffM ?? 0);
  const b = Math.round(Number(i?.bearingDeg) || 0);
  return { type: typeFor(type, diff), bearingDeg: ((b % 360) + 360) % 360, heightDiffM: diff };
}
export const HeightDiff = {
  snap(v) { v = Number(v); if (!Number.isFinite(v)) return 0; return Math.round(Math.min(20, Math.abs(v)) / 0.5) * 0.5; },
  signed(type, m) { m = HeightDiff.snap(m); return type === '평사' ? 0 : type === '앙사' ? m : (m === 0 ? 0 : -m); },
  magnitude(i) { return HeightDiff.snap(i.heightDiffM); },
};
export function defaultProfile() {
  return { name: '', club: '', note: '', region: '', clubPending: false, danN: 0, heightCm: 170, grip: '암깍지', hand: '우궁', bowType: '개량궁', bowClass: '장궁', bowCm: 122, bowPower: 40,
    arrowType: '개량시', arrowWeight: 4, arrowLength: 27, rankOptIn: false, clubInfo: { type: '앙사', bearingDeg: 0, heightDiffM: 0 }, arrowThick: null, gender: '', myung: false, title: '', chomolgi: false, shareClub: true };
}
/** 0.517 호칭(2026-12-25 사용자 결정: 고르지 않고 정해진다. 폰 Titles·서버 트리거 zari__profile_title_fix와 같음).
 *  5단 이상 명궁 등록 → 명궁 / 초몰기 또는 1단 이상 → 접장 / 그 밖 성별 남 선비·여 선녀 / 성별 없음 ''(부를 때 사우) */
export const Titles = {
  ALL: ['선비', '선녀', '접장', '명궁'],
  of: (myung, chomolgi, dan, gender) => (myung && dan >= 5 ? '명궁' : chomolgi || dan >= 1 ? '접장' : gender === '남' ? '선비' : gender === '여' ? '선녀' : ''),
  ofProfile: (p) => Titles.of(!!p.myung, !!p.chomolgi, p.danN, p.gender),
  display: (t) => (Titles.ALL.includes(t) ? t : '사우'),
  honorific: (name, t) => (String(name || '').trim() ? `${String(name).trim()} ${Titles.display(t)}님` : '사우님'),
  /** 회원정보 안내(폰 MemberLogic.titleNote와 같은 문구) */
  note(p) {
    const t = Titles.ofProfile(p);
    const why = t === '명궁' ? '5단 이상 · 명궁 등록' : t === '접장' ? (p.danN >= 1 ? '단 등록' : '초몰기를 함') : t ? '초몰기 전 · 단 없음' : '성별을 고르면 선비·선녀로 부릅니다';
    return `${Titles.honorific(p.name, t)}으로 부릅니다 (${why})`;
  },
  /** 입력이 바뀐 프로필의 호칭·명궁을 다시 맞춘다(5단 미만이면 명궁 해제). */
  retitle(p) { const t = Titles.ofProfile(p); return { ...p, title: t, myung: t === '명궁' }; },
};
/** 0.517 소속정 변경 횟수(최근 12개월 2번, 처음 정함 제외). */
export const ClubChange = {
  parse: (o) => ({ used: Math.max(0, Number(o?.used) || 0), limit: Math.max(1, Number(o?.limit) || 2), nextAt: o?.next_at ? String(o.next_at) : '' }),
  counts: (old, nw) => !!old.club && (old.region !== nw.region || old.club !== nw.club),
  blocked: (s) => !!s && s.used >= s.limit,
  note(s) {
    if (!s) return '소속정은 12개월에 2번까지 바꿀 수 있습니다.';
    if (ClubChange.blocked(s)) return '소속정 변경 2번을 모두 썼습니다.' + (s.nextAt ? ` 다음 변경 가능: ${s.nextAt}` : '') + ' (관리자에게 요청 가능)';
    return `소속정은 12개월에 2번까지 바꿀 수 있습니다(남은 ${s.limit - s.used}번).`;
  },
  toast: (s) => '소속정은 12개월에 2번까지 바꿀 수 있습니다' + (s.nextAt ? `(다음 변경 가능: ${s.nextAt})` : ''),
  key: (p) => p.region + '|' + p.club,
  /** 서버 소속정을 로컬에 반영(다르면 새 프로필, 같으면 null). */
  adopt: (local, srv) => (local.region === srv.region && local.club === srv.club && local.clubPending === srv.clubPending ? null : { ...local, region: srv.region, club: srv.club, clubPending: srv.clubPending }),
};
/**
 * 0.517 오늘 우리 정(소속정 사우 공유). 0.518: 등정 없음. 습사중 = 마지막 시 뒤 다음 시까지
 * 1시 30분·2시 25분·3시 20분·4시 15분·5시(순 끝·중단) 30분 안, 그 뒤 워치 습사종료가 없으면(폰과 같음).
 */
export const ClubPresence = {
  DEBOUNCE_MS: 15000, AWAY_M: 2000,
  /** 0.518: 현재 위치가 오늘 습사 활터에서 2km 이상 떨어졌나(대략적 위치 오차 감안). 활터 좌표를 모르면 null. */
  away(clubs, todayLabel, lat, lng) {
    const c = (clubs || []).find((x) => ClubGeo.label(x.region, x.name) === todayLabel && x.lat != null && x.lng != null);
    return c ? ClubGeo.distanceM(lat, lng, c.lat, c.lng) >= ClubPresence.AWAY_M : null;
  },
  windowMs(k) { const n = Math.min(5, Math.max(1, Number(k) || 1)); return (n === 5 ? 30 : 30 - 5 * (n - 1)) * 60000; },
  shooting(lastAt, lastK, endedAt, now) { return lastAt != null && (endedAt == null || endedAt < lastAt) && now - lastAt >= 0 && now - lastAt <= ClubPresence.windowMs(lastK); },
  status(m, now) { if (ClubPresence.shooting(m.lastAt, m.lastK, m.endedAt, now)) return 'SHOOTING'; return m.shotAt != null || m.rounds > 0 ? 'SHOT' : 'NONE'; },
  LABEL: { SHOOTING: '습사중', SHOT: '', NONE: '' },
  RANK: { SHOOTING: 0, SHOT: 1, NONE: 2 },
  sorted: (list, now) => list.slice().sort((a, b) => (b.isMe - a.isMe) || (ClubPresence.RANK[ClubPresence.status(a, now)] - ClubPresence.RANK[ClubPresence.status(b, now)])
    || ((b.lastAt ?? -Infinity) - (a.lastAt ?? -Infinity)) || koCmp(a.name, b.name)),
  /** 보낼 오늘 값(그날 수치 f). lastAt·lastK = 가장 최근에 쏜 순의 마지막 시 시각과 순 안 번호(순 끝·중단이면 5). */
  todayOf(f, day) {
    if (!f || f.date !== day || !(f.shots > 0)) return null;
    let last = null;
    for (const r of f.roundFigures || []) if (r.shots > 0 && (!last || (r.lastAt ?? -Infinity) > (last.lastAt ?? -Infinity) || ((r.lastAt ?? -Infinity) === (last.lastAt ?? -Infinity) && r.order > last.order))) last = r;
    const k = !last ? 1 : last.stopped ? 5 : Math.min(5, Math.max(1, last.shots));
    return { day, rounds: f.rounds, hits: f.hits, shots: f.shots, lastAt: last?.lastAt ?? null, lastK: k };
  },
  /** 0.518: 지금 습사중인 사우(나 먼저, 최근에 쏜 순). 홈 카드는 이 수만, 목록 화면은 이 사람들만. */
  shootingNow: (list, now) => ClubPresence.sorted(list, now).filter((m) => ClubPresence.status(m, now) === 'SHOOTING'),
  /** 0.518 "3순 11중 · 평 3.7중". 평은 1순을 5발로 보고 관중×5÷(순×5) (폰과 같음). */
  todayScore: (m) => `${m.rounds}순 ${m.hits}중 · 평 ${SL.averageShots(m.hits, m.rounds * ARROWS).toFixed(1)}중`,
  summary: (m) => (m.rounds > 0 || m.hits > 0 ? `${m.rounds}순 ${m.hits}중` : ''),
  parse(o) {
    try {
      const t = (k) => { if (o[k] == null) return null; const v = Date.parse(o[k]); if (!Number.isFinite(v)) throw new Error('bad time'); return v; };
      const s = (k) => (o[k] == null ? '' : String(o[k]));
      return { userId: s('user_id'), name: s('name'), title: s('title'), danN: Number(o.dan_n) || 0, gender: s('gender'), isMe: !!o.is_me,
        arrivedAt: t('arrived_at'), shotAt: t('shot_at'), lastAt: t('last_at'), rounds: Math.max(0, Number(o.rounds) || 0), hits: Math.max(0, Number(o.hits) || 0),
        lastK: o.last_k == null ? null : Math.min(5, Math.max(1, Number(o.last_k) || 1)), endedAt: t('ended_at') };
    } catch (e) { return null; }
  },
  enabled: (p) => !!p.shareClub && !!p.club,
  key: (t) => `${t.day}|${t.rounds}|${t.hits}|${t.shots}|${t.lastAt ?? 0}|${t.lastK}`,
  plan(t, last) { if (!t) return 'NO'; if (!last || !last.startsWith(t.day + '|')) return 'NOW'; return last === ClubPresence.key(t) ? 'NO' : 'LATER'; },
};
const koCmp = (a, b) => String(a).localeCompare(String(b), 'ko');
export function sanitizeProfile(p) {
  const d = defaultProfile(); p = { ...d, ...(p || {}) };
  const cls = bowClass(p.bowClass) || bowClass(d.bowClass);
  const arrowType = Opt.ARROW_TYPES.includes(p.arrowType) ? p.arrowType : Opt.ARROW_TYPES[0];
  const dan = Math.min(9, Math.max(0, Math.round(Number(p.danN) || 0)));
  const gender = Opt.GENDERS.includes(p.gender) ? p.gender : '';
  const title = Titles.of(!!p.myung || p.title === '명궁', !!p.chomolgi, dan, gender);      // 0.517: 호칭은 정해진다(옛 값 호칭 '명궁'도 명궁 여부로 읽음)
  return {
    name: take(cleanText(p.name, false), 20), club: take(cleanText(p.club, false), 30), note: take(cleanText(p.note, true), 100), region: take(cleanText(p.region, false), 20),
    clubPending: !!p.clubPending && String(p.club).trim() !== '', danN: dan,
    heightCm: Math.min(200, Math.max(140, Math.round(Number(p.heightCm) || 170))),
    grip: Opt.GRIPS.includes(p.grip) ? p.grip : Opt.GRIPS[0], hand: Opt.HANDS.includes(p.hand) ? p.hand : Opt.HANDS[1],
    bowType: Opt.BOW_TYPES.includes(p.bowType) ? p.bowType : Opt.BOW_TYPES[0], bowClass: cls.label, bowCm: clampCls(cls, Number(p.bowCm) || 122),
    bowPower: Math.min(80, Math.max(30, Math.round(Number(p.bowPower) || 40))), arrowType,
    arrowWeight: snapHalf(p.arrowWeight, 4, 20, 4), arrowLength: snapHalf(p.arrowLength, 24, 29.5, 27), rankOptIn: !!p.rankOptIn,
    clubInfo: sanitizeClubInfo(p.clubInfo), arrowThick: snapThick(arrowType, p.arrowThick),
    gender, myung: title === '명궁', title, chomolgi: !!p.chomolgi, shareClub: p.shareClub !== false,
  };
}
export const isUntouched = (p) => !p.name && !p.club && !p.note && !p.region;
export const clubLabel = (p) => [p.region, p.club].filter(Boolean).join(' ');
/** 로컬 JSON(안드로이드 ProfileJson과 같은 키) */
export function profileToJson(p) {
  const o = { name: p.name, club: p.club, note: p.note, region: p.region, clubPending: p.clubPending, danN: p.danN, heightCm: p.heightCm, grip: p.grip, hand: p.hand, bowType: p.bowType, bowClass: p.bowClass,
    bowCm: p.bowCm, bowPower: p.bowPower, arrowType: p.arrowType, arrowWeight: p.arrowWeight, arrowLength: p.arrowLength, rankOptIn: p.rankOptIn,
    clubType: p.clubInfo.type, clubBearing: p.clubInfo.bearingDeg, clubHeightDiff: p.clubInfo.heightDiffM };
  if (p.arrowThick != null) o.arrowThick = p.arrowThick;
  if (p.gender) o.gender = p.gender; if (p.myung) o.myung = true;
  if (p.title) o.title = p.title; if (p.shareClub === false) o.shareClub = false; if (p.chomolgi) o.chomolgi = true;
  return o;
}
export function profileFromObject(o) {
  const d = defaultProfile(); o = o || {};
  const g = (k, fb) => (o[k] === undefined || o[k] === null ? fb : o[k]);
  return sanitizeProfile({
    name: g('name', ''), club: g('club', ''), note: g('note', ''), region: g('region', ''), clubPending: g('clubPending', false), danN: g('danN', d.danN), heightCm: g('heightCm', d.heightCm),
    grip: g('grip', d.grip), hand: g('hand', d.hand), bowType: g('bowType', d.bowType), bowClass: bowClass(o.bowClass) ? o.bowClass : d.bowClass, bowCm: g('bowCm', d.bowCm), bowPower: g('bowPower', d.bowPower),
    arrowType: g('arrowType', d.arrowType), arrowWeight: Number(g('arrowWeight', d.arrowWeight)), arrowLength: Number(g('arrowLength', d.arrowLength)), rankOptIn: g('rankOptIn', false),
    clubInfo: { type: CLUB_TYPES.includes(o.clubType) ? o.clubType : d.clubInfo.type, bearingDeg: Number(g('clubBearing', 0)), heightDiffM: Number(g('clubHeightDiff', 0)) },
    arrowThick: o.arrowThick == null ? null : Number(o.arrowThick), gender: g('gender', ''), myung: g('myung', false),
    title: g('title', ''), shareClub: g('shareClub', true), chomolgi: g('chomolgi', false),
  });
}
/** 서버 profiles 행 */
export function profileRow(userId, p) {
  const o = { user_id: userId, name: p.name, club: p.club, note: p.note, region: p.region, club_pending: p.clubPending, dan_n: p.danN, height_cm: p.heightCm, grip: p.grip, hand: p.hand,
    bow_type: p.bowType, bow_class: p.bowClass, bow_cm: p.bowCm, bow_power: p.bowPower, arrow_type: p.arrowType, arrow_weight: p.arrowWeight, arrow_length: p.arrowLength,
    rank_opt_in: p.rankOptIn, club_type: p.clubInfo.type, club_bearing: p.clubInfo.bearingDeg, club_height_diff: p.clubInfo.heightDiffM };
  if (p.arrowThick != null) o.arrow_thick = p.arrowThick; else if (p.arrowType === Opt.BAMBOO) o.arrow_thick = null;
  o.gender = p.gender; o.myung = p.myung;
  o.title = p.title; o.share_club = p.shareClub; o.chomolgi = !!p.chomolgi;      // 0.517(20261225000000·000001). 열이 없는 서버는 profileRowNoTitle
  return o;
}
export function profileRowNoTitle(userId, p) { const o = profileRow(userId, p); delete o.title; delete o.share_club; delete o.chomolgi; return o; }
export function profileRowLegacy(userId, p) { const o = profileRowNoTitle(userId, p); delete o.gender; delete o.myung; if (p.danN > 8) o.dan_n = 8; return o; }
export function profileFromRow(o) {
  const c = { name: o.name ?? '', club: o.club ?? '', note: o.note ?? '', region: o.region ?? '', clubPending: !!o.club_pending };
  const cp = (f, t) => { if (o[f] !== undefined && o[f] !== null) c[t] = o[f]; };
  cp('dan_n', 'danN'); cp('height_cm', 'heightCm'); cp('grip', 'grip'); cp('hand', 'hand'); cp('bow_type', 'bowType'); cp('bow_class', 'bowClass'); cp('bow_cm', 'bowCm'); cp('bow_power', 'bowPower');
  cp('arrow_type', 'arrowType'); cp('club_type', 'clubType'); cp('club_bearing', 'clubBearing'); cp('arrow_length', 'arrowLength'); cp('arrow_thick', 'arrowThick'); cp('arrow_weight', 'arrowWeight'); cp('club_height_diff', 'clubHeightDiff');
  c.rankOptIn = !!o.rank_opt_in; cp('gender', 'gender'); if (o.myung != null) c.myung = !!o.myung;
  cp('title', 'title'); if (o.share_club != null) c.shareClub = !!o.share_club; if (o.chomolgi != null) c.chomolgi = !!o.chomolgi;
  return profileFromObject(c);
}

// ---------------- 조건 이력 ----------------
export function snapOf(p) {
  const s = sanitizeProfile(p);
  return { region: s.region, club: s.club, clubInfo: s.clubInfo, heightCm: s.heightCm, grip: s.grip, hand: s.hand, bowType: s.bowType, bowClass: s.bowClass, bowCm: s.bowCm, bowPower: s.bowPower,
    arrowType: s.arrowType, arrowWeight: s.arrowWeight, arrowLength: s.arrowLength, arrowThick: s.arrowThick };
}
export function snapToJson(s) {
  const o = { region: s.region, club: s.club, type: s.clubInfo.type, bearing: s.clubInfo.bearingDeg, diff: s.clubInfo.heightDiffM, height: s.heightCm, grip: s.grip, hand: s.hand,
    bowType: s.bowType, bowClass: s.bowClass, bowCm: s.bowCm, bowPower: s.bowPower, arrowType: s.arrowType, arrowWeight: s.arrowWeight, arrowLength: s.arrowLength };
  if (s.arrowThick != null) o.arrowThick = s.arrowThick;
  return o;
}
export function snapFromJson(o) {
  const d = defaultProfile();
  return snapOf({ club: o.club ?? '', region: o.region ?? '', clubInfo: { type: CLUB_TYPES.includes(o.type) ? o.type : '앙사', bearingDeg: Number(o.bearing ?? 0), heightDiffM: Number(o.diff ?? 0) },
    heightCm: o.height ?? d.heightCm, grip: o.grip ?? d.grip, hand: o.hand ?? d.hand, bowType: o.bowType ?? d.bowType, bowClass: bowClass(o.bowClass) ? o.bowClass : d.bowClass, bowCm: o.bowCm ?? d.bowCm,
    bowPower: o.bowPower ?? d.bowPower, arrowType: o.arrowType ?? d.arrowType, arrowWeight: Number(o.arrowWeight ?? d.arrowWeight), arrowLength: Number(o.arrowLength ?? d.arrowLength),
    arrowThick: o.arrowThick == null ? null : Number(o.arrowThick) });
}
export function snapFields(s) {
  return [
    ['소속', [s.region, s.club].filter(Boolean).join(' ')], ['사대', s.clubInfo.type], ['과녁방향', `${s.clubInfo.bearingDeg}°`], ['높이차', `${kd(s.clubInfo.heightDiffM)}m`],
    ['키', `${s.heightCm}cm`], ['깍지', s.grip], ['방향', s.hand], ['활 종류', s.bowType], ['활 길이구분', s.bowClass], ['활 길이', `${s.bowCm}cm`], ['활 세기', `${s.bowPower}파운드`],
    ['화살 종류', s.arrowType], ['화살 무게', `${kd(s.arrowWeight)}돈`], ['화살 길이', lengthLabel(s.arrowLength)], ['화살 굵기', s.arrowThick != null ? kd(s.arrowThick) : '-'],
  ];
}
export function snapSummary(s) {
  const m = Object.fromEntries(snapFields(s));
  return `${m['소속']}(${m['사대']} ${m['과녁방향']} 높이차 ${m['높이차']}) · ${m['활 종류']} ${m['활 길이구분']} ${m['활 길이']} ${m['활 세기']} · ${m['화살 종류']} ${m['화살 무게']} ${m['화살 길이']} · 키 ${m['키']} ${m['깍지']} ${m['방향']}`;
}
const snapKey = (s) => JSON.stringify(snapToJson(s));
export const Cond = {
  /** h: [{seq, at, snap}] seq 오름차순 */
  current: (h) => h[h.length - 1] || null,
  isDirty: (h, snap) => { const c = Cond.current(h); return !c || snapKey(c.snap) !== snapKey(snap); },
  save(h, snap, at) { if (!Cond.isDirty(h, snap)) return { h, seq: null }; const seq = (Cond.current(h)?.seq || 0) + 1; return { h: h.concat([{ seq, at, snap }]), seq }; },
  get: (h, seq) => h.find((e) => e.seq === seq) || null,
  merge(h, other) { const m = new Map(); h.forEach((e) => m.set(e.seq, e)); other.forEach((e) => { if (!m.has(e.seq)) m.set(e.seq, e); }); return Array.from(m.values()).sort((a, b) => a.seq - b.seq); },
  diff(a, b) { const fa = snapFields(a), fb = snapFields(b); const o = []; fa.forEach((x, i) => { if (x[1] !== fb[i][1]) o.push({ label: x[0], from: x[1], to: fb[i][1] }); }); return o; },
  appliedOnDay(h, roundCond, rounds) {
    const rs = Array.from(new Set(rounds)).sort((a, b) => a - b);
    if (!rs.length) { const c = Cond.current(h); return c ? [{ seq: c.seq, startingRound: 1, entry: c, isStart: true, changes: [], planned: true }] : []; }
    const out = []; let prev = null;
    for (const r of rs) {
      const seq = roundCond[r]; if (seq == null) continue; if (seq === prev) continue;
      const entry = Cond.get(h, seq);
      const changes = prev != null && entry ? (Cond.get(h, prev) ? Cond.diff(Cond.get(h, prev).snap, entry.snap) : []) : [];
      out.push({ seq, startingRound: r, entry, isStart: out.length === 0, changes, planned: false });
      prev = seq;
    }
    return out;
  },
  toJson: (h) => h.map((e) => ({ seq: e.seq, at: e.at, snap: snapToJson(e.snap) })),
  fromJson(a) { try { return Cond.merge([], (a || []).map((o) => (Number.isInteger(o.seq) && o.seq >= 1 && o.snap ? { seq: o.seq, at: Number(o.at) || 0, snap: snapFromJson(o.snap) } : null)).filter(Boolean)); } catch (e) { return []; } },
};

// ---------------- 활·화살 목록(GearBook) ----------------
export const GearBook = {
  MAX_ROWS: 200,
  isSafeId: (id) => /^[A-Za-z0-9_-]{1,40}$/.test(id),
  empty: () => ({ items: [], seeded: false }),
  itemFromRow(o) {
    try {
      const id = String(o.id); const kind = o.kind === 'bow' || o.kind === 'arrow' ? o.kind : null; if (!kind || !GearBook.isSafeId(id)) return null;
      const s = o.spec && typeof o.spec === 'object' ? o.spec : {}; const d = defaultProfile();
      let bow = null, arrow = null;
      if (kind === 'bow') {
        const cls = bowClass(s.cls) || bowClass(d.bowClass);
        bow = { type: Opt.BOW_TYPES.includes(s.type) ? s.type : d.bowType, cls: cls.label, cm: clampCls(cls, Number(s.cm ?? d.bowCm)), power: Math.min(80, Math.max(30, Math.round(Number(s.power ?? d.bowPower)))) };
      } else {
        const t = Opt.ARROW_TYPES.includes(s.type) ? s.type : d.arrowType;
        arrow = { type: t, weight: snapHalf(s.weight ?? d.arrowWeight, 4, 20, 4), length: snapHalf(s.length ?? d.arrowLength, 24, 29.5, 27), thick: snapThick(t, s.th == null ? null : Number(s.th)) };
      }
      return { id, kind, bow, arrow, isDefault: !!o.is_default, sort: Math.min(999, Math.max(0, Math.round(Number(o.sort) || 0))), updatedAt: Number(o.updated_at) || 0, deleted: !!o.deleted };
    } catch (e) { return null; }
  },
  specJson(it) { return it.kind === 'bow' ? { type: it.bow.type, cls: it.bow.cls, cm: it.bow.cm, power: it.bow.power } : (() => { const o = { type: it.arrow.type, weight: it.arrow.weight, length: it.arrow.length }; if (it.arrow.thick != null) o.th = it.arrow.thick; return o; })(); },
  toRow: (it) => ({ id: it.id, kind: it.kind, spec: GearBook.specJson(it), is_default: it.isDefault, sort: it.sort, updated_at: it.updatedAt, deleted: it.deleted }),
  fromJson(o) { try { const seen = new Set(); const items = (o?.items || []).map(GearBook.itemFromRow).filter((x) => x && !seen.has(x.id) && seen.add(x.id)); return { items, seeded: !!o?.seeded }; } catch (e) { return GearBook.empty(); } },
  toJson: (b) => ({ v: 1, seeded: b.seeded, items: b.items.map(GearBook.toRow) }),
  active: (b, kind) => b.items.filter((i) => i.kind === kind && !i.deleted).sort((x, y) => x.sort - y.sort || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)),
  defaultOf(b, kind) { const l = GearBook.active(b, kind); const d = l.filter((i) => i.isDefault); if (d.length) return d.reduce((a, c) => (c.updatedAt > a.updatedAt ? c : a)); return l[0] || null; },
  get: (b, id) => b.items.find((i) => i.id === id) || null,
  bows: (b) => GearBook.active(b, 'bow').map((i) => i.bow),
  arrows: (b) => GearBook.active(b, 'arrow').map((i) => i.arrow),
  nextSort: (b, kind) => Math.min(999, b.items.filter((i) => i.kind === kind).reduce((m, i) => Math.max(m, i.sort), -1) + 1),
  add(b, kind, spec, id, now, makeDefault = false) {
    const eq = kind === 'bow' ? Bow.eq : Arrow.eq;
    const ex = GearBook.active(b, kind).find((i) => eq(i[kind], spec));
    if (ex) return { book: makeDefault ? GearBook.setDefault(b, ex.id, now) : b, item: ex };
    if (b.items.length >= GearBook.MAX_ROWS || !GearBook.isSafeId(id) || GearBook.get(b, id)) return null;
    const first = GearBook.active(b, kind).length === 0;
    const item = { id, kind, bow: kind === 'bow' ? spec : null, arrow: kind === 'arrow' ? spec : null, isDefault: false, sort: GearBook.nextSort(b, kind), updatedAt: now, deleted: false };
    let nb = { ...b, items: b.items.concat([item]) };
    if (makeDefault || first) nb = GearBook.setDefault(nb, id, now);
    return { book: nb, item: GearBook.get(nb, id) };
  },
  replace(b, id, now, f) {
    const cur = GearBook.get(b, id); if (!cur || cur.deleted) return b;
    return { ...b, items: b.items.map((i) => (i.id === id ? { ...f(i), updatedAt: Math.max(now, i.updatedAt + 1) } : i)) };
  },
  update(b, id, spec, now) { return GearBook.replace(b, id, now, (i) => ({ ...i, [i.kind]: spec })); },
  canDelete(b, id) { const it = GearBook.get(b, id); return !!it && !it.deleted && GearBook.active(b, it.kind).length >= 2; },
  delete(b, id, now) {
    const cur = GearBook.get(b, id); if (!cur || cur.deleted) return b;
    const nb = { ...b, items: b.items.map((i) => (i.id === id ? { ...i, deleted: true, isDefault: false, updatedAt: Math.max(now, i.updatedAt + 1) } : i)) };
    return cur.isDefault ? GearBook.normalizeDefault(nb, cur.kind, now) : nb;
  },
  setDefault(b, id, now) {
    const t = GearBook.get(b, id); if (!t || t.deleted) return b;
    return { ...b, items: b.items.map((i) => {
      if (i.id === id && !i.isDefault) return { ...i, isDefault: true, updatedAt: Math.max(now, i.updatedAt + 1) };
      if (i.kind === t.kind && i.id !== id && i.isDefault) return { ...i, isDefault: false, updatedAt: Math.max(now, i.updatedAt + 1) };
      return i;
    }) };
  },
  normalizeDefault(b, kind, now) {
    const act = GearBook.active(b, kind); if (!act.length) return b;
    const d = act.filter((i) => i.isDefault); const keep = d.length ? d.reduce((a, c) => (c.updatedAt > a.updatedAt ? c : a)).id : act[0].id;
    return GearBook.setDefault(b, keep, now);
  },
  hasSame(b, kind, spec, exceptId) { const eq = kind === 'bow' ? Bow.eq : Arrow.eq; return GearBook.active(b, kind).some((i) => i.id !== exceptId && eq(i[kind], spec)); },
  mergeRemote(b, remote) {
    const m = new Map(); b.items.forEach((i) => m.set(i.id, i));
    remote.forEach((r) => { const l = m.get(r.id); if (!l || r.updatedAt >= l.updatedAt) m.set(r.id, r); });
    return { ...b, items: Array.from(m.values()) };
  },
  newId: (kind) => randomId(kind === 'bow' ? 'b' : 'a', 10),
  async seedId(kind, key) { return (kind === 'bow' ? 'b-' : 'a-') + (await sha256(key)).substring(0, 8); },
  async seed(b, p, hist, now) {
    if (b.seeded) return b;
    let nb = b;
    const bows = GearLogic.bowOptions(p, hist), arrows = GearLogic.arrowOptions(p, hist);
    for (let i = 0; i < bows.length; i++) { const r = GearBook.add(nb, 'bow', bows[i], await GearBook.seedId('bow', Bow.full(bows[i])), now + i, i === 0); if (r) nb = r.book; }
    for (let i = 0; i < arrows.length; i++) { const r = GearBook.add(nb, 'arrow', arrows[i], await GearBook.seedId('arrow', Arrow.full(arrows[i])), now + i, i === 0); if (r) nb = r.book; }
    return { ...nb, seeded: true };
  },
  applyDefaults(p, b) { let r = p; const db = GearBook.defaultOf(b, 'bow'); if (db) r = GearLogic.withBow(r, db.bow); const da = GearBook.defaultOf(b, 'arrow'); if (da) r = GearLogic.withArrow(r, da.arrow); return r; },
};
export const GearChoices = {
  bows(b, p, h) { const l = GearBook.bows(b); return l.length ? l : GearLogic.bowOptions(p, h); },
  arrows(b, p, h) { const l = GearBook.arrows(b); return l.length ? l : GearLogic.arrowOptions(p, h); },
  selectedBow(opts, selFull, def, p) { return opts.find((o) => Bow.full(o) === selFull) || (def && opts.find((o) => Bow.eq(o, def))) || opts.find((o) => Bow.eq(o, GearLogic.bowOf(p))) || opts[0] || GearLogic.bowOf(p); },
  selectedArrow(opts, selFull, def, p) { return opts.find((o) => Arrow.full(o) === selFull) || (def && opts.find((o) => Arrow.eq(o, def))) || opts.find((o) => Arrow.eq(o, GearLogic.arrowOf(p))) || opts[0] || GearLogic.arrowOf(p); },
};
export const GearForm = {
  validateBow(type, cls, cm, power) {
    if (!Opt.BOW_TYPES.includes(type)) return '활 종류를 선택하세요';
    const c = bowClass(cls); if (!c || cm < c.min || cm > c.max) return `활 길이는 ${cls} 범위 ${c?.min}~${c?.max}cm여야 합니다`;
    if (power < 30 || power > 80) return '활의 세기는 30~80파운드여야 합니다';
    return null;
  },
  validateArrow(type, w, l, th) {
    const step = (v, s) => Math.abs(v / s - Math.round(v / s)) < 1e-6;
    if (!Opt.ARROW_TYPES.includes(type)) return '화살 종류를 선택하세요';
    if (!Number.isFinite(w) || w < 4 || w > 20 || !step(w, 0.5)) return '화살 무게는 4~20돈(0.5돈 단위)이어야 합니다';
    if (!Number.isFinite(l) || l < 24 || l > 29.5 || !step(l, 0.5)) return '화살 길이는 2자 4치~2자 9치 5푼(5푼 단위)이어야 합니다';
    if (type === Opt.BAMBOO && (th == null || !Number.isFinite(th) || th < 5 || th > 10 || !step(th, 0.1))) return '죽시 굵기는 5~10mm(0.1 단위)여야 합니다';
    if (type !== Opt.BAMBOO && th != null) return '굵기는 죽시에서만 입력합니다';
    return null;
  },
};

// ---------------- 하루 통계 ----------------
export function dayFigures(date, sessions, stoppedOf = () => []) {
  const figs = [];
  sessions.slice().sort((a, b) => a.startedAt - b.startedAt).forEach((s) => {
    const stop = stoppedOf(s);
    Array.from(new Set(s.records.map((r) => r.round))).sort((a, b) => a - b).forEach((r) => {
      const rs = s.records.filter((x) => x.round === r); const ats = rs.map((x) => x.at).filter(Boolean); const st = stop.includes(r);
      figs.push({ order: figs.length + 1, round: r, shots: rs.length, hits: rs.filter((x) => x.hit).length, mongi: !st && SL.isMongi(s, r),
        firstAt: ats.length ? Math.min(...ats) : null, lastAt: ats.length ? Math.max(...ats) : null, stopped: st, evalShots: st ? ARROWS : rs.length });
    });
  });
  let run = 0, ren = 0; figs.forEach((f) => { if (f.mongi) { run++; ren = Math.max(ren, run); } else run = 0; });
  const shots = figs.reduce((a, f) => a + f.shots, 0), hits = figs.reduce((a, f) => a + f.hits, 0), evalShots = figs.reduce((a, f) => a + f.evalShots, 0);
  const mT = figs.filter((f) => f.mongi && f.lastAt).map((f) => f.lastAt);
  const allAt = sessions.flatMap((s) => s.records.map((r) => r.at).filter(Boolean));
  return { date, rounds: figs.length, shots, hits, average: SL.averageShots(hits, evalShots), mongiCount: figs.filter((f) => f.mongi).length,
    firstMongiAt: mT.length ? Math.min(...mT) : null, lastMongiAt: mT.length ? Math.max(...mT) : null,
    practiceStartAt: allAt.length ? Math.min(...allAt) : null, practiceEndAt: allAt.length ? Math.max(...allAt) : null,
    roundFigures: figs, stoppedRounds: figs.filter((f) => f.stopped).length, maxConsecutiveMongi: ren, evalShots };
}
export function figuresByDay(stored, metas) {
  const g = {};
  stored.forEach((st) => { (g[dayKey(st.session.startedAt)] ||= []).push(st.session); });
  return Object.keys(g).map((d) => dayFigures(d, g[d], (s) => metas[s.id]?.stopped || [])).filter((f) => f.shots > 0).sort((a, b) => (a.date < b.date ? 1 : -1));
}
export function periodFigures(days, prefix) {
  const d = days.filter((x) => x.shots > 0 && x.date.startsWith(prefix));
  const sum = (k) => d.reduce((a, x) => a + x[k], 0);
  return { days: d.length, rounds: sum('rounds'), shots: sum('shots'), hits: sum('hits'), average: SL.averageShots(sum('hits'), sum('evalShots')), mongi: sum('mongiCount'),
    stoppedRounds: sum('stoppedRounds'), maxConsecutiveMongi: d.reduce((a, x) => Math.max(a, x.maxConsecutiveMongi), 0), evalShots: sum('evalShots') };
}
export const SummaryFormat = {
  renText: (n) => (n >= 3 ? `${n}연몰기` : n === 2 ? '연몰기' : ''),
  mongiText: (c, ren) => `몰기 ${c}회` + (c > 0 && ren >= 2 ? ` (${SummaryFormat.renText(ren)})` : ''),
  practiceTime(f) {
    if (f.practiceStartAt == null || f.practiceEndAt == null) return '기록 전';
    const m = Math.floor((f.practiceEndAt - f.practiceStartAt) / 60000);
    return `${Math.floor(m / 60)}시간 ${m % 60}분 (${hm(f.practiceStartAt)} ~ ${hm(f.practiceEndAt)})`;
  },
};
export const Grade = { of: (avg) => Math.max(1, 15 - Math.floor(avg * 2)), label: (avg) => `${Grade.of(avg)}급` };
export const TodayFormat = {
  footLine: (f) => `${f?.rounds || 0}순 ${f?.hits || 0}중/${f?.shots || 0}시 · 평 ${fmtAvg(f?.average || 0)}중 (${f?.shots ? Grade.label(f.average) : '-'}) · 몰기 ${f?.mongiCount || 0}회`,
  mmdd: (d) => (d.length >= 10 ? d.substring(5, 7) + '/' + d.substring(8, 10) : d),
  mdWithDow(d) { try { const t = parseDay(d); return `${t.getMonth() + 1}/${t.getDate()} (${'월화수목금토일'[isoDow(t) - 1]})`; } catch (e) { return d; } },
};
export function combineDay(date, sessions, metas) {
  const sorted = sessions.slice().sort((a, b) => a.startedAt - b.startedAt);
  if (sorted.length === 1) { const m = metas[sorted[0].id] || {}; return { session: sorted[0], roundCond: { ...(m.roundCond || {}) }, stopped: m.stopped || [], gears: m.gears || [], diary: m.diary || '', wx: m.wx || '' }; }
  if (!sorted.length) return { session: { id: 'view-' + date, startedAt: 0, records: [] }, roundCond: {}, stopped: [], gears: [], diary: '', wx: '' };
  const recs = []; const rc = {}; const stop = new Set(); let next = 1;
  sorted.forEach((s) => {
    Array.from(new Set(s.records.map((r) => r.round))).sort((a, b) => a - b).forEach((r) => {
      s.records.filter((x) => x.round === r).forEach((x) => recs.push({ ...x, round: next }));
      const c = metas[s.id]?.roundCond?.[r]; if (c != null) rc[next] = c;
      if (metas[s.id]?.stopped?.includes(r)) stop.add(next);
      next++;
    });
  });
  const first = sorted[0];
  return { session: { id: first.id, startedAt: first.startedAt, records: sortRecs(recs) }, roundCond: rc, stopped: Array.from(stop).sort((a, b) => a - b),
    gears: metas[first.id]?.gears || [], diary: sorted.map((s) => metas[s.id]?.diary).filter(Boolean).join('\n'), wx: sorted.map((s) => metas[s.id]?.wx).find(Boolean) || '' };
}

// ---------------- 순위 ----------------
export function dayStatRow(f, userId, name, region, club) {
  const r9 = f.roundFigures.slice(0, 9);
  return { userId, name, region, club, date: f.date, shots: r9.reduce((a, x) => a + x.shots, 0), hits: r9.reduce((a, x) => a + x.hits, 0), rounds: r9.length, mongi: f.mongiCount, firstMongiAt: f.firstMongiAt, lastMongiAt: f.lastMongiAt };
}
export const dayStatToRow = (uid, r) => ({ user_id: uid, day: r.date, name: r.name, region: r.region, club: r.club, shots: r.shots, hits: r.hits, rounds: r.rounds, mongi: r.mongi, first_mongi_at: r.firstMongiAt, last_mongi_at: r.lastMongiAt });
export function parseDayStat(o) {
  if (!o || typeof o.user_id !== 'string' || typeof o.day !== 'string') return null;
  const n = (v) => (v == null ? null : Number(v));
  return { userId: o.user_id, name: o.name ?? '', region: o.region ?? '', club: o.club ?? '', date: o.day, shots: Number(o.shots) || 0, hits: Number(o.hits) || 0, rounds: Number(o.rounds) || 0, mongi: Number(o.mongi) || 0, firstMongiAt: n(o.first_mongi_at), lastMongiAt: n(o.last_mongi_at) };
}
export const RankPeriods = {
  weekOf(t) { const mon = addDays(t, -(isoDow(t) - 1)); return [mon, addDays(mon, 6)]; },
  range(p, today) {
    const t = parseDay(today); const y = t.getFullYear(), m = t.getMonth() + 1;
    if (p === 'YEAR') return [keyOf(y, 1, 1), keyOf(y, 12, 31)];
    if (p === 'MONTH') return [keyOf(y, m, 1), keyOf(y, m, daysIn(y, m))];
    if (p === 'WEEK') { const [a, b] = RankPeriods.weekOf(t); return [dayKey(a.getTime()), dayKey(b.getTime())]; }
    return [today, today];
  },
  contains(p, date, today) { const [a, b] = RankPeriods.range(p, today); return date >= a && date <= b; },
};
const BIG = Number.MAX_SAFE_INTEGER;
function ranked(sorted, key, make) { let rank = 0, prev = null; return sorted.map((t, i) => { const k = JSON.stringify(key(t)); if (i === 0 || k !== prev) rank = i + 1; prev = k; return make(rank, t); }); }
const cmp = (...fs) => (a, b) => { for (const f of fs) { const r = f(a, b); if (r) return r; } return 0; };
const asc = (g) => (a, b) => { const x = g(a), y = g(b); return x < y ? -1 : x > y ? 1 : 0; };
const desc = (g) => (a, b) => -asc(g)(a, b);
function groupBy(l, k) { const m = new Map(); l.forEach((x) => { const key = k(x); if (!m.has(key)) m.set(key, []); m.get(key).push(x); }); return Array.from(m.values()); }
export const RankCalc = {
  filtered: (rows, p, today, region, club) => rows.filter((r) => RankPeriods.contains(p, r.date, today) && (region == null || r.region === region) && (club == null || r.club === club)),
  shots(rows, p, today, region, club) {
    const c = cmp(desc((x) => x.shots), desc((x) => x.hits), asc((x) => x.date));
    const best = groupBy(RankCalc.filtered(rows, p, today, region, club).filter((r) => r.shots > 0), (r) => r.userId).map((g) => g.slice().sort(c)[0])
      .sort(cmp(c, asc((x) => x.name), asc((x) => x.userId)));
    return ranked(best, (r) => [r.shots, r.hits], (rank, r) => ({ rank, ...r }));
  },
  firstMongi(rows, p, today, region, club) {
    const c = cmp(asc((x) => x.date), asc((x) => x.firstMongiAt ?? BIG));
    const f = groupBy(RankCalc.filtered(rows, p, today, region, club).filter((r) => r.firstMongiAt != null || r.mongi > 0), (r) => r.userId).map((g) => g.slice().sort(c)[0])
      .sort(cmp(c, asc((x) => x.name), asc((x) => x.userId)));
    return ranked(f, (r) => [r.date, r.firstMongiAt ?? BIG], (rank, r) => ({ rank, ...r, firstAt: r.firstMongiAt }));
  },
  mostMongi(rows, p, today, region, club) {
    const aggs = groupBy(RankCalc.filtered(rows, p, today, region, club).filter((r) => r.mongi > 0), (r) => r.userId).map((g) => {
      const ats = g.map((x) => x.lastMongiAt).filter((x) => x != null);
      return { r: g[0], count: g.reduce((a, x) => a + x.mongi, 0), at: ats.length ? Math.max(...ats) : null };
    }).sort(cmp(desc((a) => a.count), asc((a) => a.at ?? BIG), asc((a) => a.r.name), asc((a) => a.r.userId)));
    return ranked(aggs, (a) => [a.count, a.at ?? BIG], (rank, a) => ({ rank, ...a.r, count: a.count, achievedAt: a.at }));
  },
};
export const RANK_ALL = '전체';
const SI = ['광주', '대구', '대전', '부산', '세종', '울산', '인천'];
const DO = ['강원', '경기', '경남', '경북', '전남', '전북', '제주', '충남', '충북'];
export const KNOWN_REGIONS = ['서울', ...SI, ...DO];
export function orderRegions(names) {
  const set = new Set(Array.from(names).map((x) => String(x).trim()).filter((x) => x && x !== RANK_ALL));
  const grp = (g) => g.filter((x) => set.has(x)).sort(koCompare);
  const rest = Array.from(set).filter((x) => x !== '서울' && !SI.includes(x) && !DO.includes(x)).sort(koCompare);
  return (set.has('서울') ? ['서울'] : []).concat(grp(SI), grp(DO), rest);
}

// ---------------- 날씨 ----------------
export const WeatherFormat = {
  condition(c) {
    if (c === 0) return '맑음'; if (c === 1 || c === 2) return '구름조금'; if (c === 3) return '흐림'; if (c === 45 || c === 48) return '안개';
    if (c >= 51 && c <= 57) return '이슬비'; if (c >= 61 && c <= 67) return '비'; if (c >= 71 && c <= 77) return '눈'; if (c >= 80 && c <= 82) return '소나기';
    if (c === 85 || c === 86) return '눈보라'; if (c >= 95 && c <= 99) return '뇌우'; return '알 수 없음';
  },
  windDir(deg) { const d = ((deg % 360) + 360) % 360; return ['북풍', '북동풍', '동풍', '남동풍', '남풍', '남서풍', '서풍', '북서풍'][Math.floor((d + 22.5) / 45) % 8]; },
  line(w) { return `${WeatherFormat.condition(w.code)} ${Math.round(w.tempC)}°C · ${WeatherFormat.windDir(w.windDeg)} ${w.windMs.toFixed(1)}m/s`; },
};
export const WX_NAMES = ['맑음', '흐림', '비', '폭우', '강한 바람', '산들바람', '장마', '태풍', '눈', '안개'];
export function wxFromWmo(code, wind = 0) {
  if (code >= 95 && code <= 99) return '태풍'; if ((code >= 65 && code <= 67) || (code >= 81 && code <= 82)) return '폭우';
  if ((code >= 51 && code <= 64) || code === 80) return '비'; if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '눈';
  if (code >= 45 && code <= 48) return '안개'; if (wind >= 10) return '강한 바람'; if (wind >= 5) return '산들바람'; if (code === 2 || code === 3) return '흐림'; return '맑음';
}
export function cardIconName(code, wind) {
  if (code >= 95 && code <= 99) return '태풍'; if ((code >= 65 && code <= 67) || (code >= 81 && code <= 82)) return '폭우';
  if ((code >= 51 && code <= 64) || code === 80) return '비'; if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '눈';
  if (code >= 45 && code <= 48) return '안개'; if (wind >= 10) return '강한 바람'; if (code === 0) return '맑음'; if (code === 1 || code === 2) return '구름조금'; return '흐림';
}
const cloud = (y) => `M 7 ${y} h 10 a 4 4 0 0 0 0.6 -7.95 A 5.5 5.5 0 0 0 7.2 ${y - 8.8} a 4.5 4.5 0 0 0 -0.2 8.8 z`;
export const WX_ICONS = {
  '맑음': 'M 8 12 a 4 4 0 1 0 8 0 a 4 4 0 1 0 -8 0 M 12 3 v 2 M 12 19 v 2 M 3 12 h 2 M 19 12 h 2 M 5.6 5.6 L 7 7 M 17 17 l 1.4 1.4 M 18.4 5.6 L 17 7 M 7 17 l -1.4 1.4',
  '흐림': cloud(18), '비': cloud(14) + ' M 8 17 l -1 3 M 12 17 l -1 3 M 16 17 l -1 3',
  '폭우': cloud(12) + ' M 6 15 l -1.5 4.5 M 9.5 15 L 8 19.5 M 13 15 l -1.5 4.5 M 16.5 15 L 15 19.5 M 20 15 l -1.5 4.5',
  '강한 바람': 'M 3 8 h 11 a 3 3 0 1 0 -3 -3 M 3 12 h 16 a 3 3 0 1 1 -3 3 M 3 16 h 8 a 2 2 0 1 1 -2 2',
  '산들바람': 'M 4 9 h 10 a 2.5 2.5 0 1 0 -2.5 -2.5 M 4 14 h 13 a 2.5 2.5 0 1 1 -2.5 2.5',
  '장마': 'M 3 12 a 9 9 0 0 1 18 0 z M 12 12 v 6 a 2 2 0 0 1 -4 0',
  '태풍': 'M 12 12 a 1.5 1.5 0 0 1 3 0 a 3 3 0 0 1 -6 0 a 5 5 0 0 1 10 0 a 7 7 0 0 1 -14 0 a 9 9 0 0 1 18 0',
  '눈': 'M 12 3 v 18 M 4.2 7.5 l 15.6 9 M 19.8 7.5 l -15.6 9 M 9.5 4.5 L 12 7 l 2.5 -2.5 M 9.5 19.5 L 12 17 l 2.5 2.5',
  '안개': 'M 4 8 h 16 M 6 12 h 14 M 4 16 h 12 M 8 20 h 10',
  '구름조금': 'M 4.5 11 a 4 4 0 0 1 7.5 -3.5 M 9 2.5 v1.5 M 2.5 7.5 h1.5 M 4 3 l1.1 1.1 M 14 3 l-1.1 1.1 ' + cloud(20),
};
export const REGION_POINTS = [
  ['서울', 37.5665, 126.978], ['부산', 35.1796, 129.0756], ['대구', 35.8714, 128.6014], ['인천', 37.4563, 126.7052], ['광주', 35.1595, 126.8526], ['대전', 36.3504, 127.3845],
  ['울산', 35.5384, 129.3114], ['세종', 36.48, 127.289], ['경기', 37.2636, 127.0286], ['강원', 37.8813, 127.7298], ['충북', 36.6357, 127.4912], ['충남', 36.6588, 126.6728],
  ['전북', 35.8203, 127.1088], ['전남', 34.8161, 126.4629], ['경북', 36.576, 128.5056], ['경남', 35.2383, 128.6925], ['제주', 33.4996, 126.5312],
];
const PREFIX = [['전라북', '전북'], ['전북', '전북'], ['전라남', '전남'], ['전남', '전남'], ['경상북', '경북'], ['경북', '경북'], ['경상남', '경남'], ['경남', '경남'], ['충청북', '충북'], ['충북', '충북'], ['충청남', '충남'], ['충남', '충남']].concat(REGION_POINTS.map((p) => [p[0], p[0]]));
export function resolveRegion(region) {
  const r = String(region || '').trim();
  if (r) { const short = PREFIX.find((p) => r.startsWith(p[0]))?.[1]; const p = REGION_POINTS.find((x) => x[0] === short); if (p) return { point: p, isDefault: false, label: p[0] }; }
  const p = REGION_POINTS[0]; return { point: p, isDefault: true, label: `${p[0]}(기본)` };
}
export function wmoKind(c) {
  if (c === 0 || c === 1) return 'SUN'; if (c === 2 || c === 3 || c === 45 || c === 48) return 'CLOUD';
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82) || (c >= 95 && c <= 99)) return 'RAIN'; if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'SNOW'; return 'CLOUD';
}
export function weatherAge(ms) { const m = Math.floor(ms / 60000); if (ms < 60000) return '방금'; if (m < 60) return `${m}분 전`; if (m < 1440) return `${Math.floor(m / 60)}시간 전`; return `${Math.floor(m / 1440)}일 전`; }

// ---------------- 공휴일·시·공지 배경 ----------------
export const HOLIDAYS = {
  '2026-01-01': '신정', '2026-02-16': '설날 연휴', '2026-02-17': '설날', '2026-02-18': '설날 연휴', '2026-03-01': '삼일절', '2026-03-02': '대체공휴일(삼일절)', '2026-05-01': '노동절',
  '2026-05-05': '어린이날', '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일(부처님오신날)', '2026-06-03': '전국동시지방선거', '2026-06-06': '현충일', '2026-07-17': '제헌절',
  '2026-08-15': '광복절', '2026-08-17': '대체공휴일(광복절)', '2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴', '2026-10-03': '개천절', '2026-10-05': '대체공휴일(개천절)',
  '2026-10-09': '한글날', '2026-12-25': '성탄절', '2027-01-01': '신정', '2027-02-06': '설날 연휴', '2027-02-07': '설날', '2027-02-08': '설날 연휴', '2027-02-09': '대체공휴일(설날)',
  '2027-03-01': '삼일절', '2027-05-01': '노동절', '2027-05-03': '대체공휴일(노동절)', '2027-05-05': '어린이날', '2027-05-13': '부처님오신날', '2027-06-06': '현충일', '2027-07-17': '제헌절',
  '2027-07-19': '대체공휴일(제헌절)', '2027-08-15': '광복절', '2027-08-16': '대체공휴일(광복절)', '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴', '2027-10-03': '개천절',
  '2027-10-04': '대체공휴일(개천절)', '2027-10-09': '한글날', '2027-10-11': '대체공휴일(한글날)', '2027-12-25': '성탄절', '2027-12-27': '대체공휴일(성탄절)',
};
export function dayTone(key) { const d = parseDay(key); if (d.getDay() === 0 || HOLIDAYS[key]) return 'red'; if (d.getDay() === 6) return 'sat'; return ''; }

const P = (hanja, hangul, meaning) => ({ hanja, hangul, meaning });
const PO = {
  CLEAR: P('天高馬肥', '천고마비', '하늘이 높고 말이 살찌는 계절, 활쏘기 좋은 날'), CLOUDY: P('雲開見日', '운개견일', '구름이 걷히면 해가 보이듯 꾸준히 쏘면 중이 보입니다'),
  RAIN: P('雨後地固', '우후지고', '비 온 뒤 땅이 굳듯 오늘의 정진이 내일을 굳힙니다'), SNOW: P('雪中松柏', '설중송백', '눈 속에서도 푸른 소나무처럼 흔들림 없는 자세'),
};
const SPRING = [P('萬紫千紅', '만자천홍', '갖가지 꽃이 피는 봄, 몸도 마음도 활짝 펴고 시위를 당깁니다')];
const SUMMER = [P('心靜自然涼', '심정자연량', '마음이 고요하면 더위도 잊습니다. 호흡을 가다듬고 쏘세요')];
const WINTER = [P('歲寒松柏', '세한송백', '추운 겨울에도 푸른 소나무처럼 꾸준히')];
const ALWAYS = [P('反求諸己', '반구저기', '맞지 않으면 남을 탓하지 않고 자신을 돌아봅니다'), P('射不主皮', '사불주피', '활쏘기는 가죽을 뚫는 힘이 아니라 바른 자세가 으뜸입니다'),
  P('百發百中', '백발백중', '쏘는 대로 맞히는 날을 향해'), P('月白風清', '월백풍청', '달 밝고 바람 맑은 밤처럼 마음을 비우고 시위를 당깁니다'),
  P('日就月將', '일취월장', '날로 달로 나아갑니다. 오늘도 한 순씩 쌓아 갑니다'), P('有備無患', '유비무환', '준비가 되어 있으면 근심이 없습니다. 활과 화살을 점검하세요')];
export const Poems = {
  all: [PO.CLEAR, PO.CLOUDY, PO.RAIN, PO.SNOW, ...SPRING, ...SUMMER, ...WINTER, ...ALWAYS],
  season(m) { return [3, 4, 5].includes(m) ? '봄' : [6, 7, 8].includes(m) ? '여름' : [9, 10, 11].includes(m) ? '가을' : '겨울'; },
  seasonLabel(m) { const pos = [3, 6, 9, 12].includes(m) ? '초' : [5, 8, 11, 2].includes(m) ? '늦' : ''; return pos + Poems.season(m); },
  forDay(date, sky) {
    if (sky === 'RAIN') return PO.RAIN; if (sky === 'SNOW') return PO.SNOW; if (sky === 'CLOUD') return PO.CLOUDY;
    const s = Poems.season(date.getMonth() + 1);
    if (sky === 'SUN' && s === '가을') return PO.CLEAR;
    const pool = (s === '봄' ? SPRING : s === '여름' ? SUMMER : s === '가을' ? [PO.CLEAR] : WINTER).concat(ALWAYS);
    const doy = Math.floor((date - new Date(date.getFullYear(), 0, 0)) / 86400000);
    return pool[doy % pool.length];
  },
  cycle(p) { const l = Poems.all; const i = l.findIndex((x) => x.hanja === p.hanja); return l[(i + 1) % l.length]; },
};
export const NoticeBg = {
  FIXED: [['어린이날', '05-05', 'kids'], ['광복절', '08-15', 'liber'], ['개천절', '10-03', 'found'], ['한글날', '10-09', 'hangul'], ['성탄절', '12-25', 'xmas']],
  LUNAR: { '설날': ['seol', { 2025: '01-29', 2026: '02-17', 2027: '02-07', 2028: '01-26' }], '추석': ['chu', { 2025: '10-06', 2026: '09-25', 2027: '09-15', 2028: '10-03' }], '석가탄신일': ['buddha', { 2025: '05-05', 2026: '05-24', 2027: '05-13', 2028: '05-02' }] },
  PRIORITY: ['설날', '추석', '성탄절', '석가탄신일', '어린이날', '광복절', '개천절', '한글날'],
  hol(y) { const o = []; NoticeBg.FIXED.forEach(([n, md, k]) => o.push({ name: n, date: parseDay(`${y}-${md}`), key: k })); Object.entries(NoticeBg.LUNAR).forEach(([n, [k, t]]) => { if (t[y]) o.push({ name: n, date: parseDay(`${y}-${t[y]}`), key: k }); }); return o; },
  bgFor(date) {
    let best = null, bd = 0;
    NoticeBg.hol(date.getFullYear()).concat(NoticeBg.hol(date.getFullYear() + 1)).forEach((h) => {
      const dd = Math.round((h.date - date) / 86400000);
      if (dd >= 0 && dd <= 14 && (!best || dd < bd || (dd === bd && NoticeBg.PRIORITY.indexOf(h.name) < NoticeBg.PRIORITY.indexOf(best.name)))) { best = h; bd = dd; }
    });
    if (best) return { kind: 'HOLIDAY', key: best.key, label: best.name + (bd > 0 ? ` D-${bd}` : ' 당일') };
    return { kind: 'MONTH', key: 'm' + (date.getMonth() + 1), label: `${date.getMonth() + 1}월` };
  },
  STYLE: { seol: ['seol', '설날'], chuseok: ['chu', '추석'], xmas: ['xmas', '성탄절'], buddha: ['buddha', '석가탄신일'], children: ['kids', '어린이날'], liberation: ['liber', '광복절'], foundation: ['found', '개천절'], hangul: ['hangul', '한글날'] },
  resolve(style, id, date) {
    let grad = ((id % 4) + 4) % 4; let bg = NoticeBg.bgFor(date);
    const s = String(style || '').trim().toLowerCase();
    if (s && s !== 'auto') {
      const [k, v] = s.split(':');
      if (k === 'grad' && Number(v) >= 1 && Number(v) <= 4) grad = Number(v) - 1;
      if (k === 'month' && Number(v) >= 1 && Number(v) <= 12) bg = { kind: 'MONTH', key: 'm' + Number(v), label: `${Number(v)}월` };
      if (k === 'holiday' && NoticeBg.STYLE[v]) bg = { kind: 'HOLIDAY', key: NoticeBg.STYLE[v][0], label: NoticeBg.STYLE[v][1] };
    }
    return { grad, bg };
  },
};

// ---------------- CSV ----------------
export const Csv = {
  HEADER: '세션ID,시작시각,사수,사정,순,시,결과,방향,먼미관중,날씨,기온,풍향,풍속',
  escape(v) { let s = String(v); if (s && '=+-@\t\r'.includes(s[0])) s = "'" + s; return /[,"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; },
  build(list, name, metas, ymdhms) {
    let out = Csv.HEADER + '\r\n';
    list.slice().sort((a, b) => a.session.startedAt - b.session.startedAt).forEach((st) => {
      const s = st.session; const started = ymdhms(s.startedAt); const place = metas[s.id]?.place || ''; const w = s.weather;
      const wc = w ? `${Csv.escape(WeatherFormat.condition(w.code))},${w.tempC.toFixed(1)},${Csv.escape(WeatherFormat.windDir(w.windDeg))},${w.windMs.toFixed(1)}` : ',,,';
      sortRecs(s.records).forEach((r) => {
        out += [Csv.escape(s.id), Csv.escape(started), Csv.escape(name), Csv.escape(place), r.round, r.arrow, r.hit ? '관중' : '미관중', r.miss || '', !r.hit && r.far ? 'Y' : 'N', wc].join(',') + '\r\n';
      });
    });
    return out;
  },
};

// ---------------- 공지·목록 ----------------
export const UrlRules = {
  isSafeHttp(url) {
    const u = String(url ?? '').trim();
    if (u.length > 500 || !/^https?:\/\/[^\s<>"]+$/i.test(u)) return false;
    try { const x = new URL(u); return (x.protocol === 'https:' || x.protocol === 'http:') && !!x.hostname && !x.username && !x.password; } catch (e) { return false; }
  },
};
export function parseNotice(o) {
  try {
    if (typeof o.title !== 'string' || typeof o.starts_on !== 'string') return null;
    const banner = typeof o.banner_url === 'string' && o.banner_url.trim().startsWith('https://') && !/\s/.test(o.banner_url.trim()) ? o.banner_url.trim() : null;
    let op = Number(o.banner_opacity ?? 1); if (!Number.isFinite(op)) op = 1;
    return { id: Number(o.id) || 0, title: o.title, body: o.body ?? '', startsOn: o.starts_on, endsOn: o.ends_on || null, bgStyle: (o.bg_style || '').trim() || null, summary: o.summary ?? '',
      bannerUrl: banner, bannerFit: o.banner_fit === 'orig' ? 'orig' : 'fit', bannerOpacity: Math.min(1, Math.max(0, op)),
      scope: o.scope === 'region' || o.scope === 'club' ? o.scope : 'all', scopeRegion: o.scope_region ?? '', scopeClub: o.scope_club ?? '', bodyMd: o.body_md ?? '',
      adminOnly: o.admin_only === true, category: Notices.category(o.category) };
  } catch (e) { return null; }
}
export const Notices = {
  // 0.509 공지 목록(분류·검색·정렬)
  CATEGORIES: ['공지', '행사', '대회', '안내'],
  category: (raw) => { const t = String(raw ?? '').trim(); return Notices.CATEGORIES.includes(t) ? t : '공지'; },
  isEnded: (n, today) => !!n.endsOn && n.endsOn < today,
  matches(n, q) { q = String(q || '').trim().toLowerCase(); return !q || [n.title, n.summary, Notices.detail(n)].some((x) => String(x || '').toLowerCase().includes(q)); },
  /** 게시 시작한 것 + 내 범위 + 분류(null = 전체) + 검색. 게시 중 먼저, 종료된 것 나중, 각각 등록 역순. */
  archive(list, today, region, club, category, query) {
    const seen = new Set();
    return list.filter((n) => n.startsOn <= today && Notices.inScope(n, region, club) && (category == null || n.category === category) && Notices.matches(n, query) && !seen.has(n.id) && seen.add(n.id))
      .sort((a, b) => (Notices.isEnded(a, today) - Notices.isEnded(b, today)) || b.id - a.id);
  },
  inScope(n, region, club) { if (n.scope === 'region') return !!n.scopeRegion && n.scopeRegion === region; if (n.scope === 'club') return !!n.scopeRegion && !!n.scopeClub && n.scopeRegion === region && n.scopeClub === club; return true; },
  rank: (s) => (s === 'region' ? 1 : s === 'club' ? 2 : 0),
  visible(list, today, region, club) { return list.filter((n) => n.startsOn <= today && (!n.endsOn || n.endsOn >= today) && Notices.inScope(n, region, club)).sort((a, b) => Notices.rank(a.scope) - Notices.rank(b.scope) || a.id - b.id); },
  scopeLabel(n) { const s = n.scope === 'region' ? n.scopeRegion : n.scope === 'club' ? `${n.scopeRegion} ${n.scopeClub}`.trim() : ''; return n.adminOnly ? ['관리자만', s].filter(Boolean).join(' · ') : s; },
  detail: (n) => (n.bodyMd.trim() ? n.bodyMd : n.body),
};
/** 0.507 실험실 "앱 내 기능" 카드의 기능 키(폰 cloud.LabFeatures와 같음). 모르는 키(새 버전 기능)는 카드를 숨긴다. */
export const LabFeatures = { KEYS: ['ranges', 'makers', 'feedback', 'pyeonsa'], isValidKey: (k) => /^[a-z][a-z0-9_]{0,39}$/.test(k), isKnown: (k) => LabFeatures.KEYS.includes(k) };
/** 실험실·추천 행 → 모델. 0.507: kind='feature' 행은 앱 내 기능 카드(url 없음, feature_key 필수, 형식이 틀리거나 모르는 키면 버린다). 그 밖은 안전한 http/https 링크만. */
export function parseLab(o) {
  try {
    const title = String(o.title || '').trim(); if (!title) return null;
    const base = { id: Number(o.id) || 0, title, description: o.description ?? '', sort: Number(o.sort) || 0, adminOnly: o.admin_only === true,
      scope: o.scope === 'region' || o.scope === 'club' ? o.scope : 'all', scopeRegion: String(o.scope_region ?? '').trim(), scopeClub: String(o.scope_club ?? '').trim() };
    if ((o.kind ?? 'link') === 'feature') { const key = String(o.feature_key ?? '').trim(); return LabFeatures.isValidKey(key) && LabFeatures.isKnown(key) ? { ...base, url: '', featureKey: key } : null; }
    const url = String(o.url ?? '').trim(); if (!UrlRules.isSafeHttp(url)) return null; return { ...base, url, featureKey: null };
  } catch (e) { return null; }
}
/** 0.516: 실험실·추천 노출 범위(공지와 같은 규칙: 전체·같은 지역·같은 지역의 같은 소속정). */
export const LinkScope = { forMember: (list, region, club) => list.filter((l) => Notices.inScope(l, region, club)) };
const kaa = (o) => (o.kaa_member == null ? null : o.kaa_member === 'Y');
const str = (o, k) => (o[k] == null ? '' : String(o[k]));
export function parseClub(o) {
  try {
    if (typeof o.region !== 'string' || typeof o.name !== 'string') return null;
    const type = CLUB_TYPES.includes(o.club_type) ? o.club_type : null;
    return { region: o.region, name: o.name, status: o.status === 'approved' ? 'APPROVED' : 'PENDING',
      info: type ? sanitizeClubInfo({ type, bearingDeg: Number(o.bearing_deg) || 0, heightDiffM: Number(o.height_diff_m) || 0 }) : null,
      leader: str(o, 'leader_name'), address: str(o, 'address'), phone: str(o, 'phone'), hasInfoColumns: 'leader_name' in o && 'address' in o && 'phone' in o,
      createdBy: o.created_by || null, mobile: str(o, 'mobile'), kaaMember: kaa(o), assocName: str(o, 'assoc_name'),
      lat: ClubGeo.coord(o, 'lat'), lng: ClubGeo.coord(o, 'lng'), geoStatus: o.geo_status ? String(o.geo_status) : null };
  } catch (e) { return null; }
}
export function parseRange(o, fb) {
  try {
    if (typeof o.region !== 'string' || typeof o.name !== 'string') return null;
    const s0 = o.status || 'active'; const status = s0 === 'approved' ? 'active' : s0 === 'pending' ? 'hidden' : s0;
    return { id: typeof o.id === 'number' ? o.id : fb, name: o.name, region: o.region, address: str(o, 'address'), phone: str(o, 'phone'), owner: str(o, 'leader_name') || str(o, 'owner_name'), status,
      mobile: str(o, 'mobile'), kaaMember: kaa(o), assocName: str(o, 'assoc_name'),
      lat: ClubGeo.coord(o, 'lat'), lng: ClubGeo.coord(o, 'lng'), geoStatus: o.geo_status ? String(o.geo_status) : null };
  } catch (e) { return null; }
}
export function parseBowmaker(o) {
  try {
    if (typeof o.region !== 'string' || typeof o.name !== 'string') return null;
    return { id: Number(o.id) || 0, name: o.name, region: o.region, address: str(o, 'address'), phone: str(o, 'phone'), items: str(o, 'items'), status: o.status || 'active',
      kind: str(o, 'kind') || null, owner: str(o, 'owner_name'), certified: o.certified == null ? null : o.certified === 'Y' };
  } catch (e) { return null; }
}
const PHONE_OK = /^[0-9+()#*. -]*$/;
function cutCp(s, max) { let t = ''; for (const c of String(s ?? '')) { const k = c.codePointAt(0); if (c === ' ' || (k >= 0x20 && k !== 0x7f)) t += c; } return cpTake(t.trim(), max); }
export const ClubInfoRules = {
  MAX_MESSAGE: 300,
  clean: (f) => ({ leader: cutCp(f.leader, 20), address: cutCp(f.address, 150), phone: cutCp(f.phone, 30), mobile: cutCp(f.mobile, 30) }),
  validate(f) { const c = ClubInfoRules.clean(f); return !PHONE_OK.test(c.phone) || !PHONE_OK.test(c.mobile) ? '연락처는 숫자와 + ( ) # * . - 만 쓸 수 있습니다' : null; },
  fieldsOf: (c) => (c ? { leader: c.leader || '', address: c.address || '', phone: c.phone || '', mobile: c.mobile || '' } : { leader: '', address: '', phone: '', mobile: '' }),
  fieldsOfRange: (r) => ({ leader: r.owner, address: r.address, phone: r.phone, mobile: r.mobile }),
  changes(cur, prop) {
    const c = ClubInfoRules.clean(prop); const o = {};
    if (c.leader !== cur.leader) o.leader_name = c.leader; if (c.address !== cur.address) o.address = c.address; if (c.mobile !== cur.mobile) o.mobile = c.mobile; if (c.phone !== cur.phone) o.phone = c.phone;
    return Object.keys(o).length ? o : null;
  },
  directColumns(f, withMobile = true) { const c = ClubInfoRules.clean(f); const o = { leader_name: c.leader, address: c.address, phone: c.phone }; if (withMobile) o.mobile = c.mobile; return o; },
  mode(club, uid) { if (!club) return 'NONE'; if (!club.hasInfoColumns) return 'UNSUPPORTED'; if (club.status === 'APPROVED') return 'APPROVED'; if (club.createdBy && club.createdBy === uid) return 'DIRECT_EDIT'; return 'READ_ONLY'; },
  kaaText(k, assoc) { if (k == null) return null; return k ? '협회 소속' + (assoc.trim() ? ` · ${assoc.trim()}` : '') : '협회 미소속'; },
  dial(phone) { const d = String(phone).replace(/[^0-9+]/g, ''); return /\d/.test(d) ? 'tel:' + d : null; },
};
export const ListRequestRules = {
  prepareRange(cur, name, address, owner, mobile, phone, message) {
    const n = cutCp(name, 40); if (!n) return { err: '이름을 입력하세요' };
    const f = { leader: owner, address, phone, mobile }; const v = ClubInfoRules.validate(f); if (v) return { err: v };
    const o = ClubInfoRules.changes(ClubInfoRules.fieldsOfRange(cur), f) || {};
    const memo = cutCp(message, 300);
    const m = cutCp(n !== cur.name ? `이름 변경: ${cur.name} → ${n}` + (memo ? ` / ${memo}` : '') : memo, 300);
    if (!Object.keys(o).length && !m) return { err: '바뀐 항목을 고치거나 메모를 적어 주세요' };
    if (!Object.keys(o).length) o.leader_name = cur.owner;
    return { fields: o, message: m };
  },
  prepareMaker(cur, name, owner, address, phone, items, message) {
    const o = {}; const n = cutCp(name, 40), w = cutCp(owner, 20), a = cutCp(address, 100), p = cutCp(phone, 30), t = cutCp(items, 200);
    if (!n) return { err: '업체명을 입력하세요' }; if (!PHONE_OK.test(p)) return { err: '연락처는 숫자와 + ( ) # * . - 만 쓸 수 있습니다' };
    if (n !== cur.name) o.name = n; if (w !== cur.owner) o.owner_name = w; if (a !== cur.address) o.address = a; if (p !== cur.phone) o.phone = p; if (t !== cur.items) o.items = t;
    const m = cutCp(message, 300);
    return !Object.keys(o).length && !m ? { err: '바뀐 항목을 고치거나 메모를 적어 주세요' } : { fields: o, message: m };
  },
};
export const RequestErrors = {
  OFFLINE: '네트워크를 확인한 뒤 다시 시도하세요', PREPARING: '기능 준비 중입니다',
  SENT_CLUB: '변경 요청을 보냈습니다. 승인 후 모든 회원에게 반영됩니다', SENT_RANGE: '수정 요청을 보냈습니다. 관리자 확인 후 반영됩니다', SENT_MAKER: '변경 요청을 보냈습니다. 관리자 확인 후 반영됩니다',
  isMissingTable: (e) => !!e && e.isApi && (e.code === 404 || ['42P01', 'PGRST205', 'PGRST204'].includes(e.sqlState)),
  message(e, clubRequest = false) {
    if (!e || !e.isApi) return RequestErrors.OFFLINE;
    const m = e.message || '';
    if (m.includes('REQUEST_PENDING_LIMIT')) return '처리 대기 중인 요청이 이미 많습니다. 관리자가 확인한 뒤 다시 요청하세요';
    if (m.includes('REQUEST_TOTAL_LIMIT')) return '보낼 수 있는 요청 한도에 도달했습니다';
    if (RequestErrors.isMissingTable(e)) return RequestErrors.PREPARING;
    if (e.code === 401) return '로그인이 만료되었습니다. 다시 로그인하세요';
    if (e.code === 403 || e.sqlState === '42501') return clubRequest ? '승인된 소속정의 소속 회원만 요청할 수 있습니다. 회원정보를 저장한 뒤 다시 시도하세요' : '요청을 보낼 권한이 없습니다';
    if (e.sqlState === '23514' || e.sqlState === '22001') return '입력값을 확인하세요(글자 수·연락처 형식)';
    if (e.code === 429) return '요청이 많습니다. 잠시 후 다시 시도하세요';
    return '요청을 보내지 못했습니다. 잠시 후 다시 시도하세요';
  },
};

// ---------------- 피드백 ----------------
export const FB_CATS = ['오류 신고', '개선 제안', '문의', '기타'];
export const FB_STATUS = { received: '접수됨', seen: '확인함', answered: '답변 완료' };
export function parseFeedback(o) {
  try {
    const ms = (v) => { if (v == null) return null; const t = Date.parse(v); return Number.isFinite(t) ? t : null; };
    return { id: Number(o.id), category: o.category ?? '', body: o.body ?? '', status: FB_STATUS[o.status] ? o.status : 'received', reply: o.admin_reply || null,
      createdAt: ms(o.created_at) ?? (Number(o.created_ms) || 0), repliedAt: ms(o.replied_at) ?? (o.replied_ms != null ? Number(o.replied_ms) : null), appVersion: o.app_version ?? '', deviceInfo: o.device_info ?? '' };
  } catch (e) { return null; }
}
export const FeedbackRules = {
  MAX: 1000,
  prepare(cat, body, ver, dev) {
    if (!cat) return { err: '분류를 선택하세요' };
    const b = stripCtl(String(body).replace(/\r/g, ''), true).trim();
    if (!b) return { err: '내용을 입력하세요' }; if (cpLen(b) > 1000) return { err: '내용은 1000자까지 보낼 수 있습니다' };
    return { draft: { category: cat, body: b, appVersion: cpTake(stripCtl(ver, false).trim(), 20), deviceInfo: cpTake(stripCtl(dev, false).trim(), 200) } };
  },
  kstDay(ms) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)); },
  localLimit(items, now) {
    const today = FeedbackRules.kstDay(now);
    if (items.filter((i) => i.createdAt > 0 && FeedbackRules.kstDay(i.createdAt) === today).length >= 5) return '오늘 보낼 수 있는 건수를 모두 사용했습니다(하루 5건)';
    const last = items.reduce((m, i) => Math.max(m, i.createdAt || 0), 0);
    if (last && last + 60000 > now) return '잠시 후 다시 보내주세요(1분 간격)';
    return null;
  },
  errorOf(e) {
    if (!e || !e.isApi) return '네트워크를 확인한 뒤 다시 시도하세요';
    const m = e.message || '';
    if (m.includes('FEEDBACK_TOO_FREQUENT')) return '잠시 후 다시 보내주세요(1분 간격)';
    if (m.includes('FEEDBACK_DAILY_LIMIT')) return '오늘 보낼 수 있는 건수를 모두 사용했습니다(하루 5건)';
    if (m.includes('FEEDBACK_TOTAL_LIMIT')) return '보낼 수 있는 피드백 한도(300건)에 도달했습니다';
    if (e.code === 401 || e.code === 403) return '로그인이 만료되었습니다. 다시 로그인하세요';
    if (e.code === 404) return '서버에 피드백 기능이 아직 적용되지 않았습니다';
    if (e.sqlState === '23514' || e.sqlState === '22023') return '내용을 확인하세요(분류 선택, 1~1000자)';
    if (e.code === 429) return '요청이 많습니다. 잠시 후 다시 시도하세요';
    return '서버 오류로 보내지 못했습니다. 잠시 후 다시 시도하세요(작성한 내용은 그대로 있습니다)';
  },
};

// ---------------- 서버 매핑 ----------------
export const ServerMapping = {
  gearLogToJson: (g) => g.slice().sort((a, b) => a.from - b.from).slice(0, 99).map((x) => { const o = { from: x.from, b: x.b, bf: x.bf, a: x.a, af: x.af }; if (x.c) o.c = x.c; return o; }),
  gearLogFromJson: (a) => (Array.isArray(a) ? a.filter((g) => g && typeof g === 'object').map((g) => ({ from: Number.isInteger(g.from) ? g.from : 1, b: g.b ?? '', bf: g.bf ?? '', a: g.a ?? '', af: g.af ?? '', c: String(g.c ?? '').slice(0, 40) })) : []),
  stoppedToJson: (s) => s.filter((x) => x >= 1 && x <= 99).sort((a, b) => a - b),
  roundCondToJson: (rc) => { const o = {}; Object.keys(rc).map(Number).sort((a, b) => a - b).forEach((k) => { o[String(k)] = rc[k]; }); return o; },
  metaArgs(m) { const c = sanitizeMeta({ ...(m || {}), roundCond: {}, stopped: [] }); return { place: c.place, note: c.note, diary: c.diary, gearLog: ServerMapping.gearLogToJson(c.gears), wx: c.wx }; },
  metaFromRemote: (r) => sanitizeMeta({ place: r.place, note: r.note, roundCond: r.roundCond, diary: r.diary, stopped: r.stopped, gears: r.gears, wx: r.wx }),
  metaFromServerReply(srv, keep) { const s = (k) => (srv[k] == null ? '' : String(srv[k])); return sanitizeMeta({ place: s('place'), note: s('note'), roundCond: keep?.roundCond || {}, diary: s('diary'), stopped: keep?.stopped || [], gears: ServerMapping.gearLogFromJson(srv.gear_log), wx: s('wx') }); },
  mergeMeta(local, remote, pendingMeta, keep) {
    const srv = ServerMapping.metaFromRemote(remote); const loc = local || emptyMeta(); const legacy = remote.metaAt === 0; let needPush = false;
    let place, note, diary, gears, wx;
    if (pendingMeta) { ({ place, note, diary, gears, wx } = loc); }
    else if (legacy) {
      place = loc.place || srv.place; note = loc.note || srv.note; diary = loc.diary || srv.diary; gears = loc.gears.length ? loc.gears : srv.gears; wx = loc.wx || srv.wx;
      needPush = place !== srv.place || note !== srv.note || diary !== srv.diary || JSON.stringify(gears) !== JSON.stringify(srv.gears) || wx !== srv.wx;
    } else { ({ place, note, diary, gears, wx } = srv); }
    const rc = {};
    const base = (Object.keys(remote.roundCond).length === 0 && legacy) ? loc.roundCond : Object.fromEntries(Object.entries(srv.roundCond).filter(([k]) => !keep.includes(Number(k))));
    Object.assign(rc, base); Object.entries(loc.roundCond).forEach(([k, v]) => { if (keep.includes(Number(k))) rc[k] = v; });
    const stopped = srv.stopped.filter((x) => !keep.includes(x)).concat(loc.stopped.filter((x) => keep.includes(x)));
    return [sanitizeMeta({ place, note, roundCond: rc, diary, stopped, gears, wx }), needPush];
  },
  async contentFingerprint(s, m) {
    const meta = sanitizeMeta(m || emptyMeta());
    const recs = sortRecs(s?.records || []).map((r) => `${r.round},${r.arrow},${r.hit},${r.miss || ''},${!!r.far},${r.at || 0}`).join(';');
    const gl = meta.gears.map((g) => `${g.from},${g.b},${g.bf},${g.a},${g.af}` + (g.c ? `,${g.c}` : '')).join(';');
    const rc = Object.keys(meta.roundCond).map(Number).sort((a, b) => a - b).map((k) => `${k}:${meta.roundCond[k]}`).join(',');
    return sha256(`r=${recs}|p=${meta.place}|n=${meta.note}|d=${meta.diary}|s=${meta.stopped.join(',')}|g=${gl}|w=${meta.wx}|c=${rc}`);
  },
  async weatherFingerprint(s) { return s.weather ? sha256(`${s.weather.code}|${s.weather.tempC}|${s.weather.windDeg}|${s.weather.windMs}`) : null; },
};
export function parseRemote(o) {
  try {
    if (typeof o.id !== 'string' || !Number.isFinite(Number(o.updated_at))) return null;
    const deleted = !!o.deleted;
    const rc = {}; if (o.round_cond && typeof o.round_cond === 'object') Object.keys(o.round_cond).forEach((k) => { const r = Number(k); if (Number.isInteger(r)) rc[r] = Number(o.round_cond[k]) || 0; });
    const meta = sanitizeMeta({ roundCond: rc, diary: o.diary ?? '', stopped: Array.isArray(o.stopped) ? o.stopped : [], gears: ServerMapping.gearLogFromJson(o.gear_log), wx: o.wx ?? '' });
    return { id: o.id, updatedAt: Number(o.updated_at), edited: !!o.edited, deleted, data: deleted ? null : (o.data || null), place: o.place ?? '', note: o.note ?? '',
      roundCond: meta.roundCond, rev: Number(o.rev) || 0, metaAt: Number(o.meta_at) || 0, diary: meta.diary, stopped: meta.stopped, gears: meta.gears, wx: meta.wx };
  } catch (e) { return null; }
}

export { pad2 };

// ---------------- 가입 규칙(폰 SignupRules 0.507·0.509) ----------------
/** 이름 필수, 이메일 형식·흔한 도메인 오타 안내(같은 주소로 한 번 더 누르면 진행), 선택 항목(성별·지역·소속정).
 * 폰은 기기 DNS로 도메인이 있는지도 보지만 브라우저는 DNS를 조회할 수 없어 그 단계는 뺀다. */
export const SignupRules = {
  NAME_MAX: 20, MSG_NAME: '이름을 입력하세요(20자 이내)', MSG_FORMAT: '이메일 주소 형식이 올바르지 않습니다(예: hong@naver.com)',
  COMMON: ['naver.com', 'gmail.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'me.com', 'yahoo.com', 'korea.kr', 'hanmir.com', 'empas.com', 'paran.com', 'lycos.co.kr'],
  nameError(n) { n = String(n || '').trim(); return !n || [...n].length > 20 ? SignupRules.MSG_NAME : null; },
  domainOf(email) {
    const e = String(email || '').trim(); const at = e.lastIndexOf('@');
    if (at <= 0 || at !== e.indexOf('@') || at === e.length - 1) return null;
    const local = e.slice(0, at);
    if (!/^[A-Za-z0-9._%+-]{1,64}$/.test(local) || e.startsWith('.') || local.endsWith('.') || e.includes('..')) return null;
    const d = e.slice(at + 1).toLowerCase(); if (d.length > 253) return null;
    const parts = d.split('.');
    if (parts.length < 2 || parts.some((p) => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(p)) || !/^[a-z]{2,24}$/.test(parts[parts.length - 1])) return null;
    return d;
  },
  distance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
    return prev[b.length];
  },
  suggestDomain(d) {
    d = d.toLowerCase(); if (SignupRules.COMMON.includes(d)) return null;
    let best = null, bd = 9; for (const c of SignupRules.COMMON) { const x = SignupRules.distance(d, c); if (x >= 1 && x <= 2 && x < bd) { best = c; bd = x; } }
    return best;
  },
  /** {ok} | {block: msg} | {warn: msg} */
  checkEmail(email, confirmed) {
    const d = SignupRules.domainOf(email); if (!d) return { block: SignupRules.MSG_FORMAT };
    const sug = SignupRules.suggestDomain(d);
    if (sug && !confirmed) return { warn: `@${d} 가 맞나요? @${sug} 의 오타일 수 있습니다. 맞으면 [가입하고 시작]을 한 번 더 누르세요` };
    return { ok: true };
  },
  cleanExtras(x) {
    const g = Opt.GENDERS.includes(x?.gender) ? x.gender : ''; const r = take(String(x?.region || '').trim(), 20);
    return { gender: g, region: r, club: r ? take(String(x?.club || '').trim(), 30) : '' };
  },
  /** 가입 직후 첫 로그인에 넣을 프로필(바꿀 것이 없으면 null). 새 계정이면 순위 공개를 켜고, 비어 있는 값만 채운다. */
  applyTo(p, name, extras) {
    const e = SignupRules.cleanExtras(extras); name = String(name || '').trim();
    let n = isUntouched(p) ? { ...p, name: name || p.name, rankOptIn: true } : (!p.name.trim() && name ? { ...p, name } : p);
    if (!n.gender && e.gender) n = { ...n, gender: e.gender };
    if (!n.region && !n.club && e.region) n = { ...n, region: e.region, club: e.club, clubPending: false };
    return n === p ? null : n;
  },
  parseDirectory(o) {
    const regions = Array.from(new Set((Array.isArray(o?.regions) ? o.regions : []).map((x) => String(x ?? '').trim()).filter(Boolean)));
    const clubs = (Array.isArray(o?.clubs) ? o.clubs : []).map((c) => [String(c?.region ?? '').trim(), String(c?.name ?? '').trim()]).filter((c) => c[0] && c[1]);
    return { regions, clubsIn: (r) => Array.from(new Set(clubs.filter((c) => c[0] === r).map((c) => c[1]))).sort((a, b) => a.localeCompare(b, 'ko')) };
  },
};

// ---------------- 0.509·0.510 활터 좌표·현재 활터(폰 ClubGeo·HomeClubCheck) ----------------
/** 대략적 위치(약 1km로 자름, 폰 CoarseCut과 같은 내림) 3km 안 승인 활터 후보. 없으면 오늘 활터·소속정은 6km까지. */
export const ClubGeo = {
  NEAR_M: 3000, KNOWN_M: 6000,
  cut: (v) => Math.floor(v * 100) / 100,
  label: (region, name) => [String(region || '').trim(), String(name || '').trim()].filter(Boolean).join(' '),
  shortName(label, clubs = []) { const l = String(label || '').trim(); const c = clubs.find((x) => ClubGeo.label(x.region, x.name) === l); if (c) return c.name; return l.includes(' ') ? l.slice(l.indexOf(' ') + 1).trim() : l; },
  coord: (o, k) => (o[k] == null ? null : (Number.isFinite(Number(o[k])) ? Number(o[k]) : null)),
  isPending: (status, lat) => lat == null || !status || status === 'approx',
  inKorea: (lat, lng) => lat >= 33 && lat <= 38.7 && lng >= 124.5 && lng <= 132,
  distanceM(lat1, lng1, lat2, lng2) {
    const R = 6371000, rad = (d) => d * Math.PI / 180; const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
  },
  candidates(clubs, lat, lng, known = []) {
    const all = clubs.filter((c) => c.status === 'APPROVED' && c.lat != null && c.lng != null).map((c) => ({ club: c, label: ClubGeo.label(c.region, c.name), distanceM: ClubGeo.distanceM(lat, lng, c.lat, c.lng) })).sort((a, b) => a.distanceM - b.distanceM);
    const near = all.filter((n) => n.distanceM <= ClubGeo.NEAR_M); if (near.length) return near;
    const names = new Set(known.filter((k) => k && k.trim())); return all.filter((n) => names.has(n.label) && n.distanceM <= ClubGeo.KNOWN_M);
  },
  pick: (cands, today, home) => cands.find((n) => today && n.label === today) || cands.find((n) => home && n.label === home) || (cands.length === 1 ? cands[0] : null),
  distanceLabel: (m) => (m < 1000 ? `약 ${Math.floor(m)}m` : `약 ${(m / 1000).toFixed(1)}km`),
  fmt: (v) => Number(v).toFixed(6),
};
/** 앱을 켰을 때·오늘 1순을 마쳤을 때 소속정 정보가 부족하면 묻는다(하루에 계기별 한 번, [다시 묻지 않기]면 그 조합은 안 묻는다). */
export const HomeClubCheck = {
  issues(region, club, row) { if (!String(club || '').trim()) return ['NO_CLUB']; if (!row) return []; return String(row.address || '').trim() ? [] : ['NO_ADDRESS']; },
  muteKey: (label, issues) => label + '|' + issues.slice().sort().join(','),
  shouldAsk(issues, home, todayClub, askedToday, muted) { if (!issues.length || askedToday || muted) return false; if (issues.includes('NO_CLUB')) return true; return !todayClub || todayClub === home; },
  round1JustDone: (round, shots) => round === 1 && shots === 5,
  cleanAddress: (raw) => String(raw || '').trim().replace(/^대한민국/, '').trim().slice(0, 150),
  lines: (issues, label) => issues.map((i) => (i === 'NO_CLUB' ? '소속정(활터)이 입력되어 있지 않습니다.' : `소속정 ${label} 의 주소가 등록되어 있지 않습니다.`)),
};
