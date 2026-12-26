// FastPlanDWG: turns stored TEXT / MTEXT strings into plain readable text.
// SPDX-License-Identifier: GPL-3.0-or-later

const PERCENT = { c: 'Ø', d: '°', p: '±', '%': '%' };

function decodePercent(s) {
  if (!s.includes('%%')) return s;
  return s.replace(/%%(\d{3}|[a-z%])/gi, (whole, code) => {
    if (code.length === 3) return String.fromCharCode(parseInt(code, 10));
    const k = code.toLowerCase();
    if (PERCENT[k]) return PERCENT[k];
    return 'ouk'.includes(k) ? '' : whole;   // over / under / strike-through switches
  });
}

function decodeUnicode(s) {
  if (!s.includes('\\U+')) return s;
  return s.replace(/\\U\+([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/** Single-line TEXT, ATTRIB, ATTDEF: only %% codes and \U+XXXX are special. */
export function cleanText(raw) {
  if (raw == null) return '';
  return decodePercent(decodeUnicode(String(raw))).trim();
}

/** MTEXT: one pass over the string, so an escaped "\\P" is never mistaken for a line break. */
export function cleanMText(raw) {
  if (raw == null) return '';
  const s = decodeUnicode(String(raw));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '{' || ch === '}') continue;
    if (ch === '^') {
      const n = s[i + 1];
      if (n === 'I') { out += ' '; i++; } else if (n === 'J') { out += '\n'; i++; } else if (n === 'M') i++;
      else { out += '^'; if (n === ' ') i++; }
      continue;
    }
    if (ch !== '\\') { out += ch; continue; }
    const c = s[++i];
    if (c === undefined) break;
    if (c === 'P' || c === 'N' || c === 'X') out += '\n';
    else if (c === '~') out += ' ';
    else if (c === '\\' || c === '{' || c === '}') out += c;
    else if ('LlOoKk'.includes(c)) continue;
    else if (c === 'S') {
      const end = s.indexOf(';', i);
      const body = s.slice(i + 1, end < 0 ? s.length : end);
      const m = /^(.*?)[/#^](.*)$/s.exec(body);
      const top = m ? m[1].trim() : body;
      const bottom = m ? m[2].trim() : '';
      out += top && bottom ? `${top}/${bottom}` : top || bottom;
      i = end < 0 ? s.length : end;
    } else if ('ACcFfHQTWpM'.includes(c)) {
      const end = s.indexOf(';', i);
      if (end < 0) break;
      i = end;
    } else out += c;
  }
  return decodePercent(out).replace(/[ \t]+\n/g, '\n').trim();
}

/** Greedy word wrap. Without font metrics it only breaks lines that are clearly too wide. */
export function wrapText(text, maxWidth, height) {
  if (!(maxWidth > 0) || !(height > 0)) return text;
  const limit = Math.max(4, Math.floor((maxWidth * 1.15) / (height * 0.62)));
  if (text.length <= limit) return text;
  return text.split('\n').map((line) => {
    if (line.length <= limit) return line;
    const rows = [];
    let row = '';
    for (const word of line.split(' ')) {
      if (row && row.length + 1 + word.length > limit) { rows.push(row); row = word; } else row = row ? `${row} ${word}` : word;
    }
    rows.push(row);
    return rows.join('\n');
  }).join('\n');
}
