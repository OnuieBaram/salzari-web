// 로그인 토큰 보관. 접근 토큰(access)은 메모리에만 두고, 갱신 토큰(refresh)만 AES-GCM으로 암호화해 IndexedDB에 둔다.
// 암호화 키는 추출 불가(non-extractable) CryptoKey로 만들어 같은 저장소에 보관한다(키 바이트는 스크립트로도 꺼낼 수 없음).
// 비밀번호는 어디에도 저장하지 않는다.
import { keyGet, keyPut, keyDel } from './store.js';

const enc = new TextEncoder(), dec = new TextDecoder();

async function aesKey(create) {
  let k = await keyGet('aes');
  if (!k && create) {
    k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await keyPut('aes', k);
  }
  return k || null;
}

/** 로그인 정보 저장(갱신 토큰은 암호화). */
export async function saveSession({ refresh, uid, email, provider }) {
  const k = await aesKey(true);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('salzari-rt|' + uid) }, k, enc.encode(refresh)));
  await keyPut('tok', { v: 1, iv, ct, uid, email: email || '', provider: provider || 'email' });
}

/** 저장된 로그인 정보(없거나 복호화 실패면 null). */
export async function loadSession() {
  try {
    const t = await keyGet('tok'); if (!t || !t.ct || !t.uid) return null;
    const k = await aesKey(false); if (!k) return null;
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: t.iv, additionalData: enc.encode('salzari-rt|' + t.uid) }, k, t.ct);
    return { refresh: dec.decode(pt), uid: t.uid, email: t.email, provider: t.provider };
  } catch (e) { return null; }
}
export async function hasSession() { const t = await keyGet('tok'); return !!(t && t.ct); }
/** 토큰과 암호화 키 삭제(다음 로그인 때 새 키를 만든다). */
export async function clearSession() { await keyDel('tok'); await keyDel('aes'); }

// ---- 계정 기억(로그아웃해도 남는 값: 마지막 계정의 해시·잠금 여부. 이메일·원본 id는 저장하지 않음) ----
export async function acctGet() { return (await keyGet('acct')) || { last: null, locked: false }; }
export async function acctSet(patch) { const cur = await acctGet(); await keyPut('acct', { ...cur, ...patch }); }
export async function acctClear() { await keyDel('acct'); }
