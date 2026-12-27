// 앱 데이터 묶음: 세션 저장소 + 단일 값 저장소(프로필·조건 이력·활/화살·피드백·화면 설정) + 전송 큐.
import { Repo, Prefs, kvAll, kvClear, broadcast } from './store.js';
import { Outbox, changeTracker } from './outbox.js';
import { profileFromObject, profileToJson, sanitizeProfile, Cond, GearBook, parseFeedback, isUntouched } from './domain.js';

export class Data {
  constructor() {
    this.repo = new Repo(); this.prefs = new Prefs(); this.outbox = new Outbox(this.prefs);
    this.ver = 0; this.subs = new Set(); this.onLocalChange = null; this.onSessionChange = null;
    const track = changeTracker(this.outbox);
    this.repo.listener = async (e) => { await track(e); this.bump(); broadcast('data'); this.onLocalChange?.(); this.onSessionChange?.(); };   // 0.517 사우 공유
  }
  async load() { const kv = await kvAll(); this.repo.load(kv); this.prefs.load(kv); this.outbox.load(); this.bump(); }
  subscribe(f) { this.subs.add(f); return () => this.subs.delete(f); }
  bump() { this.ver++; this.subs.forEach((f) => { try { f(); } catch (e) { console.error(e); } }); }

  profile() { return profileFromObject(this.prefs.get('profile')); }
  async saveProfile(p) { await this.prefs.set('profile', profileToJson(sanitizeProfile(p))); this.bump(); this.onLocalChange?.(); }
  cond() { return Cond.fromJson(this.prefs.get('cond', [])); }
  async saveCond(h) { await this.prefs.set('cond', Cond.toJson(h)); }
  gear() { return GearBook.fromJson(this.prefs.get('gear')); }
  async saveGear(b, local = true) {
    await this.prefs.set('gear', GearBook.toJson(b));
    if (local) { await this.outbox.markGearDirty(Date.now()); this.onLocalChange?.(); }
    this.bump();
  }
  feedback() { return (this.prefs.get('fb', []) || []).map(parseFeedback).filter(Boolean); }
  async saveFeedback(rows) { await this.prefs.set('fb', rows); this.bump(); }
  ui(k, fb) { return this.prefs.get('ui:' + k, fb); }
  async setUi(k, v) { await this.prefs.set('ui:' + k, v); this.bump(); }
  fp(k) { return this.prefs.get('fp:' + k); }
  async setFp(k, v) { await this.prefs.set('fp:' + k, v); }

  hasLocalRecords() { const p = this.profile(); return this.repo.list().length > 0 || this.cond().length > 0 || !isUntouched(p) || p.rankOptIn; }
  /** 이 기기의 사용자 데이터 전부 삭제(토큰은 별도 저장소라 남는다). */
  async wipe() { await kvClear(); this.repo.clearMemory(); this.prefs.clearMemory(); this.outbox.st = Outbox.fresh(); try { const c = await caches.keys(); await Promise.all(c.filter((k) => k.startsWith('salzari-data')).map((k) => caches.delete(k))); } catch (e) { /* 무시 */ } this.bump(); broadcast('wipe'); }
}
