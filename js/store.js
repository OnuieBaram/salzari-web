// 기기 저장소(IndexedDB). 모든 데이터는 이 브라우저(앱) 저장소에만 있고, 로그아웃·탈회 때 모두 지운다.
// 메모리 사본을 기준으로 읽고, 바뀔 때마다 한 트랜잭션으로 디스크에 쓴다.
import { parseSession, sessionJson, sanitizeMeta, metaIsEmpty, emptyMeta, SessionMerge, DayEntry, TodayRoute, applyEdit, canon, sameRecs, profileFromObject, profileToJson, defaultProfile, Cond, GearBook, GearLogic, emptyMeta as em } from './domain.js';
import { dayKey } from './util.js';

const DB = 'salzari-web';
const VER = 1;
let dbp = null;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv'); if (!db.objectStoreNames.contains('keys')) db.createObjectStore('keys'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
export async function kvAll() {
  const db = await open();
  const tx = db.transaction('kv', 'readonly'); const st = tx.objectStore('kv');
  const [keys, vals] = await Promise.all([req(st.getAllKeys()), req(st.getAll())]);
  const m = new Map(); keys.forEach((k, i) => m.set(k, vals[i])); return m;
}
/** puts: [[key, value]], dels: [key] 를 한 트랜잭션으로. */
export async function kvWrite(puts = [], dels = []) {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction('kv', 'readwrite'); const st = tx.objectStore('kv');
    puts.forEach(([k, v]) => st.put(v, k)); dels.forEach((k) => st.delete(k));
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
  });
}
export async function kvClear() {
  const db = await open();
  return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').clear(); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}
export async function keyGet(k) { const db = await open(); return req(db.transaction('keys', 'readonly').objectStore('keys').get(k)); }
export async function keyPut(k, v) { const db = await open(); return new Promise((res, rej) => { const tx = db.transaction('keys', 'readwrite'); tx.objectStore('keys').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }
export async function keyDel(k) { const db = await open(); return new Promise((res) => { const tx = db.transaction('keys', 'readwrite'); tx.objectStore('keys').delete(k); tx.oncomplete = () => res(); tx.onerror = () => res(); }); }
export async function keyClear() { const db = await open(); return new Promise((res) => { const tx = db.transaction('keys', 'readwrite'); tx.objectStore('keys').clear(); tx.oncomplete = () => res(); tx.onerror = () => res(); }); }

/** 다른 탭에 변경을 알린다(같은 브라우저에서 두 탭을 열었을 때 화면을 맞춤). */
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('salzari-web') : null;
export function broadcast(kind) { try { bc?.postMessage({ kind, at: Date.now() }); } catch (e) { /* 무시 */ } }
export function onBroadcast(fn) { if (bc) bc.onmessage = (e) => fn(e.data); }

/**
 * 세션 저장소(안드로이드 SessionRepository와 같은 규칙).
 * 로컬 변경은 listener(ChangeTracker)에 알리고, 서버에서 받은 값(adopt/replaceRounds/silent updateMeta/applyRemoteDelete)은 알리지 않는다.
 */
export class Repo {
  constructor() { this.s = new Map(); this.m = new Map(); this.d = new Map(); this.listener = null; }
  load(kv) {
    this.s.clear(); this.m.clear(); this.d.clear();
    for (const [k, v] of kv) {
      if (k.startsWith('s:')) { const s = parseSession(v?.json); if (s) this.s.set(s.id, { session: s, updatedAt: Number(v.updatedAt) || 0, edited: !!v.edited }); }
      else if (k.startsWith('m:')) this.m.set(k.substring(2), sanitizeMeta(v));
      else if (k.startsWith('d:')) this.d.set(k.substring(2), Number(v) || 0);
    }
  }
  _sPut(st) { return ['s:' + st.session.id, { updatedAt: st.updatedAt, edited: st.edited, json: sessionJson(st.session) }]; }
  async _emit(id, beforeS, beforeM, deletedAt = null) {
    if (!this.listener) return;
    try { await this.listener({ id, before: beforeS, after: this.s.get(id)?.session || null, beforeMeta: beforeM, afterMeta: this.m.get(id) || null, deletedAt }); } catch (e) { console.error(e); }
  }
  list() { return Array.from(this.s.values()).sort((a, b) => b.session.startedAt - a.session.startedAt); }
  get(id) { return this.s.get(id) || null; }
  getMeta(id) { return this.m.get(id) || null; }
  allMeta() { return Object.fromEntries(this.m); }
  tombstones() { return Object.fromEntries(this.d); }
  /** 메타 쓰기(비면 삭제). 반환: [puts, dels] */
  _metaOps(id, meta) {
    const c = sanitizeMeta(meta);
    if (metaIsEmpty(c)) { this.m.delete(id); return [[], ['m:' + id]]; }
    this.m.set(id, c); return [[['m:' + id, c]], []];
  }
  async adopt(json, updatedAt, expectedId, edited) {
    const s = parseSession(json); if (!s || !SessionMerge.isSafeId(s.id) || !SessionMerge.isValid(s) || s.id !== expectedId) return false;
    const del = this.d.get(s.id); if (del != null && updatedAt <= del) return false;
    const cur = this.s.get(s.id);
    if (cur && sameRecs(cur.session, s) && JSON.stringify(cur.session.weather || null) === JSON.stringify(s.weather || null) && cur.updatedAt === updatedAt && cur.edited === edited) return false;
    const st = { session: canon(s), updatedAt, edited };
    this.s.set(s.id, st); const dels = []; if (del != null) { this.d.delete(s.id); dels.push('d:' + s.id); }
    await kvWrite([this._sPut(st)], dels); return true;
  }
  async replaceRounds(id, rounds) {
    const ks = Object.keys(rounds).map(Number); if (!SessionMerge.isSafeId(id) || !ks.length) return false;
    const st = this.s.get(id); if (!st) return false;
    const kept = st.session.records.filter((r) => !ks.includes(r.round)); const added = ks.flatMap((k) => rounds[k]);
    const s2 = canon({ ...st.session, records: kept.concat(added) });
    if (sameRecs(s2, st.session) || !SessionMerge.isValid(s2)) return false;
    const n = { ...st, session: s2 }; this.s.set(id, n); await kvWrite([this._sPut(n)]); return true;
  }
  async edit(id, round, arrow, e) {
    if (!SessionMerge.isSafeId(id)) return false;
    const st = this.s.get(id); if (!st) return false;
    const ed = applyEdit(st.session, round, arrow, e); if (!ed || !SessionMerge.isValid(ed)) return false;
    const n = { session: ed, updatedAt: st.updatedAt, edited: true }; this.s.set(id, n); await kvWrite([this._sPut(n)]);
    await this._emit(id, st.session, this.m.get(id) || null); return true;
  }
  async updateMeta(id, f, silent = false) {
    if (!SessionMerge.isSafeId(id)) return false;
    const bm = this.m.get(id) || null;
    const [p, d] = this._metaOps(id, f(bm ? { ...bm } : emptyMeta()));
    await kvWrite(p, d);
    if (!silent) await this._emit(id, this.s.get(id)?.session || null, bm);
    return true;
  }
  todayStored(now) {
    const t = dayKey(now);
    return TodayRoute.pickTarget(this.list().filter((st) => dayKey(st.session.startedAt) === t), (x) => x.session);
  }
  async stopRound(now, round, stop) {
    const st = this.todayStored(now); if (!st) return false;
    const meta = this.m.get(st.session.id) || emptyMeta();
    if (stop ? !DayEntry.canStop(st.session, round, meta.stopped) : !DayEntry.canUnstop(st.session, round, meta.stopped)) return false;
    const nm = { ...meta, stopped: stop ? meta.stopped.concat([round]) : meta.stopped.filter((x) => x !== round) };
    const [p, d] = this._metaOps(st.session.id, nm); await kvWrite(p, d);
    await this._emit(st.session.id, st.session, meta); return true;
  }
  /** 당일 입력. 반환은 DayEntry.apply 결과. */
  async enterToday(now, pos, e, condSeq, gear) {
    const today = dayKey(now);
    const existing = this.todayStored(now);
    const base = existing?.session || { id: DayEntry.sessionId(today), startedAt: now, records: [] };
    const metaPre = this.m.get(base.id) || emptyMeta();
    const out = DayEntry.apply(base, pos, e, now, metaPre.stopped);
    if (!out.ok) return out;
    if (!SessionMerge.isSafeId(out.session.id) || !SessionMerge.isValid(out.session)) return { ok: false, reason: 'OUT_OF_RANGE' };
    const phoneOwned = !existing || out.session.id.startsWith('phone-');
    const upd = phoneOwned ? Math.max(existing?.updatedAt || 0, now) : existing.updatedAt;
    const st = { session: out.session, updatedAt: upd, edited: !phoneOwned };
    const id = out.session.id;
    const meta = this.m.get(id) || emptyMeta();
    const roundEmpty = !out.session.records.some((r) => r.round === pos.round);
    const rc = { ...meta.roundCond };
    if (roundEmpty) delete rc[pos.round]; else if (condSeq != null && rc[pos.round] == null) rc[pos.round] = condSeq;
    let m2 = { ...meta, roundCond: rc };
    if (roundEmpty) m2.stopped = m2.stopped.filter((x) => x !== pos.round);
    if (gear && !m2.gears.length && !base.records.length) m2.gears = [{ from: 1, b: gear.b, bf: gear.bf, a: gear.a, af: gear.af, c: gear.c || '' }];
    this.s.set(id, st);
    const puts = [this._sPut(st)]; const dels = [];
    if (JSON.stringify(sanitizeMeta(m2)) !== JSON.stringify(sanitizeMeta(meta))) { const [p, d] = this._metaOps(id, m2); puts.push(...p); dels.push(...d); }
    await kvWrite(puts, dels);
    await this._emit(id, existing?.session || null, metaPre);
    return out;
  }
  async deleteRoundToday(now, round) {
    const ex = this.todayStored(now); if (!ex || !ex.session.records.some((r) => r.round === round)) return false;
    const s2 = DayEntry.deleteRound(ex.session, round); const id = s2.id; const phoneOwned = id.startsWith('phone-');
    const st = { session: s2, updatedAt: phoneOwned ? Math.max(ex.updatedAt, now) : ex.updatedAt, edited: !phoneOwned };
    const meta = this.m.get(id) || emptyMeta();
    const m2 = { ...meta, roundCond: DayEntry.shiftRoundCond(meta.roundCond, round), stopped: DayEntry.shiftStopped(meta.stopped, round), gears: DayEntry.shiftGears(meta.gears, round) };
    this.s.set(id, st); const [p, d] = this._metaOps(id, m2);
    await kvWrite([this._sPut(st), ...p], d);
    await this._emit(id, ex.session, meta); return true;
  }
  async delete(id) {
    if (!SessionMerge.isSafeId(id)) return false;
    const ex = this.s.get(id); if (!ex) return false;
    const bm = this.m.get(id) || null;
    this.s.delete(id); this.m.delete(id); this.d.set(id, ex.updatedAt);
    await kvWrite([['d:' + id, ex.updatedAt]], ['s:' + id, 'm:' + id]);
    if (this.listener) try { await this.listener({ id, before: ex.session, after: null, beforeMeta: bm, afterMeta: null, deletedAt: ex.updatedAt }); } catch (e) { console.error(e); }
    return true;
  }
  async applyRemoteDelete(id, deletedAt) {
    if (!SessionMerge.isSafeId(id)) return false;
    const ex = this.s.get(id); if (ex && ex.updatedAt > deletedAt) return false;
    const old = this.d.get(id); if (!ex && old != null && old >= deletedAt) return false;
    this.d.set(id, deletedAt); const dels = [];
    if (ex) { this.s.delete(id); this.m.delete(id); dels.push('s:' + id, 'm:' + id); }
    await kvWrite([['d:' + id, deletedAt]], dels); return true;
  }
  /** 당일 초기화: 오늘 세션 모두 삭제 + 세션 없이 남은 오늘 메타 비우기. */
  async resetDay(now) {
    const t = dayKey(now); let n = 0;
    for (const st of this.list().filter((x) => dayKey(x.session.startedAt) === t)) if (await this.delete(st.session.id)) n++;
    await this.updateMeta(DayEntry.sessionId(t), () => emptyMeta());
    return n;
  }
  clearMemory() { this.s.clear(); this.m.clear(); this.d.clear(); }
}

/** 단일 값 저장소들(프로필·조건 이력·활/화살·설정 등). */
export class Prefs {
  constructor() { this.v = {}; }
  load(kv) { this.v = {}; for (const [k, v] of kv) if (k.startsWith('p:')) this.v[k.substring(2)] = v; }
  get(k, fb = null) { return this.v[k] === undefined ? fb : this.v[k]; }
  async set(k, val) { this.v[k] = val; await kvWrite([['p:' + k, val]]); }
  async del(...ks) { ks.forEach((k) => delete this.v[k]); await kvWrite([], ks.map((k) => 'p:' + k)); }
  keys() { return Object.keys(this.v); }
  clearMemory() { this.v = {}; }
}
