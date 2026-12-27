// 화면 공통 부품(카드·버튼·머리글·선택 상자 등).
import { h, s, icon } from '../dom.js';
import { fmtAvg } from '../util.js';
import { SummaryFormat } from '../domain.js';

export function btn(text, onclick, o = {}) {
  const cls = ['btn', o.outlined ? 'outlined' : '', o.danger ? 'danger' : '', o.small ? 'small' : '', o.full ? 'full' : '', o.class || ''].filter(Boolean).join(' ');
  return h('button', { type: 'button', class: cls, disabled: o.disabled, onclick: o.disabled ? null : onclick, 'aria-label': o.label }, o.icon ? icon(o.icon, 18) : null, text);
}
export function sub(text, cls = '') { return h('div', { class: 'sub ' + cls, text }); }
export function card(title, ic, body, o = {}) {
  const el = h('section', { class: 'card' + (o.onclick ? ' tap' : '') + (o.class ? ' ' + o.class : ''), onclick: o.onclick },
    title ? h('div.card-title', titleBox(title, ic), o.trailing ? h('span.trail', { text: o.trailing }) : null, o.action || null) : null,
    body);
  return el;
}
/** 카드·페이지 제목 상자(앱 TitleBox): 둥근 박스 + 연녹색 아이콘 칸. big = 페이지 제목(박스 배경 없음). */
export function titleBox(title, ic, big = false) {
  return h('div', { class: 'tbox' + (big ? ' big' : '') }, h('span.tbox-ic', icon(ic, big ? 18 : 16, '#1F5A3A')), h('span.tbox-t', { text: title }));
}
/** 페이지 머리글(앱 PageHeader). 뒤로가기 없는 화면(홈)만 앱 아이콘 + 지역·소속정 칩. 새로고침은 아래로 당기기(앱과 같음). */
export function pageHeader(app, title, ic, o = {}) {
  const club = app.data.profile();
  const chip = o.back ? '' : [club.region, club.club].filter(Boolean).join(' ');
  return h('header.page-head',
    o.back ? h('button', { type: 'button', class: 'back-btn', 'aria-label': '뒤로', onclick: () => app.back(), text: '‹' }) : null,
    h('div.ph-title',
      o.back ? titleBox(title, ic, true) : [h('img', { class: 'logo', src: 'icons/app-logo.png', alt: '' }), h('span.ph-home', { text: title })],
      o.sub ? h('span.ph-sub', { text: ' ' + o.sub }) : null),
    chip ? h('button', { type: 'button', class: 'club-chip', 'aria-label': '소속정 정보 보기', onclick: () => app.openMemberClub(), text: chip }) : null,      // 0.509 누르면 회원정보 소속정 정보
    o.help ? h('button', { type: 'button', class: 'icon-btn help', 'aria-label': '도움말', onclick: o.help }, icon('help', 20, '#2C5A3F', 1.9)) : null);
}
export function seg(options, idx, onChange, cls = '') {
  return h('div', { class: 'seg ' + cls, role: 'tablist' }, options.map((t, i) => h('button', { type: 'button', class: i === idx ? 'on' : '', role: 'tab', 'aria-selected': i === idx ? 'true' : 'false', onclick: () => onChange(i), text: t })));
}
/** 누르면 격자 선택 창이 열리는 상자. */
export function pickBox(app, label, options, onPick, o = {}) {
  return h('button', { type: 'button', class: 'pick' + (o.compact ? ' compact' : '') + (o.disabled ? ' disabled' : ''), disabled: o.disabled,
    onclick: () => app.pick(o.title || '', options, options.indexOf(o.selected ?? label), onPick, o) }, o.lead || null, h('span.pick-t', { text: label }), h('span.caret', { text: '▾' }));
}
export function field(value, onInput, o = {}) {
  const el = h(o.multiline ? 'textarea' : 'input', { class: 'field ' + (o.class || ''), value: value ?? '', placeholder: o.placeholder || '', type: o.multiline ? null : (o.type || 'text'), inputmode: o.inputmode,
    autocomplete: o.autocomplete || 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: o.maxlength, rows: o.rows, 'aria-label': o.label || o.placeholder,
    oninput: (e) => onInput(e.target.value, e.target), onblur: o.onblur, onkeydown: o.onenter ? (e) => { if (e.key === 'Enter' && !e.isComposing) o.onenter(); } : null });
  return el;
}
export function label(t) { return h('div.label', { text: t }); }
export function warnBox(t) { return h('div.warn', { text: t }); }

/** 빨간 "몰기" 낙관(−20° 회전). */
export function seal(size = 14) {
  return h('span', { class: 'seal', style: { width: size * 1.1 + 'px', height: size * 1.1 + 'px', fontSize: size * 0.42 + 'px' }, 'aria-label': '몰기' }, h('span', { text: '몰' }), h('span', { text: '기' }));
}
/** 요약 2줄(당일습사·습사기록). */
/** 요약 2줄(앱 StatA): "9중 / 15시 · 3순" + 평·몰기·중단 칩. */
export function statA(f) {
  return h('div.stat-a',
    h('div.sa1', h('span.sa-big', { text: `${f.hits}중` }), h('span.sa-tail', { text: ` / ${f.shots}시 · ${f.rounds}순` })),
    h('div.sa2', h('span.schip-a.blue', { text: `평 ${fmtAvg(f.average)}중` }),
      h('span.schip-a.red', f.mongiCount > 0 ? seal(11) : null, h('span', { text: SummaryFormat.mongiText(f.mongiCount, f.maxConsecutiveMongi) })),
      f.stoppedRounds > 0 ? h('span.schip-a.amber', { text: `중단 ${f.stoppedRounds}순` }) : null));
}
/** 홈 당일습사 카드 한 줄(앱 StatLine): 왼쪽 관중/시수·순(+중단), 오른쪽 평 + 몰기(있을 때). */
export function statLine(f) {
  return h('div.stat-line',
    h('span.sl-l', h('span.sa-big', { text: `${f.hits}중` }), h('span.sa-tail', { text: ` / ${f.shots}시 · ${f.rounds}순` }), f.stoppedRounds > 0 ? h('span.sl-stop', { text: `  중단 ${f.stoppedRounds}순` }) : null),
    h('span.sl-r', h('span.sl-avg', { text: `평 ${fmtAvg(f.average)}중` }),
      f.mongiCount > 0 ? [seal(11), h('span.sl-mg', { text: SummaryFormat.mongiText(f.mongiCount, f.maxConsecutiveMongi) })] : null));
}
export function copyright() { return h('div', { class: 'copyright', text: 'Made by OnuieBaram' }); }

/** 과녁 그림(SVG). mark: 'O'(관중 표시 원) | null. mono: 회색. */
export function targetSvg(o = {}) {
  const mono = !!o.mono; const cy = 84 + 146 * 0.523;
  return s('svg', { viewBox: '0 0 200 267', class: 'target', 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid meet' },
    s('rect', { x: 1, y: 1, width: 198, height: 265, fill: mono ? '#E0E0E0' : '#FFFFFF', stroke: mono ? '#9E9E9E' : '#37474F', 'stroke-width': 2 }),
    s('rect', { x: 30, y: 30, width: 140, height: 30, fill: mono ? '#616161' : '#000' }),
    s('rect', { x: 30, y: 84, width: 140, height: 146, fill: mono ? '#424242' : '#000' }),
    s('circle', { cx: 100, cy, r: 50, fill: mono ? '#9E9E9E' : '#D32F2F' }),
    o.mark === 'O' ? s('circle', { cx: 100, cy, r: 32, fill: 'none', stroke: '#fff', 'stroke-width': 11.2 }) : null);
}
/** 빗나간 방향 화살표(8방향, far=먼 미관중). */
const ROT = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
export function arrowGlyph(dir, far, size = 20, color = 'currentColor') {
  const d = far ? 'M0 10V-10M-5 -5L0 -10L5 -5M-5 2L0 -3L5 2' : 'M0 9V-9M-5.5 -3.5L0 -9L5.5 -3.5';
  return s('svg', { viewBox: '-12 -12 24 24', width: size, height: size, class: 'dir', 'aria-label': dir },
    s('path', { d, transform: `rotate(${ROT[dir] || 0})`, fill: 'none', stroke: color, 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}
export function badgeDot(b, size = 20) {
  const bg = b.kind === 'H' ? '#1E63D6' : b.kind === 'F' ? '#F08A8A' : '#D93025';
  return h('span', { class: 'badge', style: { background: bg, width: size + 'px', height: size + 'px', fontSize: size * 0.63 + 'px' }, text: String(b.n) });
}
export function modalFrame(app, onOutside, ...kids) {
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', onclick: (e) => e.stopPropagation() }, ...kids);
  return h('div', { class: 'backdrop', onclick: () => onOutside?.() }, box);
}
