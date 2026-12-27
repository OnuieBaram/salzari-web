// 습사일지: 월별 달력·년별 12칸·그래프. 날짜를 누르면 그날 습사기록, 오늘을 길게 누르면 당일 초기화.
import { h, s, tapOrLong } from '../dom.js';
import { btn, sub, pageHeader, seg, card, titleBox, copyright, modalFrame } from './parts.js';
import { fmtAvg, keyOf, daysIn } from '../util.js';
import { periodFigures, dayTone, Grade, HOLIDAYS } from '../domain.js';
import { askResetToday } from './today.js';
import { pullable } from './home.js';

const METRICS = [['AVG', '평균'], ['MONGI', '몰기'], ['SUM', '합계'], ['DAN', '단급수'], ['ROUNDS', '습사량']];
const DESC = { SUM: '그날의 관중 합계(중)', AVG: '그날의 평균(중 ÷ 시 × 5)', DAN: '그날의 평균으로 본 급수(기준표 확정 전 임시식)', ROUNDS: '습사량(순): 그날 습사한 순 수(1시 이상 쏜 중단 순 포함)', MONGI: '몰기: 그날 한 순에 5중 한 횟수' };
function metricText(m, f) { if (!f || !f.shots) return null; return m === 'SUM' ? String(f.hits) : m === 'AVG' ? fmtAvg(f.average) : m === 'DAN' ? Grade.label(f.average) : m === 'ROUNDS' ? String(f.rounds) : String(f.mongiCount); }
function periodText(m, p) { if (!p.shots) return null; return m === 'SUM' ? String(p.hits) : m === 'AVG' ? fmtAvg(p.average) : m === 'DAN' ? Grade.label(p.average) : m === 'ROUNDS' ? String(p.rounds) : String(p.mongi); }

function st(app) {
  const t = app.todayKey;
  app.view.diary ||= {};
  const d = app.view.diary;
  d.year ??= Number(t.substring(0, 4)); d.month ??= Number(t.substring(5, 7)); d.yearMode ??= false; d.metric ??= app.data.ui('diaryMetric', 'AVG'); d.picker ??= null;
  return d;
}

export function render(app) {
  const d = st(app); const days = app.days(); const by = new Map(days.map((f) => [f.date, f]));
  const move = (delta) => { if (d.yearMode) d.year += delta; else { const x = new Date(d.year, d.month - 1 + delta, 1); d.year = x.getFullYear(); d.month = x.getMonth() + 1; } d.picker = null; app.render(); };
  const openYear = () => { d.picker = d.picker === 'year' ? null : 'year'; d.yearBase = Math.max(d.year, Number(app.todayKey.substring(0, 4))); app.render(); };
  const openMonth = () => { d.picker = d.picker === 'month' ? null : 'month'; app.render(); };
  const ymLabel = (text, open) => { const el = h('button', { type: 'button', class: 'ym', text }); tapOrLong(el, open, open); return el; };
  // 앱과 같은 년·월 이동 막대(높이 36, 둥근 22, 연녹 테두리). 년·월을 누르거나 길게 누르면 바로 고르기.
  const nav = h('div.cal-nav',
    h('button', { type: 'button', class: 'nav-btn', 'aria-label': '이전', onclick: () => move(-1), text: '‹' }),
    h('div.ym-wrap', ymLabel(`${d.year}년`, openYear), d.yearMode ? null : ymLabel(`${d.month}월`, openMonth)),
    h('button', { type: 'button', class: 'nav-btn', 'aria-label': '다음', onclick: () => move(1), text: '›' }));
  const mode = seg(['월별', '년별'], d.yearMode ? 1 : 0, (i) => { d.yearMode = i === 1; d.picker = null; app.render(); });
  const metrics = h('div.metric-row', METRICS.map(([k, l]) => btn(l, () => { d.metric = k; app.data.setUi('diaryMetric', k); app.render(); }, { small: true, outlined: d.metric !== k })));
  let main;
  if (d.picker === 'month') main = card('월 선택', 'diary', pickGrid(Array.from({ length: 12 }, (_, i) => [i + 1, `${i + 1}월`]), d.month, (m) => { d.month = m; d.picker = null; app.render(); }));
  else if (d.picker === 'year') {
    const ys = Array.from({ length: 12 }, (_, i) => d.yearBase - i);
    main = h('section.card', h('div.yp-head',
      h('button', { type: 'button', class: 'yp-btn', 'aria-label': '이전 12년', onclick: () => { d.yearBase -= 12; app.render(); }, text: '‹' }),
      h('b.yp-range', { text: `${ys[ys.length - 1]} ~ ${ys[0]}` }),
      h('button', { type: 'button', class: 'yp-btn', 'aria-label': '다음 12년', onclick: () => { d.yearBase += 12; app.render(); }, text: '›' })),
    pickGrid(ys.map((y) => [y, String(y)]), d.year, (y) => { d.year = y; d.picker = null; app.render(); }));
  } else main = d.yearMode ? yearGrid(app, d, days) : calendar(app, d, by);
  const body = h('div.stack.diary-page', nav, mode, metrics, main, d.picker ? null : periodLine(d, days), d.picker ? null : chart(app, d, days), copyright());
  return [pageHeader(app, '습사일지', 'diary', { back: true, help: () => help(app) }), pullable(app, body)];
}
function pickGrid(items, selected, onPick) {
  return h('div.pgrid', items.map(([v, l]) => h('button', { type: 'button', class: 'pg' + (v === selected ? ' on' : ''), onclick: () => onPick(v), text: l })));
}
/** 앱 CalendarFit.scoreSp: 칸 폭에 맞춰 점수 글자를 줄인다(숫자 0.6em, 한글 1em). */
function fitSize(text, maxPx) { const em = [...text].reduce((a, c) => a + (c.charCodeAt(0) < 0x80 ? 0.6 : 1), 0); return em ? `min(calc(${maxPx} * var(--u)), calc((100vw - 92px) / 7 / ${em.toFixed(2)}))` : null; }

function calendar(app, d, by) {
  const first = new Date(d.year, d.month - 1, 1).getDay(); const n = daysIn(d.year, d.month); const today = app.todayKey;
  const cells = [];
  for (let i = 0; i < first; i++) cells.push(h('div.cal-cell.blank'));
  for (let day = 1; day <= n; day++) {
    const k = keyOf(d.year, d.month, day); const f = by.get(k); const t = metricText(d.metric, f); const tone = dayTone(k);
    const el = h('button', { type: 'button', class: `cal-cell ${tone}` + (k === today ? ' today' : '') + (t ? ' has' : ''), title: HOLIDAYS[k] || null, 'aria-label': `${d.month}월 ${day}일` + (t ? ` ${t}` : '') },
      h('span.cd', { text: String(day) }), h('span.cs', { text: t || ' ', style: t ? { fontSize: fitSize(t, 14) } : null }));
    tapOrLong(el, () => { if (k === today) app.goTab('today'); else if (f) app.go({ t: 'record', date: k }); else if (k < today) app.toast('기록이 없는 날입니다'); },
      k === today ? () => askResetToday(app) : null);
    cells.push(el);
  }
  return h('section.card.cal', h('div.cal-head', ['일', '월', '화', '수', '목', '금', '토'].map((w, i) => h('div', { class: i === 0 ? 'red' : i === 6 ? 'sat' : '', text: w }))), h('div.cal-grid', cells),
    sub(`달력 숫자: ${DESC[d.metric]}`, 'cal-desc'));
}
function yearGrid(app, d, days) {
  const t = app.todayKey; const ty = Number(t.substring(0, 4)); const tm = Number(t.substring(5, 7));
  return h('section.card', h('div.year-grid', Array.from({ length: 12 }, (_, i) => {
    const mo = i + 1; const p = periodFigures(days, `${d.year}-${String(mo).padStart(2, '0')}`); const v = periodText(d.metric, p);
    return h('button', { type: 'button', class: 'ycal' + (v ? ' has' : '') + (d.year === ty && mo === tm ? ' cur' : ''), onclick: () => { d.month = mo; d.yearMode = false; app.render(); } },
      h('span.ym-l', { text: `${mo}월` }), h('b', { text: v || ' ', style: v ? { fontSize: `min(calc(16 * var(--u)), calc((100vw - 78px) / 4 / ${Math.max(1, [...v].reduce((a, c) => a + (c.charCodeAt(0) < 0x80 ? 0.6 : 1), 0)).toFixed(2)}))` } : null }));
  })), sub(`월별 통계(${DESC[d.metric]}) · 달을 누르면 월별 달력`, 'cal-desc'));
}
function periodLine(d, days) {
  const prefix = d.yearMode ? String(d.year) : `${d.year}-${String(d.month).padStart(2, '0')}`; const p = periodFigures(days, prefix);
  const label = d.yearMode ? `${d.year}년` : `${d.month}월`;
  return h('div.period', { text: `${label} 합계 ${p.hits}중 · 평균 ${fmtAvg(p.average)} · ${p.rounds}순 · 몰기 ${p.mongi}회 · ${p.days}일` + (p.stoppedRounds ? ` · 중단 ${p.stoppedRounds}순` : '') });
}

// ---------------- 그래프(앱 0.510 ChartCard와 같음) ----------------
// 날짜마다 막대 3개 겹침(뒤→앞: 습사량(시) 녹색 · 습사량(순) 주황 · 몰기 빨강) + 선 2개(평균 보라 · 합계 파랑), 모두 같은 세로 눈금(왼쪽 고정).
// 0은 숫자를 표시하지 않는다. 한 화면 8칸(넓으면 칸 폭 52 이하로 더 많이), 나머지는 옆으로 밀어 본다.
const COL = { SHOTS: '#34A853', ROUNDS: '#F29900', MONGI: '#D93025', AVG: '#7B3FC4', SUM: '#1E63D6' };
const SERIES = [['AVG', '평균'], ['MONGI', '몰기'], ['SUM', '합계']];
const boldOf = (m) => (m === 'DAN' ? 'AVG' : m);
const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
export const ChartMath = {
  ticks(pts) {
    const raw = Math.max(5, ...pts.map((p) => Math.max(p.shots, p.hits, p.rounds, p.mongi, Math.ceil(p.avg))));
    const step = STEPS.find((st) => Math.ceil(raw / st) <= 4) || STEPS[STEPS.length - 1];
    return Array.from({ length: Math.ceil(raw / step) + 1 }, (_, i) => i * step);
  },
  slot(viewport) { if (viewport <= 0) return 52; const n = Math.max(8, Math.ceil(viewport / 52 - 0.001)); return viewport / n; },
  val: (v) => (v ? String(v) : null),
};
function chart(app, d, days) {
  const keys = []; (d.yearMode ? Array.from({ length: 12 }, (_, i) => i + 1) : [d.month]).forEach((m) => { for (let x = 1; x <= daysIn(d.year, m); x++) keys.push(keyOf(d.year, m, x)); });
  const by = new Map(days.filter((f) => f.shots > 0).map((f) => [f.date, f]));
  const pkey = d.yearMode ? `y${d.year}` : `m${d.year}-${d.month}`;
  d.played ||= {};
  const played = d.played[pkey] ?? keys.some((k) => by.has(k));
  const pts = keys.map((k) => { const f = by.get(k); return f ? { date: k, played: true, hits: f.hits, avg: f.average, rounds: f.rounds, mongi: f.mongiCount, shots: f.shots } : played ? null : { date: k, played: false, hits: 0, avg: 0, rounds: 0, mongi: 0, shots: 0 }; }).filter(Boolean);
  const on = d.series2 || (d.series2 = { AVG: true, MONGI: true, SUM: true });
  const label = d.yearMode ? `${d.year}년` : `${d.month}월`;
  const sel = boldOf(d.metric);
  const head = h('div.card-title', titleBox('그래프', 'month'), h('span.trail', { text: `${label} · ${played ? '습사일만' : '전체 날짜'}` }));
  const chips = h('div.chart-chips',
    h('div.cc-left', SERIES.map(([k, l]) => h('button', { type: 'button', class: 'cc' + (on[k] ? ' on' : ''), style: on[k] ? { background: COL[k] } : null, onclick: () => { on[k] = !on[k]; app.render(); }, text: l }))),
    h('div.cc-right', h('button', { type: 'button', class: 'cc played' + (played ? ' on' : ''), onclick: () => { d.played[pkey] = !played; app.render(); }, text: '습사일' })));
  if (!pts.length) return card(null, null, [head, chips, sub('표시할 습사 기록이 없습니다.', 'chart-empty')]);
  const SLOT = d.slotW || 40, H = 230, top = 18, bot = 20, ph = H - top - bot, AX = 22; const W = pts.length * SLOT;
  const ticks = ChartMath.ticks(pts); const axisMax = ticks[ticks.length - 1];
  const x = (i) => i * SLOT + SLOT / 2; const y = (v) => top + ph - (v / axisMax) * ph;
  const lbl = (t, cx, by_, col, size, bold) => s('text', { x: cx, y: by_, 'text-anchor': 'middle', 'font-size': size, 'font-weight': bold ? 800 : 600, fill: col }, t);
  const axis = s('svg', { width: AX, height: H, class: 'chart-axis' }, ticks.map((t) => s('text', { x: AX - 3, y: y(t) + 3, 'text-anchor': 'end', 'font-size': 9, fill: '#555555' }, String(t))));
  const g = [];
  ticks.slice(1).forEach((t) => g.push(s('line', { x1: 0, x2: W, y1: y(t), y2: y(t), stroke: '#DCE3E6', 'stroke-dasharray': '4 4', 'stroke-width': 1 })));
  g.push(s('line', { x1: 0, x2: W, y1: y(0), y2: y(0), stroke: '#B0BEC5', 'stroke-width': 1.2 }));
  const volBold = sel === 'ROUNDS'; const bw = Math.min(SLOT * 0.62, 28);
  const inBar = (v, cx, col, bold) => { const t = ChartMath.val(v); if (!t) return; const bh = (v / axisMax) * ph; const inside = bh >= 13; g.push(lbl(t, cx, inside ? y(v) + 10 : y(v) - 1, inside ? '#fff' : col, 8.5, bold)); };
  pts.forEach((p, i) => {
    if (!p.played) return; const cx = x(i); const l = cx - bw / 2;
    const bar = (v, col, op) => { if (v > 0) g.push(s('rect', { x: l, y: y(v), width: bw, height: (v / axisMax) * ph, rx: 2, fill: col, 'fill-opacity': op })); };
    bar(p.shots, COL.SHOTS, volBold ? 1 : 0.9); bar(p.rounds, COL.ROUNDS, volBold ? 1 : 0.95); if (on.MONGI) bar(p.mongi, COL.MONGI, 1);
    const st = ChartMath.val(p.shots); if (st) g.push(lbl(st, cx, y(p.shots) - 1, '#1E7B3A', 9, volBold));
    inBar(p.rounds, cx, '#B36B00', volBold); if (on.MONGI) inBar(p.mongi, cx, COL.MONGI, sel === 'MONGI');
  });
  const line = (k, val, lab) => {
    if (!on[k]) return; const thick = sel === k; const col = COL[k]; const ys = pts.map((p) => y(val(p)));
    let dpath = `M${x(0)},${ys[0]}`;
    for (let i = 1; i < ys.length; i++) { const m = (x(i - 1) + x(i)) / 2; dpath += ` C${m},${ys[i - 1]} ${m},${ys[i]} ${x(i)},${ys[i]}`; }
    g.push(s('path', { d: dpath, fill: 'none', stroke: col, 'stroke-width': thick ? 3 : 1.8, 'stroke-linejoin': 'round' }));
    ys.forEach((yy, i) => { g.push(s('circle', { cx: x(i), cy: yy, r: thick ? 4.5 : 3.5, fill: '#fff' }), s('circle', { cx: x(i), cy: yy, r: thick ? 3.5 : 2.5, fill: col }));
      const t = pts[i].played ? lab(pts[i]) : null; if (t) g.push(lbl(t, x(i), yy - 5, col, thick ? 10 : 8.5, thick)); });
  };
  line('AVG', (p) => p.avg, (p) => (p.avg > 0 ? fmtAvg(p.avg) : null)); line('SUM', (p) => p.hits, (p) => ChartMath.val(p.hits));
  pts.forEach((p, i) => g.push(lbl(p.date.substring(5).replace('-', '/'), x(i), H - 2, '#555555', 9, false)));
  const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': '습사 그래프' }, g);
  const range = h('div.chart-range', { text: ' ' });
  const scroller = h('div.chart-scroll', svg);
  const upd = () => { // 앱 ChartLogic.rangeText: "2026.11.08 ~ 11.29 · 7개 (3~9/9)"
    const n = pts.length; const first = Math.min(n - 1, Math.max(0, Math.round(scroller.scrollLeft / SLOT))); const vis = Math.max(1, Math.floor(scroller.clientWidth / SLOT + 0.01)); const last = Math.min(n - 1, first + vis - 1);
    range.textContent = `${pts[first].date.replace(/-/g, '.')} ~ ${pts[last].date.substring(5).replace('-', '.')} · ${last - first + 1}개 (${first + 1}~${last + 1}/${n})`;
  };
  scroller.addEventListener('scroll', upd, { passive: true });
  requestAnimationFrame(() => {
    const want = ChartMath.slot(scroller.clientWidth); if (Math.abs(want - SLOT) > 0.5) { d.slotW = want; app.render(); return; }   // 화면 폭에 맞춘 칸 폭으로 다시 그림
    const i = pts.findIndex((p) => p.date === app.todayKey); const maxS = scroller.scrollWidth - scroller.clientWidth;
    const pos = d.chartPos?.k === pkey + played ? d.chartPos.x : (i >= 0 ? Math.min(maxS, Math.max(0, i * SLOT + SLOT / 2 - scroller.clientWidth / 2)) : maxS);
    scroller.scrollLeft = pos; d.chartPos = { k: pkey + played, x: pos }; upd();
  });
  scroller.addEventListener('scroll', () => { d.chartPos = { k: pkey + played, x: scroller.scrollLeft }; }, { passive: true });
  const legend = h('div.chart-legend', [['SHOTS', '습사량(시)', 1], ['ROUNDS', '습사량(순)', 1], ['MONGI', '몰기', 1], ['AVG', '평균', 0], ['SUM', '합계', 0]].map(([k, t, box]) =>
    h('span.lg', h('i', { class: box ? 'lg-box' : 'lg-line', style: { background: COL[k] } }), t)));
  return card(null, null, [head, chips, range, h('div.chart-row', axis, scroller), legend]);
}
function help(app) {
  app.openModal({ kind: 'help', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '습사일지 도움말' }),
    h('ul.help', ['날짜를 누르면 그날의 습사기록을 봅니다(오늘은 당일습사로 이동).', '오늘 날짜를 길게 누르면 오늘 습사를 초기화할 수 있습니다.', '년·월을 누르거나 길게 누르면 바로 고를 수 있습니다. [년별]은 12달 통계를 보여 줍니다.',
      '위의 평균·몰기·합계·단급수·습사량 중 고른 값이 달력 숫자로 보이고 그래프에서 굵게 표시됩니다.'].map((t) => h('li', { text: t }))), h('div.m-actions', btn('닫기', () => app.closeModal()))) });
}
