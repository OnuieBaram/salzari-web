// 순위 비교: 최다시수·최초몰기·최다몰기 × 년·월·주·일, 지역·소속정 필터, 상위 100 + 내 순위.
import { h } from '../dom.js';
import { sub, pageHeader, seg, pickBox, card, copyright } from './parts.js';
import { pullable } from './home.js';
import { pad2, koCompare } from '../util.js';
import { RankPeriods, RankCalc, RANK_ALL, KNOWN_REGIONS, orderRegions, parseDayStat, figuresByDay, dayStatRow, TodayFormat } from '../domain.js';

const METRICS = [['SHOTS', '최다시수'], ['FIRST', '최초몰기'], ['MONGI', '최다몰기']];
const PERIODS = [['YEAR', '년'], ['MONTH', '월'], ['WEEK', '주'], ['DAY', '일']];
const REGION_ALL = '전체 지역', CLUB_ALL = '전체 소속정', CLUB_NEED = '지역을 먼저 선택하세요';
const EXPLAIN = { SHOTS: '최다시수: 기간 내 하루 중 1~9순 기록만으로 비교', FIRST: '최초몰기: 기간 내 가장 먼저 몰기한 순서(시각 정보가 없는 기록도 포함, "시각 미상"은 같은 날 시각 있는 기록 다음)', MONGI: '최다몰기: 몰기 횟수 순, 같으면 그 횟수를 먼저 달성한 사람 순(표시 시각=달성 시각)' };
const medal = (r) => (r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : String(r));
const dt = (ms) => { if (ms == null) return '-'; const d = new Date(ms); return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const tm = (ms) => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const clubOf = (r) => [r.region, r.club].filter(Boolean).join(' ');

function st(app) {
  app.view.rank ||= { metric: 'SHOTS', period: 'MONTH', region: RANK_ALL, club: RANK_ALL, rows: null, loading: false, error: null, key: null, regions: null, clubs: [] };
  return app.view.rank;
}
async function load(app, force = false) {
  const v = st(app); const [from, to] = RankPeriods.range('YEAR', app.todayKey);
  const key = `${from}|${to}`;
  if (!force && (v.loading || (v.key === key && v.rows))) return;
  v.loading = true; v.error = null; app.render();
  try {
    const srv = await app.cloud.server();
    if (!srv) { v.error = '서버에 연결할 수 없습니다. 내 기록만 표시합니다'; v.rows = v.rows || []; return; }
    const rows = (await srv.api.fetchDayStats(srv.token, from, to, null, null)).map(parseDayStat).filter(Boolean);
    v.rows = rows; v.key = key;
    if (!v.regions) { try { v.regions = (await srv.api.fetchRegions(srv.token)).map((o) => String(o.name || '')).filter(Boolean); } catch (e) { v.regions = []; } }
    try { v.clubs = (await srv.api.fetchClubs(srv.token, null)).map((o) => [String(o.region || ''), String(o.name || '')]).filter((x) => x[1]); } catch (e) { /* 소속 목록 없음 */ }
  } catch (e) { v.error = e.isApi && e.code === 404 ? '서버에 순위 기능이 아직 적용되지 않았습니다' : '순위를 불러오지 못했습니다'; v.rows = v.rows || []; }
  finally { v.loading = false; app.render(); }
}

export function render(app) {
  const v = st(app); load(app);
  const p = app.data.profile(); const myId = app.cloud.uid;
  const regions = [RANK_ALL].concat(orderRegions(v.regions && v.regions.length ? v.regions : KNOWN_REGIONS));
  const clubEnabled = v.region !== RANK_ALL;
  const clubLabels = (() => {
    const all = v.clubs.concat(p.region && p.club && v.region === p.region ? [[p.region, p.club]] : []).filter((x) => x[1] && x[0] === v.region).map((x) => x[1]);
    const pinned = v.region === '서울' ? ['황학정'] : [];
    return Array.from(new Set([CLUB_ALL, ...pinned, ...Array.from(new Set(all)).filter((x) => !pinned.includes(x)).sort(koCompare)]));
  })();
  // 앱 RankScreen 순서: 지역·소속 상자 → (안내) → 기간 Seg → 지표 Seg → (주 안내) → 표 카드
  const filters = [
    h('div.row.gap.rank-picks',
      pickBox(app, v.region === RANK_ALL ? REGION_ALL : v.region, regions.map((r) => (r === RANK_ALL ? REGION_ALL : r)), (t) => { v.region = t === REGION_ALL ? RANK_ALL : t; v.club = RANK_ALL; app.render(); }, { compact: true, title: '지역', cols: 4 }),
      pickBox(app, !clubEnabled ? CLUB_NEED : v.club === RANK_ALL ? CLUB_ALL : v.club, clubLabels, (t) => { v.club = t === CLUB_ALL ? RANK_ALL : t; app.render(); }, { compact: true, disabled: !clubEnabled, title: '소속정', cols: 3 })),
    !clubEnabled ? sub('소속은 지역을 선택해야 고를 수 있습니다(지역 "전체"에서는 소속 선택이 비활성).', 'rank-note') : null,
    seg(PERIODS.map((m) => m[1]), PERIODS.findIndex((m) => m[0] === v.period), (i) => { v.period = PERIODS[i][0]; app.render(); }),
    seg(METRICS.map((m) => m[1]), METRICS.findIndex((m) => m[0] === v.metric), (i) => { v.metric = METRICS[i][0]; app.render(); }),
    v.period === 'WEEK' ? sub('주: 오늘이 속한 주(월요일~일요일)', 'rank-note') : null];
  // 서버 행 + 내 기기 기록(최신). 0.518: 지난 날의 지역·소속정은 서버 행 값(그날 소속정 고정, 변경은 오늘 순위에만 반영)
  const past = new Map((v.rows || []).filter((r) => r.userId === myId && r.date < app.todayKey).map((r) => [r.date, r]));
  const mine = figuresByDay(app.data.repo.list(), app.data.repo.allMeta()).map((f) => { const row = dayStatRow(f, myId || 'me', p.name || '나', p.region, p.club); const sv = past.get(f.date); return sv ? { ...row, region: sv.region, club: sv.club } : row; });
  const rows = (v.rows || []).filter((r) => r.userId !== myId).concat(mine);
  const r = v.region === RANK_ALL ? null : v.region, c = v.club === RANK_ALL ? null : v.club;
  let list, headers;
  if (v.metric === 'SHOTS') { headers = ['', '이름', '소속', '일자', '순', '관중', '몰기']; list = RankCalc.shots(rows, v.period, app.todayKey, r, c).map((x) => ({ rank: x.rank, me: x.userId === (myId || 'me'), cols: [medal(x.rank), x.name, clubOf(x), TodayFormat.mmdd(x.date), `${x.rounds}순`, `${x.hits}중`, x.mongi > 0 ? `${x.mongi}회` : '-'] })); }
  else if (v.metric === 'FIRST') { headers = ['', '이름', '소속', v.period === 'DAY' ? '시각' : '일자·시각']; list = RankCalc.firstMongi(rows, v.period, app.todayKey, r, c).map((x) => ({ rank: x.rank, me: x.userId === (myId || 'me'), cols: [medal(x.rank), x.name, clubOf(x), v.period === 'DAY' ? (x.firstAt == null ? '시각 미상' : tm(x.firstAt)) : x.firstAt == null ? TodayFormat.mmdd(x.date) + ' 시각 미상' : dt(x.firstAt)] })); }
  else { headers = ['', '이름', '소속', '횟수', v.period === 'DAY' ? '시각' : '달성 일시']; list = RankCalc.mostMongi(rows, v.period, app.todayKey, r, c).map((x) => ({ rank: x.rank, me: x.userId === (myId || 'me'), cols: [medal(x.rank), x.name, clubOf(x), `${x.count}회`, x.achievedAt == null ? '시각 미상' : v.period === 'DAY' ? tm(x.achievedAt) : dt(x.achievedAt)] })); }
  const meIdx = list.findIndex((x) => x.me); let shown = list.slice(0, 100);
  if (meIdx >= 100) shown = shown.concat([{ ...list[meIdx], cols: [`${list[meIdx].rank}위`, ...list[meIdx].cols.slice(1)] }]);
  const W = { SHOTS: '11fr 14fr 24fr 14fr 11fr 13fr 13fr', FIRST: '11fr 14fr 28fr 47fr', MONGI: '11fr 14fr 28fr 14fr 33fr' }[v.metric];
  const row = (cls, cells) => h('div', { class: cls, style: { gridTemplateColumns: W } }, cells);
  const table = shown.length ? h('div.rank-list', row('rk-head', headers.map((t) => h('span', { text: t }))),
    shown.map((x) => row('rk-row' + (x.me ? ' me' : ''), x.cols.map((t, i) => h('span', { class: i === 0 ? 'c0' : i === 1 ? 'nm' : '', text: t }))))) : null;
  const tcard = card(null, null, [v.loading ? sub('불러오는 중…') : null, table || (v.loading ? null : sub('조건에 맞는 기록이 없습니다.')),
    !list.some((x) => x.me) ? sub('내 기록은 이 조건에서 순위에 없습니다(기록 없음 또는 조회 조건 밖).', 'rk-p') : null,
    v.error ? sub(v.error, 'rk-p warn-t') : null,
    !p.rankOptIn ? sub('순위 공개에 동의하지 않아 내 기록은 다른 회원에게 보이지 않습니다(회원정보에서 켤 수 있음).', 'rk-p') : null,
    sub(EXPLAIN[v.metric], 'rk-p')]);
  const body = h('div.stack.rank-page', filters, tcard, copyright());
  return [pageHeader(app, '순위 비교', 'rank', { back: true }), pullable(app, body, () => { app.pullRefresh(); load(app, true); })];
}
