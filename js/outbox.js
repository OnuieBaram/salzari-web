// 서버 전송 큐(안드로이드 Outbox·ChangeTracker와 같은 규칙). 변경은 즉시 저장되어 앱을 닫아도 남는다.
import { RoundDiff, sanitizeMeta, emptyMeta } from './domain.js';

export const QUIET_MS = 4000, MAX_WAIT_MS = 15000;
export const flushAt = (first, last) => Math.min(last + QUIET_MS, first + MAX_WAIT_MS);
export const backoffMs = (f) => (f <= 1 ? 30000 : f === 2 ? 120000 : 600000);

const uniq = (a) => Array.from(new Set(a)).filter((x) => x >= 1 && x <= 99).sort((x, y) => x - y);
const minus = (a, b) => a.filter((x) => !b.includes(x));
const entryOf = (id, baseRev) => ({ id, rounds: [], held: [], stoppedDirty: false, metaAt: 0, deleteAt: null, editAt: 0, baseRev, startedAt: 0, rejected: null, ver: 0 });
export const sendable = (e) => e.rounds.length > 0 || e.stoppedDirty || e.metaAt > 0 || e.deleteAt != null;
export const hasAnything = (e) => sendable(e) || e.held.length > 0;

export class Outbox {
  constructor(prefs) { this.prefs = prefs; this.st = Outbox.fresh(); }
  static fresh() { return { sessions: [], serverRev: {}, gearDirty: false, firstAt: 0, lastAt: 0, failures: 0, retryAt: 0, weatherFp: {} }; }
  load() {
    const v = this.prefs.get('outbox');
    try {
      if (!v) { this.st = Outbox.fresh(); return; }
      const s = { ...Outbox.fresh(), ...v };
      s.sessions = (v.sessions || []).filter((e) => e && typeof e.id === 'string').map((e) => ({ ...entryOf(e.id, 0), ...e, rounds: uniq(e.rounds || []), held: uniq(e.held || []), ver: 0 }));
      this.st = s;
    } catch (e) { this.st = Outbox.fresh(); }
  }
  async _commit(n) { this.st = n; const save = { ...n, sessions: n.sessions.map(({ ver, ...rest }) => rest) }; await this.prefs.set('outbox', save); }
  _touch(s, now) { return { ...s, firstAt: s.firstAt === 0 ? now : s.firstAt, lastAt: now }; }
  _upsert(id, startedAt, f) {
    const list = this.st.sessions.slice(); const i = list.findIndex((e) => e.id === id);
    const cur = i >= 0 ? list[i] : entryOf(id, this.st.serverRev[id] || 0);
    const n = f({ ...cur, startedAt: startedAt > 0 ? startedAt : cur.startedAt, rejected: null, ver: cur.ver + 1 });
    if (i >= 0) list[i] = n; else list.push(n);
    return { ...this.st, sessions: list };
  }
  entry(id) { return this.st.sessions.find((e) => e.id === id) || null; }
  entries() { return this.st.sessions.slice(); }
  serverRev(id) { return this.st.serverRev[id] || 0; }
  async recordRounds(id, startedAt, complete, inProgress, stoppedChanged, editAt, now) {
    if (!complete.length && !inProgress.length && !stoppedChanged) return;
    let n = this._upsert(id, startedAt, (e) => ({ ...e, rounds: uniq(e.rounds.concat(complete)), held: minus(minus(uniq(e.held.concat(inProgress)), complete), e.rounds), stoppedDirty: e.stoppedDirty || stoppedChanged, editAt: Math.max(e.editAt, editAt) }));
    if (complete.length || stoppedChanged) n = this._touch(n, now);
    await this._commit(n);
  }
  async recordMeta(id, startedAt, metaAt, now) { await this._commit(this._touch(this._upsert(id, startedAt, (e) => ({ ...e, metaAt: Math.max(e.metaAt, metaAt) })), now)); }
  async recordDelete(id, deletedAt, now) {
    const prev = this.entry(id);
    const list = this.st.sessions.filter((e) => e.id !== id);
    list.push({ ...entryOf(id, this.st.serverRev[id] || 0), deleteAt: deletedAt, ver: (prev?.ver || 0) + 1 });
    const wf = { ...this.st.weatherFp }; delete wf[id];
    await this._commit(this._touch({ ...this.st, sessions: list, weatherFp: wf }, now));
  }
  async markGearDirty(now) { await this._commit(this._touch({ ...this.st, gearDirty: true }, now)); }
  async clearGearDirty() { await this._commit({ ...this.st, gearDirty: false }); await this._maybeIdle(); }
  async setServerRev(id, rev) { if (rev > 0 && this.st.serverRev[id] !== rev) await this._commit({ ...this.st, serverRev: { ...this.st.serverRev, [id]: rev } }); }
  weatherFp(id) { return this.st.weatherFp[id] || null; }
  async setWeatherFp(id, fp) { await this._commit({ ...this.st, weatherFp: { ...this.st.weatherFp, [id]: fp } }); }
  /** sent: 보내기 전 복사본. opt: {sentRounds, sentHeld, sentMeta, sentDelete, sentStopped} */
  async completeSent(sent, newRev, opt = {}) {
    const sentRounds = opt.sentRounds ?? sent.rounds, sentHeld = opt.sentHeld ?? [];
    const list = this.st.sessions.slice(); const i = list.findIndex((e) => e.id === sent.id);
    if (i >= 0 && list[i].ver === sent.ver) {
      const cur = list[i];
      const n = { ...cur, rounds: minus(cur.rounds, sentRounds), held: minus(cur.held, sentHeld), stoppedDirty: opt.sentStopped ? false : cur.stoppedDirty,
        metaAt: opt.sentMeta && cur.metaAt <= sent.metaAt ? 0 : cur.metaAt, deleteAt: opt.sentDelete && cur.deleteAt === sent.deleteAt ? null : cur.deleteAt };
      if (hasAnything(n)) list[i] = n; else list.splice(i, 1);
    }
    let s2 = { ...this.st, sessions: list };
    if (newRev != null && newRev > 0) s2 = { ...s2, serverRev: { ...s2.serverRev, [sent.id]: newRev } };
    await this._commit(s2); await this._maybeIdle();
  }
  async drop(id) { if (this.entry(id)) { await this._commit({ ...this.st, sessions: this.st.sessions.filter((e) => e.id !== id) }); await this._maybeIdle(); } }
  async reject(id, code) { const list = this.st.sessions.map((e) => (e.id === id ? { ...e, rejected: code } : e)); await this._commit({ ...this.st, sessions: list }); }
  async retryRejected() { if (this.st.sessions.some((e) => e.rejected != null)) await this._commit({ ...this.st, sessions: this.st.sessions.map((e) => ({ ...e, rejected: null })) }); }
  async fail(now) { const f = this.st.failures + 1; await this._commit({ ...this.st, failures: f, retryAt: now + backoffMs(f) }); }
  async succeeded() { if (this.st.failures || this.st.retryAt) await this._commit({ ...this.st, failures: 0, retryAt: 0 }); }
  async kick() { if (this.st.retryAt) await this._commit({ ...this.st, retryAt: 0 }); }
  async _maybeIdle() { if (!this.st.sessions.some((e) => sendable(e) && e.rejected == null) && !this.st.gearDirty && (this.st.firstAt || this.st.lastAt)) await this._commit({ ...this.st, firstAt: 0, lastAt: 0 }); }
  hasSendable() { return this.st.sessions.some((e) => sendable(e) && e.rejected == null) || this.st.gearDirty; }
  hasAny() { return this.st.sessions.some((e) => hasAnything(e) && e.rejected == null) || this.st.gearDirty; }
  due(now, force = false) { if (force) return this.hasAny(); if (!this.hasSendable()) return false; return now >= Math.max(flushAt(this.st.firstAt, this.st.lastAt), this.st.retryAt); }
  nextDueAt() { return this.hasSendable() ? Math.max(flushAt(this.st.firstAt, this.st.lastAt), this.st.retryAt) : null; }
  pendingCount() { return this.st.sessions.filter(hasAnything).length; }
  async clear() { this.st = Outbox.fresh(); await this.prefs.del('outbox'); }
}

const sessionFieldsDiffer = (a, b) => a.place !== b.place || a.note !== b.note || a.diary !== b.diary || JSON.stringify(a.gears) !== JSON.stringify(b.gears) || a.wx !== b.wx;

/** 로컬 변경 이벤트 -> 전송 큐. */
export function changeTracker(outbox) {
  return async (e) => {
    const now = Date.now();
    if (e.deletedAt != null) { await outbox.recordDelete(e.id, e.deletedAt, now); return; }
    const bm = sanitizeMeta(e.beforeMeta || emptyMeta()), am = sanitizeMeta(e.afterMeta || emptyMeta());
    const started = e.after?.startedAt || e.before?.startedAt || 0;
    const delta = bm.stopped.filter((x) => !am.stopped.includes(x)).concat(am.stopped.filter((x) => !bm.stopped.includes(x)));
    const changed = Array.from(new Set(RoundDiff.changed(e.before, e.after).concat(delta))).sort((a, b) => a - b);
    const [complete, progress] = RoundDiff.split(e.after, changed, am.stopped);
    await outbox.recordRounds(e.id, started, complete, progress, delta.length > 0, now, now);
    if (sessionFieldsDiffer(bm, am)) await outbox.recordMeta(e.id, started, now, now);
  };
}
