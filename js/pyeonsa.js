// 0.509~0.517 편사하기(팀 대항전) — 폰 core PyeonsaModels·PyeonsaLogic, phone PyeonsaApi(행 변환·RPC)·PyeonsaUi(문구)와 같은 규칙.
// 서버(zari_* 테이블·RPC, supabase/migrations/20261210000000_sal_zari_pyeonsa.sql 이후)가 최종 판정을 하고, 여기서는 표시·버튼 노출·보내기 전 확인만 한다.
// 시각은 epoch ms. 웹은 Realtime(WebSocket) 대신 5초 새로고침만 쓴다(CSP connect-src가 https만 허용).

export const STATUS = ['DRAFT', 'RECRUITING', 'TEAMING', 'IN_PROGRESS', 'COMPLETED', 'CANCELED'];
export const isOpenStatus = (s) => s !== 'COMPLETED' && s !== 'CANCELED';
export const ENTRY = ['REQUESTED', 'APPLIED', 'ASSIGNED', 'WITHDRAWN', 'REJECTED'];
export const isActiveEntry = (s) => s === 'REQUESTED' || s === 'APPLIED' || s === 'ASSIGNED';
export const TIE_KEYS = [['GAKJUK', '각죽 우선'], ['SEONDA', '선다시수'], ['MONGI', '몰기 많은 팀'], ['LAST_ROUND', '마지막 순']];
export const tieLabel = (k) => (TIE_KEYS.find((x) => x[0] === k) || [k, k])[1];
export const COMPARE_KINDS = [['ROUND1', '1순 비교', 5], ['DAEDAE', '대대걸이', 1]];
export const cmpLabel = (k) => (COMPARE_KINDS.find((x) => x[0] === k) || [k, k])[1];
export const cmpArrows = (k) => (k === 'ROUND1' ? 5 : 1);
export const SCORE_INPUTS = [['SELF', '본인 + 팀장 + 개설자', '본인·팀장·개설자'], ['TEAM', '팀장 + 개설자', '팀장·개설자'], ['ADMIN', '개설자만', '개설자']];
export const inputLabel = (k) => (SCORE_INPUTS.find((x) => x[0] === k) || SCORE_INPUTS[0])[1];

// ---------------------------------------------------------------- 규칙
export const KEY = { ROUNDS: 'rounds', SCORE: 'score', MONGI: 'mongi_bonus', TIE: 'tie_order', COMPARE: 'compare', LATE: 'late_entry', SCORE_INPUT: 'score_input' };
export const DEFAULT_RULES = Object.freeze({ rounds: 5, score: 'SUM', mongiBonus: 0, tieBreak: 'DRAW', lateEntry: true, tieOrder: [], compare: [], scoreInput: 'SELF' });
export const Rules = {
  same: (a, b) => JSON.stringify(Rules.norm(a)) === JSON.stringify(Rules.norm(b)),
  norm: (r) => ({ rounds: r.rounds, score: r.score, mongiBonus: r.mongiBonus, lateEntry: r.lateEntry, tieOrder: r.tieOrder.slice(), compare: r.compare.slice(), scoreInput: r.scoreInput }),
  changed(r) {
    const d = DEFAULT_RULES; const c = new Set();
    if (r.rounds !== d.rounds) c.add(KEY.ROUNDS); if (r.score !== d.score) c.add(KEY.SCORE); if (r.mongiBonus !== d.mongiBonus) c.add(KEY.MONGI);
    if (r.tieOrder.join() !== d.tieOrder.join()) c.add(KEY.TIE); if (r.compare.join() !== d.compare.join()) c.add(KEY.COMPARE);
    if (r.lateEntry !== d.lateEntry) c.add(KEY.LATE); if (r.scoreInput !== d.scoreInput) c.add(KEY.SCORE_INPUT);
    return c;
  },
  isDefault: (r) => Rules.changed(r).size === 0,
  isValid: (r) => (r.rounds == null || (r.rounds >= 1 && r.rounds <= 30)) && r.mongiBonus >= 0 && r.mongiBonus <= 5 && r.tieOrder.length <= 4 && new Set(r.tieOrder).size === r.tieOrder.length,
  legacyTie: (r) => (r.tieOrder.includes('MONGI') ? 'MONGI' : r.tieOrder.includes('LAST_ROUND') ? 'LAST_ROUND' : 'DRAW'),
  withCompare: (r, list) => ({ ...r, compare: COMPARE_KINDS.map((k) => k[0]).filter((k) => list.includes(k)) }),
  toggleTie: (r, k) => ({ ...r, tieOrder: r.tieOrder.includes(k) ? r.tieOrder.filter((x) => x !== k) : r.tieOrder.concat(k).slice(0, 4) }),
  tieOrderOf: (t) => (t === 'MONGI' ? ['MONGI'] : t === 'LAST_ROUND' ? ['LAST_ROUND'] : []),
};
export const Scope = {
  isEmpty: (s) => !s.all && !s.regions.length && !s.clubs.length,
  includes: (s, region, club) => s.all || (!!region && s.regions.includes(region)) || (!!club && s.clubs.some((c) => c.region === region && c.club === club)),
  MAX: 30,
};
export const hasCustomRules = (m) => !Rules.isDefault(m.rules) || !!m.rulesNote.trim();

// ---------------------------------------------------------------- 서버 행 → 모델
const s = (o, k) => (o[k] == null ? '' : String(o[k]));
const sn = (o, k) => (o[k] == null || o[k] === '' ? null : String(o[k]));
const i = (o, k) => (o[k] == null ? 0 : Math.trunc(Number(o[k]) || 0));
const num = (v) => (v == null || Number.isNaN(Number(v)) ? null : Number(v));
export const time = (o, k) => { if (o[k] == null) return null; const t = Date.parse(o[k]); return Number.isFinite(t) ? t : null; };
export const iso = (ms) => new Date(ms).toISOString();
export const Rows = {
  rules(o) {
    const d = DEFAULT_RULES; if (!o || typeof o !== 'object') return { ...d, tieOrder: [], compare: [] };
    const tb = ['MONGI', 'LAST_ROUND', 'DRAW'].includes(o.tie_break) ? o.tie_break : d.tieBreak;
    const order = Array.isArray(o.tie_order) ? Array.from(new Set(o.tie_order.filter((k) => TIE_KEYS.some((x) => x[0] === k)))).slice(0, 4) : Rules.tieOrderOf(tb);
    const cmp = Array.isArray(o.compare) ? COMPARE_KINDS.map((k) => k[0]).filter((k) => o.compare.includes(k)) : [];
    let rounds = d.rounds; if ('rounds' in o) rounds = o.rounds == null ? null : (Number.isInteger(Number(o.rounds)) && o.rounds >= 1 && o.rounds <= 30 ? Number(o.rounds) : d.rounds);
    return { rounds, score: o.score === 'AVG' ? 'AVG' : 'SUM', mongiBonus: Math.min(5, Math.max(0, i(o, 'mongi_bonus'))), tieBreak: tb, lateEntry: o.late_entry !== 'DENY',
      tieOrder: order, compare: cmp, scoreInput: SCORE_INPUTS.some((x) => x[0] === o.score_input) ? o.score_input : 'SELF' };
  },
  rulesJson: (r) => ({ rounds: r.rounds ?? null, score: r.score, mongi_bonus: r.mongiBonus, tie_break: Rules.legacyTie(r), late_entry: r.lateEntry ? 'ALLOW' : 'DENY', tie_order: r.tieOrder, compare: r.compare, score_input: r.scoreInput }),
  scope(all, rows) {
    const l = Array.isArray(rows) ? rows.filter((x) => x && typeof x === 'object') : [];
    const regions = Array.from(new Set(l.filter((x) => x.kind === 'REGION').map((x) => s(x, 'region')).filter(Boolean)));
    const seen = new Set(); const clubs = [];
    l.filter((x) => x.kind === 'CLUB').forEach((x) => { const c = { region: s(x, 'region'), club: s(x, 'club') }; const k = c.region + '|' + c.club; if (c.club && !seen.has(k)) { seen.add(k); clubs.push(c); } });
    return { all: !!all, regions, clubs };
  },
  scopeJson: (sc) => ({ all: sc.all, regions: sc.regions, clubs: sc.clubs.map((c) => ({ region: c.region, club: c.club })) }),
  spec(o) {
    if (!o || !['RANDOM', 'SNAKE', 'CLUB'].includes(o.method)) return null;
    return { method: o.method, basis: ['AVG60', 'DAN', 'NONE'].includes(o.basis) ? o.basis : 'NONE', mix: ['NONE', 'CLUB', 'GENDER'].includes(o.mix) ? o.mix : 'NONE',
      teamCount: o.team_count == null ? null : (o.team_count >= 2 && o.team_count <= 8 ? Number(o.team_count) : null) };
  },
  specJson: (sp) => ({ method: sp.method, basis: sp.basis, mix: sp.mix, team_count: sp.teamCount ?? null }),
  match(o) {
    const id = sn(o, 'id'); if (!id || !STATUS.includes(o.status)) return null;
    const start = time(o, 'start_at'), end = time(o, 'end_at'); if (start == null || end == null) return null;
    return { id, title: s(o, 'title'), creatorId: sn(o, 'creator_id'), homeRegion: s(o, 'home_region'), homeClub: s(o, 'home_club'),
      scope: Rows.scope(o.scope_all, o.zari_match_scopes), rules: Rows.rules(o.rules), rulesNote: s(o, 'rules_note'), teamCount: i(o, 'team_count'),
      teamMethod: ['PRESET', 'CUSTOM', 'MANUAL'].includes(o.team_method) ? o.team_method : null, teamSpec: Rows.spec(o.team_spec), status: o.status,
      lateEntryOpen: !!o.late_entry_open, entryDeadline: time(o, 'entry_deadline'), startAt: start, endAt: end, announcedAt: time(o, 'announced_at'),
      startedAt: time(o, 'started_at'), finishedAt: time(o, 'finished_at'), createdAt: time(o, 'created_at') ?? start };
  },
  team(o) { const id = sn(o, 'id'); if (!id) return null; return { id, matchId: s(o, 'match_id'), name: s(o, 'team_name'), order: i(o, 'team_order'), hitsSum: i(o, 'hits_sum'), mongiCount: i(o, 'mongi_count'), roundsDone: i(o, 'rounds_done'), totalScore: i(o, 'total_score'), avgHint: num(o.avg_hint), leaderId: sn(o, 'leader_id') }; },
  participant(o) {
    const id = sn(o, 'id'); if (!id) return null; const guest = !!o.is_guest; const user = sn(o, 'user_id');
    if (guest === (user != null) || !ENTRY.includes(o.status)) return null;
    return { id, matchId: s(o, 'match_id'), userId: user, teamId: sn(o, 'team_id'), displayName: s(o, 'display_name'), region: s(o, 'region'), club: s(o, 'club'), status: o.status,
      isCreator: !!o.is_creator, isPrimary: !!o.is_primary, appliedAt: time(o, 'applied_at') ?? 0, assignedAt: time(o, 'assigned_at'), entryAt: time(o, 'entry_at'),
      isGuest: guest, addedBy: sn(o, 'added_by'), gakjuk: o.gakjuk == null ? null : !!o.gakjuk, bowGearId: sn(o, 'bow_gear_id'), arrowGearId: sn(o, 'arrow_gear_id'), scoreExcluded: !!o.score_excluded };
  },
  score(o) {
    const team = sn(o, 'team_id'), pid = sn(o, 'participant_id'), first = time(o, 'first_at'); const round = i(o, 'round_number');
    if (!team || !pid || first == null || round < 1 || round > 99) return null;
    return { matchId: s(o, 'match_id'), teamId: team, participantId: pid, userId: sn(o, 'user_id'), roundNumber: round, hits: Math.min(5, Math.max(0, i(o, 'hit_count'))),
      counted: o.counted !== false, firstAt: first, recordedAt: time(o, 'recorded_at') ?? first, manual: o.source === 'MANUAL', enteredBy: sn(o, 'entered_by') };
  },
  compare(o) {
    const id = sn(o, 'id'); const kind = COMPARE_KINDS.some((k) => k[0] === o.kind) ? o.kind : null; if (!id || !kind || !Array.isArray(o.team_ids)) return null;
    const seq = i(o, 'seq'); if (seq < 1 || seq > 50) return null; const a = i(o, 'arrows');
    return { id, matchId: s(o, 'match_id'), seq, kind, teamIds: o.team_ids.map(String).filter(Boolean), arrows: a === 1 || a === 5 ? a : cmpArrows(kind) };
  },
  compareShot(o) { const cid = sn(o, 'compare_id'), pid = sn(o, 'participant_id'); const sh = s(o, 'shots'); if (!cid || !pid || !/^[01]{1,5}$/.test(sh)) return null; return { compareId: cid, participantId: pid, teamId: s(o, 'team_id'), shots: sh }; },
  guest(o) { const id = sn(o, 'id'); if (!id) return null; return { id, name: s(o, 'name'), region: s(o, 'region'), club: s(o, 'club'), avgHint: num(o.avg_hint) }; },
  preset(o) { if (o.id == null) return null; const sp = Rows.spec(o.spec); if (!sp) return null; return { id: Number(o.id), name: s(o, 'name'), description: s(o, 'description'), spec: sp, system: o.owner_id == null }; },
  drafts: (a) => (Array.isArray(a) ? a.filter((t) => t && typeof t === 'object').sort((x, y) => i(x, 'order') - i(y, 'order')).map((t) => ({ name: s(t, 'name'), members: (Array.isArray(t.members) ? t.members : []).map(String).filter(Boolean), avg: num(t.avg) })) : []),
  draftsJson: (teams) => teams.map((t) => ({ name: t.name.trim(), members: t.members })),
  guestsJson: (list) => list.map((g) => (g.guestId ? { guest_id: g.guestId } : { name: g.name.trim(), region: (g.region || '').trim(), club: (g.club || '').trim(), avg: g.avg ?? null, save: !!g.save })),
};
const hitsOf = (sh) => sh.shots.split('').filter((c) => c === '1').length;

// ---------------------------------------------------------------- 판단
export const MAX_TEAMS = 8, MIN_TEAMS = 2, MAX_COLUMNS = 30, HOME_MAX = 3, DAEDAE_BAR = 5, LATE_GRACE_MS = 60000, GUEST_NAME_MAX = 20, GUEST_BATCH_MAX = 20;
export const TEAM_NAMES = ['청팀', '백팀', '홍팀', '황팀', '녹팀', '흑팀', '자팀', '주팀'];
export const assigned = (b) => b.participants.filter((p) => p.status === 'ASSIGNED');
export const scoring = (b) => assigned(b).filter((p) => !p.scoreExcluded);
export const participantOf = (b, uid) => b.participants.find((p) => p.userId === uid) || null;

export const P = {
  tab: (st) => (st === 'IN_PROGRESS' ? 'LIVE' : st === 'COMPLETED' || st === 'CANCELED' ? 'END' : 'PREP'),
  visible(m, me, mine, region, club, admin = false) {
    if (admin || m.creatorId === me) return true;
    if (mine && isActiveEntry(mine.status)) return true;
    if (m.status === 'DRAFT') return false;
    return Scope.includes(m.scope, region, club);
  },
  sortForTab(list, tab) {
    const l = list.slice();
    if (tab === 'END') return l.sort((a, b) => (b.finishedAt ?? b.endAt) - (a.finishedAt ?? a.endAt) || a.id.localeCompare(b.id));
    return l.sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id));
  },
  actions(m, mine, creator, inScope) {
    const o = new Set(); const st = m.status;
    if (creator) {
      if (isOpenStatus(st)) o.add('CANCEL');
      if (st === 'DRAFT') { o.add('EDIT'); o.add('ANNOUNCE'); }
      else if (st === 'RECRUITING') { o.add('EDIT'); o.add('CLOSE_ENTRY'); o.add('REJECT'); }
      else if (st === 'TEAMING') { ['EDIT', 'REOPEN_ENTRY', 'COMPOSE', 'START', 'REJECT'].forEach((x) => o.add(x)); }
      else if (st === 'IN_PROGRESS') { o.add('EDIT'); o.add('FINISH'); o.add('REJECT'); if (m.rules.lateEntry) { o.add('LATE_TOGGLE'); o.add('ASSIGN_LATE'); } }
    }
    const active = !!mine && isActiveEntry(mine.status);
    const canJoin = (inScope || creator) && (!mine || mine.status === 'WITHDRAWN');
    if (st === 'RECRUITING' && canJoin) o.add('APPLY');
    if (st === 'IN_PROGRESS' && canJoin && m.rules.lateEntry) o.add(m.lateEntryOpen ? 'APPLY' : 'REQUEST');
    if (active && !mine.isCreator) { const locked = st === 'IN_PROGRESS' && mine.status === 'ASSIGNED'; if (isOpenStatus(st) && st !== 'DRAFT' && !locked) o.add('WITHDRAW'); }
    if (mine && (mine.status === 'APPLIED' || mine.status === 'ASSIGNED') && ['RECRUITING', 'TEAMING', 'IN_PROGRESS'].includes(st) && !mine.isPrimary) o.add('SET_PRIMARY');
    return o;
  },
  homePick(items, me, region, club) {
    const ord = (a, b) => (a.status === 'IN_PROGRESS' ? 0 : 1) - (b.status === 'IN_PROGRESS' ? 0 : 1) || a.startAt - b.startAt || a.id.localeCompare(b.id);
    const mine = items.filter(({ match: m, mine: p }) => isOpenStatus(m.status) && ((p && isActiveEntry(p.status) && (m.status !== 'DRAFT' || m.creatorId === me)) || (m.creatorId === me && m.status !== 'DRAFT'))).map((x) => x.match);
    if (mine.length) return { kind: 'MINE', matches: mine.sort(ord).slice(0, HOME_MAX) };
    const join = items.filter(({ match: m, mine: p }) => P.actions(m, p, m.creatorId === me, Scope.includes(m.scope, region, club)).has('APPLY')).map((x) => x.match);
    return join.length ? { kind: 'JOIN', matches: join.sort(ord).slice(0, HOME_MAX) } : { kind: 'NONE', matches: [] };
  },

  // ---- 점수판 ----
  countedOf: (scores, pid) => scores.filter((x) => x.participantId === pid && x.counted),
  teamRoundsDone(b, members) {
    if (!members.length) return 0; const n = Math.min(...members.map((p) => P.countedOf(b.scores, p.id).length));
    return b.match.rules.rounds != null ? Math.min(n, b.match.rules.rounds) : n;
  },
  progress(b) { const done = b.teams.length ? Math.min(...b.teams.map((t) => P.teamRoundsDone(b, scoring(b).filter((p) => p.teamId === t.id)))) : 0; return [done, b.match.rules.rounds]; },
  isCompareComplete(b, c) {
    const members = scoring(b).filter((p) => c.teamIds.includes(p.teamId)); if (!members.length) return false;
    return members.every((p) => (b.compareShots.find((x) => x.compareId === c.id && x.participantId === p.id)?.shots.length) === c.arrows);
  },
  completedCompares: (b) => b.compares.slice().sort((a, c) => a.seq - c.seq).filter((c) => P.isCompareComplete(b, c)),
  seonda(a, c) { for (let k = 0; k < Math.max(a.length, c.length); k++) { const d = (c[k] || 0) - (a[k] || 0); if (d) return d; } return 0; },
  tieCmp: (r) => (a, c) => {
    let d = c.score - a.score; if (d) return d; d = c.avg - a.avg; if (d) return d;
    for (const k of r.tieOrder) {
      d = k === 'GAKJUK' ? c.gakjukRatio - a.gakjukRatio : k === 'MONGI' ? c.mongi - a.mongi : k === 'LAST_ROUND' ? c.lastRoundSum - a.lastRoundSum : P.seonda(a.roundSums, c.roundSums);
      if (d) return d;
    }
    return 0;
  },
  rankCmp: (r) => (a, c) => {
    const base = P.tieCmp(r)(a, c); if (base) return base;
    const seqs = Object.keys(a.compareHits).filter((k) => k in c.compareHits).map(Number).sort((x, y) => x - y);
    for (const q of seqs) { const d = c.compareHits[q] - a.compareHits[q]; if (d) return d; }
    return 0;
  },
  standings(b) {
    const r = b.match.rules; const cnt = b.scores.filter((x) => x.counted); const maxRound = cnt.length ? Math.max(...cnt.map((x) => x.roundNumber)) : 0;
    const done = P.completedCompares(b);
    const raw = b.teams.slice().sort((a, c) => a.order - c.order).map((t) => {
      const members = scoring(b).filter((p) => p.teamId === t.id); const ids = new Set(members.map((p) => p.id));
      const sc = b.scores.filter((x) => x.teamId === t.id && x.counted && ids.has(x.participantId));
      const h = sc.reduce((n, x) => n + x.hits, 0); const mongi = sc.filter((x) => x.hits === 5).length; const sum = h + mongi * r.mongiBonus;
      const last = members.reduce((n, p) => { const mine = sc.filter((x) => x.participantId === p.id); if (!mine.length) return n; return n + mine.reduce((m, x) => (x.roundNumber > m.roundNumber ? x : m)).hits; }, 0);
      const avg = members.length ? sum / members.length : 0;
      const gak = members.length ? members.filter((p) => p.gakjuk === true).length / members.length : 0;
      const roundSums = []; for (let n = 1; n <= maxRound; n++) roundSums.push(sc.filter((x) => x.roundNumber === n).reduce((m, x) => m + x.hits, 0));
      const compareHits = {}; done.filter((c) => c.teamIds.includes(t.id)).forEach((c) => { compareHits[c.seq] = b.compareShots.filter((x) => x.compareId === c.id && ids.has(x.participantId)).reduce((m, x) => m + hitsOf(x), 0); });
      return { team: t, rank: 0, score: avg, sum, hits: h, mongi, roundsDone: P.teamRoundsDone(b, members), roundsTarget: r.rounds, members: members.length, lastRoundSum: last, avg, gakjukRatio: gak, roundSums, compareHits };
    });
    const cmp = P.rankCmp(r); const sorted = raw.slice().sort((a, c) => cmp(a, c) || a.team.order - c.team.order);
    let rank = 0; return sorted.map((x, k) => { if (k === 0 || cmp(sorted[k - 1], x) !== 0) rank = k + 1; return { ...x, rank }; });
  },
  isTied: (st) => st.filter((x) => x.rank === 1).length > 1,
  nextCompare(b, teamIds) {
    const kinds = b.match.rules.compare; const set = new Set(teamIds);
    const r1 = b.compares.some((c) => c.kind === 'ROUND1' && c.teamIds.length === set.size && c.teamIds.every((t) => set.has(t)));
    if (kinds.includes('ROUND1') && !r1) return 'ROUND1'; if (kinds.includes('DAEDAE')) return 'DAEDAE'; return null;
  },
  compareNeeds(b, st = P.standings(b)) {
    const r = b.match.rules; if (!r.compare.length || st.length < 2) return []; if (b.compares.some((c) => !P.isCompareComplete(b, c))) return [];
    const sorted = st.slice().sort((a, c) => a.rank - c.rank || a.team.order - c.team.order); const groups = {};
    sorted.forEach((x) => { (groups[x.rank] = groups[x.rank] || []).push(x); });
    const out = [];
    Object.values(groups).filter((g) => g.length >= 2).forEach((g) => {
      const from = sorted.indexOf(g[0]) + 1; const to = from + g.length - 1; const has = (n) => n >= from && n <= to;
      if ((has(1) && has(2)) || (has(3) && has(4))) { const ids = g.map((x) => x.team.id); out.push({ teamIds: ids, from, to, next: P.nextCompare(b, ids) }); }
    });
    return out;
  },
  allRoundsDone(b) {
    const members = scoring(b).filter((p) => b.teams.some((t) => t.id === p.teamId)); if (!members.length) return false;
    const counts = members.map((p) => P.countedOf(b.scores, p.id).length); const t = b.match.rules.rounds;
    return t != null ? counts.every((c) => c >= t) : Math.min(...counts) >= 1 && new Set(counts).size === 1;
  },
  compareButton: (b, st = P.standings(b)) => (b.match.status !== 'IN_PROGRESS' || !P.allRoundsDone(b) ? null : P.compareNeeds(b, st).find((n) => n.next) || null),
  compareGroups(compares) {
    const out = [];
    compares.slice().sort((a, c) => a.seq - c.seq).forEach((c) => {
      const last = out[out.length - 1]; const head = last?.[0];
      const same = head && head.teamIds.length === c.teamIds.length && head.teamIds.every((t) => c.teamIds.includes(t));
      if (c.kind === 'DAEDAE' && head && head.kind === 'DAEDAE' && same && last.length < DAEDAE_BAR) last.push(c); else out.push([c]);
    });
    return out;
  },
  compareMarks: (shots, arrows) => Array.from({ length: arrows }, (_, k) => (shots[k] === '1' ? '●' : shots[k] === '0' ? '○' : '·')).join(''),
  grid(b) {
    const st = P.standings(b); const maxRound = b.scores.length ? Math.max(...b.scores.map((x) => x.roundNumber)) : 0;
    const cols = Math.min(MAX_COLUMNS, Math.max(b.match.rules.rounds || 0, maxRound, 1)); const started = b.match.startedAt;
    const compares = b.compares.slice().sort((a, c) => a.seq - c.seq);
    return st.slice().sort((a, c) => a.team.order - c.team.order).map((x) => {
      const rows = assigned(b).filter((p) => p.teamId === x.team.id).sort((p, q) => (p.displayName < q.displayName ? -1 : p.displayName > q.displayName ? 1 : 0)).map((p) => {
        const mine = {}; b.scores.filter((y) => y.participantId === p.id).forEach((y) => { mine[y.roundNumber] = y; });
        const cells = []; for (let n = 1; n <= cols; n++) cells.push(mine[n] ? { hits: mine[n].hits, counted: mine[n].counted } : null);
        const counted = Object.values(mine).filter((y) => y.counted);
        const remaining = b.match.rules.rounds != null ? Math.max(0, b.match.rules.rounds - counted.length) : null;
        const compareCells = compares.map((c) => (c.teamIds.includes(x.team.id) ? (b.compareShots.find((y) => y.compareId === c.id && y.participantId === p.id)?.shots || '') : null));
        return { participant: p, cells, sum: counted.reduce((n, y) => n + y.hits, 0), remaining, lateJoin: started != null && p.entryAt != null && p.entryAt > started + LATE_GRACE_MS, compareCells };
      });
      return { standing: x, rows };
    });
  },
  myTeamId: (b, me) => (me ? assigned(b).find((p) => !p.isGuest && p.userId === me)?.teamId || null : null),
  mineFirst: (grids, my) => (my ? grids.slice().sort((a, c) => (a.standing.team.id === my ? 0 : 1) - (c.standing.team.id === my ? 0 : 1)) : grids),
  topScorers(grids) { const rows = grids.flatMap((g) => g.rows).filter((r) => !r.participant.scoreExcluded); const best = rows.length ? Math.max(...rows.map((r) => r.sum)) : 0; return new Set(best <= 0 ? [] : rows.filter((r) => r.sum === best).map((r) => r.participant.id)); },

  // ---- 비회원·권한 ----
  guestAdd(b, me, creator) {
    const m = b.match;
    if (m.status === 'RECRUITING' || m.status === 'TEAMING') return creator ? { kind: 'APPLICANT' } : { kind: 'NONE' };
    if (m.status !== 'IN_PROGRESS' || !m.rules.lateEntry || !m.lateEntryOpen || !b.teams.length) return { kind: 'NONE' };
    const teams = b.teams.slice().sort((a, c) => a.order - c.order).map((t) => t.id);
    if (creator) return { kind: 'TEAMS', teamIds: teams };
    const mt = P.myTeamId(b, me); return mt ? { kind: 'TEAMS', teamIds: [mt] } : { kind: 'NONE' };
  },
  isLeader(b, teamId, me) {
    if (!teamId || !me) return false; const lid = b.teams.find((t) => t.id === teamId)?.leaderId; if (!lid) return false;
    const p = b.participants.find((x) => x.id === lid); return !!p && p.userId === me && p.teamId === teamId && p.status === 'ASSIGNED';
  },
  leaderOf(b, teamId) { const lid = b.teams.find((t) => t.id === teamId)?.leaderId; if (!lid) return null; return b.participants.find((x) => x.id === lid && x.teamId === teamId && x.status === 'ASSIGNED') || null; },
  canScore(b, p, me, creator) {
    if (b.match.status !== 'IN_PROGRESS' || p.status !== 'ASSIGNED' || !p.teamId) return false; if (creator) return true;
    const si = b.match.rules.scoreInput;
    if (si === 'SELF') return P.isLeader(b, p.teamId, me) || (p.isGuest && P.myTeamId(b, me) === p.teamId);
    if (si === 'TEAM') return P.isLeader(b, p.teamId, me); return false;
  },
  canCompare(b, c, p, me, creator) {
    if (b.match.status !== 'IN_PROGRESS' || p.status !== 'ASSIGNED' || !c.teamIds.includes(p.teamId)) return false; if (creator) return true;
    const si = b.match.rules.scoreInput;
    if (si === 'SELF') return (!!me && p.userId === me) || (!!p.teamId && P.myTeamId(b, me) === p.teamId);
    if (si === 'TEAM') return P.isLeader(b, p.teamId, me); return false;
  },
  canRemoveGuest: (b, p, me, creator) => p.isGuest && isActiveEntry(p.status) && isOpenStatus(b.match.status) && (creator || (!!me && p.addedBy === me)) && !b.scores.some((x) => x.participantId === p.id),
  nextRound: (b, pid) => { const l = b.scores.filter((x) => x.participantId === pid); return (l.length ? Math.max(...l.map((x) => x.roundNumber)) : 0) + 1; },
  guestNameProblem(name, b, pending = []) {
    const n = String(name || '').trim(); if (!n) return '이름을 입력하세요'; if (n.length > GUEST_NAME_MAX) return `이름은 ${GUEST_NAME_MAX}자까지입니다`;
    const taken = b.participants.filter((p) => p.isGuest && isActiveEntry(p.status)).map((p) => p.displayName.trim().toLowerCase()).concat(pending.map((x) => x.trim().toLowerCase()));
    return taken.includes(n.toLowerCase()) ? '이미 이 편사에 있는 이름입니다' : null;
  },

  // ---- 팀 구성 ----
  move(teams, user, to) {
    const from = teams.findIndex((t) => t.members.includes(user));
    if (from < 0 || from === to || to < 0 || to >= teams.length || teams[from].members.length <= 1) return teams;
    return teams.map((t, k) => (k === from ? { ...t, members: t.members.filter((x) => x !== user), avg: null } : k === to ? { ...t, members: t.members.concat(user), avg: null } : t));
  },
  swap(teams, a, b) {
    const ta = teams.findIndex((t) => t.members.includes(a)), tb = teams.findIndex((t) => t.members.includes(b));
    if (ta < 0 || tb < 0 || ta === tb) return teams;
    return teams.map((t, k) => (k === ta ? { ...t, members: t.members.map((x) => (x === a ? b : x)), avg: null } : k === tb ? { ...t, members: t.members.map((x) => (x === b ? a : x)), avg: null } : t));
  },
  roundRobin(ids, k) { const n = Math.min(MAX_TEAMS, Math.max(MIN_TEAMS, k)); return Array.from({ length: n }, (_, t) => ({ name: TEAM_NAMES[t], members: ids.filter((_, j) => j % n === t), avg: null })); },
  validate(teams, applicants) {
    const o = new Set();
    if (teams.length < MIN_TEAMS || teams.length > MAX_TEAMS) o.add('TEAM_COUNT');
    if (teams.some((t) => !t.members.length)) o.add('EMPTY_TEAM');
    if (teams.some((t) => { const l = t.name.trim().length; return l < 1 || l > 20; })) o.add('BAD_NAME');
    if (new Set(teams.map((t) => t.name.trim().toLowerCase())).size !== teams.length) o.add('DUPLICATE_NAME');
    const all = teams.flatMap((t) => t.members); if (new Set(all).size !== all.length) o.add('DUPLICATE_MEMBER');
    const set = new Set(all); if (!applicants.every((x) => set.has(x))) o.add('UNASSIGNED');
    return o;
  },
  nextPresetName(existing) { let max = 0; existing.forEach((n) => { const m = /^사용자조건#([0-9]{1,4})$/.exec(n); if (m) max = Math.max(max, Number(m[1])); }); return `사용자조건#${max + 1}`; },
  describe(sp) {
    const mix = sp.mix === 'CLUB' ? ' + 소속정 섞기' : sp.mix === 'GENDER' ? ' + 성별 섞기' : '';
    if (sp.method === 'CLUB') return '소속정 대항'; if (sp.method === 'RANDOM') return '무작위' + mix;
    return (sp.basis === 'AVG60' ? '평균 시수' : sp.basis === 'DAN' ? '단' : '기준 없음') + ' 스네이크' + mix;
  },
};

// ---------------------------------------------------------------- 문구(폰 PyeonsaUi)
const REASONS = {
  forbidden: '개설자만 할 수 있습니다', not_found: '편사를 찾을 수 없습니다', no_profile: '회원정보에 이름을 먼저 입력하세요', rate_limited: '하루에 만들 수 있는 편사 수를 넘었습니다',
  too_many_active: '진행 중이거나 준비 중인 편사가 너무 많습니다', closed: '이미 끝났거나 취소된 편사입니다', not_draft: '이미 공지된 편사입니다', not_recruiting: '참가 신청을 받는 중이 아닙니다',
  late_entry_denied: '이 편사는 중간 참가를 받지 않습니다', out_of_scope: '참여 범위 밖이라 신청할 수 없습니다', rejected: '개설자가 참가자에서 제외했습니다', full: '참가 인원이 가득 찼습니다',
  not_participant: '참가자가 아닙니다', creator: '개설자는 신청을 취소할 수 없습니다', locked: '팀에 배정된 뒤에는 취소할 수 없습니다', not_allowed: '제외할 수 없는 참가자입니다',
  not_teaming: '팀 구성 단계가 아닙니다', teams_incomplete: '팀마다 한 명 이상 있어야 합니다', unassigned: '팀에 배정되지 않은 신청자가 있습니다', end_passed: '종료 예정 시각이 지났습니다',
  not_in_progress: '진행 중인 편사가 아닙니다', not_applicant: '신청한 회원이 아닙니다', scope_locked: '참가 신청 마감 후에는 범위를 바꿀 수 없습니다', too_many: '내 조건은 30개까지 저장할 수 있습니다',
  duplicate_name: '같은 이름이 이미 있습니다', roster_full: '비회원 명단은 200명까지 저장할 수 있습니다', guest_limit: '한 편사의 비회원은 40명까지입니다', unknown_guest: '명단에서 찾을 수 없는 비회원입니다',
  team_required: '넣을 팀을 고르세요', not_same_team: '같은 팀 비회원만 입력할 수 있습니다', late_closed: '개설자가 추가 신청을 열어야 비회원을 넣을 수 있습니다', not_open: '지금은 비회원을 넣을 수 없습니다',
  has_scores: '점수가 있는 비회원은 뺄 수 없습니다', not_assigned: '팀에 배정된 비회원이 아닙니다', round_gap: '앞 순을 먼저 입력하세요', not_last: '마지막 순만 지울 수 있습니다',
  not_active: '참가가 취소된 사람입니다', not_owner: '본인 장비만 바꿀 수 있습니다', gear_not_found: '장비를 찾을 수 없습니다', not_manager: '개설자만 할 수 있습니다',
  kind_not_allowed: '이 편사 규칙에 없는 비교사입니다', bad_teams: '비교할 팀이 올바르지 않습니다', round1_done: '1순 비교는 한 번만 합니다. 대대걸이로 이어가세요', none: '지울 비교사가 없습니다',
  not_in_compare: '이 비교사에 들어간 팀원이 아닙니다', score_locked: '진행 중에는 팀 점수 방식(합계/평점)을 바꿀 수 없습니다', score_input_locked: '진행 중에는 점수 입력 방식을 바꿀 수 없습니다',
  score_not_allowed: '이 편사의 점수 입력 방식으로는 입력할 수 없습니다(팀장·개설자만)', not_in_team: '그 팀에 배정된 회원만 팀장이 될 수 있습니다', guest_leader: '비회원은 팀장이 될 수 없습니다',
  compare_started: '비교사가 시작된 뒤에는 순수·비교사 규칙을 바꿀 수 없습니다', rounds_below_shot: '이미 쏜 순보다 적게 줄일 수 없습니다',
};
const SERVER_TEXT = [
  ['need at least 2 participants', '참가자가 2명 이상이어야 팀을 나눌 수 있습니다'], ['team count must be', '팀 수는 2~8팀이고 참가자 수보다 많을 수 없습니다'],
  ['CLUB method needs', '소속정 대항은 참가자의 소속정이 2~8곳이어야 합니다'], ['each team needs', '팀마다 한 명 이상 있어야 합니다'], ['within 24 hours', '편사는 시작부터 종료까지 24시간 안이어야 합니다'],
  ['window_check', '편사는 시작부터 종료까지 24시간 안이어야 합니다'], ['end_at must be in the future', '종료 예정 시각이 이미 지났습니다'], ['entry_deadline must be before', '참가 신청 마감은 종료 예정 이전이어야 합니다'],
  ['out of range', '시작 예정은 90일 안이어야 합니다'], ['scope is empty', '참여 범위를 하나 이상 고르세요'], ['too many scope', '참여 범위는 30개까지 고를 수 있습니다'], ['duplicate team name', '팀 이름이 겹칩니다'],
  ['duplicate member', '한 사람이 두 팀에 들어 있습니다'], ['bad team name', '이름이 너무 길거나 비어 있습니다'], ['name too long', '이름이 너무 길거나 비어 있습니다'], ['bad guest', '비회원 정보(이름 1~20자, 평소 시수 0~5)를 확인하세요'],
  ['guests must be', '비회원은 한 번에 1~20명까지 넣을 수 있습니다'], ['bad round or hits', '순 번호나 관중 수가 올바르지 않습니다'], ['shots must be', '비교사 발 기록이 올바르지 않습니다'], ['not authenticated', '다시 로그인하세요'],
  ['rules.', '규칙 값이 올바르지 않습니다'], ['unknown club', '참여 범위의 지역·소속정을 찾을 수 없습니다'], ['unknown region', '참여 범위의 지역·소속정을 찾을 수 없습니다'],
];
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const p2 = (n) => String(n).padStart(2, '0');
export const T = {
  TITLE: '편사방', LAB_KEY: 'pyeonsa', TITLE_MAX: 40, NOTE_MAX: 500, EMPTY: '편사가 없습니다.',
  NOT_READY: '편사 기능이 아직 서버에 준비되지 않았습니다. 관리자에게 문의하세요.',
  LIST_FOOT: '내 소속정·지역이 참여 범위에 들어간 편사만 보입니다. 작성 중인 편사는 개설자에게만 보입니다.',
  GUEST_ADD_HINT: '비회원 = 앱을 쓰지 않는 사우. 점수는 편사가 시작되면 개설자나 같은 팀 회원이 순마다 직접 입력합니다. 순위비교에는 들어가지 않습니다.',
  STEP_LABELS: ['기본 정보', '참여 범위', '편사 규칙', '확인 · 공지'], DIRECT_DEADLINE: '직접 마감',
  reason: (r) => REASONS[r] || '처리하지 못했습니다',
  serverText(msg) { const m = String(msg || ''); const f = SERVER_TEXT.find(([k]) => m.includes(k)); return f ? f[1] : '입력값을 서버가 받지 않았습니다'; },
  statusLabel: (st) => ({ DRAFT: '작성 중', RECRUITING: '참가 모집', TEAMING: '팀 구성 중', IN_PROGRESS: 'LIVE', COMPLETED: '종료', CANCELED: '취소됨' }[st]),
  entryLabel: (st) => ({ REQUESTED: '참가 요청', APPLIED: '신청', ASSIGNED: '참가', WITHDRAWN: '취소', REJECTED: '제외됨' }[st]),
  tabLabel: (t) => ({ PREP: '모집·준비', LIVE: '진행 중', END: '종료' }[t]),
  roundsText: (r) => (r == null ? '시간 내 자유' : `${r}순`),
  bonusText: (b) => (b > 0 ? `몰기 1회 +${b}점` : '없음'),
  tieOrderText: (r) => ['평점'].concat(r.tieOrder.map(tieLabel)).join(' → ') + (!r.compare.length && !r.tieOrder.length ? ' · 같으면 공동 순위' : ''),
  compareText: (r) => (!r.compare.length ? '없음(공동 순위)' : r.compare.map(cmpLabel).join(' → ') + ' · 1·2등, 3·4등 동점일 때'),
  lateText: (a) => (a ? '허용(개설자가 신청 받기)' : '불가'),
  ruleLines(r) {
    const c = Rules.changed(r);
    return [['진행 순수', T.roundsText(r.rounds), KEY.ROUNDS], ['점수 입력', inputLabel(r.scoreInput), KEY.SCORE_INPUT], ['몰기 가산', T.bonusText(r.mongiBonus), KEY.MONGI],
      ['동점', T.tieOrderText(r), KEY.TIE], ['비교사', T.compareText(r), KEY.COMPARE], ['중간 참가', T.lateText(r.lateEntry), KEY.LATE]].map(([label, value, key]) => ({ label, value, changed: c.has(key), key }));
  },
  ruleLock(key, live, started) {
    if (!live) return null;
    if (key === KEY.SCORE) return '진행 중에는 팀 점수 방식(합계/평점)을 바꿀 수 없습니다';
    if (key === KEY.SCORE_INPUT) return '진행 중에는 점수 입력 방식을 바꿀 수 없습니다';
    if (started && (key === KEY.ROUNDS || key === KEY.COMPARE)) return '비교사가 시작된 뒤에는 순수·비교사 규칙을 바꿀 수 없습니다';
    return null;
  },
  roundOptions(cur, live, min) { const base = Array.from(new Set([3, 5, 7, 10].concat(cur != null ? [cur] : []))).sort((a, b) => a - b); return (live ? base.filter((x) => x >= min) : base).concat([null]); },
  scoreInputHint: (k) => ({
    SELF: '회원은 당일습사에서 쏜 기록이 자동으로 들어갑니다. 팀장·개설자가 직접 입력한 순은 그 값이 편사 점수가 되고(우선), 본인 습사 기록에는 반영되지 않아 서로 다를 수 있습니다. 본인은 그 순을 자기 습사 기록으로 바꿀 수 없습니다.',
    TEAM: '개설자가 팀마다 지정한 팀장과 개설자가 점수를 입력합니다. 당일습사 기록은 편사에 들어가지 않습니다.',
    ADMIN: '개설자만 점수를 입력합니다. 당일습사 기록은 편사에 들어가지 않습니다.' }[k]),
  inputHint: (k) => ({
    SELF: '내 줄의 ＋ 칸을 누르면 당일습사 입력으로 갑니다. 당일습사에서 입력하면 자동으로 들어갑니다(편사용 입력은 따로 없음). 팀장·개설자는 칸을 눌러 직접 입력할 수 있습니다. 직접 입력한 순이 편사 점수가 되며, 본인 습사 기록에는 반영되지 않고 본인이 자기 기록으로 바꿀 수 없습니다.',
    TEAM: "점수는 팀장·개설자가 칸을 눌러 입력합니다(당일습사 기록은 들어가지 않음). 개설자는 '이름' 옆 [팀장 지정]으로 팀장을 정합니다. 팀장은 이름 뒤 長.",
    ADMIN: '점수는 개설자만 칸을 눌러 입력합니다(당일습사 기록은 들어가지 않음).' }[k]),
  rulesSummary: (r) => T.roundsText(r.rounds) + (r.mongiBonus > 0 ? ` · 몰기 +${r.mongiBonus}` : ''),
  avgText: (v) => v.toFixed(1) + '중',
  scorePair: (sum, avg) => `합계 ${sum}중 · 평균 ${T.avgText(avg)}`,
  scopeText(sc) {
    if (sc.all) return '전체 회원'; const parts = [];
    if (sc.clubs.length) parts.push(sc.clubs.map((c) => c.club).join('·')); if (sc.regions.length) parts.push(sc.regions.map((x) => x + ' 전체').join('·'));
    return parts.join(' / ') || '범위 없음';
  },
  dateLabel: (d) => `${d.getMonth() + 1}.${d.getDate()}(${DOW[d.getDay()]})`,
  timeLabel: (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`,
  dateTime: (ms) => { const d = new Date(ms); return `${T.dateLabel(d)} ${T.timeLabel(d)}`; },
  period(m) { const a = new Date(m.startAt), e = new Date(m.endAt); const same = a.toDateString() === e.toDateString(); return `${T.dateLabel(a)} ${T.timeLabel(a)} ~ ${same ? T.timeLabel(e) : `${T.dateLabel(e)} ${T.timeLabel(e)}`}`; },
  deadlineText: (ms) => (ms != null ? T.dateTime(ms) : T.DIRECT_DEADLINE),
  leadText(first, fs, ss, tied, r, finished) { const body = tied ? '동점 · ' + (r.compare.length ? '비교사로 결정' : '공동 순위') : `${first} ${(fs - ss).toFixed(1)}중 앞섬`; return finished ? body + ' · 최종 결과' : body; },
  TEAM_COLORS: ['#1E63D6', '#4A5A64', '#D93025', '#B7791F', '#2FA05A', '#1C2328', '#6B46C1', '#C2410C'],
  teamColor: (o) => T.TEAM_COLORS[((o % 8) + 8) % 8],
  stepTeams(cur, delta, n) { const max = Math.max(MIN_TEAMS, Math.min(MAX_TEAMS, n)); const k = Math.min(max, Math.max(MIN_TEAMS, cur + delta)); return k === cur ? null : k; },
  draftProblem(p) {
    if (p.has('TEAM_COUNT')) return '팀은 2~8팀이어야 합니다'; if (p.has('EMPTY_TEAM')) return '팀마다 한 명 이상 있어야 합니다'; if (p.has('BAD_NAME')) return '팀 이름은 1~20자입니다';
    if (p.has('DUPLICATE_NAME')) return '팀 이름이 겹칩니다'; if (p.has('DUPLICATE_MEMBER')) return '한 회원이 두 팀에 들어 있습니다'; if (p.has('UNASSIGNED')) return '팀에 배정되지 않은 신청자가 있습니다. 다시 구성하세요';
    return null;
  },
  validate(title, s0, e0, d0, scope, rules, note, now, editingStarted = false) {
    if (!title.trim()) return '편사명을 입력하세요'; if (title.trim().length > T.TITLE_MAX) return `편사명은 ${T.TITLE_MAX}자까지입니다`;
    if (e0 <= s0) return '종료 예정은 시작 예정보다 늦어야 합니다'; if (e0 - s0 > 24 * 3600000) return '편사는 24시간 안에 끝나야 합니다';
    if (e0 <= now) return '종료 예정 시각이 이미 지났습니다'; if (!editingStarted && s0 > now + 90 * 24 * 3600000) return '시작 예정은 90일 안이어야 합니다';
    if (d0 != null && d0 >= e0) return '참가 신청 마감은 종료 예정 이전이어야 합니다'; if (d0 != null && d0 <= now) return '참가 신청 마감 시각이 이미 지났습니다';
    if (Scope.isEmpty(scope)) return '참여 범위를 하나 이상 고르세요'; if (!scope.all && scope.regions.length + scope.clubs.length > Scope.MAX) return `참여 범위는 ${Scope.MAX}개까지 고를 수 있습니다`;
    if (!Rules.isValid(rules)) return '규칙 값이 올바르지 않습니다'; if (note.length > T.NOTE_MAX) return `별도 규칙(글)은 ${T.NOTE_MAX}자까지입니다`;
    return null;
  },
  nextHalfHour(ms) { const d = new Date(ms); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + (30 - (d.getMinutes() % 30))); return d; },
  listHelp: () => [T.LIST_FOOT, '편사를 누르면 상세·점수판을 봅니다', '화면을 아래로 당기면 새로 고칩니다'],
  wizardHelp: (creating) => ['마감 시각이 지나면 신청이 닫히고 팀 구성 단계로 넘어갑니다. 비워 두면 직접 마감합니다.'].concat(creating ? ['개설자(나)는 자동으로 참가자가 됩니다.'] : [], ['날짜는 오늘부터 90일 안에서 고릅니다']),
  rosterHelp: () => ['앱을 쓰지 않는 사우를 저장해 두고 편사에서 골라 넣습니다. 이 명단은 나만 봅니다', '이름·소속·평소 시수만 저장합니다', '누르면 고치고, 길게 누르면 지웁니다. 지워도 지난 편사 기록은 남습니다'],
  detailHelp(o) {
    const l = [];
    if (o.board) {
      l.push(...'숫자 = 관중 수 · 몰기표 = 몰기 · 회색 "초과" = 규칙 순수 초과(점수 제외) · – = 미입력 · "합류" = 진행 중 참가 · [非] 비회원 · [角] 각죽 · 초록 바탕 이름 = 나 · 연한 초록 판 = 우리팀 · 미색 줄 [최다] = 개인 최다 시수 · 비교사 ●관중 ○불 · 대대걸이는 5칸 막대(초록 관중, 회색 불) · 순은 옆으로 밀어 봅니다'.split(' · '));
      if (o.guestScore) l.push('노란 칸 = 내가 입력할 수 있는 비회원 칸. 눌러서 관중 수를 넣거나 고칩니다(＋ = 다음 순). 회원 칸은 습사 기록에서 자동으로 들어갑니다.');
      if (o.gear) l.push('이름을 누르면 각죽(각궁·죽시) 여부를 바꿉니다. 회원은 본인 장비를 고릅니다');
      if (o.exclude) l.push("개설자는 참가자 줄의 합계 칸을 눌러 그 사람 점수를 팀 합계에서 빼거나 다시 넣습니다. 빠진 사람은 평균 인원에서도 빠지고 '제외'로 표시됩니다");
      l.push('비교사: 마지막 순까지 모두 쏜 뒤 1·2등 또는 3·4등이 동점일 때만 합니다', '1순 비교 = 동점 팀 팀원마다 5발을 한 번 쏩니다',
        '대대걸이 = 1발씩 쏘고, 같으면 버튼을 다시 눌러 한 발씩 이어 갑니다(점수판에 5칸 막대)', '[비교사]·[대대걸이]를 누르면 비교 순이 하나 추가되고, 팀원마다 점수판의 그 칸을 눌러 ●(관중)/○(불)를 입력합니다');
      if (o.live) l.push(T.inputHint(o.input));
      if (o.own && o.live) l.push('종료하면 점수가 고정됩니다. 종료 예정 30분 뒤에는 자동 종료됩니다.');
    } else { if (o.canKick) l.push('× 를 누르면 참가자에서 뺍니다(개설자는 뺄 수 없음)'); if (o.canAdd) l.push(T.GUEST_ADD_HINT); }
    l.push('화면을 아래로 당기면 새로 고칩니다'); return l;
  },
};

// ---------------------------------------------------------------- 서버 호출(읽기 = RLS select, 쓰기 = RPC)
export class PyeonsaApi {
  constructor(api) { this.a = api; }
  rows(path, token) { return this.a.list('/rest/v1/' + path, token); }
  q(v) { return encodeURIComponent(v); }
  async rpc(token, fn, args = {}) {
    const o = await this.a.json('POST', '/rest/v1/rpc/' + fn, token, args);
    const body = o && typeof o === 'object' ? o : {};
    return { ok: body.ok === true, reason: body.reason ?? null, body, message: T.reason(body.reason) };
  }
  async listMatches(t) { return (await this.rows('zari_matches?select=*,zari_match_scopes(kind,region,club)&order=created_at.desc,id.asc&limit=200', t)).map(Rows.match).filter(Boolean); }
  async myEntries(t, uid) { return (await this.rows(`zari_match_participants?select=*&user_id=eq.${this.q(uid)}&order=applied_at.desc&limit=500`, t)).map(Rows.participant).filter(Boolean); }
  async match(t, id) { return (await this.rows(`zari_matches?select=*,zari_match_scopes(kind,region,club)&id=eq.${this.q(id)}&limit=1`, t)).map(Rows.match).find(Boolean) || null; }
  async teams(t, id) { return (await this.rows(`zari_match_teams?select=*&match_id=eq.${this.q(id)}&order=team_order.asc`, t)).map(Rows.team).filter(Boolean); }
  async participants(t, id) { return (await this.rows(`zari_match_participants?select=*&match_id=eq.${this.q(id)}&order=applied_at.asc,id.asc&limit=500`, t)).map(Rows.participant).filter(Boolean); }
  async scores(t, id) {
    const out = []; for (let page = 0, off = 0; page < 10; page++) { const r = await this.rows(`zari_match_scores?select=*&match_id=eq.${this.q(id)}&order=id.asc&limit=1000&offset=${off}`, t); out.push(...r.map(Rows.score).filter(Boolean)); if (r.length < 1000) break; off += r.length; }
    return out;
  }
  async optional(f) { try { return await f(); } catch (e) { if (e.isApi && (e.code === 404 || e.code === 400)) return []; throw e; } }
  async board(t, id) {
    const m = await this.match(t, id); if (!m) return null;
    const started = m.startedAt != null; const withCmp = started && m.rules.compare.length > 0;
    const [ps, teams, sc, cmp, shots] = await Promise.all([this.participants(t, id), m.teamCount > 0 ? this.teams(t, id) : [], started ? this.scores(t, id) : [],
      withCmp ? this.optional(async () => (await this.rows(`zari_match_compares?select=*&match_id=eq.${this.q(id)}&order=seq.asc&limit=50`, t)).map(Rows.compare).filter(Boolean)) : [],
      withCmp ? this.optional(async () => (await this.rows(`zari_match_compare_shots?select=*&match_id=eq.${this.q(id)}&limit=2000`, t)).map(Rows.compareShot).filter(Boolean)) : []]);
    return { match: m, teams, participants: ps, scores: sc, compares: cmp, compareShots: cmp.length ? shots : [] };
  }
  async presets(t) { return (await this.rows('zari_team_presets?select=*&order=sort.asc,id.asc&limit=100', t)).map(Rows.preset).filter(Boolean).sort((a, b) => (a.system ? 0 : 1) - (b.system ? 0 : 1) || a.id - b.id); }
  async guests(t) { return (await this.rows('zari_guests?select=*&order=name.asc&limit=200', t)).map(Rows.guest).filter(Boolean); }
  async list(t, uid) {
    try { await this.rpc(t, 'zari_refresh_matches'); } catch (e) { if (e.isAuth) throw e; }
    const [mine, all] = await Promise.all([this.myEntries(t, uid), this.listMatches(t)]);
    const by = {}; mine.forEach((p) => { by[p.matchId] = p; });
    return all.map((m) => ({ match: m, mine: by[m.id] || null }));
  }
  create(t, n) { return this.rpc(t, 'zari_create_match', { p: { title: n.title.trim(), start_at: iso(n.startAt), end_at: iso(n.endAt), entry_deadline: n.entryDeadline != null ? iso(n.entryDeadline) : null, scope: Rows.scopeJson(n.scope), rules: Rows.rulesJson(n.rules), rules_note: n.rulesNote, announce: n.announce } }); }
  update(t, id, p) { return this.rpc(t, 'zari_update_match', { p_match: id, p }); }
  by(t, fn, id) { return this.rpc(t, fn, { p_match: id }); }
  reject(t, id, pid) { return this.rpc(t, 'zari_reject_participant', { p_match: id, p_participant: pid }); }
  compose(t, id, spec, k) { return this.rpc(t, 'zari_compose_teams', { p_match: id, p_spec: Rows.specJson(spec), p_team_count: k ?? null }); }
  saveTeams(t, id, teams, method, spec) { return this.rpc(t, 'zari_save_teams', { p_match: id, p_teams: Rows.draftsJson(teams), p_method: method, p_spec: spec ? Rows.specJson(spec) : null }); }
  setLate(t, id, open) { return this.rpc(t, 'zari_set_late_entry', { p_match: id, p_open: open }); }
  assignLate(t, id, pid, team) { return this.rpc(t, 'zari_assign_late', { p_match: id, p_participant: pid, p_team: team ?? null }); }
  savePreset(t, id, name, spec, desc) { return this.rpc(t, 'zari_save_preset', { p_id: id ?? null, p_name: name, p_spec: Rows.specJson(spec), p_description: desc }); }
  deletePreset(t, id) { return this.rpc(t, 'zari_delete_preset', { p_id: id }); }
  saveGuest(t, id, name, region, club, avg) { return this.rpc(t, 'zari_save_guest', { p_id: id ?? null, p_name: name.trim(), p_region: region.trim(), p_club: club.trim(), p_avg: avg ?? null }); }
  deleteGuest(t, id) { return this.rpc(t, 'zari_delete_guest', { p_id: id }); }
  addGuests(t, id, list, team) { return this.rpc(t, 'zari_add_guests', { p_match: id, p_guests: Rows.guestsJson(list), p_team: team ?? null }); }
  removeGuest(t, pid) { return this.rpc(t, 'zari_remove_guest', { p_participant: pid }); }
  setGuestScore(t, pid, round, hitsN) { return this.rpc(t, 'zari_set_guest_score', { p_participant: pid, p_round: round, p_hits: hitsN ?? null }); }
  setGear(t, pid, gakjuk, bow, arrow) { return this.rpc(t, 'zari_set_participant_gear', { p_participant: pid, p_gakjuk: gakjuk ?? null, p_bow: bow ?? null, p_arrow: arrow ?? null }); }
  setExcluded(t, pid, ex) { return this.rpc(t, 'zari_set_score_excluded', { p_participant: pid, p_excluded: ex }); }
  setLeader(t, team, pid) { return this.rpc(t, 'zari_set_team_leader', { p_team: team, p_participant: pid ?? null }); }
  addCompare(t, id, kind, teams) { return this.rpc(t, 'zari_add_compare', { p_match: id, p_kind: kind, p_teams: teams }); }
  deleteCompare(t, id) { return this.by(t, 'zari_delete_compare', id); }
  renameTeam(t, team, name) { return this.rpc(t, 'zari_rename_team', { p_team: team, p_name: name }); }
  setCompareShots(t, cid, pid, shots) { return this.rpc(t, 'zari_set_compare_shots', { p_compare: cid, p_participant: pid, p_shots: shots }); }
}
