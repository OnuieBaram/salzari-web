// 홈 공지 카드의 월별·명절 장식과 한자성어 카드 장면(앱 NoticeDecor.kt·NoticeCard.kt drawScene을 SVG로 옮김).
import { s } from '../dom.js';

const WHITE = '#FFFFFF';
const LEAF = 'M0 -14 L4 -6 L12 -8 L8 0 L14 4 L5 5 L5 14 L0 9 L-5 14 L-5 5 L-14 4 L-8 0 L-12 -8 L-4 -6 Z';

// ---- 장식 원소(300x130 좌표, 오른쪽 아래 기준으로 채움) ----
const P = (d, o = {}) => ({ t: 'p', d, ...o });
const Ci = (x, y, r, c, a = 1) => ({ t: 'c', x, y, r, c, a });
const El = (x, y, rx, ry, c, a = 1, rot = 0, rotX = x, rotY = y) => ({ t: 'e', x, y, rx, ry, c, a, rot, rotX, rotY });
const Rc = (x, y, w, h, c, a = 1) => ({ t: 'r', x, y, w, h, c, a });

function flower(x, y, r, col, o = 0.85) {
  const l = [0, 72, 144, 216, 288].map((a) => { const rad = (a * Math.PI) / 180; return Ci(x + Math.cos(rad) * r * 1.1, y + Math.sin(rad) * r * 1.1, r, col, o); });
  l.push(Ci(x, y, r * 0.45, '#FFD54F', o)); return l;
}
function cluster(cx, cy, n, rad, cols, r, o = 0.8) {
  return Array.from({ length: n }, (_, i) => { const a = i * 2.4; const d = rad * Math.sqrt((i + 0.5) / n); return Ci(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r, cols[i % cols.length], o); });
}
const leaf = (x, y, sc, rot, col, o = 0.85) => P(LEAF, { fill: col, a: o, tx: x, ty: y, rot, sc });
const gink = (x, y, sc, rot, col) => P('M0 14 L-13 -6 A15 15 0 0 1 13 -6 Z', { fill: col, a: 0.85, tx: x, ty: y, rot, sc });
const snow = () => [[190, 18], [232, 40], [270, 16], [160, 54], [288, 52]].map(([x, y], i) => Ci(x, y, i % 2 === 0 ? 3 : 2.5, WHITE, 0.95));
const pine = (x, y, sc) => [Rc(x - 3 * sc, y + 40 * sc, 6 * sc, 14 * sc, '#6D4C41', 0.8), P('M0 -6 L18 18 H-18 Z M0 8 L22 34 H-22 Z M0 22 L26 46 H-26 Z', { fill: '#2E7D32', a: 0.78, tx: x, ty: y, sc })];
const st = (d, a, c, w) => P(d, { a, stroke: c, sw: w });

function ops(key) {
  switch (key) {
    case 'm1': return [Ci(238, 94, 28, '#FFB74D', 0.6), P('M0 110Q80 94 160 108T300 100V130H0Z', { fill: WHITE, a: 0.8 }), ...snow()];
    case 'm2': return [st('M300 14Q250 34 214 66T148 122', 0.6, '#8D6E63', 3), ...flower(252, 34, 8, '#F8BBD0'), ...flower(216, 64, 7, '#F48FB1'), ...flower(282, 68, 6, '#F8BBD0'), ...flower(176, 100, 6, '#F48FB1')];
    case 'm3': return [P('M0 118Q100 104 200 116T300 108V130H0Z', { fill: '#A5D6A7', a: 0.75 }), st('M252 114V84M212 116V98', 0.85, '#43A047', 3),
      P('M252 90Q234 76 224 86Q234 98 252 90ZM252 84Q270 66 282 76Q270 90 252 84ZM212 104Q198 94 190 102Q198 112 212 104Z', { fill: '#66BB6A', a: 0.9 })];
    case 'm4': return [...flower(256, 34, 9, '#F8BBD0', 0.95), ...flower(220, 62, 7, '#F48FB1', 0.9), ...flower(282, 72, 7, '#F8BBD0', 0.9), ...flower(188, 28, 5, '#F8BBD0', 0.8),
      El(236, 100, 4, 2.5, '#F8BBD0', 0.8, 30), El(262, 112, 4, 2.5, '#F8BBD0', 0.8, -20), El(200, 108, 4, 2.5, '#F8BBD0', 0.8)];
    case 'm5': return [st('M250 124V74', 0.8, '#43A047', 3), P('M250 106Q232 98 226 110Q238 118 250 106ZM250 96Q268 88 276 100Q262 108 250 96Z', { fill: '#66BB6A', a: 0.85 }),
      ...flower(250, 62, 11, '#EF5350', 0.85), P('M0 120Q90 108 170 118T300 112V130H0Z', { fill: '#C5E1A5', a: 0.7 })];
    case 'm6': return [...cluster(246, 52, 34, 30, ['#7986CB', '#9FA8DA', '#B39DDB', '#90CAF9'], 7.5), ...cluster(204, 86, 18, 18, ['#9FA8DA', '#B39DDB'], 6, 0.75), st('M232 80Q220 100 190 118', 0.7, '#66BB6A', 3)];
    case 'm7': return [P('M0 98Q25 86 50 98T100 98T150 98T200 98T250 98T300 98V130H0Z', { fill: '#4FC3F7', a: 0.6 }), P('M0 114Q25 104 50 114T100 114T150 114T200 114T250 114T300 114V130H0Z', { fill: '#0288D1', a: 0.4 }),
      P('M246 34V84L274 84Z', { fill: WHITE, a: 0.95 }), P('M240 88H282L274 98H250Z', { fill: '#8D6E63', a: 0.75 })];
    case 'm8': return [...Array.from({ length: 14 }, (_, i) => El(248, 38, 6, 15, '#FFD54F', 0.9, (i * 360) / 14, 248, 54)), Ci(248, 54, 12, '#795548', 0.85), st('M248 66V124', 0.7, '#558B2F', 4)];
    case 'm9': return [...flower(250, 40, 9, '#F48FB1', 0.9), ...flower(212, 62, 8, WHITE, 0.95), ...flower(282, 64, 7, '#CE93D8', 0.9), st('M250 50V124M212 70V124M282 72V124', 0.7, '#7CB342', 2)];
    case 'm10': return [leaf(250, 40, 1.5, 15, '#EF6C00'), leaf(214, 70, 1.2, -25, '#D84315'), leaf(278, 82, 1, 40, '#F9A825'), leaf(180, 36, 0.9, 10, '#FF8A65'), leaf(236, 106, 0.8, -10, '#E65100', 0.7)];
    case 'm11': return [gink(250, 42, 1.4, 10, '#FDD835'), gink(214, 74, 1.1, -20, '#F9A825'), gink(280, 86, 1, 25, '#FBC02D'), Ci(186, 92, 10, '#FF9800', 0.85), st('M180 84Q186 80 192 84', 1, '#558B2F', 3)];
    case 'm12': return [...pine(250, 40, 1.1), ...pine(206, 60, 0.7), ...snow(), P('M0 116Q100 102 200 114T300 108V130H0Z', { fill: WHITE, a: 0.85 })];
    case 'seol': return [P('M252 14 L280 48 L252 82 L224 48 Z', { fill: '#EF5350', a: 0.75 }), st('M252 14V82M224 48H280', 0.85, WHITE, 2), Ci(252, 48, 8, WHITE, 0.9), st('M252 82Q240 102 256 122', 0.6, '#6D4C41', 2),
      ...flower(196, 40, 7, '#F8BBD0'), ...flower(172, 76, 5, '#F48FB1')];
    case 'chu': return [Ci(246, 50, 32, '#FFF59D', 0.9), Ci(236, 42, 6, '#FFE082', 0.8), Ci(256, 62, 8, '#FFE082', 0.7),
      st('M200 126C204 100 198 84 190 74M214 126C216 106 214 92 224 80M180 126C184 108 176 96 168 90', 0.8, '#BCAA72', 2),
      P('M262 120a16 11 0 0 1 32 0z', { fill: '#F5E6C8', a: 0.95 }), P('M230 120a14 10 0 0 1 28 0z', { fill: '#F5E6C8', a: 0.95 })];
    case 'xmas': return [...pine(250, 34, 1.3), P('M250 20 L253 28 H262 L255 33 L258 41 L250 36 L242 41 L245 33 L238 28 H247 Z', { fill: '#FFD54F' }),
      Ci(238, 74, 4, '#EF5350'), Ci(262, 86, 4, '#42A5F5'), Ci(246, 96, 3.5, '#FFD54F'), ...snow()];
    case 'buddha': return [...[-60, -30, 0, 30, 60].map((a) => El(250, 96, 9, 22, '#F8BBD0', 0.9, a, 250, 118)), st('M228 120H272', 0.7, '#66BB6A', 4), st('M196 8V30', 1, '#8D6E63', 2),
      El(196, 44, 13, 16, '#EF5350', 0.85), st('M190 60l-2 9M196 60v10M202 60l2 9', 1, '#FFD54F', 2)];
    case 'kids': return [st('M214 56Q210 100 222 124M250 44Q252 90 250 124M284 60Q290 100 274 124', 0.7, '#9E9E9E', 1.5),
      El(214, 42, 15, 18, '#EF5350', 0.85), El(250, 30, 16, 19, '#42A5F5', 0.85), El(284, 46, 15, 18, '#FFD54F', 0.9)];
    case 'liber': return [...flower(250, 52, 15, '#F06292', 0.9), Ci(250, 52, 5, '#C2185B'), st('M250 80V126', 0.7, '#558B2F', 3),
      P('M250 104Q230 96 224 108Q236 118 250 104ZM250 98Q270 90 278 102Q264 112 250 98Z', { fill: '#7CB342', a: 0.85 }), ...flower(200, 86, 8, '#F48FB1', 0.85)];
    case 'found': return [Ci(240, 34, 20, '#FFF59D', 0.9), P('M130 124 L200 56 L232 88 L262 52 L312 124 Z', { fill: '#90A4AE', a: 0.7 }),
      P('M246 66 L262 52 L278 70 L262 66 Z', { fill: WHITE, a: 0.9 }), P('M100 124 L160 76 L210 124 Z', { fill: '#78909C', a: 0.55 })];
    case 'hangul': return [Rc(170, 40, 44, 56, '#5C6BC0', 0.18), Rc(224, 66, 44, 56, '#5C6BC0', 0.18), st('M178 52H206V84', 0.45, '#5C6BC0', 6), st('M244 76V112M244 94H262', 0.45, '#5C6BC0', 6),
      st('M268 20H290V44', 0.5, '#7986CB', 5), st('M246 18V42H270', 0.5, '#7986CB', 5)];
    default: return [];
  }
}

function el(o) {
  switch (o.t) {
    case 'p': return s('path', { d: o.d, fill: o.fill || 'none', 'fill-opacity': o.fill ? o.a ?? 1 : null, stroke: o.stroke || null, 'stroke-opacity': o.stroke ? o.a ?? 1 : null,
      'stroke-width': o.stroke ? o.sw : null, 'stroke-linecap': o.stroke ? 'round' : null, transform: `translate(${o.tx || 0} ${o.ty || 0}) rotate(${o.rot || 0}) scale(${o.sc || 1})` });
    case 'c': return s('circle', { cx: o.x, cy: o.y, r: o.r, fill: o.c, 'fill-opacity': o.a });
    case 'e': return s('ellipse', { cx: o.x, cy: o.y, rx: o.rx, ry: o.ry, fill: o.c, 'fill-opacity': o.a, transform: `rotate(${o.rot} ${o.rotX} ${o.rotY})` });
    case 'r': return s('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: o.c, 'fill-opacity': o.a });
    default: return null;
  }
}

/** 공지 자동 배경 장식(카드 전체를 덮는 SVG, 300x130을 오른쪽 아래 기준으로 채움). */
export function noticeDecor(key) {
  return s('svg', { class: 'decor', viewBox: '0 0 300 130', preserveAspectRatio: 'xMaxYMax slice', 'aria-hidden': 'true' }, ops(key).map(el));
}

// ---- 한자성어 장면 ----
export const POEM_SKY = {
  SKY: ['#CFE6F5', '#F6EFD9'], CLOUD: ['#DDE6EC', '#F6EFD9'], RAIN: ['#C5D0DB', '#E6E9E4'], SNOW: ['#E4ECF3', '#F8FAFB'], BLOOM: ['#FBE3EA', '#F6EFD9'],
  WATER: ['#D5EEEA', '#EFF6E8'], PINE: ['#DCE8D6', '#F6EFD9'], TARGET: ['#F6EFD9', '#EADCB4'], MOON: ['#1D2B45', '#3B4C6B'], SUN: ['#FBE6C2', '#F6EFD9'],
};
const SCENE = { '天高馬肥': 'SKY', '雲開見日': 'CLOUD', '雨後地固': 'RAIN', '雪中松柏': 'SNOW', '萬紫千紅': 'BLOOM', '心靜自然涼': 'WATER', '歲寒松柏': 'PINE', '月白風清': 'MOON', '日就月將': 'SUN' };
export const sceneOf = (p) => SCENE[p.hanja] || 'TARGET';

// 오른쪽(R)·아래(B) 기준 좌표는 안쪽 svg를 x=100%/y=100%에 두고 음수 좌표로 그린다.
const R = (...k) => s('svg', { x: '100%', y: 0, overflow: 'visible' }, k);
const B = (...k) => s('svg', { x: 0, y: '100%', overflow: 'visible' }, k);
const RB = (...k) => s('svg', { x: '100%', y: '100%', overflow: 'visible' }, k);
const RC = (...k) => s('svg', { x: '100%', y: '50%', overflow: 'visible' }, k);
const at = (fx, fy, ...k) => s('svg', { x: fx * 100 + '%', y: fy * 100 + '%', overflow: 'visible' }, k);
const circ = (cx, cy, r, fill, extra = {}) => s('circle', { cx, cy, r, fill, ...extra });

function sceneEls(sc) {
  switch (sc) {
    case 'SKY': return [R(circ(-40, 34, 26, 'rgba(255,255,255,.33)'), s('rect', { x: -150, y: 22, width: 70, height: 18, rx: 9, fill: 'rgba(255,255,255,.8)' })), B(s('rect', { x: 0, y: -18, width: '100%', height: 18, fill: 'rgba(201,162,75,.2)' }))];
    case 'CLOUD': return [R(circ(-46, 40, 30, 'rgba(255,213,74,.4)'), s('rect', { x: -130, y: 30, width: 90, height: 24, rx: 12, fill: 'rgba(255,255,255,.73)' }))];
    case 'RAIN': return Array.from({ length: 14 }, (_, i) => at((i + 0.5) / 14, ((i * 37) % 60) / 100, s('line', { x1: 0, y1: 0, x2: -4, y2: 14, stroke: 'rgba(141,163,184,.5)', 'stroke-width': 1.2 })));
    case 'SNOW': return Array.from({ length: 16 }, (_, i) => at(((i * 53) % 100) / 100, ((i * 29) % 100) / 100, circ(0, 0, 2.2, 'rgba(255,255,255,.9)')));
    case 'BLOOM': return [[0.62, 0.3], [0.78, 0.55], [0.9, 0.25], [0.7, 0.8], [0.95, 0.7]].map(([x, y]) => at(x, y, circ(0, 0, 7, 'rgba(242,141,166,.6)'), circ(0, 0, 2.5, 'rgba(255,224,138,.8)')));
    case 'WATER': return [RB(...[0, 1, 2].map((i) => circ(-60, -30, 14 + i * 12, 'none', { stroke: 'rgba(141,200,190,.33)', 'stroke-width': 1.5 })))];
    case 'PINE': return [RB(s('rect', { x: -53, y: -40, width: 6, height: 40, fill: '#6B4A2B' }),
      ...[[0, 52], [12, 40], [26, 28]].map(([dy, half]) => s('path', { d: `M-50 ${-(78 - dy)} L${-50 - half * 0.5} ${-(44 - dy * 0.3)} L${-50 + half * 0.5} ${-(44 - dy * 0.3)} Z`, fill: 'rgba(63,122,79,.8)' })))];
    case 'TARGET': return [RC(...[[40, 'rgba(255,255,255,.4)'], [30, 'rgba(192,57,43,.4)'], [20, 'rgba(255,255,255,.4)'], [10, 'rgba(192,57,43,.53)']].map(([r, c]) => circ(-52, 0, r, c)))];
    case 'MOON': return [R(circ(-50, 40, 22, '#F2EBD0'), circ(-42, 36, 19, '#2A3A57')), ...Array.from({ length: 7 }, (_, i) => at((((i * 41) % 90) + 5) / 100, (((i * 23) % 60) + 5) / 100, circ(0, 0, 1.2, 'rgba(255,255,255,.6)')))];
    case 'SUN': return [s('defs', s('radialGradient', { id: 'poem-sun' }, s('stop', { offset: '0', 'stop-color': '#FFE08A' }), s('stop', { offset: '1', 'stop-color': '#FFD54A', 'stop-opacity': 0 }))),
      RB(circ(-46, -10, 60, 'url(#poem-sun)')), B(s('rect', { x: 0, y: -12, width: '100%', height: 12, fill: 'rgba(201,162,75,.2)' }))];
    default: return [];
  }
}
/** 한자성어 카드 장면(카드 전체를 덮는 SVG). */
export function poemScene(sc) { return s('svg', { class: 'decor', width: '100%', height: '100%', 'aria-hidden': 'true' }, sceneEls(sc)); }
