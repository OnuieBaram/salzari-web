// 공용 도우미(순수 함수). 안드로이드 Kotlin 코드와 같은 결과를 내도록 맞춘다.

/** Kotlin Double.toString과 같은 표기(4.0 -> "4.0", 4.5 -> "4.5"). 기기 사이에 같은 문자열(장비 전체 표기 등)을 만들기 위함. */
export function kd(v) {
  if (!Number.isFinite(v)) return String(v);
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}
/** 정수면 정수, 아니면 그대로(Kotlin wt()/num()). */
export function num(v) { return Number.isInteger(v) ? String(v) : String(v); }
export function f1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
/** HALF_UP 소수 첫째 자리. */
export function halfUp1(n, d) {
  if (d === 0) return 0;
  // 정수 연산으로 HALF_UP: round(n*10/d)
  const q = (n * 10) / d;
  return Math.floor(q + 0.5 + 1e-9) / 10;
}
export function fmtAvg(v) { return v.toFixed(1); }
export const pad2 = (n) => String(n).padStart(2, '0');
export function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

/** 기기 시간대 기준 yyyy-mm-dd. */
export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
export function todayKey() { return dayKey(Date.now()); }
export function parseDay(key) { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); }
export function keyOf(y, m, d) { return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`; }
export function daysIn(y, m) { return new Date(y, m, 0).getDate(); }
/** 월=1 … 일=7 */
export function isoDow(date) { const w = date.getDay(); return w === 0 ? 7 : w; }
export function addDays(date, n) { const d = new Date(date.getFullYear(), date.getMonth(), date.getDate()); d.setDate(d.getDate() + n); return d; }
export function hm(ms) { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
export function mdhm(ms) { const d = new Date(ms); return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
export function ymdhms(ms) { const d = new Date(ms); return `${dayKey(ms)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; }

/** 코드포인트 수. */
export function cpLen(s) { let n = 0; for (const _ of s) n++; return n; }
export function cpTake(s, max) { if (cpLen(s) <= max) return s; return Array.from(s).slice(0, max).join(''); }
/** 앞에서부터 UTF-16 단위로 자르기(Kotlin take). */
export function take(s, n) { return s.length <= n ? s : s.substring(0, n); }

/** 제어문자 제거. keepNewline=false면 줄바꿈을 공백으로. (Meta.kt clean) */
export function cleanText(s, keepNewline) {
  let out = '';
  for (const c of String(s ?? '')) {
    const code = c.codePointAt(0);
    if (c === '\n') out += keepNewline ? '\n' : ' ';
    else if (c === '\r' || c === '\t') out += ' ';
    else if (code < 0x20 || code === 0x7f) continue;
    else out += c;
  }
  return out.trim();
}
/** 제어문자(줄바꿈 제외) 제거. */
export function stripCtl(s, keepNewline = true) {
  let out = '';
  for (const c of String(s ?? '')) {
    const code = c.codePointAt(0);
    if (c === '\n' && keepNewline) out += c;
    else if (code >= 0x20 && code !== 0x7f) out += c;
  }
  return out;
}

const enc = new TextEncoder();
export async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function randomId(prefix, len = 10) {
  const a = new Uint8Array(16); crypto.getRandomValues(a);
  let s = ''; for (const b of a) s += (b % 36).toString(36);
  return prefix + s.substring(0, len);
}
export function utf8Len(s) { return enc.encode(s).length; }

/** 한국어 정렬. */
const coll = new Intl.Collator('ko');
export const koCompare = (a, b) => coll.compare(a, b);

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** 한 번에 하나만 실행되는 잠금(Mutex). */
export class Mutex {
  constructor() { this.p = Promise.resolve(); this.locked = false; }
  run(fn) {
    const next = this.p.then(async () => { this.locked = true; try { return await fn(); } finally { this.locked = false; } });
    this.p = next.catch(() => {});
    return next;
  }
}

export function deepEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
