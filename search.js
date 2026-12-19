// Finds teams and regions from what was typed: numbers, names, initials, and near misses.

const ODD = { "ø": "o", "ß": "ss", "æ": "ae", "œ": "oe", "ł": "l", "đ": "d", "ı": "i" };
// lower case, accents off, so "equipe" finds "Équipe"; any alphabet's letters are kept
const fold = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[øßæœłđı]/g, (c) => ODD[c]);
const plain = (s) => fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// how many edits apart two short words are (a swap of neighbours is one), giving up past max
function apart(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = null, row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(row[j] + 1, now[j - 1] + 1, row[j - 1] + same);
      if (before && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2] + 1);
      now.push(d);
      if (d < least) least = d;
    }
    if (least > max) return max + 1;
    before = row;
    row = now;
  }
  return row[b.length];
}

// a typed word against one word of a name: 100 the same, 80 its start, 50 inside it, 25 a near miss
function word(t, w) {
  if (w === t) return 100;
  if (w.startsWith(t)) return 80;
  if (t.length >= 3 && w.includes(t)) return 50; // two letters inside a word match nearly everything
  if (t.length >= 3) {
    const slack = t.length <= 5 ? 1 : 2;
    if (apart(t, w.slice(0, t.length), slack) <= slack || apart(t, w, slack) <= slack) return 25;
  }
  return 0;
}

// how well q fits a thing with a number, a name and extra words (a city, a code); 0 is no match
export function score(q, number, name, extra = "") {
  const typed = plain(q);
  if (!typed) return 0;
  const tokens = typed.split(" ");
  const num = number == null ? "" : String(number);
  const nm = plain(name), words = nm ? nm.split(" ") : [];
  const more = plain(extra), others = more ? more.split(" ") : [];
  const joined = words.join(""); // "glutenfree" and "moe365" are typed without the space
  let best = 0;
  if (num && tokens.length === 1 && /^\d+$/.test(typed)) {
    if (num === typed) best = 1000;
    else if (num.startsWith(typed)) best = 900 - (num.length - typed.length);
    else if (num.includes(typed)) best = 600;
    else if (typed.length >= 3 && Math.abs(num.length - typed.length) <= 1 && apart(typed, num, 1) <= 1) best = 300;
  }
  // every typed word has to land somewhere
  let total = 0, missed = false;
  for (const t of tokens) {
    let got = Math.max(0, ...words.map((w) => word(t, w)));
    if (num && /^\d+$/.test(t) && num.startsWith(t)) got = Math.max(got, 90);
    if (t.length >= 4 && got < 70) {
      if (joined.startsWith(t) || (joined + num).startsWith(t)) got = 70;
      else if (joined.includes(t)) got = Math.max(got, 45);
    }
    if (!got) got = Math.max(0, ...others.map((w) => word(t, w)).filter((x) => x >= 50)) * 0.6; // no near misses on the extra words
    if (!got) {
      missed = true;
      break;
    }
    total += got;
  }
  if (!missed) {
    let s = 400 + (total / tokens.length) * 3;
    if (nm === typed) s += 250;
    else if (nm.startsWith(typed)) s += 150;
    best = Math.max(best, s);
  }
  // initials: "cm" finds Creative Minds
  if (tokens.length === 1 && typed.length >= 2 && words.length >= 2 && words.map((w) => w[0]).join("").startsWith(typed)) best = Math.max(best, 560);
  return best;
}

// the best matches first; ties keep the order the list came in
export function find(q, items, read, limit = 8) {
  const out = [];
  items.forEach((item, i) => {
    const s = score(q, ...read(item));
    if (s > 0) out.push([s, i, item]);
  });
  return out.sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, limit).map((x) => x[2]);
}

// text with the typed parts in bold, safe to put in a page
export function bold(text, q) {
  const s = String(text);
  // the folded text, and where each of its characters came from
  let hay = "";
  const from = [];
  let at = 0;
  for (const ch of s) {
    for (const f of fold(ch)) {
      hay += f;
      from.push(at);
    }
    at += ch.length;
  }
  from.push(s.length);
  const spans = [];
  for (const t of plain(q).split(" ").filter(Boolean)) {
    const i = hay.indexOf(t);
    if (i >= 0) spans.push([from[i], from[i + t.length]]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let out = "", done = 0;
  for (const [a, b] of spans) {
    if (a < done || b <= a) continue;
    out += esc(s.slice(done, a)) + `<b>${esc(s.slice(a, b))}</b>`;
    done = b;
  }
  return out + esc(s.slice(done));
}
