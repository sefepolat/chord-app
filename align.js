import { isChordLine, isChordToken } from './chords.js';

const SECTION_WORDS = 'Verse|Chorus|Bridge|Intro|Outro|Solo|Nakarat|Kıta|Giriş|Köprü|Ara';
const SECTION_RE = new RegExp(`^\\s*(?:\\[(?:${SECTION_WORDS})[^\\]]*\\]|(?:${SECTION_WORDS})(?:\\s*\\d+)?\\s*:?)\\s*$`, 'i');
const MONO_RE = /\b(?:monospace|consolas|courier|menlo|monaco|lucida\s+console|dejavu\s+sans\s+mono|liberation\s+mono|roboto\s+mono|fira\s+(?:code|mono)|jetbrains\s+mono|ubuntu\s+mono|sfmono|source\s+code\s+pro)\b/i;

export const isSectionLine = line => /^\s*\{.*\}\s*$/.test(line) || SECTION_RE.test(line);

export function expandTabs(line, tabSize = 8) {
  let out = '';
  for (const ch of line) {
    out += ch === '\t' ? ' '.repeat(tabSize - (out.length % tabSize)) : ch;
  }
  return out;
}

// Yapıştırılan metindeki tab, özel boşluk, görünmez karakter ve fazla boş satırları temizler.
export function cleanText(text, { tabSize = 8 } = {}) {
  const normalized = text
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\u2060]/g, '')
    .replace(/\r\n?/g, '\n')
    .normalize('NFC')
    .replace(/\u2003/g, '  ')
    .replace(/[\u00A0\u2000-\u2002\u2004-\u200A\u202F\u205F]/g, ' ');

  const lines = normalized.split('\n').map(l => expandTabs(l, tabSize).replace(/\s+$/, ''));

  // HTML kopyalamada akor ile söz arasına sistematik tek boş satır girdiyse kaldır.
  let directPairs = 0, gappedPairs = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    if (!isChordLine(lines[i])) continue;
    const n1 = lines[i + 1], n2 = lines[i + 2];
    if (n1 && !isChordLine(n1) && !isSectionLine(n1)) directPairs++;
    else if (n1 === '' && n2 && !isChordLine(n2) && !isSectionLine(n2)) gappedPairs++;
  }
  if (gappedPairs >= 2 && directPairs === 0) {
    const compact = [];
    for (let i = 0; i < lines.length; i++) {
      compact.push(lines[i]);
      if (isChordLine(lines[i]) && lines[i + 1] === '' && lines[i + 2] && !isChordLine(lines[i + 2]) && !isSectionLine(lines[i + 2])) {
        i++; // aradaki tek boş satırı atla
      }
    }
    return compact.join('\n');
  }

  return lines.join('\n');
}

// Tarayıcı panosundaki text/html verisinden kaynak font ve (varsa) gömülü akor bilgisini çıkarır.
export function parseClipboardHtml(html) {
  const info = { fontFamily: null, fontSize: 16, chordBold: false, chordFontSize: null, isMonospace: null, inlineBracketText: null };
  if (!html || typeof DOMParser === 'undefined') return info;

  let doc;
  try { doc = new DOMParser().parseFromString(html, 'text/html'); } catch { return info; }
  if (!doc || !doc.body) return info;

  // 1) data-chord / data-name özniteliğiyle gömülü akorları kontrol et
  const dataChords = [...doc.body.querySelectorAll('[data-chord],[data-name]')].filter(el => {
    const c = (el.getAttribute('data-chord') || el.getAttribute('data-name') || '').trim();
    return c && isChordToken(c);
  });
  if (dataChords.length >= 2) {
    const clone = doc.body.cloneNode(true);
    for (const el of clone.querySelectorAll('[data-chord],[data-name]')) {
      const c = (el.getAttribute('data-chord') || el.getAttribute('data-name') || '').trim();
      if (!c || !isChordToken(c)) continue;
      const t = el.textContent || '';
      el.textContent = t.trim() === c ? `[${c}]` : `[${c}]${t}`;
    }
    const text = clone.innerText || clone.textContent || '';
    if (/\[[^\]]+\]/.test(text)) info.inlineBracketText = cleanText(text);
  }

  // 2) Satır içi stillerden font-family, font-size ve akor kalınlığını oku
  const fontCounts = new Map();
  let monoHits = 0, propHits = 0, chordBoldHits = 0, chordNormHits = 0;

  for (const el of doc.body.querySelectorAll('*')) {
    const st = el.style;
    if (!st) continue;
    const text = (el.textContent || '').trim();
    if (!text) continue;

    if (st.fontFamily) {
      const ff = st.fontFamily.trim();
      if (MONO_RE.test(ff)) monoHits++;
      else {
        propHits++;
        fontCounts.set(ff, (fontCounts.get(ff) || 0) + 1);
      }
    }
    const fs = parseFloat(st.fontSize);
    const isChordEl = text.length <= 16 && isChordToken(text);
    if (isChordEl) {
      const tag = el.tagName;
      const fw = st.fontWeight;
      const bold = tag === 'B' || tag === 'STRONG' || fw === 'bold' || parseInt(fw, 10) >= 600;
      if (bold) chordBoldHits++; else chordNormHits++;
      if (fs >= 8 && fs <= 48 && !info.chordFontSize) info.chordFontSize = fs;
    } else if (fs >= 8 && fs <= 48 && text.length > 10) {
      info.fontSize = fs;
    }
  }

  // <b> / <strong> içindeki akorları (inline style olmasa bile) say
  if (chordBoldHits === 0) {
    for (const el of doc.body.querySelectorAll('b,strong')) {
      const t = (el.textContent || '').trim();
      if (t && t.length <= 16 && isChordToken(t)) chordBoldHits++;
    }
  }

  if (monoHits > 0 && propHits === 0) info.isMonospace = true;
  else if (propHits > 0) {
    info.isMonospace = false;
    let best = null, max = 0;
    for (const [ff, cnt] of fontCounts) if (cnt > max) { best = ff; max = cnt; }
    info.fontFamily = best;
  }
  info.chordBold = chordBoldHits > chordNormHits;
  return info;
}

// Düz metnin orantılı fontta (Arial/Roboto vb.) hizalanıp hizalanmadığını sezgisel olarak tespit eder.
export function looksProportional(text) {
  const lines = cleanText(text).split('\n');
  let eligible = 0, overflows = 0, bigOverflows = 0;

  for (let i = 0; i < lines.length - 1; i++) {
    const chord = lines[i], lyric = lines[i + 1];
    if (!isChordLine(chord) || !lyric || isChordLine(lyric) || isSectionLine(lyric)) continue;
    const tokens = [...chord.matchAll(/\S+/g)];
    if (!tokens.length) continue;
    const lastTok = tokens[tokens.length - 1];
    if (lastTok.index < 4) continue; // boşlukla konumlanmış akor yok

    const lyricLen = lyric.length;
    if (lyricLen < 12) continue;
    eligible++;
    const chordEnd = lastTok.index + lastTok[0].length;
    if (chordEnd > lyricLen + 3) overflows++;
    if (chordEnd > lyricLen + 8) bigOverflows++;
    i++;
  }

  if (eligible >= 2 && overflows >= 2 && overflows / eligible >= 0.3) return true;
  if (eligible === 1 && bigOverflows === 1) return true;
  return false;
}

// Canvas kullanılamadığında (ör. Node testleri) 16px Arial yaklaşık karakter genişlikleri.
const ARIAL_16 = {
  ' ': 4.44, '!': 4.44, '"': 5.68, '#': 8.9, '$': 8.9, '%': 14.22, '&': 10.67, "'": 3.06,
  '(': 5.33, ')': 5.33, '*': 6.22, '+': 9.34, ',': 4.44, '-': 5.33, '.': 4.44, '/': 4.44,
  ':': 4.44, ';': 4.44, '?': 8.9, '@': 16.24, '[': 4.44, ']': 4.44, '|': 4.16,
  A: 10.67, B: 10.67, C: 11.55, Ç: 11.55, D: 11.55, E: 10.67, F: 9.77, G: 12.44, Ğ: 12.44,
  H: 11.55, I: 4.44, İ: 4.44, J: 8.0, K: 10.67, L: 8.9, M: 13.33, N: 11.55, O: 12.44, Ö: 12.44,
  P: 10.67, Q: 12.44, R: 11.55, S: 10.67, Ş: 10.67, T: 9.77, U: 11.55, Ü: 11.55, V: 10.67,
  W: 15.1, X: 10.67, Y: 10.67, Z: 9.77,
  a: 8.9, b: 8.9, c: 8.0, ç: 8.0, d: 8.9, e: 8.9, f: 4.44, g: 8.9, ğ: 8.9, h: 8.9,
  i: 3.55, ı: 4.44, j: 3.55, k: 8.0, l: 3.55, m: 13.33, n: 8.9, o: 8.9, ö: 8.9, p: 8.9,
  q: 8.9, r: 5.33, s: 8.0, ş: 8.0, t: 4.44, u: 8.9, ü: 8.9, v: 8.0, w: 11.55, x: 8.0, y: 8.0, z: 8.0
};

let sharedCtx = null;
function getCanvasCtx() {
  if (sharedCtx) return sharedCtx;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  sharedCtx = c.getContext && c.getContext('2d');
  return sharedCtx;
}

function createMeasurer({ fontFamily, fontSize = 16, chordBold = false, chordFontSize = null } = {}) {
  const family = fontFamily || 'Arial, "Helvetica Neue", Helvetica, Roboto, sans-serif';
  const lyricSize = fontSize || 16;
  const chordSize = chordFontSize || lyricSize;
  const lyricFont = `${lyricSize}px ${family}`;
  const chordFont = `${chordBold ? 'bold ' : ''}${chordSize}px ${family}`;
  const ctx = getCanvasCtx();

  const fallbackMeasure = (str, size, bold) => {
    const k = (size / 16) * (bold ? 1.04 : 1);
    let w = 0;
    for (const ch of str) {
      w += (ARIAL_16[ch] ?? (ch >= '0' && ch <= '9' ? 8.9 : 8.5)) * k;
    }
    return w;
  };

  return {
    lyric(str) {
      if (!ctx) return fallbackMeasure(str, lyricSize, false);
      ctx.font = lyricFont;
      return ctx.measureText(str).width;
    },
    chordToken(str) {
      if (!ctx) return fallbackMeasure(str, chordSize, chordBold);
      ctx.font = chordFont;
      return ctx.measureText(str).width;
    },
    space(str) {
      if (!ctx) return fallbackMeasure(str, lyricSize, false);
      ctx.font = lyricFont;
      return ctx.measureText(str).width;
    }
  };
}

// Tek bir (akor satırı, söz satırı) çiftini orantılı font genişliğinden monospace sütunlarına taşır.
function realignPair(chordLine, lyricLine, m, scale = 1) {
  const lyricW = new Array(lyricLine.length + 1);
  lyricW[0] = 0;
  for (let i = 1; i <= lyricLine.length; i++) lyricW[i] = m.lyric(lyricLine.slice(0, i));
  const totalLyricW = lyricW[lyricLine.length];
  const avgCharW = Math.max(1, m.lyric('n'));

  // Akor satırında her token'ın başlangıç piksel konumunu hesapla (boşluklar normal, akorlar chord fontunda)
  let x = 0, prevEnd = 0, out = '';
  for (const tok of chordLine.matchAll(/\S+/g)) {
    if (tok.index > prevEnd) x += m.space(chordLine.slice(prevEnd, tok.index));
    const targetX = x * scale;

    let col;
    if (targetX <= totalLyricW) {
      // En yakın görsel x konumuna sahip karakter sütununu bul
      let bestK = 0, bestDiff = Infinity;
      for (let k = 0; k <= lyricLine.length; k++) {
        const d = Math.abs(lyricW[k] - targetX);
        if (d < bestDiff) { bestDiff = d; bestK = k; }
      }
      col = bestK;
    } else {
      col = lyricLine.length + Math.round((targetX - totalLyricW) / avgCharW);
    }

    if (out.length > 0 && col <= out.length) col = out.length + 1;
    out += ' '.repeat(Math.max(0, col - out.length)) + tok[0];

    x += m.chordToken(tok[0]);
    prevEnd = tok.index + tok[0].length;
  }

  return out;
}

// Metindeki tüm (akor satırı + söz satırı) çiftlerini orantılı fonttan monospace hizasına dönüştürür.
export function realignProportional(text, opts = {}) {
  const cleaned = cleanText(text);
  const lines = cleaned.split('\n');
  const m = createMeasurer(opts);
  const scale = opts.scale ?? 1;
  const out = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];
    if (isChordLine(line) && next !== undefined && next.trim() !== '' && !isChordLine(next) && !isSectionLine(next)) {
      out.push(realignPair(line, next, m, scale));
      out.push(next);
      i++;
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

// Hizalı düz metni (akorlar üstte) [Am]söz köşeli parantez biçimine çevirir.
export function rawToBracket(text, { snap = false } = {}) {
  const lines = cleanText(text).split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const chordLine = lines[i];
    if (!isChordLine(chordLine)) { out.push(chordLine); continue; }
    const next = lines[i + 1];
    if (next === undefined || next.trim() === '' || isChordLine(next) || isSectionLine(next)) {
      out.push([...chordLine.matchAll(/\S+/g)].map(m => isChordToken(m[0]) ? `[${m[0]}]` : m[0]).join(' '));
      continue;
    }
    const lyric = next;
    let res = '', p = 0, extras = [], tailChords = [];
    for (const m of chordLine.matchAll(/\S+/g)) {
      if (!isChordToken(m[0])) { extras.push(m[0]); continue; }
      if (m.index > lyric.length) {
        tailChords.push(`[${m[0]}]`);
        continue;
      }
      let c = m.index;
      if (snap) {
        while (c > p && lyric[c - 1] !== ' ' && lyric[c] !== ' ' && c < lyric.length) c--;
      }
      c = Math.max(c, p);
      res += lyric.slice(p, c) + `[${m[0]}]`;
      p = c;
    }
    let lineOut = res + lyric.slice(p);
    if (tailChords.length) lineOut += ' ' + tailChords.join(' ');
    if (extras.length) lineOut += '  ' + extras.join(' ');
    out.push(lineOut);
    i++;
  }
  return out.join('\n');
}
