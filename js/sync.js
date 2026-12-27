// 로컬 저장소 <-> Supabase 동기화와 로그인 상태(안드로이드 SyncEngine·SessionSender·ExtrasSync·CloudSync와 같은 규칙).
import { Api, ApiError, readConfig } from './api.js';
import { saveSession, loadSession, hasSession, clearSession, acctGet, acctSet, acctClear } from './secret.js';
import { onBroadcast } from './store.js';
import { flushAt } from './outbox.js';
import {
  parseRemote, parseSession, sessionJson, SessionMerge, RoundDiff, ServerMapping, emptyMeta, metaEq, metaIsEmpty, profileFromRow, profileRow, profileRowLegacy, profileRowNoTitle, ClubChange, SignupRules,
  profileToJson, Cond, snapToJson, figuresByDay, dayStatRow, dayStatToRow, GearBook, FeedbackRules, parseFeedback,
} from './domain.js';
import { sha256, Mutex, utf8Len } from './util.js';

export const MSG = {
  OFFLINE: '서버에 연결할 수 없습니다. 네트워크를 확인한 뒤 다시 시도하세요',
  LOCKED: '로그인이 만료되었습니다. 이 기기의 기록은 그대로 보존되어 있습니다. 같은 계정으로 다시 로그인하세요.',
  BAD_LOGIN: '이메일 또는 비밀번호가 올바르지 않습니다',
  SAVE_FAILED: '서버에 저장하지 못했습니다. 네트워크를 확인한 뒤 다시 시도하세요. 기록은 그대로 보존되어 있습니다.',
  WIPE_FAILED: '로그아웃 처리 중 오류가 발생했습니다. 다시 시도하세요.',
  LOGOUT_TITLE: '로그아웃할까요?',
  LOGOUT_BODY: '서버에 기록을 저장한 뒤 이 기기의 데이터를 모두 지우고 로그아웃합니다. 다시 로그인하면 서버에서 기록을 불러옵니다.',
  SWITCH_TITLE: '다른 계정으로 로그인합니다',
  SWITCH_BODY: '이전 계정의 서버에 저장하지 못한 기록이 이 기기에 있습니다. 새 계정으로 시작하면 삭제됩니다.',
  SWITCH_WIPE: '삭제하고 시작',
  RC_SENT: '가입된 계정이 있다면 살자리에서 보낸 비밀번호 재설정 안내 메일이 도착합니다. 메일의 링크를 누르면 이 웹앱이 열려 새 비밀번호를 정할 수 있습니다. 메일이 보이지 않으면 스팸함을 확인하세요. 링크는 한 번만 사용할 수 있고 일정 시간 후 만료됩니다.',
  RC_UNUSABLE: '링크가 만료되었거나 이미 사용되었습니다. 재설정 메일을 다시 요청하세요.',
};
const OFFLINE_RETRY = '서버에 연결할 수 없어 나중에 다시 시도합니다';

// ---------------- 오류 분류 ----------------
export const SyncErrors = {
  kind(e) { if (e.isAuth) return 'AUTH'; if (e.code === 429 || e.code === 408 || e.code >= 500 || e.code === 404) return 'RETRY'; return 'REJECT'; },
  message(e) {
    const m = (e.message || '').toLowerCase();
    if (e.sqlState === '54000' || m.includes('row limit') || m.includes('too large')) return '서버 저장 한도를 넘었습니다. 오래된 기록을 정리하세요';
    if (e.code === 404) return '서버에 0.501 스키마가 적용되지 않았습니다(관리자에게 문의)';
    if (e.code === 429) return '요청이 많습니다. 잠시 후 다시 시도합니다';
    if (e.code >= 500) return '서버 오류입니다. 잠시 후 다시 시도합니다';
    if (e.sqlState === '22023' || e.sqlState === '23514') return `서버가 저장 값을 받아들이지 않았습니다(${e.sqlState})`;
    return `서버 저장에 실패했습니다(${e.code})`;
  },
};
function dayOfId(id) { const m = /^phone-(\d{4})(\d{2})(\d{2})$/.exec(id); return m ? `${Number(m[2])}월 ${Number(m[3])}일` : '해당 날짜'; }
function noticeOf(r) {
  const parts = [];
  Object.entries(r.conflicts).forEach(([id, rs]) => parts.push(`다른 기기에서 먼저 수정된 순 ${rs.slice().sort((a, b) => a - b).join(', ')}이(가) 반영되었습니다(${dayOfId(id)})`));
  if (r.serverDeleted.length) parts.push(`서버에서 삭제된 기록 ${r.serverDeleted.length}건을 이 기기에서도 삭제했습니다`);
  if (r.deleteRefused.length) parts.push('삭제 후 새 기록이 들어와 삭제하지 못했습니다');
  if (r.metaAdopted.length) parts.push(`다른 기기에서 먼저 고친 일기·사정 ${r.metaAdopted.length}건이 반영되었습니다`);
  const rej = Object.values(r.rejected); if (rej.length) parts.push(rej[0]);
  return parts.length ? parts.join('\n') : null;
}
const newAcc = () => ({ sent: 0, conflicts: {}, serverDeleted: [], deleteRefused: [], metaAdopted: [], rejected: {}, error: null });
const accChanged = (a) => Object.keys(a.conflicts).length > 0 || a.serverDeleted.length > 0 || a.metaAdopted.length > 0;

// ---------------- 서버 응답 반영 ----------------
class ReplyApplier {
  constructor(data) { this.d = data; }
  async _deleted(id, acc) { const st = this.d.repo.get(id); if (st) await this.d.repo.applyRemoteDelete(id, st.updatedAt); await this.d.outbox.drop(id); acc.serverDeleted.push(id); }
  async rounds(id, reply, acc) {
    if (!reply?.ok) { if (reply?.reason === 'deleted') await this._deleted(id, acc); return null; }
    acc.sent++;
    const conf = Array.isArray(reply.conflicts) ? reply.conflicts.map(Number) : [];
    if (conf.length) {
      const server = RoundDiff.parseRounds(reply.server_rounds);
      const local = RoundDiff.byRound(this.d.repo.get(id)?.session);
      const diff = conf.filter((r) => JSON.stringify(server[r] || []) !== JSON.stringify(local[r] || []));
      if (Object.keys(server).length) await this.d.repo.replaceRounds(id, server);
      if (diff.length) acc.conflicts[id] = diff;
    }
    return Number(reply.rev) > 0 ? Number(reply.rev) : null;
  }
  async meta(id, reply, acc) {
    if (!reply?.ok) { if (reply?.reason === 'deleted') await this._deleted(id, acc); return null; }
    if (reply.applied === false && reply.server && typeof reply.server === 'object') {
      await this.d.repo.updateMeta(id, (cur) => ServerMapping.metaFromServerReply(reply.server, cur), true);
      acc.metaAdopted.push(id);
    }
    return Number(reply.rev) > 0 ? Number(reply.rev) : null;
  }
  delete(id, reply, acc) {
    if (reply?.ok) { acc.sent++; return null; }
    if (reply?.reason === 'newer') acc.deleteRefused.push(id);
    return Number(reply?.rev) > 0 ? Number(reply.rev) : null;
  }
}

let weatherUnsupported = false;
async function pushWeather(api, data, token, id, s) {
  const fp = await ServerMapping.weatherFingerprint(s); if (!fp || weatherUnsupported || data.outbox.weatherFp(id) === fp) return;
  try {
    const r = await api.putSessionWeather(token, id, { code: s.weather.code, tempC: s.weather.tempC, windDeg: s.weather.windDeg, windMs: s.weather.windMs });
    if (r.ok) { await data.outbox.setWeatherFp(id, fp); if (Number(r.rev) > 0) await data.outbox.setServerRev(id, Number(r.rev)); }
  } catch (e) {
    if (e.isAuth) throw e;
    if (e.isApi && (e.code === 404 || e.sqlState === 'PGRST202' || e.sqlState === '42883')) weatherUnsupported = true;
  }
}

// ---------------- 순 단위 증분 전송 ----------------
class SessionSender {
  constructor(api, data) { this.api = api; this.d = data; this.ap = new ReplyApplier(data); }
  async flush(token, force) {
    const acc = newAcc(); const ob = this.d.outbox;
    for (const e0 of ob.entries()) {
      if (e0.rejected != null) continue;
      if (!force && !(e0.rounds.length || e0.stoppedDirty || e0.metaAt > 0 || e0.deleteAt != null)) continue;
      try { await this.sendEntry(token, e0.id, force, acc); }
      catch (ex) {
        if (!ex.isApi) { await ob.fail(Date.now()); acc.error = OFFLINE_RETRY; return acc; }
        const k = SyncErrors.kind(ex);
        if (k === 'AUTH') throw ex;
        if (k === 'RETRY') { await ob.fail(Date.now()); acc.error = SyncErrors.message(ex); return acc; }
        await ob.reject(e0.id, ex.sqlState || String(ex.code)); acc.rejected[e0.id] = SyncErrors.message(ex);
      }
    }
    if (!acc.error) await ob.succeeded();
    return acc;
  }
  async sendEntry(token, id, force, acc) {
    const ob = this.d.outbox, repo = this.d.repo;
    let cur = ob.entry(id);
    if (cur && cur.deleteAt != null) {
      const reply = await this.api.deleteSession(token, id, cur.deleteAt);
      const rev = this.ap.delete(id, reply, acc);
      await ob.completeSent(cur, rev, { sentRounds: [], sentDelete: true });
    }
    cur = ob.entry(id);
    if (cur) {
      const held = force ? cur.held : [];
      if (cur.rounds.length || cur.stoppedDirty || held.length) {
        const st = repo.get(id);
        if (!st) await ob.completeSent(cur, null, { sentRounds: cur.rounds, sentHeld: held, sentStopped: true });
        else {
          const meta = repo.getMeta(id) || emptyMeta();
          const reply = await this.api.putSessionRounds(token, id, cur.baseRev, st.session.startedAt, st.updatedAt, cur.editAt > 0 ? cur.editAt : Date.now(),
            RoundDiff.roundsJson(st.session, cur.rounds.concat(held)), ServerMapping.roundCondToJson(meta.roundCond), ServerMapping.stoppedToJson(meta.stopped), st.edited);
          const rev = await this.ap.rounds(id, reply, acc);
          await ob.completeSent(cur, rev, { sentRounds: cur.rounds, sentHeld: held, sentStopped: true });
          if (reply.ok) await pushWeather(this.api, this.d, token, id, st.session);
        }
      }
    }
    cur = ob.entry(id);
    if (cur && cur.metaAt > 0) {
      const a = ServerMapping.metaArgs(repo.getMeta(id));
      const started = repo.get(id)?.session?.startedAt || (cur.startedAt > 0 ? cur.startedAt : Date.now());
      const reply = await this.api.putSessionMeta(token, id, cur.metaAt, started, a);
      const rev = await this.ap.meta(id, reply, acc);
      await ob.completeSent(cur, rev, { sentRounds: [], sentMeta: true });
    }
  }
}

// ---------------- 로그아웃 일괄 저장·로그인 복원(활/화살·피드백) ----------------
const MAX_SESSIONS = 500, MAX_BYTES = 2500000;
class ExtrasSync {
  constructor(api, data) { this.api = api; this.d = data; this.ap = new ReplyApplier(data); }
  async buildItems() {
    const items = []; const now = Date.now(); const repo = this.d.repo;
    for (const e of this.d.outbox.entries()) {
      if (e.deleteAt != null) { const p = { id: e.id, deleted: true, updated_at: e.deleteAt }; items.push({ id: e.id, kind: 'DELETE', p, snap: e, bytes: utf8Len(JSON.stringify(p)) }); }
      const hasRounds = e.rounds.length > 0 || e.held.length > 0 || e.stoppedDirty;
      if (!hasRounds && e.metaAt === 0) continue;
      const st = repo.get(e.id); const meta = repo.getMeta(e.id) || emptyMeta();
      const p = { id: e.id, base_rev: e.baseRev, edit_at: e.editAt > 0 ? e.editAt : now };
      if (st) {
        Object.assign(p, { started_at: st.session.startedAt, updated_at: st.updatedAt, edited: st.edited, rounds: RoundDiff.roundsJson(st.session, e.rounds.concat(e.held)) });
        if (hasRounds) { p.round_cond = ServerMapping.roundCondToJson(meta.roundCond); p.stopped = ServerMapping.stoppedToJson(meta.stopped); }
      } else {
        if (e.metaAt === 0) { await this.d.outbox.drop(e.id); continue; }
        Object.assign(p, { started_at: e.startedAt > 0 ? e.startedAt : now, updated_at: e.metaAt, edited: false, rounds: {} });
      }
      if (e.metaAt > 0) { const a = ServerMapping.metaArgs(meta); p.meta = { meta_at: e.metaAt, place: a.place, note: a.note, diary: a.diary, gear_log: a.gearLog, wx: a.wx }; }
      items.push({ id: e.id, kind: 'PUT', p, snap: e, bytes: utf8Len(JSON.stringify(p)), hasMeta: e.metaAt > 0, session: st?.session || null });
    }
    return items;
  }
  gearRows() { return this.d.gear().items.slice(0, GearBook.MAX_ROWS).map(GearBook.toRow); }
  condRows() { return this.d.cond().slice(0, 2000).map((e) => ({ seq: e.seq, at: e.at, snap: snapToJson(e.snap) })); }
  async push(token) {
    const items = await this.buildItems(); const gear = this.gearRows(), cond = this.condRows();
    const extra = utf8Len(JSON.stringify(gear)) + utf8Len(JSON.stringify(cond));
    const chunks = []; let cur = [], bytes = extra;
    for (const it of items) { if (cur.length && (cur.length >= MAX_SESSIONS || bytes + it.bytes > MAX_BYTES)) { chunks.push(cur); cur = []; bytes = 0; } cur.push(it); bytes += it.bytes; }
    if (cur.length || !chunks.length) chunks.push(cur);
    const acc = newAcc();
    for (let ci = 0; ci < chunks.length; ci++) {
      const ch = chunks[ci];
      const res = await this.api.pushAll(token, { sessions: ch.map((x) => x.p), gear: ci === 0 ? gear : [], conditions: ci === 0 ? cond : [] });
      const arr = Array.isArray(res.sessions) ? res.sessions : [];
      if (arr.length !== ch.length) throw new Error(`push_all 응답 수가 맞지 않음(${arr.length}/${ch.length})`);
      for (let i = 0; i < ch.length; i++) {
        const it = ch[i], r = arr[i] || {};
        if (it.kind === 'DELETE') { const rev = this.ap.delete(it.id, r, acc); await this.d.outbox.completeSent(it.snap, rev, { sentRounds: [], sentDelete: true }); }
        else {
          let rev = await this.ap.rounds(it.id, r, acc);
          if (r.meta && typeof r.meta === 'object') { const m = await this.ap.meta(it.id, r.meta, acc); if (m) rev = m; }
          await this.d.outbox.completeSent(it.snap, rev, { sentRounds: it.snap.rounds, sentHeld: it.snap.held, sentMeta: it.hasMeta, sentStopped: true });
          if (it.session && r.ok) await pushWeather(this.api, this.d, token, it.id, it.session);
        }
      }
    }
    await this.d.outbox.clearGearDirty();
    return acc;
  }
  async flushGear(token) { await this.api.pushAll(token, { sessions: [], gear: this.gearRows(), conditions: [] }); await this.d.outbox.clearGearDirty(); }
  async restore(token, uid) {
    const remote = (await this.api.fetchGear(token)).map(GearBook.itemFromRow).filter(Boolean);
    const local = this.d.gear(); let book = GearBook.mergeRemote(local, remote); const now = Date.now();
    if (!remote.length && !local.seeded) book = await GearBook.seed(book, this.d.profile(), this.d.cond(), now);
    else if (!book.seeded) book = { ...book, seeded: true };
    if (JSON.stringify(GearBook.toJson(book)) !== JSON.stringify(GearBook.toJson(local))) await this.d.saveGear(book, false);
    const byId = new Map(remote.map((r) => [r.id, r]));
    if (book.items.some((l) => { const r = byId.get(l.id); return !r || l.updatedAt > r.updatedAt; })) await this.d.outbox.markGearDirty(now);
    try { await refreshFeedback(this.api, this.d, token, uid); } catch (e) { if (e.isAuth) throw e; }
  }
}
async function refreshFeedback(api, data, token, uid) {
  const rows = await api.fetchMyFeedback(token, uid);
  const items = rows.map(parseFeedback).filter(Boolean).sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
  await data.saveFeedback(rows.filter((o) => items.some((i) => i.id === Number(o.id))));
  return items;
}

// ---------------- 동기화 엔진 ----------------
const isMissingProfileColumn = (e) => e.isApi && e.code === 400 && (e.sqlState === 'PGRST204' || /gender|myung|title|share_club|chomolgi/.test(e.message || '') || (e.sqlState === '23514' && (e.message || '').includes('dan_n')));
const fpProfile = (p) => sha256('profile|' + JSON.stringify(profileToJson(p)));
const fpCond = (e) => sha256(`cond|${e.seq}|${e.at}|${JSON.stringify(snapToJson(e.snap))}`);
const fpDay = (r) => sha256(`ds|${r.date}|${r.name}|${r.region}|${r.club}|${r.shots}|${r.hits}|${r.rounds}|${r.mongi}|${r.firstMongiAt}|${r.lastMongiAt}`);

class SyncEngine {
  constructor(api, data) { this.api = api; this.d = data; this.sender = new SessionSender(api, data); this.extras = new ExtrasSync(api, data); }
  async run(token, uid, mode, flush = true, force = false) {
    const d = this.d, repo = d.repo, ob = d.outbox, now = Date.now();
    let pulled = 0, deletedLocally = 0;
    if (mode === 'FULL') {
      await ob.retryRejected();
      const remote = (await this.api.fetchSessions(token)).map(parseRemote).filter(Boolean);
      const byId = new Map(remote.map((r) => [r.id, r]));
      for (const r of remote) {
        const entry = ob.entry(r.id);
        if (r.deleted) {
          if (await repo.applyRemoteDelete(r.id, r.updatedAt)) { deletedLocally++; await ob.drop(r.id); }
          else if (entry && entry.deleteAt != null && !entry.rounds.length && !entry.held.length && entry.metaAt === 0) await ob.drop(r.id);
          else if (!entry) { const l = repo.get(r.id); if (l && l.updatedAt > r.updatedAt) await this.enqueueWhole(r.id, l.session, repo.getMeta(r.id), now); }
          continue;
        }
        if (entry?.deleteAt != null) continue;
        if (!SessionMerge.isSafeId(r.id)) continue;
        const rs = parseSession(r.data);
        if (!rs || rs.id !== r.id || !SessionMerge.isValid(rs)) continue;
        pulled += await this.mergeOne(r, rs, entry, now);
      }
      const metas = repo.allMeta();
      for (const st of repo.list()) { const id = st.session.id; if (byId.has(id) || ob.entry(id)) continue; await this.enqueueWhole(id, st.session, metas[id], now); }
      for (const [id, m] of Object.entries(metas)) { if (byId.has(id) || ob.entry(id) || repo.get(id) || metaIsEmpty(m)) continue; await ob.recordMeta(id, 0, now, now); }
      for (const [id, at] of Object.entries(repo.tombstones())) {
        const r = byId.get(id); if (r && r.deleted) continue; if (ob.entry(id)?.deleteAt != null) continue;
        if (!r || r.updatedAt <= at) await ob.recordDelete(id, at, now);
      }
    }
    let report = newAcc();
    if (flush) {
      if (mode === 'FULL' || force || ob.due(now)) report = await this.sender.flush(token, mode === 'FULL' || force);
      if (ob.st.gearDirty) await this.extras.flushGear(token);
    }
    // 프로필
    let local = d.profile();
    const untouched = !local.name && !local.club && !local.note && !local.region;
    let profileChanged = false, clubLimitUntil = null;
    const saveLocal = async (p) => { await d.prefs.set('profile', profileToJson(p)); local = p; profileChanged = true; };
    // 0.517: 소속정은 서버가 기준(관리자 변경·횟수 제한). 이 기기에서 소속정을 안 바꿨으면 서버 값을 따른다(전체 동기화 때).
    if (!untouched && mode === 'FULL' && d.fp('clubBase') != null && d.fp('clubBase') === ClubChange.key(local)) {
      const o = await this.api.fetchProfile(token); const n = o ? ClubChange.adopt(local, profileFromRow(o)) : null; if (n) await saveLocal(n);
    }
    if (untouched) {
      if (mode === 'FULL') { const o = await this.api.fetchProfile(token); if (o) { const p = profileFromRow(o); await d.prefs.set('profile', profileToJson(p)); local = p; await d.setFp('profile', await fpProfile(p)); } }
    } else {
      if (d.fp('profile') !== await fpProfile(local)) {
        try { await this.pushProfile(token, uid, local); }
        catch (e) {
          // 0.517: 소속정 변경 횟수 초과 — 서버 소속정으로 되돌리고 나머지 값은 다시 보낸다
          if (!(e.isApi && /CLUB_CHANGE_LIMIT/.test(e.message || ''))) throw e;
          clubLimitUntil = e.hint || '';
          const o = await this.api.fetchProfile(token); const n = o ? ClubChange.adopt(local, profileFromRow(o)) : null; if (!n) throw e;
          await saveLocal(n); await this.pushProfile(token, uid, local);
        }
        await d.setFp('profile', await fpProfile(local));
      }
      await d.setFp('clubBase', ClubChange.key(local));
    }
    // 조건 이력
    if (mode === 'FULL') {
      const remoteH = Cond.fromJson(await this.api.fetchConditionHistory(token));
      const cur = d.cond(); const merged = Cond.merge(cur, remoteH);
      if (JSON.stringify(Cond.toJson(merged)) !== JSON.stringify(Cond.toJson(cur))) await d.saveCond(merged);
      const seqs = new Set(remoteH.map((e) => e.seq));
      const up = merged.filter((e) => !seqs.has(e.seq));
      await this.api.upsertConditionHistory(token, up.map((e) => ({ user_id: uid, seq: e.seq, at: e.at, snap: snapToJson(e.snap) })));
      for (const e of merged) await d.setFp('c:' + e.seq, await fpCond(e));
    } else {
      const up = d.cond().filter((e) => d.fp('c:' + e.seq) == null);
      await this.api.upsertConditionHistory(token, up.map((e) => ({ user_id: uid, seq: e.seq, at: e.at, snap: snapToJson(e.snap) })));
      for (const e of up) await d.setFp('c:' + e.seq, await fpCond(e));
    }
    // 순위용 일별 요약(공개 동의한 경우에만)
    if (local.rankOptIn) {
      const first = d.fp('rankOpt') !== 'on';
      const rows = figuresByDay(repo.list(), repo.allMeta()).map((f) => dayStatRow(f, uid, local.name, local.region, local.club));
      const up = []; for (const r of rows) if (first || d.fp('d:' + r.date) !== await fpDay(r)) up.push(r);
      await this.api.upsertDayStats(token, up.map((r) => dayStatToRow(uid, r)));
      for (const r of up) await d.setFp('d:' + r.date, await fpDay(r));
      await d.setFp('rankOpt', 'on');
    } else if (d.fp('rankOpt') === 'on') {
      await this.api.deleteMyDayStats(token, uid); await d.setFp('rankOpt', 'off');
    }
    return { pulled, deletedLocally, report, clubLimitUntil, localChanged: pulled > 0 || deletedLocally > 0 || accChanged(report) || profileChanged };
  }
  /** 프로필 올리기. 열이 없는 서버는 0.517 열(title·share_club) → 추가분2 열(gender·myung) 순으로 빼고 다시 보낸다. */
  async pushProfile(token, uid, p) {
    try { await this.api.upsertProfile(token, profileRow(uid, p)); return; } catch (e) { if (!isMissingProfileColumn(e)) throw e; }
    try { await this.api.upsertProfile(token, profileRowNoTitle(uid, p)); return; } catch (e) { if (!isMissingProfileColumn(e)) throw e; }
    await this.api.upsertProfile(token, profileRowLegacy(uid, p));
  }
  async mergeOne(r, rs, entry, now) {
    const repo = this.d.repo, ob = this.d.outbox; let changed = 0; const id = r.id;
    const local = repo.get(id), localMeta = repo.getMeta(id);
    const keep = entry ? entry.rounds.concat(entry.held) : [];
    const pendingMeta = (entry?.metaAt || 0) > 0;
    const known = ob.serverRev(id);
    const same = (await ServerMapping.contentFingerprint(local?.session, localMeta)) === (await ServerMapping.contentFingerprint(rs, ServerMapping.metaFromRemote(r)));
    if (!entry && local && !same) {
      const localHasMore = rs.records.length === 0 && local.session.records.length > 0;
      const localNewer = localHasMore || (known > 0 ? (r.rev >= 1 && r.rev <= known) : (local.updatedAt > r.updatedAt || (local.updatedAt === r.updatedAt && local.edited && !r.edited)));
      if (localNewer) { await this.enqueueWhole(id, local.session, localMeta, now); return 0; }
    }
    if (!(local == null && rs.records.length === 0)) {
      const merged = local == null ? rs : RoundDiff.merge(local.session, rs, keep);
      const localSame = local != null && (await ServerMapping.contentFingerprint(local.session, null)) === (await ServerMapping.contentFingerprint(merged, null));
      if (!localSame) {
        const upd = local != null && keep.length ? Math.max(local.updatedAt, r.updatedAt) : r.updatedAt;
        const edited = r.edited || (local?.edited === true && keep.length > 0);
        if (await repo.adopt(sessionJson(merged), upd, id, edited)) changed++;
      }
    }
    const [mm, needPush] = ServerMapping.mergeMeta(localMeta, r, pendingMeta, keep);
    if (!metaEq(mm, localMeta || emptyMeta())) { if (await repo.updateMeta(id, () => mm, true)) changed++; }
    if (needPush && !entry) await ob.recordMeta(id, rs.startedAt, now, now);
    await ob.setServerRev(id, r.rev);
    return changed;
  }
  async enqueueWhole(id, s, meta, now) {
    const stopped = meta?.stopped || [];
    const rounds = Array.from(new Set(s.records.map((x) => x.round).concat(stopped))).sort((a, b) => a - b);
    const [done, progress] = RoundDiff.split(s, rounds, stopped);
    await this.d.outbox.recordRounds(id, s.startedAt, done, progress, stopped.length > 0, now, now);
    if (meta && (meta.place || meta.note || meta.diary || meta.gears.length || meta.wx)) await this.d.outbox.recordMeta(id, s.startedAt, now, now);
  }
}

// ---------------- 로그인 상태·스케줄 ----------------
class Throttle {
  constructor() { this.fails = 0; this.until = 0; }
  remaining() { return Math.max(0, this.until - Date.now()); }
  failed() { this.fails++; if (this.fails >= 5) { this.until = Date.now() + 30000; this.fails = 0; } }
  ok() { this.fails = 0; this.until = 0; }
}
function friendlySignIn(e, create) {
  const m = (e.message || '').toLowerCase();
  if (e.code === 429) return '요청이 많습니다. 잠시 후 다시 시도하세요';
  if (e.code >= 500) return '서버 오류입니다. 잠시 후 다시 시도하세요';
  if (create && (e.code === 422 || (e.code === 400 && m.includes('registered')))) return '이미 가입된 이메일이거나 형식이 올바르지 않습니다';
  if (e.code === 400 && m.includes('not confirmed')) return '이메일 확인이 필요합니다';
  if (create) return '가입할 수 없습니다. 입력한 내용을 확인하세요';
  return MSG.BAD_LOGIN;
}
const friendly = (e) => (e.code === 404 ? '서버 테이블이 없습니다. 관리자에게 문의하세요' : e.code === 429 ? '요청이 많습니다. 잠시 후 다시 시도하세요' : `서버 오류(${e.code})`);
export async function idHash(uid) { return sha256('salzari-acct-v1|' + uid); }

export class Cloud {
  constructor(data) {
    this.d = data; this.cfg = readConfig(); this.api = new Api(this.cfg);
    this.state = { configured: this.cfg.ok, configReason: this.cfg.reason, email: null, provider: null, busy: false, lastSyncAt: 0, message: null, switchPrompt: false, locked: false, restoring: false, syncNotice: null,
      recovery: 'none', recoveryEmail: '', recoveryBusy: false, recoveryError: null, info: null };
    this.subs = new Set(); this.mutex = new Mutex(); this.throttle = new Throttle();
    this.access = null; this.accessExp = 0; this.uid = null;
    this.reqFirst = 0; this.reqLast = 0; this.timer = null; this.startedOnce = false; this.loggingOut = false; this.again = false;
    this.pending = null; this.recoveryToken = null;
    data.onLocalChange = () => this.request();
  }
  subscribe(f) { this.subs.add(f); return () => this.subs.delete(f); }
  set(patch) { this.state = { ...this.state, ...patch }; this.subs.forEach((f) => { try { f(); } catch (e) { console.error(e); } }); }
  get signedIn() { return this.state.email != null; }

  async init() {
    const a = await acctGet(); const s = await loadSession();
    if (s) this.uid = s.uid;
    const signed = !!s; const locked = !signed && !!a.locked;
    this.set({ email: signed ? (s.email || '') : null, provider: signed ? s.provider : null, locked });
    if (signed && !a.last) await acctSet({ last: await idHash(s.uid) });
    this.handleUrl();
    onBroadcast((m) => { if (m?.kind === 'auth') this.reloadAuth(); });
    document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? this.onForeground() : this.onBackground()));
    window.addEventListener('online', () => { this.d.outbox.kick().then(() => this.request()); });
    window.addEventListener('pagehide', () => this.onBackground());
  }
  /** 다른 탭이 로그인/로그아웃했을 때 상태를 맞춘다. */
  async reloadAuth() {
    const s = await loadSession(); const a = await acctGet();
    this.access = null; this.accessExp = 0; this.uid = s?.uid || null;
    await this.d.load();
    this.set({ email: s ? (s.email || '') : null, provider: s?.provider || null, locked: !s && !!a.locked });
  }

  // ---- 메일 링크(비밀번호 재설정·가입 확인) ----
  /** URL 조각(#)의 토큰은 읽은 즉시 주소창에서 지운다. 가입 확인 링크로 자동 로그인하지 않는다(다른 사람 계정으로의 로그인 유도 방지). */
  handleUrl() {
    const h = location.hash.startsWith('#') ? location.hash.substring(1) : '';
    if (!h || !/access_token=|error=|error_code=/.test(h)) return;
    const q = new URLSearchParams(h);
    history.replaceState(null, '', location.pathname + location.search);
    if (q.get('error') || q.get('error_code')) { if (/recovery|otp|expired|invalid/i.test(h)) this.set({ recovery: 'expired' }); return; }
    const type = q.get('type'); const tok = q.get('access_token');
    if (type === 'recovery' && tok) this.openRecovery(tok);
    else if (type === 'signup' || type === 'email_change' || type === 'magiclink') this.set({ info: '이메일 확인이 완료되었습니다. 로그인하세요' });
  }
  async openRecovery(tok) {
    this.set({ recovery: 'checking', recoveryBusy: true });
    try {
      const u = await this.api.getUser(tok);
      if (!u?.id) throw new ApiError(401, 'no user');
      this.recoveryToken = tok; this.set({ recovery: 'need', recoveryEmail: u.email || '', recoveryBusy: false, recoveryError: null });
    } catch (e) {
      this.recoveryToken = null;
      this.set({ recovery: 'expired', recoveryBusy: false, message: e.isApi && (e.code === 429 || e.code >= 500) ? '서버가 응답하지 않습니다. 잠시 후 다시 시도하세요' : null });
    }
  }
  async requestReset(email) {
    const e = String(email || '').trim();
    if (!this.cfg.ok) return { err: '서버 키가 설정되지 않았습니다' };
    if (!e || !e.includes('@')) return { err: '이메일을 입력하세요' };
    try { await this.api.recover(e); return { ok: MSG.RC_SENT }; }
    catch (ex) {
      if (ex.isApi && ex.code === 429) return { err: '요청이 많습니다. 잠시 후 다시 시도하세요' };
      if (ex.isApi && ex.code >= 500) return { err: '서버 오류입니다. 잠시 후 다시 시도하세요' };
      if (!ex.isApi) return { err: MSG.OFFLINE };
      return { ok: MSG.RC_SENT };          // 가입 여부를 드러내지 않는다
    }
  }
  async submitNewPassword(pw, confirm) {
    const tok = this.recoveryToken; if (!tok) { this.set({ recovery: 'expired' }); return; }
    if (pw.length < 8) { this.set({ recoveryError: '비밀번호는 8자 이상이어야 합니다.' }); return; }
    if (pw !== confirm) { this.set({ recoveryError: '두 비밀번호가 같지 않습니다.' }); return; }
    this.set({ recoveryBusy: true, recoveryError: null });
    try {
      await this.api.updatePassword(tok, pw);
      try { await this.api.logout(tok, true); } catch (e) { /* 이미 폐기됨 */ }
      this.recoveryToken = null;
      if (this.signedIn) await this.lock('비밀번호가 변경되어 이 기기의 로그인이 해제되었습니다. 새 비밀번호로 같은 계정에 다시 로그인하세요(기록은 보존됩니다).');
      this.set({ recovery: 'done', recoveryBusy: false });
    } catch (ex) {
      if (ex.isApi && (ex.code === 401 || ex.code === 403)) { this.recoveryToken = null; this.set({ recovery: 'expired', recoveryBusy: false }); return; }
      const m = !ex.isApi ? MSG.OFFLINE : ex.code === 422 ? '사용할 수 없는 비밀번호입니다. 이전과 다르고 더 복잡한 비밀번호를 입력하세요.' : ex.code === 429 ? '요청이 많습니다. 잠시 후 다시 시도하세요' : '비밀번호를 변경하지 못했습니다. 잠시 후 다시 시도하세요';
      this.set({ recoveryBusy: false, recoveryError: m });
    }
  }
  leaveRecovery() { this.recoveryToken = null; this.set({ recovery: 'none', recoveryError: null, recoveryEmail: '' }); }

  // ---- 로그인 ----
  async signIn(email, password, create, name = '', extras = {}) {
    const e = String(email || '').trim();
    if (!this.cfg.ok) return this.set({ message: this.cfg.reason || '서버 키가 설정되지 않았습니다' });
    if (create) { const ne = SignupRules.nameError(name); if (ne) return this.set({ message: ne }); }       // 0.507 이름 필수
    if (!e || !password) return this.set({ message: '이메일과 비밀번호를 입력하세요' });
    if (create) {
      const chk = SignupRules.checkEmail(e, this.signupWarned === e.toLowerCase());
      if (chk.block) return this.set({ message: chk.block });
      if (chk.warn) { this.signupWarned = e.toLowerCase(); return this.set({ message: chk.warn }); }
      this.signupWarned = null;
    }
    if (create && password.length < 8) return this.set({ message: '8자 이상 비밀번호를 입력하세요' });
    const wait = this.throttle.remaining();
    if (wait > 0) return this.set({ message: `로그인 시도가 너무 많습니다. ${Math.ceil(wait / 1000)}초 뒤에 다시 시도하세요` });
    this.set({ busy: true, message: null, info: null });
    try {
      if (create) await acctSet({ signup: { email: e.toLowerCase(), name: String(name).trim(), ...SignupRules.cleanExtras(extras) } });
      const r = create ? await this.api.signUp(e, password) : await this.api.signIn(e, password);
      if (create && !r.hasSession) return this.set({ busy: false, info: '가입 완료. 확인 메일의 링크를 누른 뒤 로그인하세요' });
      if (!r.hasSession) throw new ApiError(400, 'no session');
      await this.completeSignIn(r, e, r.provider || 'email');
    } catch (ex) {
      if (!ex.isApi) return this.set({ busy: false, message: MSG.OFFLINE });
      if (!create && ex.code >= 400 && ex.code <= 401) this.throttle.failed();
      this.set({ busy: false, message: friendlySignIn(ex, create) });
    }
  }
  async completeSignIn(auth, label, provider) {
    const a = await acctGet(); const h = await idHash(auth.userId);
    if (!a.last || a.last === h) return this.finishSignIn(auth, label, provider, false);
    if (!this.d.hasLocalRecords()) return this.finishSignIn(auth, label, provider, true);
    this.pending = { auth, label, provider };           // 메모리에만 보관
    this.set({ busy: false, message: null, switchPrompt: true });
  }
  async resolveSwitch(wipe) {
    const p = this.pending; this.pending = null;
    if (!p || !wipe) return this.set({ switchPrompt: false, busy: false, message: p ? '로그인을 취소했습니다' : null });
    this.set({ switchPrompt: false, busy: true });
    try { await this.finishSignIn(p.auth, p.label, p.provider, true); } catch (e) { this.set({ busy: false, message: '로그인 처리 중 오류가 발생했습니다' }); }
  }
  async finishSignIn(auth, label, provider, wipe) {
    if (wipe) await this.wipeLocal();
    await this.storeAuth(auth, label, provider);
    await acctSet({ last: await idHash(auth.userId), locked: false });
    this.throttle.ok();
    this.set({ email: label, provider, busy: false, message: null, switchPrompt: false, locked: false });
    import('./store.js').then((m) => m.broadcast('auth'));
    this.startedOnce = true;
    await this.restoreFromServer();
  }
  async storeAuth(r, email, provider) {
    this.access = r.accessToken; this.accessExp = Date.now() + r.expiresIn * 1000; this.uid = r.userId || this.uid;
    const prev = await loadSession();
    const refresh = r.refreshToken || prev?.refresh;
    if (refresh) await saveSession({ refresh, uid: this.uid, email: email ?? prev?.email ?? '', provider: provider || prev?.provider || 'email' });
  }
  /** 접근 토큰(필요하면 갱신). 갱신 토큰이 거부되면 401 ApiError. 여러 탭이 동시에 갱신하지 않도록 잠금을 건다. */
  async token() {
    if (this.access && this.accessExp - 60000 > Date.now()) return [this.access, this.uid];
    const run = async () => {
      if (this.access && this.accessExp - 60000 > Date.now()) return [this.access, this.uid];
      const s = await loadSession(); if (!s) return null;
      let r;
      try { r = await this.api.refresh(s.refresh); }
      catch (ex) { if (ex.isApi && ex.code >= 400 && ex.code <= 403) throw new ApiError(401, ex.message); throw ex; }
      if (!r.hasSession) return null;
      this.uid = r.userId || s.uid;
      await this.storeAuth(r, s.email, s.provider);
      return [this.access, this.uid];
    };
    return navigator.locks?.request ? navigator.locks.request('salzari-token', run) : run();
  }

  // ---- 잠금·로그아웃·탈회 ----
  async lock(message) {
    this.access = null; this.accessExp = 0;
    await clearSession(); await acctSet({ locked: true });
    this.cancelTimer();
    this.set({ email: null, provider: null, busy: false, restoring: false, locked: true, lastSyncAt: 0, message: message || MSG.LOCKED });
  }
  cancelTimer() { if (this.timer) clearTimeout(this.timer); this.timer = null; this.reqFirst = 0; this.reqLast = 0; }
  async wipeLocal() { this.cancelTimer(); this.startedOnce = false; await this.d.wipe(); }
  pendingCount() { return this.d.outbox.pendingCount(); }
  async logout(onStep = () => {}) {
    if (!this.signedIn) return { ok: true };
    return this.mutex.run(async () => {
      this.loggingOut = true;
      try {
        onStep('SAVING');
        const f = await this.flushLocked();
        if (!f.ok) return { ok: false, message: f.message };
        onStep('WIPING');
        try { await this.wipeLocal(); } catch (e) { return { ok: false, message: MSG.WIPE_FAILED }; }
        onStep('SIGNING_OUT');
        try { const t = await this.token(); if (t) await this.api.logout(t[0]); } catch (e) { /* 서버 로그아웃 실패해도 로컬 로그아웃 진행 */ }
        this.access = null; this.accessExp = 0; this.uid = null;
        await clearSession(); await acctSet({ locked: false });
        this.set({ email: null, provider: null, message: null, lastSyncAt: 0, busy: false, locked: false, restoring: false });
        import('./store.js').then((m) => m.broadcast('auth'));
        return { ok: true };
      } finally { this.loggingOut = false; }
    });
  }
  async flushLocked() {
    if (!this.signedIn) return { ok: false, message: '로그인 상태가 아닙니다' };
    const r = await this.syncOnce('FULL', false);
    if (!r.ok) return r;
    try { const t = await this.token(); if (!t) return { ok: false, message: MSG.SAVE_FAILED }; await new ExtrasSync(this.api, this.d).push(t[0]); return { ok: true }; }
    catch (e) {
      if (e.isApi && e.isAuth) { await this.lock(MSG.LOCKED); return { ok: false, message: MSG.LOCKED }; }
      return { ok: false, message: e.isApi ? SyncErrors.message(e) + ' 기록은 그대로 보존되어 있습니다.' : MSG.SAVE_FAILED };
    }
  }
  async deleteAccount() {
    if (this.signedIn) {
      try { const t = await this.token(); if (!t) return '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요'; await this.api.deleteMyAccount(t[0]); }
      catch (ex) { if (!ex.isApi) return '네트워크에 연결할 수 없습니다'; return ex.code === 404 ? '탈회 기능이 서버에 없습니다(관리자에게 문의)' : friendly(ex); }
    }
    this.access = null; this.accessExp = 0; this.uid = null;
    await clearSession(); await this.wipeLocal(); await acctClear();
    this.set({ email: null, provider: null, message: null, lastSyncAt: 0, locked: false });
    import('./store.js').then((m) => m.broadcast('auth'));
    return null;
  }

  // ---- 화면에서 직접 부르는 서버 호출 ----
  /** {api, token, uid} 또는 null(로그인 안 됨·오프라인). 갱신 토큰이 거부되면 잠금. */
  async server() {
    if (!this.signedIn || !this.cfg.ok) return null;
    try { const t = await this.token(); return t ? { api: this.api, token: t[0], uid: t[1] } : null; }
    catch (e) { if (e.isApi && e.isAuth) await this.lock(MSG.LOCKED); return null; }
  }
  async submitFeedback(cat, body, ver, dev) {
    const p = FeedbackRules.prepare(cat, body, ver, dev); if (p.err) return { err: p.err };
    const lim = FeedbackRules.localLimit(this.d.feedback(), Date.now()); if (lim) return { err: lim };
    const s = await this.server(); if (!s) return { err: '네트워크를 확인한 뒤 다시 시도하세요' };
    try { await s.api.insertFeedback(s.token, p.draft); } catch (e) { return { err: FeedbackRules.errorOf(e) }; }
    try { await refreshFeedback(s.api, this.d, s.token, s.uid); } catch (e) { /* 목록은 다음에 */ }
    return { ok: true };
  }
  async refreshFeedback() { const s = await this.server(); if (!s) return null; try { return await refreshFeedback(s.api, this.d, s.token, s.uid); } catch (e) { return null; } }

  // ---- 스케줄 ----
  request() {
    if (!this.signedIn || !this.cfg.ok || this.loggingOut) return;
    const now = Date.now(); if (!this.reqFirst) this.reqFirst = now; this.reqLast = now;
    this.schedule(flushAt(this.reqFirst, this.reqLast));
  }
  schedule(at) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      this.timer = null; this.reqFirst = 0; this.reqLast = 0;
      await this.runSync('LIGHT');
      const next = this.d.outbox.nextDueAt();
      if (next != null && this.signedIn && !this.loggingOut && !this.timer) this.schedule(Math.max(next, Date.now() + 1000));
    }, Math.max(0, at - Date.now()));
  }
  async onForeground() {
    if (!this.signedIn || !this.cfg.ok || this.loggingOut) return;
    await this.d.outbox.kick();
    if (!this.startedOnce) { this.startedOnce = true; this.runSync('FULL'); } else this.request();
  }
  onBackground() {
    if (!this.signedIn || !this.cfg.ok || this.loggingOut || !this.d.outbox.hasAny()) return;
    this.runSync('LIGHT', true);
  }
  async pullToRefresh() {
    if (!this.signedIn || !this.cfg.ok) return { ok: false, message: MSG.OFFLINE };
    return this.mutex.run(async () => {
      await this.d.outbox.kick();
      const r = await this.syncOnce('FULL', true);
      if (r.ok) {
        try { const t = await this.token(); if (t) await new ExtrasSync(this.api, this.d).restore(t[0], t[1]); this.d.bump(); }
        catch (e) { if (e.isApi && e.isAuth) { await this.lock(MSG.LOCKED); return { ok: false, message: MSG.LOCKED }; } }
      }
      return r;
    });
  }
  async restoreFromServer() {
    return this.mutex.run(async () => {
      this.set({ restoring: true });
      try {
        const r = await this.syncOnce('FULL', true);
        if (r.ok) {
          try { const t = await this.token(); if (t) await new ExtrasSync(this.api, this.d).restore(t[0], t[1]); this.d.bump(); }
          catch (e) { this.set({ message: '서버에서 일부 기록을 불러오지 못했습니다. 나중에 다시 시도합니다' }); }
          try { await this.applyPendingSignup(); } catch (e) { /* 무시 */ }
        }
        return r;
      } finally { this.set({ restoring: false }); }
    });
  }
  /** 0.507·0.509: 가입 직후 첫 복원 뒤 가입 때 받은 이름·선택 항목을 프로필에 넣는다(비어 있는 값만). */
  async applyPendingSignup() {
    const a = await acctGet(); const sp = a.signup; if (!sp) return;
    await acctSet({ signup: null });
    if (sp.email !== String(this.state.email || '').trim().toLowerCase()) return;
    const next = SignupRules.applyTo(this.d.profile(), sp.name, sp); if (next) await this.d.saveProfile(next);
  }
  /** 0.507 이름 필수: 로그인·복원 뒤 이름이 비어 있으면 입력 창. */
  needName() { const s = this.state; return this.signedIn && !s.restoring && s.lastSyncAt > 0 && !this.d.profile().name.trim(); }
  async saveRequiredName(name) {
    const ne = SignupRules.nameError(name); if (ne) return ne;
    try {
      let base = this.d.profile();
      if (!base.name && !base.club && !base.note && !base.region) {
        const s = await this.server(); if (!s) return '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요';
        const o = await s.api.fetchProfile(s.token); if (o) { base = profileFromRow(o); }
      }
      await this.d.saveProfile(base.name.trim() ? base : { ...base, name: String(name).trim() }); return null;
    } catch (e) { return '네트워크를 확인한 뒤 다시 시도하세요'; }
  }
  async signupDirectory() { return SignupRules.parseDirectory(await this.api.signupDirectory()); }
  async runSync(mode = 'LIGHT', force = false) {
    if (this.mutex.locked) { this.again = true; return; }
    await this.mutex.run(async () => {
      let m = mode;
      do { this.again = false; await this.syncOnce(m, true, force); m = 'LIGHT'; } while (this.again && this.signedIn && !this.loggingOut);
    });
  }
  /** 한 번 동기화(뮤텍스 안에서 부른다). 결과 {ok, message}. */
  async syncOnce(mode = 'FULL', flush = true, force = false) {
    try {
      this.set({ busy: true });
      const t = await this.token();
      if (!t) { await this.lock(MSG.LOCKED); return { ok: false, message: MSG.LOCKED }; }
      if (force) await this.d.outbox.kick();
      const res = await new SyncEngine(this.api, this.d).run(t[0], t[1], mode, flush, force);
      if (res.localChanged) this.d.bump();
      const notice = noticeOf(res.report); const err = res.report.error;
      const clubMsg = res.clubLimitUntil != null ? '소속정은 12개월에 2번까지 바꿀 수 있어 서버의 소속정으로 되돌렸습니다' + (res.clubLimitUntil ? ` (다음 변경 가능: ${res.clubLimitUntil})` : '') : null;
      this.set({ busy: false, lastSyncAt: Date.now(), message: err || clubMsg, syncNotice: notice || this.state.syncNotice });
      return err ? { ok: false, message: err } : { ok: true };
    } catch (ex) {
      try { if (this.d.outbox.hasAny()) await this.d.outbox.fail(Date.now()); } catch (e) { /* 무시 */ }
      if (ex.isApi && ex.isAuth) { await this.lock(MSG.LOCKED); return { ok: false, message: MSG.LOCKED }; }
      if (ex.isApi) { const m = friendly(ex); this.set({ busy: false, message: m }); return { ok: false, message: m }; }
      if (!(ex instanceof TypeError) && ex.name !== 'AbortError') console.error(ex); // 네트워크 끊김은 정상 상황
      this.set({ busy: false, message: OFFLINE_RETRY });
      return { ok: false, message: MSG.SAVE_FAILED };
    }
  }
  clearNotice() { this.set({ syncNotice: null }); }
  clearMessage() { this.set({ message: null, info: null }); }
}
