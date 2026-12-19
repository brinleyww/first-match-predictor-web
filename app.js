import { fetchSeason, fetchTeams, played } from "./data.js";
import { Board, allianceCount, captainPlan, eventOdds, finalOrder, forecast, leagueMatches, links, read } from "./draft.js";
import { build, call, plusMinus, scoreRange, winRange } from "./model.js";
import { PLACES, REGIONS, placeOf } from "./regions.js";
import { downloads, notes, settings } from "./store.js";

const top = document.getElementById("top");
const page = document.getElementById("page");
const tabs = [...document.querySelectorAll("#tabs a")];

// what's loaded: region, season, teams (number -> {name, city}), events, model, matches, phases, played, ranked
let S = null;
let busy = "";
const SHEETS = ["team", "region", "event"];
let failed = "";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (p) => (p < 0.01 ? "<1%" : p > 0.99 ? ">99%" : `${Math.round(p * 100)}%`);
const me = () => settings.get("me");
const nameOf = (t) => (S.teams.get(t) || {}).name || "";

function season() {
  const now = new Date();
  return now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1; // a season starts in September
}

// ---- loading ----

async function load(region, refresh = false) {
  const year = season();
  busy = `Getting ${REGIONS[region] || region}...`;
  failed = "";
  show();
  try {
    const want = [[`${region}_${year - 1}`, () => fetchSeason(region, year - 1), false],
                  [`${region}_${year}`, () => fetchSeason(region, year), refresh],
                  [`${region}_teams`, () => fetchTeams(region), refresh]];
    const got = await Promise.all(want.map(async ([key, get, again]) => {
      let v = again ? null : await downloads.get(key);
      if (!v) {
        v = { when: Date.now(), data: await get() };
        await downloads.set(key, v);
      }
      return v;
    }));
    const [last, now, teams] = got;
    const rookies = (y) => new Set(teams.data.filter((t) => t.rookieYear === y).map((t) => t.number));
    const built = build([{ matches: played(year - 1, last.data), rookies: rookies(year - 1) },
                         { matches: played(year, now.data), rookies: rookies(year) }]);
    const ranked = [...built.played.keys()].sort((a, b) => built.model.strength(b) - built.model.strength(a));
    S = { region, season: year, when: now.when, events: new Map(now.data.map((e) => [e.code, e])),
          teams: new Map(teams.data.map((t) => [t.number, t])), ranked, ...built };
    settings.set("region", region);
  } catch (e) {
    failed = navigator.onLine === false
      ? "You're offline and this region isn't on the phone yet. Connect once to download it."
      : `Couldn't get the matches (${e.message}). Check the connection and try again.`;
  }
  busy = "";
  show();
}

// ---- top bar ----

function ago(when) {
  const h = (Date.now() - when) / 3600000;
  if (h < 1) return "updated just now";
  if (h < 24) return `updated ${Math.round(h)} h ago`;
  return `updated ${Math.round(h / 24)} d ago`;
}

function bar(route) {
  if (SHEETS.includes(route[0])) {
    top.innerHTML = `<button class="back" data-do="back"><span aria-hidden="true">&lsaquo;</span> Back</button>`;
    return;
  }
  const where = S ? `${esc(REGIONS[S.region] || S.region)} <small>${S.season}, ${ago(S.when)}</small>` : "FIRST Match Predictor";
  top.innerHTML = `<button class="where" data-do="region">${where}</button>` +
    (S ? `<button class="plain" data-do="update"${busy ? " disabled" : ""}>${busy ? "Updating..." : "Update"}</button>` : "");
}

// ---- rankings ----

let query = "";

let opened = null; // the team whose row is open

function rankRows() {
  const q = query.trim().toLowerCase();
  const rows = S.ranked.map((t, i) => [t, i + 1]).filter(([t]) => !q || String(t).includes(q) || nameOf(t).toLowerCase().includes(q));
  if (!rows.length) return `<p class="legend">No team in ${esc(REGIONS[S.region])} matches "${esc(query)}".</p>`;
  return `<ol class="rows">` + rows.map(([t, place]) => `
    <li id="t${t}" class="${t === me() ? "mine" : ""}${t === opened ? " open" : ""}"><button class="row" data-do="open" data-team="${t}" aria-expanded="${t === opened}">
      <span class="place num">${place}</span>
      <span class="team num">${t}</span>
      <span class="name">${esc(nameOf(t))}</span>
      <span class="rating num">${S.model.strength(t).toFixed(1)}<small>&plusmn;${plusMinus(S.model, t).toFixed(1)}</small></span>
    </button>${t === opened ? `<div class="drop">${teamBody(t, 5)}</div>` : ""}</li>`).join("") + `</ol>`;
}

// the strip at the top of Rankings: your team, or where to type it
function myBar() {
  const t = me();
  if (!t) {
    return `<form class="mybar" id="setme"><label for="mynum">Your team</label>
      <input id="mynum" inputmode="numeric" pattern="[0-9]*" maxlength="5" placeholder="Team number" autocomplete="off">
      <button class="plain">Save</button>
      <p>It gets highlighted everywhere, and Match and Alliance start from it.</p></form>`;
  }
  const place = S.ranked.indexOf(t) + 1;
  return `<div class="mybar"><span>Your team</span>
    <button class="mine-go" data-do="showme"><mark class="num">${t}</mark> ${esc(nameOf(t))}<small>${place ? `${place}${ordinal(place)} of ${S.ranked.length}, rated ${S.model.strength(t).toFixed(1)}` : `hasn't played in ${esc(REGIONS[S.region])} this season`}</small></button>
    <button class="plain" data-do="unme">Change</button></div>`;
}

function setMe(value) {
  const t = Number(String(value).replace(/\D/g, ""));
  if (!t) return false;
  settings.set("me", t);
  return true;
}

function refreshList() {
  document.getElementById("list").innerHTML = rankRows();
  if (opened !== null && document.getElementById("note")) wireNotes(opened, document.getElementById("list"));
}

function rankings() {
  page.innerHTML = `
    ${myBar()}
    <div class="search"><input type="search" id="q" placeholder="Team number or name" value="${esc(query)}" aria-label="Find a team"></div>
    <div id="list"></div>
    <p class="legend">Tap a team to open it. Rating is the points a team adds to its alliance in a match, not counting penalties. &plusmn; is how far off it could be, 4 times out of 5.
    ${S.matches.length} matches, ${S.ranked.length} teams.</p>`;
  refreshList();
  document.getElementById("q").addEventListener("input", (e) => {
    query = e.target.value;
    refreshList();
  });
  const form = document.getElementById("setme");
  if (form) form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!setMe(document.getElementById("mynum").value)) return;
    show();
    toast(S.played.has(me()) ? `${me()} is your team now.` : `${me()} is saved, but it hasn't played in ${REGIONS[S.region]} this season.`);
  });
}

// ---- match ----

function matchTeams() {
  const m = settings.get("match", { red: ["", ""], blue: ["", ""] });
  if (me() && ![...m.red, ...m.blue].some(Boolean)) m.red[0] = String(me()); // an empty match starts with your team
  return m;
}

function predict() {
  const m = matchTeams();
  const red = m.red.map(Number), blue = m.blue.map(Number);
  for (const side of ["red", "blue"]) m[side].forEach((v, i) => {
    document.getElementById(`${side}${i}who`).textContent = v ? nameOf(Number(v)) || (S.played.has(Number(v)) || S.ranked.some((t) => String(t).startsWith(v)) ? "" : "hasn't played here this season") : "";
  });
  const out = document.getElementById("result");
  const all = [...red, ...blue];
  if (all.some((t) => !Number.isInteger(t) || t <= 0)) {
    out.innerHTML = `<p class="legend">Type two teams on each side.</p>`;
    return;
  }
  if (new Set(all).size < 4) {
    out.innerHTML = `<p class="legend">The same team is in there twice.</p>`;
    return;
  }
  const [r, rLo, rHi] = scoreRange(S.model, red);
  const [b, bLo, bHi] = scoreRange(S.model, blue);
  const [p, pLo, pHi] = winRange(S.model, red, blue);
  const redFav = p >= 0.5;
  const [chance, lo, hi] = redFav ? [p, pLo, pHi] : [1 - p, 1 - pHi, 1 - pLo];
  const [trust, how] = call(S.model, p, REGIONS[S.region] || S.region);
  const range = Math.round(hi * 100) - Math.round(lo * 100) >= 4 ? ` <span class="quiet">(${Math.round(lo * 100)}&ndash;${Math.round(hi * 100)})</span>` : "";
  const rough = all.filter((t) => (S.played.get(t) || 0) < 5).map((t) => {
    const n = S.played.get(t) || 0;
    return n ? `${t} has only played ${n} ${n === 1 ? "match" : "matches"}, so its rating is still rough.` : `${t} hasn't played this season, its rating is a guess.`;
  });
  out.innerHTML = `
    <div class="board">
      <div class="r"><div class="score num">${Math.round(r)}</div><div class="range">usually ${Math.round(rLo)}&ndash;${Math.round(rHi)}</div></div>
      <div class="b"><div class="score num">${Math.round(b)}</div><div class="range">usually ${Math.round(bLo)}&ndash;${Math.round(bHi)}</div></div>
    </div>
    <div class="chance" role="img" aria-label="Red ${pct(p)}, blue ${pct(1 - p)}"><i style="width:${(p * 100).toFixed(1)}%"></i></div>
    <div class="verdict">
      <div class="who ${redFav ? "red" : "blue"}">${redFav ? "Red" : "Blue"} wins ${pct(chance)}${range} of the time</div>
      <p class="trust" style="color:inherit;font-size:16px"><b>${trust}.</b> ${esc(how)}</p>
      ${rough.map((x) => `<p>${esc(x)}</p>`).join("")}
      <p>Scores are without penalties.</p>
    </div>
    <div class="actions"><button class="plain" data-do="swap">Swap sides</button><button class="plain" data-do="clear">Clear</button></div>`;
}

function match() {
  const m = matchTeams();
  const side = (name, label) => `
    <div class="side ${name}"><h2>${label}</h2>
      ${[0, 1].map((i) => `<input inputmode="numeric" pattern="[0-9]*" maxlength="5" id="${name}${i}" value="${esc(m[name][i])}" aria-label="${label} team ${i + 1}" placeholder="Team" enterkeyhint="${name === "blue" && i ? "done" : "next"}" autocomplete="off">
        <span class="who" id="${name}${i}who"></span>`).join("")}
    </div>`;
  page.innerHTML = `<div class="sides">${side("red", "Red")}${side("blue", "Blue")}</div><div id="suggest"></div><div id="result"></div>`;
  const boxes = [...page.querySelectorAll(".side input")];
  // teams whose number starts with what's typed, to tap instead of finishing the number
  const suggest = (el) => {
    const typed = el.value, box = document.getElementById("suggest");
    const hits = typed && !S.played.has(Number(typed)) ? S.ranked.filter((t) => String(t).startsWith(typed)).slice(0, 5) : [];
    box.innerHTML = hits.map((t) => `<button class="hit" data-do="fill" data-side="${el.id.slice(0, -1)}" data-i="${el.id.slice(-1)}" data-team="${t}">
      <b class="num">${t}</b><span>${esc(nameOf(t))}</span></button>`).join("");
  };
  boxes.forEach((el, k) => {
    el.addEventListener("input", () => {
      const now = matchTeams();
      el.value = el.value.replace(/\D/g, "");
      now[el.id.slice(0, -1)][Number(el.id.slice(-1))] = el.value;
      settings.set("match", now);
      suggest(el);
      predict();
    });
    el.addEventListener("focus", () => suggest(el));
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (boxes[k + 1] || el).focus();
      if (e.key === "Enter" && !boxes[k + 1]) el.blur();
    });
  });
  predict();
}

// ---- team ----

// everything about a team under its name: numbers, buttons, notes and its last matches
function teamBody(t, limit) {
  const info = S.teams.get(t) || {};
  const n = S.played.get(t) || 0;
  const ph = S.phases.strength(t);
  const note = notes.get(t);
  const mine = S.matches.filter((m) => m.red.includes(t) || m.blue.includes(t)).reverse().slice(0, limit);
  const rows = mine.map((m) => {
    const side = m.red.includes(t) ? "red" : "blue", other = side === "red" ? "blue" : "red";
    const diff = m[side + "Total"] - m[other + "Total"];
    const partner = m[side].find((x) => x !== t);
    const ev = S.events.get(m.event);
    return `<tr><td class="res">${diff > 0 ? "W" : diff < 0 ? "L" : "T"}</td>
      <td>with <a href="#team/${partner}">${partner}</a> against ${m[other].map((x) => `<a href="#team/${x}">${x}</a>`).join(", ")}
        <div class="quiet">${esc(ev ? ev.name : m.event)}, ${m.level === "Quals" ? "Q" + m.id : "playoffs"}</div></td>
      <td class="sc num"><span class="${side}">${m[side + "Total"]}</span>&ndash;<span class="${other}">${m[other + "Total"]}</span></td></tr>`;
  }).join("");
  return `
    ${n ? `<div class="figures">
      <div><b class="num">${S.model.strength(t).toFixed(1)}</b><span>rating &plusmn;${plusMinus(S.model, t).toFixed(1)}</span></div>
      <div><b class="num">${ph.auto.toFixed(0)}</b><span>auto</span></div>
      <div><b class="num">${ph.tele.toFixed(0)}</b><span>teleop</span></div>
      <div><b class="num">${ph.end.toFixed(0)}</b><span>endgame</span></div>
    </div>` : `<p class="legend">${t} hasn't played in ${esc(REGIONS[S.region])} this season.</p>`}
    ${info.city && limit < 15 ? `<p class="legend" style="padding-bottom:0">${esc(info.city)}</p>` : ""}
    <div class="actions">
      <button class="plain" data-do="mine" data-team="${t}">${t === me() ? "Not my team" : "This is my team"}</button>
      <button class="plain" data-do="tomatch" data-team="${t}">Put in a match</button>
    </div>
    <div class="block"><h2>Your notes <small id="saved" class="quiet"></small></h2>
      <textarea class="box" id="note" rows="${limit < 15 ? 2 : 3}" placeholder="What you saw: auto, speed, what breaks">${esc(note.note)}</textarea>
      <div class="flags">
        <button class="plain" data-flag="want" aria-pressed="${note.flag === "want"}">Want</button>
        <button class="plain" data-flag="avoid" aria-pressed="${note.flag === "avoid"}">Avoid</button>
      </div>
    </div>
    ${rows ? `<div class="block"><h2>${n > limit ? `Last ${limit} of ${n} matches` : "Matches"}</h2><table class="played">${rows}</table>
      ${n > limit && limit < 15 ? `<p class="more"><a href="#team/${t}">See more of ${t}'s matches</a></p>` : ""}</div>` : ""}`;
}

function wireNotes(t, root) {
  const save = (flag) => {
    notes.set(t, document.getElementById("note").value.trim(), flag);
    document.getElementById("saved").textContent = "saved on this phone";
  };
  document.getElementById("note").addEventListener("input", () => save(notes.get(t).flag));
  root.querySelectorAll("[data-flag]").forEach((b) => b.addEventListener("click", () => {
    const flag = notes.get(t).flag === b.dataset.flag ? "" : b.dataset.flag;
    save(flag);
    root.querySelectorAll("[data-flag]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.flag === flag));
  }));
}

function teamPage(t) {
  const info = S.teams.get(t) || {};
  const n = S.played.get(t) || 0;
  const place = S.ranked.indexOf(t) + 1;
  page.innerHTML = `
    <div class="team-head">
      <span class="number num">${t === me() ? `<mark>${t}</mark>` : t}</span>
      <div class="name">${esc(info.name || "Not in the team list")}</div>
      <div class="quiet">${esc(info.city || "")}${n ? `${info.city ? ", " : ""}${place}${ordinal(place)} of ${S.ranked.length} in ${esc(REGIONS[S.region])}` : ""}</div>
    </div>${teamBody(t, 15)}`;
  wireNotes(t, page);
}

function ordinal(n) {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th";
}

// ---- notes ----

function notesPage() {
  const all = Object.entries(notes.all).map(([t, v]) => [Number(t), v]).sort((a, b) => a[0] - b[0]);
  if (!all.length) {
    page.innerHTML = `<div class="empty"><h1>No notes yet</h1><p>Open a team from Rankings and write down what you see in the pits or from the stands. Notes stay on this phone.</p></div>`;
    return;
  }
  page.innerHTML = `<ol class="rows">` + all.map(([t, v]) => `
    <li${t === me() ? ' class="mine"' : ""}><a class="row" href="#team/${t}" style="grid-template-columns:78px 1fr auto">
      <span class="team num">${t}</span>
      <span class="name">${esc(v.note || nameOf(t))}</span>
      <span class="quiet">${v.flag ? esc(v.flag) : ""}</span>
    </a></li>`).join("") + `</ol>`;
}

// ---- alliance selection ----

// the event that's open: key, event, pool, board, ahead (seed forecast), source, log, seat, odds, plan
let A = null;

function eventTeams(e) {
  const out = new Set((e.teams || []).map((t) => t.teamNumber));
  if (!out.size) for (const m of e.matches || []) for (const t of m.teams) out.add(t.teamNumber);
  return [...out].sort((a, b) => a - b);
}

const day = (iso) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const kind = (type) => (type || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/ ([A-Z])/g, (m, c) => " " + c.toLowerCase());

// the event to open first: the one you picked, or the closest one your team is at
function currentEvent() {
  const saved = settings.get("event", {})[S.region];
  if (saved && S.events.has(saved)) return saved;
  const now = Date.now();
  const all = [...S.events.values()].filter((e) => eventTeams(e).length >= 4);
  const mine = all.filter((e) => eventTeams(e).includes(me()));
  const away = (e) => Math.abs(Date.parse(e.start) - now);
  const best = (mine.length ? mine : all).sort((a, b) => away(a) - away(b))[0];
  return best ? best.code : null;
}

function savedPicks(code, log) {
  const all = settings.get("picks", {});
  if (log === undefined) return all[code] || [];
  if (log.length) all[code] = log;
  else delete all[code];
  settings.set("picks", all);
}

function openEvent(code) {
  const key = `${S.region}|${S.when}|${code}`;
  if (A && A.key === key) return;
  const event = S.events.get(code);
  const pool = eventTeams(event);
  A = { key, event, pool, board: null, log: [], seat: null, said: "" };
  const n = allianceCount(pool.length);
  if (pool.length < 2 * n || pool.length < 4) return;
  const base = event.type === "LeagueTournament" ? leagueMatches(S.events.values()) : null;
  const ahead = forecast(S.model, event, pool, S.matches, base);
  let order, source;
  if (ahead) {
    order = ahead.order;
    source = ahead.left === null ? "Seeds are predicted with random schedules, the match schedule isn't out yet."
      : `Seeds are predicted from the ${ahead.played} quals matches played and the ${ahead.left} still to play.`;
  } else {
    const done = read(event.matches || []).done;
    order = finalOrder(pool, done, base, (t) => S.model.strength(t));
    source = !done.size ? "Seeds are guessed from the ratings."
      : base ? "Seeds are from league results: each team's best 10 league meet matches and this event."
      : "Seeds are from the quals rankings.";
  }
  const board = new Board(order, n, 1, undefined, links(S.matches, code, order, (t) => (S.teams.get(t) || {}).city));
  for (const [team, k] of savedPicks(code)) {
    if (!order.includes(team) || k >= n || board.cant(team, k)) break;
    board.pick(team, k);
    A.log.push([team, k]);
  }
  Object.assign(A, { board, ahead, source });
}

function workOut() {
  const stamp = `${A.log.length}|${me()}`;
  if (A.stamp === stamp) return;
  const orders = A.ahead && !A.board.picksMade() ? A.ahead.orders : null;
  A.odds = eventOdds(S.model, A.board, { orders });
  A.plan = A.board.order.includes(me()) ? captainPlan(S.model, A.board, me()) : null;
  A.stamp = stamp;
}

function record(team) {
  const k = A.seat ?? A.board.turn();
  if (k === null) return;
  A.said = A.board.cant(team, k) || "";
  if (!A.said) {
    A.board.pick(team, k);
    A.log.push([team, k]);
    savedPicks(A.event.code, A.log);
    A.seat = null;
  }
  alliancePage();
  if (!A.said) toast(`Alliance ${k + 1} picked ${team}.`, "undo");
}

function undoPick() {
  A.board.undo();
  A.log.pop();
  savedPicks(A.event.code, A.log);
  A.seat = null;
  A.said = "";
  alliancePage();
  document.getElementById("toast").hidden = true;
}

function restart() {
  savedPicks(A.event.code, []);
  A = null;
  alliancePage();
}

const marked = (t) => (t === me() ? `<mark>${t}</mark>` : t);
const span = (lo, hi) => (Math.round(hi * 100) - Math.round(lo * 100) >= 4 ? ` <span class="quiet">(${Math.round(lo * 100)}&ndash;${Math.round(hi * 100)})</span>` : "");

function yours() {
  const t = me(), b = A.board;
  if (!t) return `<p class="legend">Open your team from Rankings and mark it as yours to see your best picks here.</p>`;
  if (!b.order.includes(t)) return `<p class="legend">${t} isn't at this event.</p>`;
  const lines = [];
  const on = b.where(t);
  if (A.ahead && !b.picksMade()) {
    const s = A.ahead.teams.get(t);
    const where = s.low === s.high ? `${s.low}${ordinal(s.low)}` : `${s.low}${ordinal(s.low)} to ${s.high}${ordinal(s.high)}`;
    lines.push(`Quals aren't over. ${t} should seed ${where}, and is a captain ${pct(s.captain)} of the time.`);
  } else if (on !== null) {
    lines.push(b.alliances[on][0] === t ? `${t} is the captain of alliance ${on + 1}.` : `${t} is on alliance ${on + 1}.`);
  } else {
    lines.push(`${t} is seed ${b.order.indexOf(t) + 1}.`);
  }
  const [w, lo, hi] = A.odds.team.get(t);
  lines.push(`It wins the event ${pct(w)}${span(lo, hi)} of the time, counting every way selection could go.`);
  const picked = A.odds.picked.get(t);
  if (picked >= 0.005 && (on === null || b.alliances[on].length === 1)) {
    const by = A.odds.by.get(t);
    lines.push(`It gets picked ${pct(picked)} of the time, most often by alliance ${by.indexOf(Math.max(...by)) + 1}.`);
  }
  let options = "";
  if (A.plan && A.plan.options.length) {
    lines.push(`It picks as a captain ${pct(A.plan.turn)} of the time. Then these are the best picks.`);
    options = `<div class="cols"><span>pick</span><span>you win the event</span></div><ol class="rows">` + A.plan.options.map((o) => `
      <li><a class="row cand" href="#team/${o.team}">
        <span class="team num">${o.team}</span>
        <span class="name">${esc(nameOf(o.team))}<small>${flagged(o.team)}still there ${pct(o.left)} of the time</small></span>
        <span class="rating num">${o.win < 0.1 ? (o.win * 100).toFixed(1) + "%" : pct(o.win)}</span>
      </a></li>`).join("") + `</ol>`;
  }
  return `<div class="block yours">${lines.map((x) => `<p>${x}</p>`).join("")}</div>${options}`;
}

function flagged(t) {
  const f = notes.get(t).flag;
  return f ? `<b>${f === "want" ? "Want" : "Avoid"}.</b> ` : "";
}

function alliancePage() {
  const code = currentEvent();
  if (!code) {
    page.innerHTML = `<div class="empty"><h1>No events with a team list yet</h1><p>Events show up here once FTCScout has their teams. Tap Update when you're online.</p></div>`;
    return;
  }
  openEvent(code);
  const e = A.event, b = A.board;
  const head = `<button class="event" data-do="events"><b>${esc(e.name)}</b><small>${day(e.start)}, ${kind(e.type)}, ${A.pool.length} teams</small><span>Change</span></button>`;
  if (!b) {
    page.innerHTML = head + `<p class="legend">${A.pool.length ? `${A.pool.length} teams isn't enough for alliance selection.` : "FTCScout has no team list for this event yet. Tap Update when you're online."}</p>`;
    return;
  }
  workOut();
  const o = A.odds;
  const turn = b.turn();
  const seat = A.seat ?? turn;
  const hypothetical = A.ahead && !b.picksMade();
  const rows = o.final.map((a, k) => `
    <li class="al${k === turn && !hypothetical ? " now" : ""}">
      <span class="place num">${k + 1}</span>
      <span class="who num">${a.map((t, x) => `<a href="#team/${t}"${x && o.predicted.has(t) ? ' class="likely"' : ""}>${marked(t)}</a>`).join('<i>+</i>')}
        <small>${Math.round(o.power[k])} points${k === turn && !hypothetical ? ", picking now" : ""}</small></span>
      <span class="win num">${pct(o.chances[k][0])}</span>
    </li>`).join("");
  // a captain can pick a captain below it, then everyone below moves up
  const caps = seat === null ? [] : b.alliances.slice(seat + 1).filter((a) => a.length === 1).map((a) => a[0]);
  const left = [...caps, ...b.available()];
  const avail = left.map((t) => {
    const s = A.ahead && A.ahead.teams.get(t);
    const seed = hypothetical && s ? (s.low === s.high ? `seed ${s.low}` : `seed ${s.low} to ${s.high}`) : `rated ${S.model.strength(t).toFixed(1)}`;
    return `<li${t === me() ? ' class="mine"' : ""}><div class="row free">
      <span class="place num">${b.order.indexOf(t) + 1}</span>
      <a class="team num" href="#team/${t}">${t}</a>
      <a class="name" href="#team/${t}">${esc(nameOf(t))}<small>${flagged(t)}${caps.includes(t) ? `captain ${b.where(t) + 1}, ` : ""}${seed}, picked ${pct(o.picked.get(t))}</small></a>
      ${seat !== null ? `<button class="plain" data-do="pick" data-team="${t}" aria-label="Alliance ${seat + 1} picks ${t}">Pick</button>` : ""}
    </div></li>`;
  }).join("");
  const picking = seat === null ? `<p class="legend">Every alliance is full.</p>` : `
    <div class="seats"><span>Picking for alliance</span>${b.alliances.map((a, k) =>
      `<button class="plain" data-do="seat" data-k="${k}" aria-pressed="${k === seat}"${a.length >= b.size ? " disabled" : ""}>${k + 1}</button>`).join("")}</div>`;
  page.innerHTML = `${head}
    <p class="legend">${A.source}${hypothetical ? " These are the likeliest captains." : ""}</p>
    <div class="cols"><span>Alliance</span><span>wins the event</span></div>
    <ol class="rows">${rows}</ol>
    <p class="legend">Grey teams are the likeliest picks that haven't been made yet. If a captain picks a captain below it, everyone below moves up. Points are what the alliance should score in a match.</p>
    <div class="block-head"><h2>Your team</h2></div>
    ${yours()}
    <div class="block-head"><h2>Still available, ${left.length} teams</h2></div>
    ${picking}
    ${A.said ? `<p class="error">${esc(A.said)}</p>` : ""}
    ${A.log.length ? `<div class="actions"><button class="plain" data-do="undo">Undo ${A.log[A.log.length - 1][0]}</button><button class="plain" data-do="restart">Start over</button></div>` : ""}
    <ol class="rows">${avail}</ol>
    <p class="legend">Teams are in seed order. Tap Pick when a team is chosen and everything above updates.</p>`;
}

function eventPage() {
  const all = [...S.events.values()].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || (a.name < b.name ? -1 : 1));
  const open = currentEvent();
  page.innerHTML = all.map((e) => {
    const teams = eventTeams(e);
    return `<button class="pick ev" data-event="${esc(e.code)}"${e.code === open ? ' aria-current="true"' : ""}>
      <span class="quiet num">${day(e.start)}</span>
      <span>${teams.includes(me()) ? `<mark>${esc(e.name)}</mark>` : esc(e.name)}<small>${kind(e.type)}${teams.length ? `, ${teams.length} teams` : ", no team list yet"}</small></span>
    </button>`;
  }).join("") || `<p class="legend">No events in ${esc(REGIONS[S.region])} this season yet.</p>`;
  const cur = page.querySelector("[aria-current]");
  if (cur) cur.scrollIntoView({ block: "center" });
}

// ---- region picker ----

function regionPage(first) {
  let place = placeOf((S && S.region) || settings.get("region") || "USWA");
  const count = (p) => Object.keys(REGIONS).filter((c) => placeOf(c) === p).length;
  page.innerHTML = `
    ${first ? `<div class="empty" style="padding-bottom:8px"><h1>Where do you compete?</h1><p>It downloads this season and last season for that region, about 2 MB, and works offline after that.</p></div>
      <div class="where-row" style="padding-bottom:0"><input id="firstme" inputmode="numeric" pattern="[0-9]*" maxlength="5" placeholder="Your team number (you can skip this)" value="${me() || ""}" autocomplete="off" aria-label="Your team number"></div>` : ""}
    <div class="where-row">
      <select id="place" aria-label="Country or continent">${PLACES.map((p) => `<option value="${p}"${p === place ? " selected" : ""}>${p} (${count(p)})</option>`).join("")}</select>
      <input type="search" id="rq" placeholder="or search every region" aria-label="Find a region">
    </div>
    <div id="regions"></div>`;
  const fill = () => {
    const q = document.getElementById("rq").value.trim().toLowerCase();
    const rows = Object.entries(REGIONS).filter(([c, n]) => (q ? n.toLowerCase().includes(q) || c.toLowerCase().includes(q) : placeOf(c) === place));
    document.getElementById("regions").innerHTML = rows.map(([c, n]) => `<button class="pick" data-region="${c}"${S && c === S.region ? ' aria-current="true"' : ""}>
      ${esc(n)}<small>${q ? esc(placeOf(c)) : c}</small></button>`).join("") || `<p class="legend">No region by that name.</p>`;
  };
  fill();
  document.getElementById("place").addEventListener("change", (e) => {
    place = e.target.value;
    document.getElementById("rq").value = "";
    fill();
  });
  document.getElementById("rq").addEventListener("input", fill);
  const mine = document.getElementById("firstme");
  if (mine) mine.addEventListener("input", () => setMe(mine.value) || settings.set("me", null));
}

// ---- routing ----

// a short message above the tabs, with a way to take the action back
let toastTimer = 0;
function toast(text, undo) {
  const el = document.getElementById("toast");
  el.innerHTML = `<span>${esc(text)}</span>` + (undo ? `<button data-do="${undo}">Undo</button>` : "");
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), undo ? 6000 : 2500);
}

// where each screen was scrolled to, so coming back to a list doesn't start at the top
const scrolls = {};
let shown = null;

function show() {
  const key = location.hash || "#rankings";
  if (shown !== null && key !== shown) scrolls[shown] = window.scrollY;
  const route = (location.hash.slice(1) || "rankings").split("/");
  const sheet = SHEETS.includes(route[0]);
  document.body.classList.toggle("sheet", sheet || !S);
  tabs.forEach((a) => (a.getAttribute("href") === "#" + route[0] ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  bar(route);
  if (busy && !S) {
    page.innerHTML = `<p class="busy">${esc(busy)}</p>`;
    return;
  }
  if (route[0] === "region" || !S) {
    regionPage(!S);
    if (failed) page.insertAdjacentHTML("afterbegin", `<p class="error">${esc(failed)}</p>`);
    return;
  }
  if (route[0] === "team") teamPage(Number(route[1]));
  else if (route[0] === "match") match();
  else if (route[0] === "notes") notesPage();
  else if (route[0] === "alliance") alliancePage();
  else if (route[0] === "event") eventPage();
  else rankings();
  if (failed) page.insertAdjacentHTML("afterbegin", `<p class="error">${esc(failed)}</p>`);
  if (key !== shown) {
    if (route[0] !== "event") window.scrollTo(0, route[0] === "team" ? 0 : scrolls[key] || 0);
    document.getElementById("toast").hidden = true;
  }
  shown = key;
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-do], [data-region], [data-event]");
  if (!el) return;
  if (el.dataset.region) {
    location.hash = "#rankings";
    load(el.dataset.region);
    return;
  }
  if (el.dataset.event) {
    settings.set("event", { ...settings.get("event", {}), [S.region]: el.dataset.event });
    location.hash = "#alliance";
    return;
  }
  const team = Number(el.dataset.team);
  switch (el.dataset.do) {
    case "open":
      opened = opened === team ? null : team;
      refreshList();
      if (opened !== null) document.getElementById("t" + team).scrollIntoView({ block: "nearest" });
      break;
    case "showme": {
      query = "";
      opened = me();
      show();
      const row = document.getElementById("t" + me());
      if (row) row.scrollIntoView({ block: "start" });
      else toast(`${me()} hasn't played in ${REGIONS[S.region]} this season.`);
      break;
    }
    case "unme": settings.set("me", null); show(); document.getElementById("mynum").focus(); break;
    case "back": history.length > 1 ? history.back() : (location.hash = "#rankings"); break;
    case "region": location.hash = "#region"; break;
    case "update": load(S.region, true); break;
    case "mine":
      settings.set("me", team === me() ? null : team);
      show();
      toast(team === me() ? `${team} is marked as your team.` : `${team} is no longer your team.`);
      break;
    case "tomatch": {
      const m = matchTeams();
      const slot = [["red", 0], ["red", 1], ["blue", 0], ["blue", 1]].find(([s, i]) => !m[s][i]) || ["red", 0];
      m[slot[0]][slot[1]] = String(team);
      settings.set("match", m);
      location.hash = "#match";
      setTimeout(() => toast(`${team} added to ${slot[0]}.`), 0);
      break;
    }
    case "swap": {
      const m = matchTeams();
      settings.set("match", { red: m.blue, blue: m.red });
      match();
      break;
    }
    case "events": location.hash = "#event"; break;
    case "pick": record(team); break;
    case "seat": A.seat = Number(el.dataset.k); alliancePage(); break;
    case "undo": undoPick(); break;
    case "restart": restart(); break;
    case "clear": settings.set("match", { red: ["", ""], blue: ["", ""] }); match(); break;
    case "fill": {
      const m = matchTeams();
      m[el.dataset.side][Number(el.dataset.i)] = String(team);
      settings.set("match", m);
      match();
      const next = [...page.querySelectorAll(".side input")].find((x) => !x.value);
      if (next) next.focus();
      break;
    }
  }
});

window.addEventListener("hashchange", show);
// iOS only shows a button's pressed look when something listens for touches
document.addEventListener("touchstart", () => {}, { passive: true });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {}); // some in-app browsers don't allow it, the app still works online

const start = settings.get("region");
if (start) load(start);
else show();
