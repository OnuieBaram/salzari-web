// 현재 날씨(Open-Meteo). 0.516: 위치 권한을 허용하면 약 1km로 자른 현재 위치, 아니면 회원정보 지역의 대표 좌표를 보낸다. 30분 캐시, 실패 후 같은 지역은 2분 뒤 재시도.
import { fetchWeather } from './api.js';
import { resolveRegion } from './domain.js';

const FRESH = 30 * 60000, RETRY = 2 * 60000;
export class WeatherSvc {
  constructor(data) { this.d = data; this.loading = false; this.failAt = {}; }
  cached() { return this.d.ui('wxcache', null); }
  /** 0.516: 날씨 지점 — 현재 위치(권한 허용, 약 1km로 자름)가 있으면 그것, 없으면 회원정보 지역 대표 좌표. */
  point(region) { return this.here?.weatherPoint() || resolveRegion(region).point; }
  isHere() { return !!this.here?.weatherPoint(); }
  current(region) { const pt = this.point(region); const c = this.cached(); return c && c.label === pt[0] ? c : null; }
  async load(region, force = false) {
    const pt = this.point(region); const key = pt[0]; const c = this.current(region); const now = Date.now();
    if (!force && c && now - c.at < FRESH) return c;
    if (this.loading || (!force && this.failAt[key] && now - this.failAt[key] < RETRY)) return c;
    this.loading = true; this.d.bump();
    try {
      const w = await fetchWeather(pt);
      if (!w) { this.failAt[key] = Date.now(); return c; }
      const v = { label: key, at: Date.now(), info: w.info, hum: w.hum };
      await this.d.setUi('wxcache', v); return v;
    } finally { this.loading = false; this.d.bump(); }
  }
}
