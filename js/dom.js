// DOM 도우미. 사용자·서버 문자열은 모두 textContent로만 넣는다(innerHTML 사용 안 함 → 스크립트 삽입 차단).
const SVGNS = 'http://www.w3.org/2000/svg';

/** h('div.card.big', {onclick, ...}, child...) */
export function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  if (props) setProps(el, props);
  append(el, kids);
  return el;
}
function setProps(el, props) {
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style') Object.assign(el.style, v);           // CSSOM(인라인 style 속성 문자열은 쓰지 않음: CSP)
    else if (k.startsWith('on')) el.addEventListener(k.substring(2), v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false || k === true) continue;
    el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) { if (k.startsWith('on')) el.addEventListener(k.substring(2), v); else el.setAttribute(k, String(v)); }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}

// ---- 아이콘(선 아이콘, 24x24) ----
const IC = {
  // 앱(phone ui/Components.kt Ic)과 같은 경로. 앱에 없는 것(back·close·refresh·compass·share·feedback·gear)만 웹 고유.
  home: 'M 4 11.5 L 12 4 L 20 11.5 V 20 a 1 1 0 0 1 -1 1 h -4.5 v -6 h -5 v 6 H 5 a 1 1 0 0 1 -1 -1 z',
  today: 'M 3.5 12 a 8.5 8.5 0 1 0 17 0 a 8.5 8.5 0 1 0 -17 0 M 7.5 12 a 4.5 4.5 0 1 0 9 0 a 4.5 4.5 0 1 0 -9 0 M 11.3 12 a 0.7 0.7 0 1 0 1.4 0 a 0.7 0.7 0 1 0 -1.4 0',
  diary: 'M 7 5.5 h 10 a 3 3 0 0 1 3 3 v 9 a 3 3 0 0 1 -3 3 H 7 a 3 3 0 0 1 -3 -3 v -9 a 3 3 0 0 1 3 -3 z M 8 3.5 v 4 M 16 3.5 v 4 M 4 10.5 h 16',
  rank: 'M 5 20 V 12 h 4 v 8 M 10 20 V 5 h 4 v 15 M 15 20 v -6 h 4 v 6',
  me: 'M 8.2 8.5 a 3.8 3.8 0 1 0 7.6 0 a 3.8 3.8 0 1 0 -7.6 0 M 4.5 20.5 c 0.6 -4 3.6 -6 7.5 -6 s 6.9 2 7.5 6 z',
  plus: 'M 12 5 v 14 M 5 12 h 14',
  back: 'M15 5 L8 12 L15 19',
  help: 'M 3 12 a 9 9 0 1 0 18 0 a 9 9 0 1 0 -18 0 M 9.5 9.3 a 2.6 2.6 0 1 1 3.7 2.3 c -0.8 0.4 -1.2 0.9 -1.2 1.8 v 0.5 M 12 16.8 v 0.3',
  close: 'M6 6 L18 18 M18 6 L6 18',
  month: 'M 4 19 V 5 M 4 19 h 16 M 8 15 l 3 -4 l 3 2 l 4 -6',
  recent: 'M 3.5 12 a 8.5 8.5 0 1 0 17 0 a 8.5 8.5 0 1 0 -17 0 M 12 7 v 5 l 3 2',
  notice: 'M 4 10 v 4 h 3 l 7 4 V 6 L 7 10 z M 17 9 a 4 4 0 0 1 0 6',
  lab: 'M 9 3 h 6 M 10 3 v 6 L 5 19 a 1.5 1.5 0 0 0 1.4 2 h 11.2 a 1.5 1.5 0 0 0 1.4 -2 L 14 9 V 3',
  club: 'M 6 21 V 4 M 6 5 h 11 l -2 3 l 2 3 H 6',
  maker: 'M 5.2 12 C 3.6 11.2 1.6 9.8 1.9 7.3 C 2.2 4.9 4.6 3.4 7.4 3.2 C 8.5 3.1 9.5 2.7 9.9 1.5 M 5.2 12 C 3.6 12.8 1.6 14.2 1.9 16.7 C 2.2 19.1 4.6 20.6 7.4 20.8 C 8.5 20.9 9.5 21.3 9.9 22.5 M 8.6 3.1 L 16.5 12 L 8.6 20.9 M 1 12 H 17 M 1 12 l 2.3 -1.7 M 1 12 l 2.3 1.7 M 17 12 l 1.8 -1.7 M 17 12 l 1.8 1.7 M 15.2 12 l 1.8 -1.7 M 15.2 12 l 1.8 1.7',
  arch: 'M 8.5 8 a 3.5 3.5 0 1 0 7 0 a 3.5 3.5 0 1 0 -7 0 M 5 20 c 0.6 -4 3.4 -6 7 -6 s 6.4 2 7 6 z',
  hist: 'M 4 12 a 8 8 0 1 0 3 -6.2 M 4 4 v 4 h 4 M 12 8 v 4 l 3 2',
  gear: 'M5 20 C12 16 16 10 19 4 M5 20 L4 17 M5 20 L8 21 M14 5 L19 4 L18 9',
  feedback: 'M4 5 H20 V16 H10 L6 20 V16 H4 Z M8 9 H16 M8 12 H13',
  refresh: 'M20 12 A8 8 0 1 1 17.7 6.3 M20 4 V9 H15',
  link: 'M 10 14 a 4 4 0 0 0 5.7 0 l 3 -3 a 4 4 0 0 0 -5.7 -5.7 l -1 1 M 14 10 a 4 4 0 0 0 -5.7 0 l -3 3 a 4 4 0 0 0 5.7 5.7 l 1 -1',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z',
  compass: 'M12 21 A9 9 0 1 0 12 3 A9 9 0 1 0 12 21 M15 9 L13 13 L9 15 L11 11 Z',
  rec: 'M 6 3.5 h 9 l 4 4 V 20 a 1 1 0 0 1 -1 1 H 6 a 1 1 0 0 1 -1 -1 V 4.5 a 1 1 0 0 1 1 -1 z M 14.5 3.5 V 8 H 19 M 8.5 12.5 h 7 M 8.5 16 h 5',
  mg: 'M 12 3 l 2.6 5.6 l 6 0.7 l -4.5 4.1 l 1.3 6 L 12 16.4 l -5.4 3 l 1.3 -6 L 3.4 9.3 l 6 -0.7 z',
  eye: 'M 2.5 12 c 2.4 -4.4 5.8 -6.8 9.5 -6.8 s 7.1 2.4 9.5 6.8 c -2.4 4.4 -5.8 6.8 -9.5 6.8 s -7.1 -2.4 -9.5 -6.8 z M 9 12 a 3 3 0 1 0 6 0 a 3 3 0 1 0 -6 0',
  eyeOff: 'M 2.5 12 c 2.4 -4.4 5.8 -6.8 9.5 -6.8 s 7.1 2.4 9.5 6.8 c -2.4 4.4 -5.8 6.8 -9.5 6.8 s -7.1 -2.4 -9.5 -6.8 z M 9 12 a 3 3 0 1 0 6 0 a 3 3 0 1 0 -6 0 M 4 4 L 20 20',
  share: 'M12 15 V3 M8 7 L12 3 L16 7 M5 12 V20 H19 V12',
  star: 'M 12 3 l 2.6 5.6 l 6 0.7 l -4.5 4.1 l 1.3 6 L 12 16.4 l -5.4 3 l 1.3 -6 L 3.4 9.3 l 6 -0.7 z',
  poem: 'M 5 4 h 11 a 3 3 0 0 1 3 3 v 13 H 8 a 3 3 0 0 1 -3 -3 z M 8 8 h 7 M 8 12 h 7',
  wx: 'M 8 12 a 4 4 0 1 0 8 0 a 4 4 0 1 0 -8 0 M 12 3 v 2 M 12 19 v 2 M 3 12 h 2 M 19 12 h 2 M 5.6 5.6 l 1.4 1.4 M 17 17 l 1.4 1.4 M 18.4 5.6 L 17 7 M 7 17 l -1.4 1.4',
  bow: 'M 7 3 c 8 3 8 15 0 18 M 7 3 v 18 M 7 12 h 12 m -3 -3 l 3 3 l -3 3',
  pyeonsa: 'M 4 20 L 20 4 M 20 4 h -5 M 20 4 v 5 M 20 20 L 4 4 M 4 4 h 5 M 4 4 v 5',
  arrow: 'M 4 20 L 20 4 M 20 4 h -5 M 20 4 v 5 M 4 20 l -1 -4 M 4 20 l 4 1',
  pin: 'M 12 21 c 0 0 -6 -5.2 -6 -10 a 6 6 0 0 1 12 0 c 0 4.8 -6 10 -6 10 z M 9.8 11 a 2.2 2.2 0 1 0 4.4 0 a 2.2 2.2 0 1 0 -4.4 0',
  copy: 'M 9 9 h 10 a 1 1 0 0 1 1 1 v 10 a 1 1 0 0 1 -1 1 H 9 a 1 1 0 0 1 -1 -1 V 10 a 1 1 0 0 1 1 -1 z M 5 15 H 4.5 a 1 1 0 0 1 -1 -1 V 4.5 a 1 1 0 0 1 1 -1 H 14 a 1 1 0 0 1 1 1 V 5',
  edit: 'M 4 20 h 4 L 19 9 l -4 -4 L 4 16 z M 13.5 6.5 l 4 4',
  info: 'M 3 12 a 9 9 0 1 0 18 0 a 9 9 0 1 0 -18 0 M 12 11 v 6 M 12 7.6 v 0.3',
  globe: 'M 3 12 a 9 9 0 1 0 18 0 a 9 9 0 1 0 -18 0 M 3 12 h 18 M 12 3 c 3.2 3 3.2 15 0 18 M 12 3 c -3.2 3 -3.2 15 0 18',
  app: 'M 6 3 h 12 a 2 2 0 0 1 2 2 v 14 a 2 2 0 0 1 -2 2 H 6 a 2 2 0 0 1 -2 -2 V 5 a 2 2 0 0 1 2 -2 z M 10 18 h 4',
  play: 'M 3 7 a 3 3 0 0 1 3 -3 h 12 a 3 3 0 0 1 3 3 v 10 a 3 3 0 0 1 -3 3 H 6 a 3 3 0 0 1 -3 -3 z M 10 8.5 v 7 l 6 -3.5 z',
  send: 'M 4 12 L 20 4 L 15 20 L 11 13 z M 11 13 L 20 4',
};
export function icon(name, size = 22, color = 'currentColor', sw = 2) {
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: color, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ic' }, s('path', { d: IC[name] || IC.help }));
}
export function pathIcon(d, size = 22, color = 'currentColor', sw = 1.8) {
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: color, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ic' }, s('path', { d }));
}

// ---- 입력 진동(폰 InputBuzz와 같은 값, 0.510·0.513) ----
/** TAP 짧게 한 번 · FAR(먼 미관중) 한 번 길게 · DELETE(마지막 시 지우기) 두 번. 지원 안 하는 브라우저(아이폰 Safari 등)는 조용히 넘긴다. */
export const Buzz = { TAP: 30, FAR: 280, DELETE: [0, 45, 70, 45] };
export function buzz(kind) { try { if (navigator.vibrate) navigator.vibrate(Buzz[kind]); } catch (e) { /* 무시 */ } }

// ---- 길게 누르기·밀기 ----
/** 짧게 누름 / 길게 누름(500ms). 길게 누르면 클릭은 무시. */
export function tapOrLong(el, onTap, onLong, ms = 500) {
  let t = null, long = false, sx = 0, sy = 0;
  const clear = () => { if (t) clearTimeout(t); t = null; };
  el.addEventListener('pointerdown', (e) => { long = false; sx = e.clientX; sy = e.clientY; clear(); if (onLong) t = setTimeout(() => { long = true; t = null; onLong(e); }, ms); });
  el.addEventListener('pointermove', (e) => { if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) clear(); });
  el.addEventListener('pointerup', clear); el.addEventListener('pointercancel', clear); el.addEventListener('pointerleave', clear);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { if (long) { e.preventDefault(); e.stopPropagation(); long = false; return; } onTap?.(e); });
  return el;
}
/** 밀기 방향: (dx, dy) 콜백(threshold px 초과 시). */
export function onSwipe(el, cb, threshold = 40) {
  let sx = null, sy = null;
  el.addEventListener('touchstart', (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (sx == null) return; const t = e.changedTouches[0]; const dx = t.clientX - sx, dy = t.clientY - sy; sx = sy = null;
    if (Math.abs(dx) <= threshold && Math.abs(dy) <= threshold) return; cb(dx, dy);
  }, { passive: true });
  return el;
}
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
