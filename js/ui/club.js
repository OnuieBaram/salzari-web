// 0.509·0.510·0.516 활터 화면 조각(폰 ClubHereUi): 홈 활터 칩, 현재 활터 확인 창, 활터 선택 창, 쏘던 순 중단 확인, 소속정 확인 팝업.
import { h, s } from '../dom.js';
import { btn, sub, field, label, modalFrame } from './parts.js';
import { ClubGeo, HomeClubCheck, RequestErrors } from '../domain.js';
import { chooseTodayClub } from './today.js';

const PIN = 'M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z M12 12.2a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2';
export function pin(size = 14, color = '#1E5BB8') {
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, s('path', { d: PIN }));
}

/** 홈 당일습사 카드 오른쪽 위: 현재 활터(근처 후보 중 정해진 곳) / 근처 N곳 / 0.516 오늘 활터(회색) / 확인 안 됨. */
export function hereChip(app) {
  const here = app.here; const near = here.hereClub(app); const many = here.cands.length; const today = here.todayClub(app);
  let text, cls, tap;
  if (near) { text = near.club.name; cls = 'blue'; tap = () => (near.label !== today ? openClubHere(app, near) : openClubPick(app)); }
  else if (many > 1) { text = `근처 활터 ${many}곳`; cls = 'blue'; tap = () => openClubPick(app); }
  else if (here.checked && today) { text = ClubGeo.shortName(today, here.clubs); cls = 'grey'; tap = () => openClubPick(app); }
  else { text = here.checked ? '활터 확인 안 됨' : '위치 확인 중'; cls = 'grey'; tap = () => openClubPick(app); }
  return h('button', { type: 'button', class: 'here-chip ' + cls, onclick: (e) => { e.stopPropagation(); tap(); }, 'aria-label': '습사 활터: ' + text }, pin(14, cls === 'blue' ? '#1E5BB8' : '#6B7780'), h('span', { text }));
}

/** 현재 활터가 오늘 활터와 다를 때: [현재 활터] [다른 활터 선택] [소속정 유지]. */
export function openClubHere(app, near) {
  app.openModal({ kind: 'clubHere', render: () => {
    const today = app.here.todayClub(app); const home = app.here.homeLabel(); const lbl = near.label;
    return modalFrame(app, () => app.closeModal(),
      h('div.row.gap', pin(22), h('div.m-title', { text: '현재 활터: ' + lbl })),
      sub(`현재 위치에서 ${ClubGeo.distanceLabel(near.distanceM)}(대략)`, 'small'),
      sub(`오늘 습사 활터는 ${today || '미지정'}입니다. 어디에서 습사하나요?`, 'm-body'),
      h('div.stack.tight', btn(`현재 활터(${lbl})`, () => chooseTodayClub(app, lbl)),
        btn('다른 활터 선택', () => openClubPick(app), { outlined: true }),
        btn(`소속정 유지(${home || '미지정'})`, () => chooseTodayClub(app, home), { outlined: true })));
  } });
}

/** 습사 활터 선택: 소속정 · 근처 후보 · 검색(전국 승인 활터). 바꾸면 다음 순부터. */
export function openClubPick(app) {
  const v = { q: '' };
  if (!app.here.clubs.length) app.here.ensureClubs().then(() => app.render());
  app.openModal({ kind: 'clubPick', render: () => {
    const here = app.here; const today = here.todayClub(app); const home = here.homeLabel(); const key = v.q.trim();
    const found = key ? here.clubs.filter((c) => c.name.includes(key) || c.region.includes(key)).sort((a, b) => a.region.localeCompare(b.region) || a.name.localeCompare(b.name)) : [];
    const seen = new Set(); const list = [];
    here.cands.map((n) => n.club).concat(found).forEach((c) => { const l = ClubGeo.label(c.region, c.name); if (!seen.has(l) && list.length < 40) { seen.add(l); list.push(c); } });
    const row = (text, l) => h('button', { type: 'button', class: 'pick-row' + (l === today ? ' on' : ''), onclick: () => chooseTodayClub(app, l), text });
    const results = h('div.pick-list',
      home ? row('소속정 · ' + home, home) : null,
      list.map((c) => { const l = ClubGeo.label(c.region, c.name); const d = here.cands.find((n) => n.label === l); return row((d ? `근처 ${ClubGeo.distanceLabel(d.distanceM)} · ` : '') + l, l); }),
      !here.clubs.length ? sub('활터 목록을 불러오는 중이거나 서버에 연결할 수 없습니다.', 'small') : !key ? sub('이름이나 지역을 입력하면 전국 활터에서 찾습니다.', 'small') : !found.length ? sub('찾는 활터가 없습니다.', 'small') : null);
    const q = field(v.q, (x) => { v.q = x.slice(0, 20); }, { placeholder: '활터 이름·지역 검색', maxlength: 20, onblur: () => app.render(), onenter: () => q.blur() });
    return modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '습사 활터 선택' }), sub(`오늘 활터: ${today || '미지정'} · 바꾸면 다음 순부터 적용`, 'small'),
      q, results, btn('닫기', () => app.closeModal(), { outlined: true, class: 'grow' }));
  } });
}

/** 쏘던 순이 끝나지 않았을 때: 그 순을 중단하고 바꿀지. */
export function openClubChange(app, lbl, round) {
  app.openModal({ kind: 'clubChange', render: () => modalFrame(app, () => app.closeModal(), h('div.m-title', { text: '활터를 바꿀까요?' }),
    sub(`${round}순이 아직 끝나지 않았습니다. 활터를 ${lbl}(으)로 바꾸면 ${round}순은 습사중단 처리되고(쏜 기록은 유지) 다음 순부터 새 활터로 기록됩니다.`, 'm-body'),
    h('div.m-actions', btn('취소', () => app.closeModal(), { outlined: true }), btn('중단하고 변경', () => chooseTodayClub(app, lbl, true), { danger: true }))) });
}

/** 소속정 정보 확인 팝업(소속정 미입력·주소 없음). 웹에는 주소 변환기가 없어 좌표는 폰 앱이 채운다. */
export function openHomeClub(app, m) {
  const v = { addr: '', busy: false };
  const noClub = m.issues.includes('NO_CLUB'); const wantAddr = !noClub && m.issues.includes('NO_ADDRESS');
  const later = () => app.closeModal();
  const mute = async () => { await app.data.setUi('homeMute:' + m.mute, true); app.closeModal(); app.toast('이 안내를 다시 띄우지 않습니다'); };
  const save = async () => {
    if (v.busy) return; const addr = HomeClubCheck.cleanAddress(v.addr); if (!addr) { app.toast('주소를 입력하세요'); return; }
    const srv = await app.cloud.server(); if (!srv) { app.toast(RequestErrors.OFFLINE); return; }
    v.busy = true;
    try {
      if (m.pendingOwn) { if (!(await srv.api.updateClubInfo(srv.token, m.region, m.name, { address: addr }))) throw new Error('not saved'); app.closeModal(); app.toast('주소를 저장했습니다'); }
      else { await srv.api.insertClubInfoRequest(srv.token, m.region, m.name, { address: addr }, '앱 소속정 확인: 회원 주소 입력'); app.closeModal(); app.toast('주소 등록을 요청했습니다(관리자 확인 후 반영)'); }
    } catch (e) { app.toast(RequestErrors.message(e, true)); } finally { v.busy = false; }
  };
  app.openModal({ kind: 'homeClub', render: () => modalFrame(app, later,
    h('div.row.gap', pin(22, '#8A5A00'), h('div.m-title', { text: noClub ? '소속정을 입력해 주세요' : '소속정 정보 확인' })),
    sub(m.trigger === 'r1' ? '1순을 마치셨네요. 소속정 정보를 바로잡을 수 있습니다.' : '소속정 정보가 정확하지 않습니다.', 'm-body'),
    HomeClubCheck.lines(m.issues, m.label).map((t) => h('div.small', { text: '· ' + t })),
    noClub ? sub((m.suggest ? `지금 위치 근처 활터: ${m.suggest}\n` : '') + '회원정보에서 지역과 소속정을 고르면 순위·편사·활터 안내가 정확해집니다.', 'm-body pre') : null,
    wantAddr ? [label('소속정 주소'), field(v.addr, (x) => { v.addr = x.slice(0, 150); }, { placeholder: '예: 서울특별시 종로구 사직로9길 15-32', label: '소속정 주소', maxlength: 150 }),
      sub((m.pendingOwn ? '저장하면 소속정 주소가 바로 바뀝니다(활터 위치는 폰 앱에서 주소로 찾습니다).' : '관리자가 확인한 뒤 반영되고, 반영되면 이 주소로 활터 위치를 찾습니다.') + ' 도로명 주소를 넣으면 위치가 정확해집니다.', 'small')] : null,
    h('div.stack.tight',
      noClub ? btn('회원정보에서 소속정 입력', () => { app.closeModal(); app.goTab('member'); }) : wantAddr ? btn(m.pendingOwn ? '주소 저장' : '주소 등록 요청', save) : null,
      h('div.m-actions', btn('다음에', later, { outlined: true }), btn('다시 묻지 않기', mute, { outlined: true })))) });
}
