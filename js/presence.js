// 0.517 오늘 우리 정: 소속정 사우와 오늘 습사중·순·중 공유(서버 zari_club_today). 0.518: 등정 없음, zari_presence_shot(20261226000000).
// 웹에는 워치가 없어 습사중은 시간(다음 시 대기 시간)으로만 꺼진다.
// 공유(profile.shareClub, 기본 켜짐)를 켠 회원끼리만 보인다. 보내기는 최선 노력이며 실패해도 기록에는 영향이 없다.
import { ClubPresence, figuresByDay } from './domain.js';
import { todayKey } from './util.js';

export class PresenceSvc {
  constructor(data, cloud) { this.d = data; this.cloud = cloud; this.timer = null; }

  today() {
    const day = todayKey(); const f = figuresByDay(this.d.repo.list(), this.d.repo.allMeta()).find((x) => x.date === day);
    return ClubPresence.todayOf(f, day);
  }

  /** 기록이 바뀔 때: 그날 첫 시면 바로, 그 뒤 변경은 15초 모아서 보낸다. */
  onLocalChange() {
    if (!this.cloud.signedIn || !ClubPresence.enabled(this.d.profile())) return;
    const t = this.today(); const plan = ClubPresence.plan(t, this.d.ui('presenceLast', null));
    if (plan === 'NO') return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.send(), plan === 'NOW' ? 0 : ClubPresence.DEBOUNCE_MS);
  }

  async send() {
    const t = this.today(); if (!t) return;
    try {
      const s = await this.cloud.server(); if (!s) return;
      await s.api.presenceShot(s.token, t.rounds, t.hits, t.lastAt ?? Date.now(), t.lastK);
      await this.d.setUi('presenceLast', ClubPresence.key(t));
      if (this.d.ui('presenceAway', null) === t.day) await s.api.presenceEnd(s.token, Date.now());   // 활터를 벗어난 채 기록하면 습사중이 아님
    } catch (e) { /* 오프라인·미적용 서버 */ }
  }

  /** 0.518 위치 확인 결과: 오늘 습사 활터에서 2km 이상 떨어졌으면 습사중을 끄고, 다시 가까워질 때까지 시 입력도 습사중으로 켜지 않는다. */
  async setAway(away) {
    if (!this.cloud.signedIn || !ClubPresence.enabled(this.d.profile())) return;
    const day = todayKey(); const was = this.d.ui('presenceAway', null) === day;
    if (away === was) return;
    await this.d.setUi('presenceAway', away ? day : null);
    if (away) { try { const s = await this.cloud.server(); if (s) await s.api.presenceEnd(s.token, Date.now()); } catch (e) { /* 다음 기회에 */ } }
  }

  /** 우리 소속정 오늘 목록. 실패하면 null. */
  async list() {
    try { const s = await this.cloud.server(); if (!s) return null; return (await s.api.clubToday(s.token)).map(ClubPresence.parse).filter(Boolean); } catch (e) { return null; }
  }
}
