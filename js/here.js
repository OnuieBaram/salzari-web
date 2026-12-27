// 0.509·0.510·0.516(폰과 같음): 현재 위치(대략적 위치, 약 1km로 자름) — 현재 날씨·근처 활터·오늘 습사 활터·소속정 확인.
// 브라우저 위치 권한을 쓴다. 거부하면 회원정보 지역으로 날씨를 보이고, 근처 활터는 찾지 않는다.
// 좌표는 기기 밖으로 정밀값을 보내지 않는다: 날씨 서비스에는 소수 둘째 자리까지 자른 값만, 서버에는 위치를 보내지 않는다.
import { ClubGeo, ClubPresence, HomeClubCheck, GearLogic, DayEntry, parseClub } from './domain.js';

const CLUBS_TTL = 6 * 3600000;

export class HereSvc {
  constructor(data, cloud) {
    this.d = data; this.c = cloud;
    this.state = 'unknown';          // unknown | asking | granted | denied | unsupported
    this.point = null;               // { lat, lng } (자른 값)
    this.clubs = []; this.clubsAt = 0; this.cands = []; this.checked = false;
    this._loc = null; this._clubs = null; this._home = null;
  }
  get supported() { return typeof navigator !== 'undefined' && !!navigator.geolocation; }
  /** 날씨 지점: 위치가 있으면 ['here:lat,lng', lat, lng], 없으면 null(회원정보 지역). */
  weatherPoint() { if (this.state !== 'granted' || !this.point) return null; const { lat, lng } = this.point; return [`here:${lat.toFixed(2)},${lng.toFixed(2)}`, lat, lng]; }

  /** 위치를 한 번 읽는다(처음이면 브라우저가 권한을 묻는다). 실패·거부는 조용히 회원정보 지역으로. */
  locate() {
    if (this._loc) return this._loc;
    if (!this.supported) { this.state = 'unsupported'; this.checked = true; return Promise.resolve(null); }
    this.state = this.state === 'granted' ? 'granted' : 'asking';
    this._loc = new Promise((res) => {
      navigator.geolocation.getCurrentPosition((p) => {
        this.point = { lat: ClubGeo.cut(p.coords.latitude), lng: ClubGeo.cut(p.coords.longitude) };
        this.state = 'granted'; res(this.point);
      }, (e) => { this.state = e && e.code === 1 ? 'denied' : (this.point ? 'granted' : 'denied'); res(this.point); },
      { enableHighAccuracy: false, maximumAge: 10 * 60000, timeout: 15000 });
    }).finally(() => { setTimeout(() => { this._loc = null; }, 60000); this.d.bump(); });
    return this._loc;
  }

  /** 전국 승인 활터(좌표 포함). 6시간마다 다시 읽는다. 웹에는 주소 변환기가 없어 좌표를 채우지는 않는다(폰이 채운다). */
  async ensureClubs() {
    if (this.clubs.length && Date.now() - this.clubsAt <= CLUBS_TTL) return this.clubs;
    if (this._clubs) return this._clubs;
    this._clubs = (async () => {
      try {
        const srv = await this.c.server(); if (!srv) return this.clubs;
        const l = (await srv.api.fetchClubs(srv.token, null)).map(parseClub).filter((x) => x && x.status === 'APPROVED');
        this.clubs = l; this.clubsAt = Date.now();
      } catch (e) { /* 다음 기회에 */ }
      return this.clubs;
    })().finally(() => { this._clubs = null; });
    return this._clubs;
  }

  // ---- 오늘 습사 활터 ----
  homeLabel() { const p = this.d.profile(); return ClubGeo.label(p.region, p.club); }
  savedToday(day) { return this.d.ui('todayClub:' + day, null); }
  /** 다음 순에 적용될 이력 활터 > 오늘 고른 활터 > 소속정. */
  todayClub(app) {
    const v = app.todayGear(); const fromLog = GearLogic.clubAt(v.gears, DayEntry.lastRound(v.session) + 1);
    return fromLog || this.savedToday(app.todayKey) || this.homeLabel();
  }
  /** 그날 첫 발 때 기록할 시작 활터. */
  startClub(day) { return this.savedToday(day) || this.homeLabel(); }
  hereClub(app) { return ClubGeo.pick(this.cands, this.todayClub(app), this.homeLabel()); }

  /** 홈 진입 때: 근처 활터 후보를 찾고, 현재 활터가 오늘 활터와 다르면 하루에 활터별로 한 번 묻는다. */
  async check(app, prompt = true) {
    if (!this.c.signedIn) return;
    await this.ensureClubs();
    const pt = await this.locate();
    if (!pt) { this.checked = true; this.d.bump(); return; }
    const today = this.todayClub(app);
    this.cands = ClubGeo.candidates(this.clubs, pt.lat, pt.lng, [today, this.homeLabel()]);
    this.checked = true; this.d.bump();
    const away = ClubPresence.away(this.clubs, today, pt.lat, pt.lng);     // 0.518 2km 이상 떨어지면 습사중 끔
    if (away != null && app.presence) app.presence.setAway(away);
    const near = this.hereClub(app); if (!near) return;
    const key = `clubPrompt:${app.todayKey}|${near.label}`;
    if (prompt && !this.c.state.restoring && !app.modal && near.label !== today && !this.d.ui(key, false)) { await this.d.setUi(key, true); app.openClubHere(near); }
  }

  // ---- 소속정 확인 팝업(앱을 켰을 때 'open'·1순을 마쳤을 때 'r1', 계기별로 하루 한 번) ----
  async checkHome(app, trigger) {
    if (!this.c.signedIn || this._home) return;
    const askKey = `homeAsk:${app.todayKey}|${trigger}`;
    if (this.d.ui(askKey, false)) return;
    const p = this.d.profile();
    this._home = (async () => {
      let row = null, me = null;
      if (p.club.trim()) {
        try { const srv = await this.c.server(); if (!srv) return; me = srv.uid; row = (await srv.api.fetchClubs(srv.token, p.region)).map(parseClub).find((x) => x && x.name === p.club) || null; } catch (e) { return; }
        if (!row) return;                                   // 서버 행을 못 읽음: 다음 기회에
      }
      const issues = HomeClubCheck.issues(p.region, p.club, row); if (!issues.length) return;
      const label = this.homeLabel(); const mute = HomeClubCheck.muteKey(label, issues);
      if (this.d.ui('homeMute:' + mute, false)) return;
      if (!HomeClubCheck.shouldAsk(issues, label, this.todayClub(app), false, false)) return;
      if (app.modal && app.modal.kind !== 'cell') return;  // 다른 창이 떠 있으면 다음 기회에
      const pendingOwn = !!row && row.status === 'PENDING' && !!row.createdBy && row.createdBy === me;
      const suggest = issues.includes('NO_CLUB') ? (this.hereClub(app)?.label || null) : null;
      await this.d.setUi(askKey, true);
      app.openHomeClub({ trigger, issues, region: p.region, name: p.club, label, suggest, pendingOwn, mute });
    })().finally(() => { this._home = null; });
  }
}

