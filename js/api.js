// Supabase Auth(GoTrue) + PostgREST 호출. 공개(anon/publishable) 키와 사용자 토큰만 쓴다(RLS로 본인 행만 접근).
// 서비스 롤(service_role/secret) 키는 받지 않는다.

export class ApiError extends Error {
  constructor(code, message, sqlState = '', hint = '') { super(message); this.code = code; this.sqlState = sqlState; this.hint = hint; this.isApi = true; }
  get isAuth() { return this.code === 401 || this.code === 403; }
}

/** 설정 확인: https 주소 + 공개 키만 허용. service_role/secret 키면 거부한다. */
export function readConfig() {
  const c = (typeof window !== 'undefined' && window.SALZARI_CONFIG) || {};
  const url = String(c.url || '').trim().replace(/\/+$/, '');
  const key = String(c.anonKey || '').trim();
  let ok = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) && key.length > 20;
  let reason = ok ? '' : '서버 주소·공개 키가 설정되지 않았습니다(config.js)';
  if (key.startsWith('sb_secret_')) { ok = false; reason = '비밀(secret) 키는 사용할 수 없습니다. 공개 키를 넣으세요'; }
  if (key.split('.').length === 3) {
    try { const p = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); if (p.role && p.role !== 'anon') { ok = false; reason = 'service_role 키는 사용할 수 없습니다. anon 키를 넣으세요'; } } catch (e) { /* 형식 무시 */ }
  }
  return { url, key, ok, reason, redirect: c.redirect || (location.origin + location.pathname) };
}

const TIMEOUT = 20000;
export class Api {
  constructor(cfg) { this.cfg = cfg; }
  headers(token, extra = {}) {
    const h = { apikey: this.cfg.key, 'Content-Type': 'application/json', ...extra };
    if (token) h.Authorization = 'Bearer ' + token;
    return h;
  }
  async call(method, path, token, body, extra = {}) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), TIMEOUT);
    let r;
    try {
      r = await fetch(this.cfg.url + path, { method, headers: this.headers(token, extra), body: body == null ? undefined : JSON.stringify(body), signal: ctl.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    } finally { clearTimeout(t); }
    const text = await r.text();
    if (r.ok) return { code: r.status, text, range: r.headers.get('Content-Range') };
    let msg = '', state = '', hint = '';
    try { const o = JSON.parse(text); state = String(o.code ?? ''); hint = o.hint == null ? '' : String(o.hint); msg = o.msg || o.message || o.error_description || o.error || ''; } catch (e) { /* 본문 없음 */ }
    throw new ApiError(r.status, msg || 'HTTP ' + r.status, state, hint);
  }
  async json(method, path, token, body, extra) { const r = await this.call(method, path, token, body, extra); try { return r.text ? JSON.parse(r.text) : null; } catch (e) { throw new ApiError(502, 'bad response'); } }
  async list(path, token) { const a = await this.json('GET', path, token); return Array.isArray(a) ? a : []; }
  q(v) { return encodeURIComponent(v); }

  // ---- auth ----
  parseAuth(o) {
    const user = o?.user || (o?.id ? o : null);
    return { accessToken: o?.access_token || null, refreshToken: o?.refresh_token || null, expiresIn: Number(o?.expires_in) || 3600, userId: user?.id || null, email: user?.email || null, provider: user?.app_metadata?.provider || null,
      get hasSession() { return !!this.accessToken && !!this.userId; } };
  }
  async signIn(email, password) { return this.parseAuth(await this.json('POST', '/auth/v1/token?grant_type=password', null, { email, password })); }
  async signUp(email, password) { return this.parseAuth(await this.json('POST', '/auth/v1/signup?redirect_to=' + this.q(this.cfg.redirect), null, { email, password })); }
  async refresh(rt) { return this.parseAuth(await this.json('POST', '/auth/v1/token?grant_type=refresh_token', null, { refresh_token: rt })); }
  async getUser(token) { return this.json('GET', '/auth/v1/user', token); }
  /** 재설정 메일(암시적 링크: 메일 링크가 #access_token=…&type=recovery 로 돌아온다). redirect_to는 서버 Redirect URLs에 등록 필요. */
  async recover(email) { await this.call('POST', '/auth/v1/recover?redirect_to=' + this.q(this.cfg.redirect), null, { email }); }
  async updatePassword(token, pw) { await this.call('PUT', '/auth/v1/user', token, { password: pw }); }
  async logout(token, global = false) { await this.call('POST', '/auth/v1/logout?scope=' + (global ? 'global' : 'local'), token, {}); }

  // ---- sessions ----
  async fetchPaged(token, path, maxPages = 100) {
    const out = []; const seen = new Set(); let offset = 0;
    for (let p = 0; p < maxPages; p++) {
      const r = await this.call('GET', `${path}&limit=1000&offset=${offset}`, token, null, { Prefer: 'count=exact' });
      let rows; try { rows = JSON.parse(r.text); } catch (e) { throw new ApiError(502, 'bad response'); }
      if (!Array.isArray(rows) || !rows.length) break;
      let fresh = 0; for (const o of rows) { const k = String(o?.id ?? ''); if (!seen.has(k)) { seen.add(k); out.push(o); fresh++; } }
      if (!fresh) break;
      offset += rows.length;
      const total = Number((r.range || '').split('/')[1]);
      if (Number.isFinite(total) && offset >= total) break;
    }
    return out;
  }
  fetchSessions(token) { return this.fetchPaged(token, '/rest/v1/sessions?select=*&order=started_at.desc,id.asc'); }
  rpc(token, fn, args) { return this.json('POST', '/rest/v1/rpc/' + fn, token, args).then((o) => { if (!o || typeof o !== 'object') throw new ApiError(502, 'bad rpc response'); return o; }); }
  putSessionRounds(token, id, baseRev, startedAt, updatedAt, editAt, rounds, roundCond, stopped, edited) {
    return this.rpc(token, 'put_session_rounds', { p_session_id: id, p_base_rev: baseRev, p_started_at: startedAt, p_updated_at: updatedAt, p_edit_at: editAt, p_rounds: rounds, p_round_cond: roundCond ?? null, p_stopped: stopped ?? null, p_edited: edited });
  }
  putSessionMeta(token, id, metaAt, startedAt, a) {
    return this.rpc(token, 'put_session_meta', { p_session_id: id, p_meta_at: metaAt, p_started_at: startedAt, p_place: a.place, p_note: a.note, p_diary: a.diary, p_gear_log: a.gearLog, p_wx: a.wx });
  }
  deleteSession(token, id, at) { return this.rpc(token, 'delete_session', { p_session_id: id, p_deleted_at: at }); }
  // 0.517 소속정 변경 횟수·사우 공유(20261225000000)
  clubChangeStatus(token) { return this.rpc(token, 'zari_club_change_status', {}); }
  /** 0.518 시 입력 반영(습사중). lastAt = 마지막 시 시각(ms), lastK = 순 안 번호 1~5. */
  async presenceShot(token, rounds, hits, lastAt, lastK) { return (await this.json('POST', '/rest/v1/rpc/zari_presence_shot', token, { p_rounds: rounds, p_hits: hits, p_last_at: new Date(lastAt).toISOString(), p_last_k: lastK })) === true; }
  /** 0.518 습사중 끔(활터를 벗어남). */
  async presenceEnd(token, at) { return (await this.json('POST', '/rest/v1/rpc/zari_presence_end', token, { p_at: new Date(at).toISOString() })) === true; }
  async clubToday(token) { const a = await this.json('POST', '/rest/v1/rpc/zari_club_today', token, {}); return Array.isArray(a) ? a : []; }
  pushAll(token, payload) { return this.rpc(token, 'push_all', { p: payload }); }
  putSessionWeather(token, id, w) { return this.rpc(token, 'put_session_weather', { p_session_id: id, p_weather: w }); }

  // ---- 활·화살·피드백 ----
  fetchGear(token) { return this.list('/rest/v1/gear_items?select=*&order=sort.asc,id.asc&limit=1000', token); }
  insertFeedback(token, d) { return this.call('POST', '/rest/v1/feedback', token, { category: d.category, body: d.body, app_version: d.appVersion, device_info: d.deviceInfo }, { Prefer: 'return=minimal' }); }
  fetchMyFeedback(token, uid) { return this.list(`/rest/v1/feedback?select=id,category,body,status,admin_reply,created_at,replied_at,app_version,device_info&user_id=eq.${this.q(uid)}&order=created_at.desc,id.desc&limit=100`, token); }

  // ---- 실험실·추천·활터·궁시장 ----
  fetchLabs(token) { return this.list('/rest/v1/labs?select=*&visible=eq.true&order=sort.asc,id.asc&limit=100', token); }
  fetchRecommends(token) { return this.list('/rest/v1/recommend_links?select=*&visible=eq.true&order=sort.asc,id.asc&limit=100', token); }
  fetchRanges(token, limit) { return limit ? this.list(`/rest/v1/clubs?select=*&status=eq.approved&order=region.asc,name.asc,id.asc&limit=${limit}`, token) : this.fetchPaged(token, '/rest/v1/clubs?select=*&status=eq.approved&order=region.asc,name.asc,id.asc', 10); }
  fetchBowmakers(token, limit) { return limit ? this.list(`/rest/v1/bowmakers?select=*&status=neq.hidden&order=region.asc,name.asc,id.asc&limit=${limit}`, token) : this.fetchPaged(token, '/rest/v1/bowmakers?select=*&status=neq.hidden&order=region.asc,name.asc,id.asc', 10); }
  insertBowmakerRequest(token, id, fields, message) { return this.call('POST', '/rest/v1/bowmaker_change_requests', token, { ...fields, bowmaker_id: id, message }, { Prefer: 'return=minimal' }); }
  insertClubInfoRequest(token, region, club, fields, message) { return this.call('POST', '/rest/v1/club_info_requests', token, { ...fields, region, club_name: club, message }, { Prefer: 'return=minimal' }); }
  fetchMyPendingClubInfoRequests(token, uid) { return this.list(`/rest/v1/club_info_requests?select=*&user_id=eq.${this.q(uid)}&status=eq.pending&order=created_at.desc&limit=20`, token); }

  // ---- 프로필·조건 이력 ----
  /** 0.509 가입 화면용 지역·소속정 이름 목록(로그인 전, anon). */
  async signupDirectory() { return this.json('POST', '/rest/v1/rpc/signup_club_directory', null, {}); }
  async fetchProfile(token) { const a = await this.list('/rest/v1/profiles?select=*&limit=1', token); return a[0] || null; }
  upsertProfile(token, row) { return this.call('POST', '/rest/v1/profiles?on_conflict=user_id', token, [row], { Prefer: 'resolution=merge-duplicates,return=minimal' }); }
  fetchConditionHistory(token) { return this.list('/rest/v1/condition_history?select=*&order=seq.asc&limit=1000', token); }
  async upsertConditionHistory(token, rows) { if (rows.length) await this.call('POST', '/rest/v1/condition_history?on_conflict=user_id,seq', token, rows, { Prefer: 'resolution=merge-duplicates,return=minimal' }); }

  // ---- 지역·소속정 ----
  fetchRegions(token) { return this.list('/rest/v1/regions?select=*&order=name.asc&limit=500', token); }
  createRegion(token, name) { return this.call('POST', '/rest/v1/regions', token, { name }, { Prefer: 'return=minimal' }); }
  fetchClubs(token, region) { return this.list('/rest/v1/clubs?select=*&order=name.asc&limit=2000' + (region != null ? '&region=eq.' + this.q(region) : ''), token); }
  async createClub(token, region, name, info) { const a = await this.json('POST', '/rest/v1/clubs', token, { ...info, region, name }, { Prefer: 'return=representation' }); return Array.isArray(a) ? a[0] : null; }
  async updateClubInfo(token, region, name, info) { const a = await this.json('PATCH', `/rest/v1/clubs?region=eq.${this.q(region)}&name=eq.${this.q(name)}`, token, info, { Prefer: 'return=representation' }); return Array.isArray(a) && a.length > 0; }

  // ---- 공지·순위·탈회 ----
  /** 0.509 공지 목록(지난 공지 포함). */
  fetchNoticeArchive(token) { return this.list('/rest/v1/notices?select=*&order=id.desc&limit=300', token); }
  fetchNotices(token) { return this.list('/rest/v1/notices?select=*&order=starts_on.desc&limit=20', token); }
  fetchDayStats(token, from, to, region, club) {
    const f = (region != null ? '&region=eq.' + this.q(region) : '') + (club != null ? '&club=eq.' + this.q(club) : '');
    return this.list(`/rest/v1/day_stats?select=*&day=gte.${this.q(from)}&day=lte.${this.q(to)}${f}&limit=10000`, token);
  }
  async upsertDayStats(token, rows) { for (let i = 0; i < rows.length; i += 100) await this.call('POST', '/rest/v1/day_stats?on_conflict=user_id,day', token, rows.slice(i, i + 100), { Prefer: 'resolution=merge-duplicates,return=minimal' }); }
  deleteMyDayStats(token, uid) { return this.call('DELETE', '/rest/v1/day_stats?user_id=eq.' + this.q(uid), token, null, { Prefer: 'return=minimal' }); }
  deleteMyAccount(token) { return this.call('POST', '/rest/v1/rpc/delete_my_account', token, {}); }
}

/** Open-Meteo 현재 날씨(위치 좌표는 회원정보 지역의 대표 좌표만 사용). */
export async function fetchWeather(point) {
  const [, lat, lon] = point;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=Asia%2FSeoul`;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (!r.ok) return null;
    const c = (await r.json())?.current; if (!c) return null;
    const info = { code: Number(c.weather_code), tempC: Number(c.temperature_2m), windDeg: Number(c.wind_direction_10m), windMs: Number(c.wind_speed_10m) };
    const hum = Number.isInteger(c.relative_humidity_2m) && c.relative_humidity_2m >= 0 && c.relative_humidity_2m <= 100 ? c.relative_humidity_2m : null;
    return { info, hum };
  } catch (e) { return null; } finally { clearTimeout(t); }
}
