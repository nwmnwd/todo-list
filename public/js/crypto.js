/* ---------- Supabase + enkripsi ujung-ke-ujung (E2EE) ----------
   Isi tugas/log/klien dienkripsi di browser dengan kunci dari master password.
   Server (Supabase) & pemilik hanya melihat teks acak. */

import { expose } from './core.js';

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};

const SB_URL = 'https://qpoowbjilqycxzlsfylp.supabase.co';
const SB_KEY = 'sb_publishable_HLMbryQ9-ud35ByOJkRcmg_-cHRvfMU'; // publishable key — aman di browser (dilindungi RLS)
const sb = supabase.createClient(SB_URL, SB_KEY);

// Google Calendar (Fase 2): OAuth Client ID publik (aman di frontend).
const GOOGLE_CLIENT_ID = '116984317592-n88nahkr8527kran1bvemrj3iah20u2d.apps.googleusercontent.com';
const TZ = 'Asia/Makassar';
const CAL_NAME = 'Design Work';
const addDays = (ds, n) => { const d = new Date(ds + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const te = new TextEncoder(), td = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function concatBytes(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }

let encKey = null, UID = null; // kunci enkripsi (di memori) & id pengguna
/** Ubah dari file lain lewat fungsi ini (impor ES module bersifat baca-saja). */
function setUID(v) { UID = v; }
function clearEncKey() { encKey = null; }

/** Turunkan dari master password: password login (ke Supabase) & bit kunci enkripsi (tetap di browser). */
async function deriveKeys(email, password) {
  const saltBuf = await crypto.subtle.digest('SHA-256', te.encode('designer-todo|' + email.trim().toLowerCase()));
  const salt = new Uint8Array(saltBuf);
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  const pbkdf2 = (label, bits) => crypto.subtle.deriveBits({ name: 'PBKDF2', salt: concatBytes(salt, te.encode(label)), iterations: label === '|auth' ? 200000 : 210000, hash: 'SHA-256' }, base, bits);
  return { authPassword: b64(await pbkdf2('|auth', 256)), encBits: b64(await pbkdf2('|enc', 256)) };
}
/** Pasang kunci enkripsi dari bit (base64). */
async function setEncKey(encBitsB64) {
  encKey = await crypto.subtle.importKey('raw', unb64(encBitsB64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
/** Simpan kunci agar refresh tak minta password lagi. persist=true → tetap setelah browser ditutup. */
function cacheKey(encBitsB64, email, persist) {
  const a = persist ? localStorage : sessionStorage, b = persist ? sessionStorage : localStorage;
  try { a.setItem('dt:k', encBitsB64); a.setItem('dt:kmail', email); } catch (e) {}
  try { b.removeItem('dt:k'); b.removeItem('dt:kmail'); } catch (e) {}
}
function readCachedKey(email) {
  try {
    for (const s of [sessionStorage, localStorage]) if (s.getItem('dt:kmail') === email && s.getItem('dt:k')) return s.getItem('dt:k');
  } catch (e) {}
  return null;
}
function clearCachedKey() { try { [sessionStorage, localStorage].forEach(s => { s.removeItem('dt:k'); s.removeItem('dt:kmail'); }); } catch (e) {} }
async function encryptObj(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, encKey, te.encode(JSON.stringify(obj)));
  return { iv: b64(iv), cipher: b64(ct) };
}
async function decryptRow(row) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(row.iv) }, encKey, unb64(row.cipher));
  return JSON.parse(td.decode(pt));
}

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { concatBytes, setUID, clearEncKey, deriveKeys, setEncKey, cacheKey, readCachedKey, clearCachedKey, encryptObj, decryptRow, store, SB_URL, SB_KEY, sb, GOOGLE_CLIENT_ID, TZ, CAL_NAME, addDays, te, td, b64, unb64, encKey, UID };
expose({ concatBytes: () => concatBytes, setUID: () => setUID, clearEncKey: () => clearEncKey, deriveKeys: () => deriveKeys, setEncKey: () => setEncKey, cacheKey: () => cacheKey, readCachedKey: () => readCachedKey, clearCachedKey: () => clearCachedKey, encryptObj: () => encryptObj, decryptRow: () => decryptRow, store: () => store, SB_URL: () => SB_URL, SB_KEY: () => SB_KEY, sb: () => sb, GOOGLE_CLIENT_ID: () => GOOGLE_CLIENT_ID, TZ: () => TZ, CAL_NAME: () => CAL_NAME, addDays: () => addDays, te: () => te, td: () => td, b64: () => b64, unb64: () => unb64, encKey: () => encKey, UID: () => UID });
