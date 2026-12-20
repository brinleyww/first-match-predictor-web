import { fetchFrc, fetchSeason, fetchTeams, fetchWide, played } from "./data.js";
import { Board, FOURTH, PICK_STYLE, RULES, allianceCount, bracket, captainPlan, draftPoints, eventOdds, finalOrder, forecast, leagueMatches, links, qualPoints, read, setRules } from "./draft.js";
import { FRC_SETTINGS, build, call, erf, plusMinus, scoreRange, wideModel, winRange } from "./model.js";
import { PLACES, REGIONS, placeOf, useRegions } from "./regions.js";
import { bold, find } from "./search.js";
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
// team numbers with each team's name under it
const named = (list) => list.map((x) => `<span class="tn">${x === me() ? `<mark>${x}</mark>` : `<span class="n">${x}</span>`}<small>${esc(nameOf(x))}</small></span>`).join("");
const FLAGS = { want: "Want", unsure: "Unsure", avoid: "Avoid" };

// FTC or FRC: what the rules, the ratings and the wording go by
const PROGRAMS = {
  ftc: { name: "FTC", per: 2, picks: 1, style: PICK_STYLE, model: undefined, usual: undefined,
         rules: { plays: 2, fixed: 0, reset: true, qual: [7, 9], draft: 21, places: [40, 20, 10, 5] },
         points: "Advancement points", short: "AP",
         claim: "Predicts 88% of matches with Likely+ confidence correctly",
         what: "These decide who moves on to the next level.",
         whatif: [[0, "No award"], [60, "Inspire, 1st"], [30, "Inspire, 2nd"], [15, "Inspire, 3rd"], [12, "Another award, 1st"], [6, "Another award, 2nd"], [3, "Another award, 3rd"]] },
  frc: { name: "FRC", per: 3, picks: 2, style: null, model: FRC_SETTINGS, usual: [0.95, 0.85, 0.72, 0.57],
         rules: { plays: 3, fixed: 8, reset: false, qual: [10, 12], draft: 17, places: [30, 20, 13, 7] },
         points: "District points", short: "DP",
         claim: "Predicts 91% of matches with Likely+ confidence correctly",
         what: "District teams move on by these. A district championship counts three times as much, which isn't added here.",
         whatif: [[0, "No award"], [10, "Impact"], [8, "Engineering Inspiration or Rookie All Star"], [5, "Another award"]] },
};
const P = () => PROGRAMS[settings.program];
let frcIndex = null;

// switch everything over to the program in settings. For FRC the regions come with its data.
async function useProgram(fresh = false) {
  setRules(P().rules);
  notes.use(settings.program);
  const program = settings.program;
  if (program === "ftc") useRegions(null);
  else {
    let index = fresh ? null : frcIndex;
    if (!index) {
      try {
        index = await fetchFrc("index.json");
        if (index) await downloads.set("frc_index", index);
      } catch { /* offline, use the one on the phone */ }
      index ||= await downloads.get("frc_index");
    }
    frcIndex = index || null;
    useRegions(index ? index.regions : []);
  }
  // whole areas (World, All United States), from files a scheduled job builds
  let wide = fresh ? null : wides[program];
  if (!wide) {
    try {
      wide = await fetchWide(program, "index.json");
      if (wide) await downloads.set(`wide_${program}_index`, wide);
    } catch { /* offline */ }
    wide ||= await downloads.get(`wide_${program}_index`);
  }
  wides[program] = wide || null;
  for (const a of areas()) REGIONS["*" + a.code] = a.name;
}

const wides = {};
const areas = () => (wides[settings.program] ? wides[settings.program].areas : []);

async function loadWide(area, refresh) {
  const key = `wide_${settings.program}_${area}`;
  let v = refresh ? null : await downloads.get(key);
  if (!v) {
    try {
      const data = await fetchWide(settings.program, `${area}.json`);
      if (!data) throw new Error("that area isn't on the site yet");
      v = { when: Date.now(), data };
      await downloads.set(key, v);
    } catch (e) {
      v = await downloads.get(key);
      if (!v) throw e;
    }
  }
  const f = v.data, rows = new Map(f.teams.map((r) => [r[0], r]));
  REGIONS["*" + area] = f.name;
  A = null;
  S = { region: "*" + area, wide: true, season: f.season, stale: false, when: v.when, awards: new Map(), events: new Map(), matches: [],
        teams: new Map(f.teams.map((r) => [r[0], { number: r[0], name: r[1], city: r[2], region: r[3] }])),
        ranked: f.teams.map((r) => r[0]), played: new Map(f.teams.map((r) => [r[0], r[9]])),
        model: wideModel(f, (P().model || {}).grow || 0),
        phases: { strength: (t) => (rows.has(t) ? { auto: rows.get(t)[6], tele: rows.get(t)[7], end: rows.get(t)[8] } : { auto: 0, tele: 0, end: 0 }) } };
}

function season() {
  const now = new Date();
  return now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1; // a season starts in September
}

// ---- loading ----

async function load(region, refresh = false) {
  const frc = settings.program === "frc";
  busy = `Getting ${REGIONS[region] || region}...`;
  failed = "";
  show();
  try {
    if (region[0] === "*") {
      if (refresh) await useProgram(true);
      await loadWide(region.slice(1), refresh);
      settings.set("region", region);
      busy = "";
      show();
      return;
    }
    if (frc && refresh) await useProgram(true);
    if (frc && !frcIndex) throw new Error("the FRC files aren't there yet");
    const year = frc ? frcIndex.year : season();
    const file = (name) => () => fetchFrc(name).then((x) => x || []);
    const want = frc ? [[`frc_${region}_${year - 1}`, file(`${year - 1}/${region}.json`), false],
                        [`frc_${region}_${year}`, file(`${year}/${region}.json`), refresh],
                        [`frc_${region}_teams`, file(`teams/${region}.json`), refresh]]
                     : [[`${region}_${year - 1}`, () => fetchSeason(region, year - 1), false],
                        [`${region}_${year}`, () => fetchSeason(region, year), refresh],
                        [`${region}_teams`, () => fetchTeams(region), refresh]];
    const got = await Promise.all(want.map(async ([key, get, again]) => {
      let v = again ? null : await downloads.get(key);
      // a download from before awards were kept: get it again, or carry on with it when offline
      const old = v && !key.endsWith("_teams") && v.data.length && !("awards" in v.data[0]) ? v : null;
      if (!v || old) {
        try {
          v = { when: Date.now(), data: await get() };
          await downloads.set(key, v);
        } catch (e) {
          if (!old) throw e;
        }
      }
      return v;
    }));
    const [last, now, teams] = got;
    const rookies = (y) => new Set(teams.data.filter((t) => t.rookieYear === y).map((t) => t.number));
    const before = { matches: played(year - 1, last.data), rookies: rookies(year - 1) };
    const cur = { matches: played(year, now.data), rookies: rookies(year) };
    // nothing played here yet this season: go by last season's ratings, and say so
    const stale = !cur.matches.length && before.matches.length > 0;
    const built = build(stale ? [before] : [before, cur], [], P().model);
    const ranked = [...built.played.keys()].sort((a, b) => built.model.strength(b) - built.model.strength(a));
    const awards = new Map();
    for (const [y, src] of [[year, now], [year - 1, last]]) {
      for (const e of [...src.data].sort((x, z) => (x.start < z.start ? 1 : -1))) for (const w of e.awards || []) {
        if (!awards.has(w.teamNumber)) awards.set(w.teamNumber, []);
        awards.get(w.teamNumber).push({ ...w, event: e.name, code: e.code, season: y });
      }
    }
    S = { region, season: year, stale, when: now.when, awards, events: new Map(now.data.map((e) => [e.code, e])),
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
  const where = S ? `<b>${esc(REGIONS[S.region] || S.region)}</b><small>${P().name} ${S.stale ? `${S.season - 1} ratings` : S.season}, ${ago(S.when)}</small>` : "FIRST Match Predictor";
  top.innerHTML = `<button class="where" data-do="region">${where}</button>` +
    (S ? `<button class="plain" data-do="update"${busy ? " disabled" : ""}>${busy ? "Updating..." : "Update data"}</button>` : "");
}

// ---- rankings ----

let opened = null; // the row that's open: { in: "rankings" | "scout" | "notes", team }
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

const isOpen = (where, t) => !!opened && opened.in === where && opened.team === t;
const dropBody = (where, t) => (where === "notes" ? noteDrop(t) : (where === "scout" ? hereBlock(t) : "") + teamBody(t, 5));
const dropFor = (where, t) => (isOpen(where, t) ? `<div class="drop on"><div class="drop-in">${dropBody(where, t)}</div></div>` : "");

function wireOpen() {
  const li = page.querySelector("li.open");
  if (li && opened) wireNotes(opened.team, li);
}

function shutRow(li) {
  const d = li.querySelector(".drop");
  li.classList.remove("open");
  li.querySelector(".row").setAttribute("aria-expanded", "false");
  if (!d) return;
  d.classList.remove("on");
  setTimeout(() => d.remove(), 260);
}

// open the row that was tapped and close the one that was open, both sliding
function toggleRow(li, where, team) {
  const was = li.parentElement.querySelector("li.open");
  if (was) shutRow(was);
  if (was === li) {
    opened = null;
    return;
  }
  opened = { in: where, team };
  const old = li.querySelector(".drop");
  if (old) old.remove();
  li.classList.add("open");
  li.querySelector(".row").setAttribute("aria-expanded", "true");
  li.insertAdjacentHTML("beforeend", `<div class="drop"><div class="drop-in">${dropBody(where, team)}</div></div>`);
  wireNotes(team, li);
  const d = li.lastElementChild;
  d.offsetHeight; // so the slide starts from closed
  d.classList.add("on");
  setTimeout(() => {
    if (li.isConnected && li.classList.contains("open")) li.scrollIntoView({ block: "nearest", behavior: calm.matches ? "auto" : "smooth" });
  }, 270);
}

// a list of matches that drops down under a search box as you type
function attachSearch(input, look, pick, none) {
  const box = document.createElement("div");
  box.className = "sdrop";
  box.id = input.id + "-list";
  box.hidden = true;
  input.setAttribute("aria-controls", box.id);
  input.setAttribute("aria-autocomplete", "list");
  input.after(box);
  let hits = [], at = 0;
  const fit = () => {
    if (box.hidden) return;
    const vv = window.visualViewport; // what's left above the keyboard
    box.style.maxHeight = Math.max(144, (vv ? vv.height + vv.offsetTop : innerHeight) - box.getBoundingClientRect().top - 8) + "px";
  };
  const open = (yes) => {
    box.hidden = !yes;
    input.setAttribute("aria-expanded", String(yes && hits.length > 0));
    if (!yes) input.removeAttribute("aria-activedescendant");
    fit();
  };
  const light = () => {
    box.querySelectorAll(".sitem").forEach((b, i) => {
      b.classList.toggle("on", i === at);
      b.setAttribute("aria-selected", i === at);
      if (i === at) b.scrollIntoView({ block: "nearest" });
    });
    if (hits.length && !box.hidden) input.setAttribute("aria-activedescendant", `${box.id}-${at}`);
    else input.removeAttribute("aria-activedescendant");
  };
  const draw = () => {
    const q = input.value.trim();
    hits = q ? look(q) : [];
    at = 0;
    if (hits.length) box.setAttribute("role", "listbox");
    else box.removeAttribute("role");
    box.innerHTML = hits.map((h, i) => `<button type="button" class="sitem" role="option" id="${box.id}-${i}" data-i="${i}">${h.html}</button>`).join("") || `<p role="status">${none}</p>`;
    open(!!q && (hits.length > 0 || !!none));
    light();
  };
  const choose = (i) => {
    if (!hits[i]) return;
    const item = hits[i].item;
    input.value = "";
    open(false);
    input.blur();
    pick(item);
  };
  input.addEventListener("input", draw);
  input.addEventListener("focus", draw);
  input.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== input) open(false);
  }, 150));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (hits.length) at = (at + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      light();
    } else if (e.key === "Enter") {
      if (!box.hidden && hits.length) e.preventDefault();
      choose(box.hidden ? -1 : at);
    } else if (e.key === "Escape") {
      if (none) input.value = "";
      open(false);
    }
  });
  box.addEventListener("pointerdown", (e) => e.preventDefault()); // a tap on a result mustn't take the box away first
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".sitem");
    if (b) choose(Number(b.dataset.i));
  });
  if (window.visualViewport) {
    // the listeners go when the box does
    const again = () => (box.isConnected ? fit() : (visualViewport.removeEventListener("resize", again), visualViewport.removeEventListener("scroll", again)));
    visualViewport.addEventListener("resize", again);
    visualViewport.addEventListener("scroll", again);
  }
}

const teamHit = (t, q, tail) => `<b class="num">${bold(t, q)}</b><span>${bold(nameOf(t) || "Not in the team list", q)}</span><small>${tail}</small>`;

const LONG = 300;

function rankRows() {
  let rows = S.ranked.map((t, i) => [t, i + 1]);
  const cut = rows.length > LONG + 50;
  // a whole country is thousands of rows: the top ones, yours, and the one that's open
  if (cut) rows = rows.filter(([t, place]) => place <= LONG || t === me() || isOpen("rankings", t));
  return `<ol class="rows">` + rows.map(([t, place]) => `
    <li id="t${t}" class="${t === me() ? "mine" : ""}${isOpen("rankings", t) ? " open" : ""}"><button class="row" data-do="open" data-in="rankings" data-team="${t}" aria-expanded="${isOpen("rankings", t)}">
      <span class="place num">${place}</span>
      <span class="team num">${t}</span>
      <span class="name">${esc(nameOf(t))}${S.wide ? `<small>${esc(REGIONS[S.teams.get(t).region] || "")}</small>` : ""}</span>
      <span class="rating num">${S.model.strength(t).toFixed(1)}<small>&plusmn;${plusMinus(S.model, t).toFixed(1)}</small></span>
    </button>${dropFor("rankings", t)}</li>`).join("") + `</ol>` + (cut ? `<p class="legend" style="padding-bottom:0">The top ${LONG} of ${S.ranked.length}. Search finds the rest.</p>` : "");
}

// the strip at the top of Rankings: your team, or where to type it
function myBar() {
  const t = me();
  if (!t) {
    return `<form class="mybar" id="setme"><label for="mynum">Your team</label>
      <input id="mynum" inputmode="numeric" pattern="[0-9]*" maxlength="5" placeholder="Team number" autocomplete="off">
      <button class="plain">Save</button></form>`;
  }
  const place = S.ranked.indexOf(t) + 1;
  return `<div class="mybar"><span>Your team</span>
    <button class="mine-go" data-do="tome"><mark class="num">${t}</mark> ${esc(nameOf(t))}<small>${place ? `${place}${ordinal(place)} of ${S.ranked.length}, rated ${S.model.strength(t).toFixed(1)}` : `hasn't played in ${esc(REGIONS[S.region])} this season`}</small></button>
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
  wireOpen();
}

function rankings() {
  page.innerHTML = `
    ${myBar()}
    <div class="search"><input type="search" id="q" placeholder="Search for team" aria-label="Search for team" autocomplete="off" role="combobox" aria-expanded="false"></div>
    <div id="list"></div>
    <p class="legend">Rating is points added per match, penalties not counted.</p>`;
  refreshList();
  attachSearch(document.getElementById("q"),
    (q) => find(q, S.ranked, (t) => [t, nameOf(t), (S.teams.get(t) || {}).city || ""]).map((t) => ({ item: t, html: teamHit(t, q, `#${S.ranked.indexOf(t) + 1}`) })),
    (t) => {
      opened = { in: "rankings", team: t };
      refreshList();
      document.getElementById("t" + t).scrollIntoView({ block: "start" });
    }, "No team like that.");
  const form = document.getElementById("setme");
  if (form) form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!setMe(document.getElementById("mynum").value)) return;
    show();
    toast(S.played.has(me()) ? `${me()} saved.` : `${me()} saved. No matches here yet.`);
  });
}

// ---- match ----

function matchTeams() {
  const empty = () => Array.from({ length: P().per }, () => "");
  const m = settings.get("match", { red: empty(), blue: empty() });
  for (const side of ["red", "blue"]) m[side] = empty().map((x, i) => m[side][i] || "");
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
    out.innerHTML = `<p class="legend">Enter ${P().per === 2 ? "two" : "three"} teams per side.</p>`;
    return;
  }
  if (new Set(all).size < all.length) {
    out.innerHTML = `<p class="legend">Same team twice.</p>`;
    return;
  }
  const [r, rLo, rHi] = scoreRange(S.model, red);
  const [b, bLo, bHi] = scoreRange(S.model, blue);
  const [p, pLo, pHi] = winRange(S.model, red, blue);
  const redFav = p >= 0.5;
  const [chance, lo, hi] = redFav ? [p, pLo, pHi] : [1 - p, 1 - pHi, 1 - pLo];
  const [trust, said] = call(S.model, p, REGIONS[S.region] || S.region, P().usual);
  const how = S.stale ? said.replace("this season", "last season") : said;
  const range = Math.round(hi * 100) - Math.round(lo * 100) >= 4 ? ` <span class="quiet">(${Math.round(lo * 100)}&ndash;${Math.round(hi * 100)})</span>` : "";
  const none = all.filter((t) => !S.played.get(t));
  const rough = all.filter((t) => S.played.get(t) && S.played.get(t) < 5).map((t) => {
    const n = S.played.get(t);
    return `${t} has only played ${n} ${n === 1 ? "match" : "matches"}, so its rating is still rough.`;
  });
  const list = none.length > 1 ? `${none.slice(0, -1).join(", ")} and ${none[none.length - 1]} haven't` : `${none[0]} hasn't`;
  const verdict = none.length
    ? `<p class="trust guess"><b>Rough guess.</b> ${list} played this season, so this goes by last season or an average team. Calls like this aren't in the accuracy figures.</p>`
    : `<p class="trust" style="color:inherit;font-size:16px"><b>${trust}.</b> ${esc(how)}</p>`;
  out.innerHTML = `
    <div class="board">
      <div class="r"><div class="score num">${Math.round(r)}</div><div class="range">usually ${Math.round(rLo)}&ndash;${Math.round(rHi)}</div></div>
      <div class="b"><div class="score num">${Math.round(b)}</div><div class="range">usually ${Math.round(bLo)}&ndash;${Math.round(bHi)}</div></div>
    </div>
    <div class="chance" role="img" aria-label="Red ${pct(p)}, blue ${pct(1 - p)}"><i style="width:${(p * 100).toFixed(1)}%"></i></div>
    <div class="verdict">
      <div class="who ${redFav ? "red" : "blue"}">${redFav ? "Red" : "Blue"} wins ${pct(chance)}${range} of the time</div>
      ${verdict}
      ${rough.map((x) => `<p>${esc(x)}</p>`).join("")}
      <p>Penalties not counted.</p>
    </div>
    <div class="actions"><button class="plain" data-do="swap">Swap sides</button><button class="plain" data-do="clear">Clear</button></div>`;
}

function match() {
  const m = matchTeams();
  const side = (name, label) => `
    <div class="side ${name}"><h2>${label}</h2>
      ${m[name].map((x, i) => `<div class="slot"><input inputmode="numeric" pattern="[0-9]*" maxlength="5" id="${name}${i}" value="${esc(m[name][i])}" aria-label="${label} team ${i + 1}" placeholder="Team" enterkeyhint="${name === "blue" && i === P().per - 1 ? "done" : "next"}" autocomplete="off" role="combobox" aria-expanded="false"></div>
        <span class="who" id="${name}${i}who"></span>`).join("")}
    </div>`;
  page.innerHTML = `<div class="sides">${side("red", "Red")}${side("blue", "Blue")}</div><div id="result"></div>`;
  const boxes = [...page.querySelectorAll(".side input")];
  boxes.forEach((el, k) => {
    const where = [el.id.slice(0, -1), Number(el.id.slice(-1))];
    el.addEventListener("input", () => {
      const now = matchTeams();
      el.value = el.value.replace(/\D/g, "");
      now[where[0]][where[1]] = el.value;
      settings.set("match", now);
      predict();
    });
    // matching teams drop down right under the box being typed in
    attachSearch(el,
      (q) => (S.played.has(Number(q)) ? [] : find(q, S.ranked, (t) => [t, ""], 5).map((t) => ({ item: t, html: `<b class="num">${bold(t, q)}</b><span>${esc(nameOf(t))}</span>` }))),
      (t) => {
        const now = matchTeams();
        now[where[0]][where[1]] = String(t);
        settings.set("match", now);
        match();
        const next = [...page.querySelectorAll(".side input")].find((x) => !x.value);
        if (next) next.focus();
      }, "");
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || !el.isConnected) return;
      if (boxes[k + 1]) boxes[k + 1].focus();
      else el.blur();
    });
  });
  predict();
}

// ---- team ----

// things you end up writing about most robots, to tap instead of type
const TAGS = ["strong auto", "no auto", "fast cycles", "slow cycles", "good defense", "good drivers", "reliable endgame", "breaks down"];

// a tag counts only as a whole item between commas, never as part of a word
const tagIn = (tag) => new RegExp(`(^|[,\\n])[ \\t]*${tag}[ \\t]*(?=,|\\n|$)`, "i");

// a team's flag and note on one line, for lists
function snip(t, none = "") {
  const v = notes.get(t);
  const flag = FLAGS[v.flag] ? `<b>${FLAGS[v.flag]}.</b> ` : "";
  return flag + (v.note ? esc(v.note) : flag ? "" : none);
}

function noteBlock(t, rows = 3) {
  const v = notes.get(t);
  return `<div class="block">
      <div class="note-head"><h2>Your notes <small class="saved quiet"></small></h2>
        <div class="pair" role="group" aria-label="Would you pick this team">
          ${Object.keys(FLAGS).map((f) => `<button data-flag="${f}" aria-pressed="${v.flag === f}">${FLAGS[f]}</button>`).join("")}
        </div></div>
      <textarea class="box note" rows="${rows}" aria-label="Notes on ${t}" placeholder="Auto, speed, what breaks">${esc(v.note)}</textarea>
      <div class="tags" aria-label="Quick tags">${TAGS.map((x) => `<button class="tag" data-tag="${x}" aria-pressed="${tagIn(x).test(v.note)}">${x}</button>`).join("")}</div>
    </div>`;
}

// everything about a team under its name: numbers, buttons, notes and its last matches
const AWARDS = { Winner: "Winning alliance", Finalist: "Finalist alliance", TopRanked: "Top ranked", JudgesChoice: "Judges' Choice", DivisionWinner: "Division winner",
  DivisionFinalist: "Division finalist", ConferenceFinalist: "Conference finalist", DeansListWinner: "Dean's List winner", DeansListFinalist: "Dean's List finalist", DeansListSemiFinalist: "Dean's List semifinalist" };
const ABOUT = { Inspire: "best all-round team", Think: "engineering portfolio", Connect: "work with the STEM community", Innovate: "inventive robot design",
  Control: "sensors and software", Motivate: "team spirit and outreach", Design: "well designed robot", Reach: "bringing new people into FIRST",
  Sustain: "keeping the team going", Promote: "video about FIRST", Compass: "outstanding mentor", JudgesChoice: "picked by the judges", TopRanked: "first after quals" };
const onField = (w) => w.type === "Winner" || w.type === "Finalist" || w.type.startsWith("Division") || w.type === "ConferenceFinalist";
const judged = (w) => (w.name ? awardPoints(w) > 0 : !onField(w) && w.type !== "TopRanked" && !w.type.startsWith("DeansList"));
// [tag, name, what it's for]
function awardRow(w) {
  if (w.type === "Winner" || w.type === "Finalist") {
    return [w.type === "Winner" ? "Won" : "Final", AWARDS[w.type], ["", "as captain", "as first pick", "as second pick", "as backup"][w.placement || 0] || ""];
  }
  if (w.name && !AWARDS[w.type]) return ["", esc(w.name), w.personName ? esc(w.personName) : ""];
  if (AWARDS[w.type]) return ["", AWARDS[w.type], w.personName ? esc(w.personName) : ABOUT[w.type] || ""];
  return [`${w.placement || 1}${ordinal(w.placement || 1)}`, `${w.type} Award`, ABOUT[w.type] || ""];
}
// what a team has won this season and last, by event, newest first
function awardBlock(t, events) {
  const all = S.awards.get(t) || [];
  if (!all.length) return "";
  const groups = [];
  for (const w of all) {
    const g = groups[groups.length - 1];
    if (g && g.event === w.event && g.season === w.season) g.list.push(w);
    else groups.push({ event: w.event, season: w.season, list: [w] });
  }
  const rank = (w) => (w.type === "Winner" ? 0 : w.type === "Finalist" ? 1 : onField(w) ? 2 : w.type === "TopRanked" ? 3 : judged(w) ? 4 + (w.placement || 1) : 20);
  const n = (f) => all.filter(f).length;
  const say = (k, one, many) => (k ? `${k} ${k === 1 ? one : many}` : "");
  const sums = [say(n((w) => w.type === "Winner"), "event win", "event wins"), say(n((w) => w.type === "Finalist"), "final", "finals"),
    say(n((w) => judged(w) && (w.placement || 1) === 1), "judged award", "judged awards")].filter(Boolean);
  const group = (g) => `<li><h3>${esc(g.event)}${g.season === S.season ? "" : ` <small>${g.season} season</small>`}</h3><ul>${
    [...g.list].sort((a, b) => rank(a) - rank(b)).map((w) => {
      const [tag, name, about] = awardRow(w);
      return `<li${tag === "Won" || tag === "1st" ? ' class="top"' : ""}><span class="num">${tag}</span><b>${name}</b>${about ? `<small>${about}</small>` : ""}</li>`;
    }).join("")}</ul></li>`;
  const first = groups.slice(0, events), rest = groups.slice(events);
  return `<div class="block"><h2>Awards${sums.length ? ` <small>${sums.join(", ")}</small>` : ""}</h2>
    <ul class="awards">${first.map(group).join("")}</ul>
    ${rest.length ? `<details class="more"><summary>${rest.length} more ${rest.length === 1 ? "event" : "events"}</summary><ul class="awards">${rest.map(group).join("")}</ul></details>` : ""}</div>`;
}

function teamBody(t, limit) {
  const info = S.teams.get(t) || {};
  const n = S.played.get(t) || 0;
  const mine = S.matches.filter((m) => m.red.includes(t) || m.blue.includes(t)).reverse().slice(0, limit);
  const rows = mine.map((m) => {
    const side = m.red.includes(t) ? "red" : "blue", other = side === "red" ? "blue" : "red";
    const diff = m[side + "Total"] - m[other + "Total"];
    const partners = m[side].filter((x) => x !== t);
    const ev = S.events.get(m.event);
    return `<tr><td class="res">${diff > 0 ? "W" : diff < 0 ? "L" : "T"}</td>
      <td>with ${partners.map((x) => `<a href="#team/${x}">${x}</a>`).join(", ")} against ${m[other].map((x) => `<a href="#team/${x}">${x}</a>`).join(", ")}
        <div class="quiet">${esc(ev ? ev.name : m.event)}, ${m.level === "Quals" ? "Q" + m.id : "playoffs"}</div></td>
      <td class="sc num"><span class="${side}">${m[side + "Total"]}</span>&ndash;<span class="${other}">${m[other + "Total"]}</span></td></tr>`;
  }).join("");
  const home = S.wide && info.region ? `<p class="legend" style="padding-bottom:0">Plays in ${esc(REGIONS[info.region] || info.region)}. Its matches, awards and events are there.</p>
    <div class="actions"><button class="plain" data-region="${esc(info.region)}">Open ${esc(REGIONS[info.region] || info.region)}</button></div>` : "";
  let figures = `<p class="legend">No matches in ${esc(REGIONS[S.region])} this season.</p>`;
  if (n) {
    const ph = S.phases.strength(t);
    figures = `<div class="figures">
      <div><b class="num">${S.model.strength(t).toFixed(1)}</b><span>rating &plusmn;${plusMinus(S.model, t).toFixed(1)}</span></div>
      <div><b class="num">${ph.auto.toFixed(0)}</b><span>auto</span></div>
      <div><b class="num">${ph.tele.toFixed(0)}</b><span>teleop</span></div>
      <div><b class="num">${ph.end.toFixed(0)}</b><span>endgame</span></div>
    </div>`;
  }
  return `
    ${figures}${home}
    ${info.city && limit < 15 ? `<p class="legend" style="padding-bottom:0">${esc(info.city)}</p>` : ""}
    ${limit < 15 ? "" : `<div class="actions">
      <button class="plain" data-do="mine" data-team="${t}">${t === me() ? "Not my team" : "This is my team"}</button>
      <button class="plain" data-do="tomatch" data-team="${t}">Put in a match</button>
    </div>`}
    ${noteBlock(t, limit < 15 ? 2 : 3)}
    ${awardBlock(t, limit < 15 ? 2 : 50)}
    ${rows ? `<div class="block"><h2>${n > limit ? `Last ${limit} of ${n} matches` : "Matches"}</h2><table class="played">${rows}</table></div>` : ""}
    ${limit < 15 ? `<div class="links"><button data-do="tomatch" data-team="${t}">Put in a match</button><a href="#team/${t}">Open full page</a></div>` : ""}`;
}

// the note box, tags and Want / Avoid inside root save as you go, and every list on screen keeps up
function wireNotes(t, root) {
  const box = root.querySelector(".note");
  if (!box) return;
  const save = (flag) => {
    notes.set(t, box.value.trim(), flag);
    root.querySelector(".saved").textContent = "saved on this phone";
    root.querySelectorAll("[data-tag]").forEach((b) => b.setAttribute("aria-pressed", tagIn(b.dataset.tag).test(box.value)));
    root.querySelectorAll("[data-flag]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.flag === flag));
    document.querySelectorAll(`[data-snip="${t}"]`).forEach((el) => (el.innerHTML = snip(t, el.dataset.none || "")));
    const chips = document.getElementById("nchips");
    if (chips) chips.innerHTML = noteChips();
    const count = document.getElementById("scouted");
    if (count) count.textContent = scoutedLine();
    const copy = document.getElementById("ncopy");
    if (copy) copy.hidden = !Object.keys(notes.all).length;
    const shown = document.getElementById("sfilter");
    if (shown) for (const o of shown.options) o.textContent = showLabel(o.value);
  };
  box.addEventListener("input", () => save(notes.get(t).flag));
  root.querySelectorAll("[data-flag]").forEach((b) => b.addEventListener("click", () => save(notes.get(t).flag === b.dataset.flag ? "" : b.dataset.flag)));
  root.querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => {
    const tag = b.dataset.tag, m = tagIn(tag).exec(box.value);
    if (m) box.value = (box.value.slice(0, m.index) + box.value.slice(m.index + m[0].length)).replace(/^[,\s]+/, "");
    else box.value = box.value.trim() ? `${box.value.trim()}, ${tag}` : tag;
    save(notes.get(t).flag);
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

// ---- my team ----

// the event to show for your team: the one on now or next, else the last one it played
function myEvent() {
  const t = me(), now = Date.now();
  const mine = [...S.events.values()].filter((e) => eventTeams(e).length >= 4 && eventTeams(e).includes(t));
  const soon = mine.filter((e) => Date.parse(e.end || e.start) + 2 * 86400000 >= now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const last = mine.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  return (soon[0] || last[0] || {}).code || null;
}

const PARTS = [["auto", "Auto"], ["tele", "Teleop"], ["end", "Endgame"]];

// [[key, label, points, place among the region's teams]], or null when the data has no parts
function parts(t) {
  const all = S.ranked.map((x) => S.phases.strength(x));
  if (!all.some((p) => p.auto || p.end)) return null;
  const mine = S.phases.strength(t);
  return PARTS.map(([k, label]) => [k, label, mine[k], all.filter((p) => p[k] > mine[k]).length + 1]);
}

// How to find `gap` more points at the open event, likeliest way first.
// { open: anything can still change, text }
function route(t, a, gap) {
  const b = A.board, n = b.order.length, row = (k) => a.rows.find((r) => r[0] === k);
  const s = A.ahead && A.ahead.teams.get(t);
  const quals = row("win"), draft = row("b0"), award = row("b2");
  const from = b.order.indexOf(t) + 1;
  // the seed that would cover it, from quals points alone
  let to = from;
  while (to > 1 && qualPoints(to, n) - quals[3] < gap) to--;
  const covers = to < from && qualPoints(to, n) - quals[3] >= gap;
  const ways = [];
  if (s && covers) {
    const sd = Math.max((s.high - s.low) / 2.56, 0.5);
    const p = 0.5 * (1 + erf((to + 0.5 - s.seed) / sd / Math.SQRT2));
    ways.push([p, `finish ${to}${ordinal(to)} or better in quals. You're headed for about ${from}${ordinal(from)}, and that's ${Math.round(qualPoints(to, n) - quals[3])} more`]);
  }
  if (draft && draft[4] && A.odds) {
    const count = b.alliances.length;
    const picked = A.odds.picked.get(t) || 0, by = A.odds.by.get(t) || [];
    const k = by.indexOf(Math.max(...by));
    if (picked > 0 && k >= 0 && draftPoints(k, 1, count) - draft[3] >= gap) {
      ways.push([picked, `get picked, most likely by alliance ${k + 1}. That's ${draftPoints(k, 1, count)} points where ${Math.round(draft[3])} are counted now`]);
    }
    if (s && s.captain > 0 && draftPoints(count - 1, 0, count) - draft[3] >= gap) {
      ways.push([s.captain, `seed in the top ${count} and be a captain. That's at least ${draftPoints(count - 1, 0, count)} points where ${Math.round(draft[3])} are counted now`]);
    }
  }
  const prize = a.posted ? null : P().whatif.filter(([v]) => v >= gap).sort((x, y) => x[0] - y[0])[0];
  const also = prize ? `${prize[1]} adds ${prize[0]}` : "";
  const best = ways.filter((w) => w[0] >= 0.02).sort((x, y) => y[0] - x[0])[0];
  if (best) return { open: true, text: `Likeliest way: ${best[1]}. About ${pct(best[0])} likely.${also ? ` A judged award would do it too: ${also}.` : ""}` };
  if (a.soon || a.open) return { open: true, text: also ? `Nothing on the field is likely to cover it. A judged award would: ${also}.` : "Nothing left at this event is likely to cover it." };
  if (also) return { open: true, text: `The matches are done, so only a judged award can still change this. ${also}.` };
  return { open: false, text: covers ? `Finishing ${to}${ordinal(to)} in quals, not ${from}${ordinal(from)}, would have covered it.` : "" };
}

function goals(t, ph, here) {
  const out = [], n = S.ranked.length, place = S.ranked.indexOf(t) + 1, mine = S.model.strength(t);
  const where = esc(REGIONS[S.region] || S.region);
  if (place === 1 && n > 1) {
    out.push(["Stay first", `You're the top rated team in ${where}, ${(mine - S.model.strength(S.ranked[1])).toFixed(1)} points a match ahead of ${S.ranked[1]}.`]);
  } else if (place > 1) {
    const mark = [1, 3, 5, 10, 25, 50, 100, 200, 500, 1000, 2000, 5000].filter((m) => m < place).pop();
    const need = S.model.strength(S.ranked[mark - 1]) - mine;
    const above = S.ranked[place - 2];
    out.push([mark === 1 ? `Be first in ${where}` : `Top ${mark} in ${where}`,
      `About ${need.toFixed(1)} more points a match gets you there. Next up is <a href="#team/${above}">${above}</a>, ${S.model.strength(above) - mine < 0.05 ? "just" : (S.model.strength(above) - mine).toFixed(1)} ahead.`]);
  }
  if (ph) {
    // the part with the most points to find: up to the top quarter, or the top tenth once you're past that
    const gaps = ph.map(([k, label, value, at]) => {
      const sorted = S.ranked.map((x) => S.phases.strength(x)[k]).sort((a, b) => b - a);
      const [cut, tier] = at > n / 4 ? [Math.floor(n / 4), "quarter"] : [Math.floor(n / 10), "tenth"];
      return { label, value, at, tier, target: sorted[cut], gain: sorted[cut] - value };
    }).sort((a, b) => b.gain - a.gain);
    const g = gaps[0];
    if (g.gain >= 1) {
      const then = S.ranked.filter((x) => S.model.strength(x) > mine + g.gain).length + 1;
      out.push([`Find ${g.gain.toFixed(0)} more points in ${g.label.toLowerCase()}`, `You score ${g.value.toFixed(0)} there, ${g.at}${ordinal(g.at)} of ${n}. The top ${g.tier} scores ${g.target.toFixed(0)}. It's where you have the most to gain${then < place ? `, and matching them would put you around ${then}${ordinal(then)}` : ""}.`]);
    }
  }
  if (here) {
    const f = facts().get(t);
    if (f && f.next) {
      const p = winRange(S.model, [t, ...f.next.with], f.next.against)[0];
      out.push([`Win ${f.next.label}`, `With ${f.next.with.join(" and ") || "no partner listed"} against ${f.next.against.join(" and ")}. You win ${pct(p)} of the time.`]);
    }
    const adv = advance(), a = adv.get(t);
    if (a) {
      const order = [...adv.entries()].sort((x, y) => y[1].total - x[1].total);
      const at = order.findIndex(([x]) => x === t);
      if (at > 0) {
        const [up, ua] = order[at - 1];
        const gap = Math.max(1, Math.round(ua.total - a.total)), how = route(t, a, gap);
        const link = `<a href="#team/${up}">${up}</a>`;
        if (how.open) out.push([`Pass ${up} on ${P().points.toLowerCase()}`, `You're ${at + 1}${ordinal(at + 1)} of ${order.length} at this event with ${apTotal(a)}. ${link} has ${apShort(ua)}, ${gap} more. ${how.text}`]);
        else out.push([`${P().points} here are final`, `You finished ${at + 1}${ordinal(at + 1)} of ${order.length} with ${Math.round(a.total)}, ${gap} behind ${link}. ${how.text}`]);
      } else if (order.length > 1) {
        out.push([`Stay first on ${P().points.toLowerCase()}`, `You lead this event with ${apTotal(a)}, ${Math.round(a.total - order[1][1].total)} ahead of ${order[1][0]}.`]);
      }
    }
  }
  return out;
}

function mePage() {
  const t = me();
  if (!t) {
    page.innerHTML = `<div class="empty"><h1>Which team is yours?</h1><p>Everything here is about that team.</p></div>
      <form class="mybar" id="setme"><label for="mynum">Your team</label>
        <input id="mynum" inputmode="numeric" pattern="[0-9]*" maxlength="5" placeholder="Team number" autocomplete="off">
        <button class="plain">Save</button></form>`;
    document.getElementById("setme").addEventListener("submit", (e) => {
      e.preventDefault();
      if (setMe(document.getElementById("mynum").value)) show();
    });
    return;
  }
  const info = S.teams.get(t) || {}, n = S.played.get(t) || 0, place = S.ranked.indexOf(t) + 1;
  const where = esc(REGIONS[S.region] || S.region);
  const code = myEvent();
  if (code) openEvent(code);
  const here = code && A.board && A.board.order.includes(t);
  if (here) workOut();
  const played = S.matches.filter((m) => m.red.includes(t) || m.blue.includes(t));
  const result = (m) => {
    const side = m.red.includes(t) ? "red" : "blue", d = m[side + "Total"] - m[side === "red" ? "blueTotal" : "redTotal"];
    return d > 0 ? "w" : d < 0 ? "l" : "d";
  };
  const count = (ms) => {
    const c = { w: 0, l: 0, d: 0 };
    ms.forEach((m) => c[result(m)]++);
    return `${c.w}-${c.l}${c.d ? `-${c.d}` : ""}`;
  };
  const ph = n ? parts(t) : null;
  const list = n ? goals(t, ph, here) : [];
  const best = ph && [...ph].sort((a, b) => a[3] - b[3])[0];
  page.innerHTML = `
    <div class="team-head">
      <span class="number num"><mark>${t}</mark></span>
      <div class="name">${esc(info.name || "Not in the team list")}</div>
      <div class="quiet">${esc(info.city || "")}</div>
    </div>
    ${n ? `<div class="figures"${S.wide ? ' style="grid-template-columns:repeat(3,1fr)"' : ""}>
      <div><b class="num">${place}<small>${ordinal(place)}</small></b><span>of ${S.ranked.length} in ${where}</span></div>
      <div><b class="num">${S.model.strength(t).toFixed(1)}</b><span>rating &plusmn;${plusMinus(S.model, t).toFixed(1)}</span></div>
      ${S.wide ? `<div><b class="num">${n}</b><span>matches played</span></div>` : `<div><b class="num">${count(played)}</b><span>${S.stale ? "last season" : "this season"}</span></div>
      <div><b class="num">${count(played.slice(-5))}</b><span>last ${Math.min(5, played.length)}</span></div>`}
    </div>` : `<p class="legend">${t} hasn't played in ${where} this season, so there's nothing to go on yet.</p>`}
    ${n && n < 5 ? `<p class="legend">Only ${n} ${n === 1 ? "match" : "matches"} so far, so all of this is still rough.</p>` : ""}
    ${list.length ? `<div class="block-head"><h2>Goals</h2></div><ol class="goals">${list.map(([head, text]) => `<li><b>${head}</b><p>${text}</p></li>`).join("")}</ol>` : ""}
    ${ph ? `<div class="block-head"><h2>Where your points come from</h2></div>
      <div class="block parts">${ph.map(([k, label, value, at]) => `
        <div class="part"><span>${label}</span><b class="num">${value.toFixed(0)}</b>
          <i><i style="width:${(100 * (1 - (at - 1) / Math.max(S.ranked.length - 1, 1))).toFixed(0)}%"></i></i>
          <small>${at}${ordinal(at)} of ${S.ranked.length}</small></div>`).join("")}
        <p class="quiet">${best[3] <= S.ranked.length / 4 ? `${best[1]} is your best part. ` : ""}Ranking out of teams in ${where}.</p></div>` : ""}
    ${here ? `<div class="block-head"><h2>${esc(A.event.name)} <small>${day(A.event.start)}</small></h2></div>
      ${hereBlock(t)}${yours()}
      <div class="links"><a href="#scouting" data-do="toevent" data-code="${esc(code)}">Open in Scouting</a></div>`
      : S.wide ? (info.region ? `<p class="legend" style="padding-bottom:0">Your events, ${P().points.toLowerCase()} and picks are in your region.</p>
        <div class="actions"><button class="plain" data-region="${esc(info.region)}">Open ${esc(REGIONS[info.region] || info.region)}</button></div>` : "")
      : `<p class="legend">${t} isn't on the team list of an event in ${where} this season.</p>`}
    ${awardBlock(t, 2)}
    <div class="actions"><a class="plain" href="#team/${t}">Matches and notes</a><button class="plain" data-do="unme">Change team</button></div>`;
}

function ordinal(n) {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th";
}

// ---- notes ----

let noteFilter = "all";
let lastNote = null; // [team, note] of the one just deleted, for Undo

function noteChips() {
  const all = Object.values(notes.all);
  const n = (f) => all.filter((v) => v.flag === f).length;
  return [["all", `All ${all.length}`], ...Object.keys(FLAGS).map((f) => [f, `${FLAGS[f]} ${n(f)}`])].map(([k, label]) =>
    `<button class="chip" data-do="nfilter" data-k="${k}" aria-pressed="${k === noteFilter}">${label}</button>`).join("");
}

// what opens under a note: the note itself, and the way to the team or to delete it
function noteDrop(t) {
  return `${noteBlock(t, 3)}
    <div class="links"><a href="#team/${t}">Open ${t}</a><button data-do="delnote" data-team="${t}">Delete note</button></div>`;
}

function noteRows() {
  const have = new Set(Object.keys(notes.all).map(Number));
  if (opened && opened.in === "notes") have.add(opened.team);
  const rows = [...have].sort((a, b) => a - b).filter((t) => isOpen("notes", t) || noteFilter === "all" || notes.get(t).flag === noteFilter);
  const list = rows.map((t) => `
    <li id="n${t}" class="${t === me() ? "mine" : ""}${isOpen("notes", t) ? " open" : ""}"><button class="row two" data-do="open" data-in="notes" data-team="${t}" aria-expanded="${isOpen("notes", t)}" style="grid-template-columns:78px 1fr">
      <span class="team num">${t}</span>
      <span class="name">${esc(nameOf(t) || "Team " + t)}<small data-snip="${t}" data-none="Nothing written yet">${snip(t, "Nothing written yet")}</small></span>
    </button>${dropFor("notes", t)}</li>`).join("");
  if (!list) {
    return have.size ? `<p class="legend">None marked ${esc(FLAGS[noteFilter] || "")}.</p>`
      : `<div class="empty"><h1>No notes yet</h1><p>Search a team to start one.</p></div>`;
  }
  return `<ol class="rows">${list}</ol>`;
}

// open a team's note, starting one if there isn't any
function addNote(team) {
  noteFilter = "all";
  opened = { in: "notes", team };
  notesPage();
  const row = document.getElementById("n" + team);
  row.scrollIntoView({ block: "nearest" });
  row.querySelector(".note").focus();
}

// teams by number or name, and notes by what they say
function noteSearch(q) {
  const noted = Object.keys(notes.all).map(Number).sort((a, b) => a - b);
  const all = [...noted, ...[...S.teams.keys()].filter((t) => !notes.all[t]).sort((a, b) => a - b)];
  const hits = find(q, all, (t) => [t, nameOf(t), notes.get(t).note]);
  const typed = Number(q);
  if (/^\d{1,5}$/.test(q) && typed > 0 && !all.includes(typed)) hits.push(typed);
  return hits.map((t) => ({ item: t, html: teamHit(t, q, notes.all[t] ? "has a note" : "add") }));
}

function refreshNotes() {
  document.getElementById("nlist").innerHTML = noteRows();
  wireOpen();
}

function notesPage() {
  const any = Object.keys(notes.all).length;
  page.innerHTML = `
    <div class="search"><input type="search" id="nq" placeholder="Search for team" aria-label="Search for team to add a note" autocomplete="off" role="combobox" aria-expanded="false"></div>
    <div class="chips" id="nchips">${noteChips()}</div>
    <div id="nlist"></div>
    <div class="actions" id="ncopy"${any ? "" : " hidden"}><button class="plain" data-do="copynotes">Copy all notes</button></div>
    <p class="legend">Saved on this phone only.</p>`;
  refreshNotes();
  attachSearch(document.getElementById("nq"), noteSearch, addNote, "No team like that.");
}

function copyNotes() {
  const all = Object.entries(notes.all).map(([t, v]) => [Number(t), v]).sort((a, b) => a[0] - b[0]);
  const text = all.map(([t, v]) => `${t} ${S ? nameOf(t) : ""}`.trim() + (v.flag ? ` [${v.flag}]` : "") + (v.note ? `: ${v.note}` : "")).join("\n");
  const done = navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error("no clipboard"));
  done.then(() => toast("Copied."), () => toast("Couldn't copy."));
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
    source = ahead.left === null ? "Seeds are predicted, the schedule isn't out."
      : `Seeds predicted: ${ahead.played} quals played, ${ahead.left} to go.`;
  } else {
    const done = read(event.matches || []).done;
    A.counted = [base, done];
    A.points = new Map(pool.map((t) => {
      const ms = [...((base && base.get(t)) || []), ...(done.get(t) || [])];
      return [t, { now: ms.reduce((x, m) => x + m[0], 0), played: ms.length, final: true }];
    }));
    order = finalOrder(pool, done, base, (t) => S.model.strength(t));
    source = !done.size ? "Seeds guessed from ratings."
      : base ? "Seeds from league results."
      : "Seeds from quals rankings.";
  }
  const board = new Board(order, n, P().picks, P().style, links(S.matches, code, order, (t) => (S.teams.get(t) || {}).city));
  for (const [team, k] of savedPicks(code)) {
    if (!order.includes(team) || k >= n || board.cant(team, k)) break;
    board.pick(team, k);
    A.log.push([team, k]);
  }
  if (ahead) {
    A.points = ahead.points;
    A.counted = [base, read(event.matches || []).done];
  }
  A.league = !!base;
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
  scoutingPage();
  if (!A.said) toast(`Alliance ${k + 1} picked ${team}.`, "undo");
}

function undoPick() {
  A.board.undo();
  A.log.pop();
  savedPicks(A.event.code, A.log);
  A.seat = null;
  A.said = "";
  scoutingPage();
  document.getElementById("toast").hidden = true;
}

function restart() {
  savedPicks(A.event.code, []);
  A = null;
  scoutingPage();
}

const marked = (t) => (t === me() ? `<mark>${t}</mark>` : t);
const span = (lo, hi) => (Math.round(hi * 100) - Math.round(lo * 100) >= 4 ? ` <span class="quiet">(${Math.round(lo * 100)}&ndash;${Math.round(hi * 100)})</span>` : "");

// where a team's ranking points come from: results, each bonus, and what's still to come
const bonusName = (k) => k.replace(/Rp$/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
function rpBlock(t) {
  const p = A.points && A.points.get(t);
  if (!p || (p.final && !p.played)) return "";
  const ms = (A.counted || []).flatMap((src) => (src && src.get(t)) || []);
  const count = (f) => ms.filter(f).length;
  const wins = count((m) => m[2] === 3), ties = count((m) => m[2] === 1);
  const keys = [...new Set(ms.flatMap((m) => m[3] || []))].sort();
  // one colour per bonus across the whole event
  A.bonuses ||= [...new Set((A.counted || []).flatMap((src) => (src ? [...src.values()] : []).flatMap((x) => x.flatMap((m) => m[3] || []))))].sort();
  const parts = [];
  if (ms.length) parts.push(["win", "Wins", `${wins} of ${ms.length} matches, 3 each`, wins * 3]);
  if (ties) parts.push(["tie", "Ties", `${ties}, 1 each`, ties]);
  keys.forEach((k) => {
    const i = A.bonuses.indexOf(k);
    const n = count((m) => (m[3] || []).includes(k));
    parts.push([`b${i % 3}`, bonusName(k), `in ${n} of ${ms.length} matches`, n]);
  });
  let later = [], total = p.now;
  if (!p.final) {
    const more = Math.max(p.total - p.now, 0), won = Math.min(Math.max(p.wonLater, 0), more);
    total = p.total;
    const left = Math.round(p.matches - p.played);
    if (more >= 0.5) later = [["win next", "Wins to come", `predicted${left > 0 ? `, ${left} ${left === 1 ? "match" : "matches"} left` : ""}`, won],
                              ["bx next", "Bonuses to come", "predicted", more - won]].filter((x) => x[3] >= 0.5);
  }
  const all = [...parts, ...later];
  const sum = all.reduce((a, x) => a + x[3], 0) || 1;
  const show = (v, soon) => (soon ? "~" : "") + Math.round(v);
  const lo = Math.round(p.low), hi = Math.round(p.high);
  const head = p.final ? `${p.now} in ${p.played} matches`
    : `${p.played ? `${p.now} now, ` : ""}about ${Math.round(p.total)} by the end${lo === hi ? "" : ` (${lo} to ${hi})`}`;
  const per = p.final ? p.now / p.played : p.matches ? p.total / p.matches : 0;
  return `<div class="block rp"><h2>Ranking points <small>${head}</small></h2>
    <div class="rpbar" aria-hidden="true">${all.filter((x) => x[3] > 0).map((x) => `<i class="${x[0]}" style="flex:${(x[3] / sum).toFixed(4)}"></i>`).join("")}</div>
    <table class="rpt">${all.map((x) => `<tr><td><i class="${x[0]}"></i>${x[1]}</td><td>${x[2]}</td><td class="num">${show(x[3], x[0].includes("next"))}</td></tr>`).join("")}</table>
    <p class="quiet">${per.toFixed(1)} a match${p.final ? "" : " by the end"}. Seeds go by ranking points a match.${A.league ? " League meets count." : ""}</p></div>`;
}

// ---- advancement points: what decides who moves on ----

const JUDGED = new Set(["Inspire", "Think", "Connect", "Innovate", "Control", "Motivate", "Design", "Reach", "Sustain"]);
// FRC: Impact 10, Engineering Inspiration and Rookie All Star 8, other team awards 5 (not highest rookie seed or a wildcard)
const FRC_AWARDS = { Impact: 10, EngineeringInspiration: 8, RookieAllStar: 8 };
function awardPoints(w) {
  if (w.name) return w.personName ? 0 : FRC_AWARDS[w.type] ?? (w.type === "Other" && ![14, 68].includes(w.kind) ? 5 : 0);
  return JUDGED.has(w.type) ? (w.type === "Inspire" ? [60, 30, 15] : [12, 6, 3])[(w.placement || 1) - 1] || 0 : 0;
}

// the real playoffs, once FTCScout has them: Map team -> {seed, x (0 = captain), place, out}
function allianceKey(teams) {
  const k = (A.event.alliances || []).findIndex((a) => teams.some((t) => a.includes(t)));
  return k >= 0 ? `a${k + 1}` : [...teams].sort((x, y) => x - y).join();
}

function playedOff() {
  if (A.po !== undefined) return A.po;
  A.po = null;
  const ms = (A.event.matches || []).filter((m) => m.tournamentLevel !== "Quals" && m.teams && m.teams.length);
  if (!ms.length) return null;
  const caps = new Set(ms.flatMap((m) => m.teams.filter((x) => x.allianceRole === "Captain").map((x) => x.teamNumber)));
  const n = Math.max(A.board ? A.board.alliances.length : allianceCount(A.pool.length), caps.size);
  if (!ROUNDS[n] || ms.some((m) => !m.series)) return null;
  const [slots, fin] = bracket(n);
  const side = (m, c) => m.teams.filter((x) => x.alliance === c)
    .sort((a, b) => (b.allianceRole === "Captain") - (a.allianceRole === "Captain") || (a.station < b.station ? -1 : 1)).map((x) => x.teamNumber);
  const key = allianceKey;
  const decided = (m) => !!(m.hasBeenPlayed && m.scores && m.scores.red) && m.scores.red.totalPoints !== m.scores.blue.totalPoints;
  const winner = (m) => (m.scores.red.totalPoints > m.scores.blue.totalPoints ? "Red" : "Blue");
  const game = (k) => ms.filter((m) => m.series === k).sort((x, y) => x.id - y.id).pop();
  const al = new Map(), res = {}, losses = new Map();
  for (const m of ms) {
    for (const c of ["Red", "Blue"]) if (!al.has(key(side(m, c)))) al.set(key(side(m, c)), { teams: side(m, c), seed: 0 });
    if (decided(m)) {
      const lost = key(side(m, winner(m) === "Red" ? "Blue" : "Red"));
      losses.set(lost, (losses.get(lost) || 0) + 1);
    }
  }
  slots.forEach(([name, a, b], i) => {
    const m = game(i + 1);
    if (!m) return;
    if (typeof a === "number") al.get(key(side(m, "Red"))).seed = a;
    if (typeof b === "number") al.get(key(side(m, "Blue"))).seed = b;
    if (!decided(m)) return;
    res["W" + name] = key(side(m, winner(m)));
    res["L" + name] = key(side(m, winner(m) === "Red" ? "Blue" : "Red"));
  });
  const finals = ms.filter((m) => m.series > slots.length && decided(m));
  const up = res[fin[0]], low = res[fin[1]];
  const won = (k) => finals.filter((m) => key(side(m, winner(m))) === k).length;
  const place = new Map();
  if (up && low && won(up) >= (RULES.reset ? 1 : 2)) place.set(up, 1).set(low, 2);
  else if (up && low && won(low) >= 2) place.set(low, 1).set(up, 2);
  const third = res["L" + slots[slots.length - 1][0]], fourth = res["L" + FOURTH[n]];
  if (third) place.set(third, 3);
  if (fourth) place.set(fourth, 4);
  const of = new Map();
  for (const [k, a] of al) a.teams.forEach((t, x) => of.set(t, { seed: a.seed, x, place: place.get(k) || 0, out: place.has(k) || (losses.get(k) || 0) >= 2 }));
  return (A.po = { n, of });
}

// Map team -> {rows: [[colour, name, detail, points, predicted]], total, soon, open} at the open event
function advance() {
  const code = A.event.code;
  const iffy = settings.get("whatif", {})[code] || {};
  const stamp = `${A.log.length}|${JSON.stringify(iffy)}`;
  if (A.adv && A.advStamp === stamp) return A.adv;
  const out = (A.adv = new Map());
  A.advStamp = stamp;
  const b = A.board;
  if (!b) return out;
  const po = playedOff();
  if (!po) workOut();
  const here = (t) => (S.awards.get(t) || []).filter((w) => w.code === code && w.season === S.season && awardPoints(w));
  const posted = A.pool.some((t) => here(t).length);
  const full = b.turn() === null;
  const places = ["won the event", "finalist", "3rd place", "4th place"];
  for (const t of A.pool) {
    const rows = [];
    const rank = b.order.indexOf(t) + 1, s = A.ahead && A.ahead.teams.get(t);
    if (A.ahead) rows.push(["win", "Quals rank", s.low === s.high ? `should finish ${s.low}${ordinal(s.low)}` : `should finish ${s.low}${ordinal(s.low)} to ${s.high}${ordinal(s.high)}`, A.ahead.quals.get(t), true]);
    else rows.push(["win", "Quals rank", `${rank}${ordinal(rank)} of ${b.order.length}`, qualPoints(rank, b.order.length), false]);
    let open = false;
    if (po) {
      const a = po.of.get(t);
      rows.push(["b0", "Alliance selection", !a ? "not picked" : a.x ? `picked by alliance ${a.seed || "?"}` : `captain of alliance ${a.seed || "?"}`,
                 a && a.seed ? draftPoints(a.seed - 1, a.x, po.n) : 0, false]);
      rows.push(["b1", "Playoffs", !a ? "not in them" : a.place ? places[a.place - 1] : a.out ? "out before the top 4" : "still playing",
                 a && a.place ? RULES.places[a.place - 1] : 0, false]);
      open = !!a && !a.out;
    } else {
      const [draft, finish] = A.odds.adv.get(t) || [0, 0];
      const on = b.where(t);
      const sure = full || (on !== null && b.alliances[on].length > 1 && !A.ahead);
      rows.push(["b0", "Alliance selection", !sure ? "predicted" : on === null ? "not picked" : b.alliances[on][0] === t ? `captain of alliance ${on + 1}` : `picked by alliance ${on + 1}`, draft, !sure]);
      rows.push(["b1", "Playoffs", full && on === null ? "not in them" : "predicted", finish, !(full && on === null)]);
    }
    const mine = here(t);
    if (posted) rows.push(["b2", "Judged awards", mine.map((w) => (w.name ? esc(w.name.replace(/ Award$/, "")) : `${w.type} ${w.placement || 1}${ordinal(w.placement || 1)}`)).join(", ") || "none", mine.reduce((x, w) => x + awardPoints(w), 0), false]);
    else rows.push(["b2", "Judged awards", `<select data-award="${t}" aria-label="An award for ${t}">${P().whatif.map(([v, name]) => `<option value="${v}"${(iffy[t] || 0) === v ? " selected" : ""}>${name}</option>`).join("")}</select>`, iffy[t] || 0, false]);
    out.set(t, { rows, total: rows.reduce((x, r) => x + r[3], 0), soon: rows.some((r) => r[4]), open, posted, guess: !!iffy[t] });
  }
  return out;
}

const apShort = (a) => (a.soon ? "~" : "") + Math.round(a.total);
const apTotal = (a) => (a.soon ? `about ${Math.round(a.total)}` : `${Math.round(a.total)}`)
  + (a.open ? " so far, still in the playoffs" : "") + (a.posted ? "" : a.guess ? ", with the award you picked" : ", before awards");

function apBlock(t) {
  const a = advance().get(t);
  if (!a) return "";
  const sum = a.total || 1;
  return `<div class="block rp"><h2>${P().points} <small>${apTotal(a)}</small></h2>
    <div class="rpbar" aria-hidden="true">${a.rows.filter((r) => r[3] > 0).map((r) => `<i class="${r[0]}${r[4] ? " next" : ""}" style="flex:${(r[3] / sum).toFixed(4)}"></i>`).join("")}</div>
    <table class="rpt">${a.rows.map((r) => `<tr><td><i class="${r[0]}${r[4] ? " next" : ""}"></i>${r[1]}</td><td>${r[2]}</td><td class="num">${r[4] ? "~" : ""}${Math.round(r[3])}</td></tr>`).join("")}</table>
    <p class="quiet">${P().what}${a.posted ? "" : " Awards aren't posted yet, so pick one to see what it would add."}</p></div>`;
}

function yours() {
  const t = me(), b = A.board;
  if (!t) return `<p class="legend">Set your team in Rankings to see your best picks.</p>`;
  if (!b.order.includes(t)) return `<p class="legend">${t} isn't at this event.</p>`;
  const lines = [];
  const on = b.where(t);
  if (A.ahead && !b.picksMade()) {
    const s = A.ahead.teams.get(t);
    const where = s.low === s.high ? `${s.low}${ordinal(s.low)}` : `${s.low}${ordinal(s.low)} to ${s.high}${ordinal(s.high)}`;
    lines.push(`Quals still going. Should seed ${where}, captain ${pct(s.captain)}.`);
  } else if (on !== null) {
    lines.push(b.alliances[on][0] === t ? `${t} is the captain of alliance ${on + 1}.` : `${t} is on alliance ${on + 1}.`);
  } else {
    lines.push(`${t} is seed ${b.order.indexOf(t) + 1}.`);
  }
  const [w, lo, hi] = A.odds.team.get(t);
  lines.push(`Wins the event ${pct(w)}${span(lo, hi)}.`);
  const picked = A.odds.picked.get(t);
  if (picked >= 0.005 && (on === null || b.alliances[on].length === 1)) {
    const by = A.odds.by.get(t);
    lines.push(`Picked ${pct(picked)}, mostly by alliance ${by.indexOf(Math.max(...by)) + 1}.`);
  }
  let options = "";
  if (A.plan && A.plan.options.length) {
    lines.push(`Captain ${pct(A.plan.turn)}. Best picks:`);
    options = `<div class="cols"><span>pick</span><span>you win the event</span></div><ol class="rows">` + A.plan.options.map((o) => `
      <li><a class="row cand" href="#team/${o.team}">
        <span class="team num">${o.team}</span>
        <span class="name">${esc(nameOf(o.team))}<small>${flagged(o.team)}still there ${pct(o.left)}</small></span>
        <span class="rating num">${o.win < 0.1 ? (o.win * 100).toFixed(1) + "%" : pct(o.win)}</span>
      </a></li>`).join("") + `</ol>`;
  }
  return `<div class="block yours">${lines.map((x) => `<p>${x}</p>`).join("")}</div>${options}${rpBlock(t)}`;
}

function flagged(t) {
  const f = notes.get(t).flag;
  return FLAGS[f] ? `<b>${FLAGS[f]}.</b> ` : "";
}

function selection() {
  const b = A.board;
  if (!b) return `<p class="legend">${A.pool.length ? "Not enough teams for alliance selection." : "No team list yet."}</p>`;
  workOut();
  const o = A.odds;
  const turn = b.turn();
  const seat = A.seat ?? turn;
  const hypothetical = A.ahead && !b.picksMade();
  const rows = o.final.map((a, k) => `
    <li class="al${k === turn && !hypothetical ? " now" : ""}">
      <span class="place num">${k + 1}</span>
      <span class="who num">${a.map((t, x) => `<a href="#team/${t}"${x && o.predicted.has(t) ? ' class="likely"' : ""}>${marked(t)}</a>`).join('<i>+</i>')}
        <small class="names">${a.map((x) => esc(nameOf(x)) || x).join(" + ")}</small>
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
  return `
    <p class="legend">${A.source}</p>
    <div class="cols"><span>Alliance</span><span>wins the event</span></div>
    <ol class="rows">${rows}</ol>
    <p class="legend">Grey is a likely pick, not made yet. Points are the expected match score.</p>
    <div class="block-head"><h2>Your team</h2></div>
    ${yours()}
    <div class="block-head"><h2>Still available, ${left.length} teams</h2></div>
    ${picking}
    ${A.said ? `<p class="error">${esc(A.said)}</p>` : ""}
    ${A.log.length ? `<div class="actions"><button class="plain" data-do="undo">Undo ${A.log[A.log.length - 1][0]}</button><button class="plain" data-do="restart">Start over</button></div>` : ""}
    <ol class="rows">${avail}</ol>`;
}

// ---- scouting: the teams and matches of one event ----

let scoutFilter = "all", scoutShow = "all";

// each team's quals at the open event: record, next match, and the matches it shares with your team
function facts() {
  if (A.facts && A.factsFor === me()) return A.facts;
  const mine = me(), out = new Map();
  const of = (t) => out.get(t) || out.set(t, { w: 0, l: 0, d: 0, next: null, with: [], against: [] }).get(t);
  A.pool.forEach(of);
  const quals = (A.event.matches || []).filter((m) => m.tournamentLevel === "Quals" && m.teams).sort((a, b) => a.id - b.id);
  for (const m of quals) {
    const done = !!(m.hasBeenPlayed && m.scores && m.scores.red);
    const mySide = (m.teams.find((x) => x.teamNumber === mine) || {}).alliance;
    for (const x of m.teams) {
      const f = of(x.teamNumber), c = x.alliance, o = c === "Red" ? "Blue" : "Red";
      if (done && !x.surrogate) {
        const a = m.scores[c.toLowerCase()].totalPoints, b = m.scores[o.toLowerCase()].totalPoints;
        f[a > b ? "w" : a < b ? "l" : "d"]++;
      }
      if (!done && !f.next) {
        f.next = { label: `Q${m.id}`, with: m.teams.filter((y) => y.alliance === c && y.teamNumber !== x.teamNumber).map((y) => y.teamNumber),
                   against: m.teams.filter((y) => y.alliance === o).map((y) => y.teamNumber) };
      }
      if (mySide && x.teamNumber !== mine) f[c === mySide ? "with" : "against"].push(`Q${m.id}${done ? "" : "*"}`);
    }
  }
  A.facts = out;
  A.factsFor = mine;
  return out;
}

const tally = (f) => (f.w + f.l + f.d ? `${f.w}-${f.l}${f.d ? `-${f.d}` : ""}` : "");

// the top of an open row in Scouting: how the team is doing here
function hereBlock(t) {
  const f = facts().get(t);
  if (!f) return "";
  const lines = [];
  const seed = A.board && A.board.order.includes(t) ? `seed ${A.board.order.indexOf(t) + 1}${A.ahead ? " (predicted)" : ""}` : "";
  const rec = tally(f);
  if (rec || seed) lines.push([rec && `${rec} here`, seed].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase()) + ".");
  if (f.next) lines.push(`Next: ${f.next.label}${f.next.with.length ? ` with ${f.next.with.join(" and ")}` : ""} vs ${f.next.against.join(" and ")}.`);
  const list = (x) => x.map((q) => q.replace("*", "")).join(", ");
  if (f.with.length) lines.push(`With you in ${list(f.with)}.`);
  if (f.against.length) lines.push(`Against you in ${list(f.against)}.`);
  return (lines.length ? `<div class="block here">${lines.map((x) => `<p>${x}</p>`).join("")}</div>` : "") + apBlock(t);
}
// for a match not played yet: who should win, how often, and how far to trust it
const forecast2 = (p) => `${p >= 0.5 ? "Red" : "Blue"} wins ${pct(Math.max(p, 1 - p))}, ${call(S.model, p, REGIONS[S.region] || S.region, P().usual)[0].toLowerCase()}`;
const chip = (act, k, label, on) => `<button class="chip" data-do="${act}" data-k="${k}" aria-pressed="${on}">${label}</button>`;

const SHOW = { all: "All teams", none: "No notes yet", want: "Want", unsure: "Unsure", avoid: "Avoid", with: "Plays with you", against: "Plays against you" };
const scoutKeep = { all: () => true, none: (t) => !notes.all[t], want: (t) => notes.get(t).flag === "want", unsure: (t) => notes.get(t).flag === "unsure",
  avoid: (t) => notes.get(t).flag === "avoid", with: (t) => facts().get(t).with.length > 0, against: (t) => facts().get(t).against.length > 0 };
// the last two only when your team is on this event's schedule
const showKeys = () => Object.keys(SHOW).filter((k) => (k !== "with" && k !== "against") || A.pool.some((t) => scoutKeep.with(t) || scoutKeep.against(t)));
const showLabel = (k) => `${SHOW[k]} (${A.pool.filter(scoutKeep[k]).length})`;

function scoutedLine() {
  const n = A.pool.filter((t) => notes.all[t]).length;
  return `Notes on ${n} of ${A.pool.length} teams.`;
}

function scoutTeams() {
  const pool = A.pool;
  if (!pool.length) return `<p class="legend">No team list yet.</p>`;
  const phase = (t, k) => (S.played.has(t) ? S.phases.strength(t)[k] : 0);
  const adv = advance();
  const by = { ap: (t) => (adv.get(t) || { total: 0 }).total, rating: (t) => S.model.strength(t), auto: (t) => phase(t, "auto"), tele: (t) => phase(t, "tele"), end: (t) => phase(t, "end") };
  const names = { ap: P().points, rating: "Rating", auto: "Auto", tele: "Teleop", end: "Endgame", seed: "Seed" };
  const can = (k) => (k !== "seed" && k !== "ap") || !!A.board;
  let sort = settings.get("scoutBy", "ap");
  if (!(sort in names) || !can(sort)) sort = "rating";
  if (!showKeys().includes(scoutFilter)) scoutFilter = "all";
  const order = sort === "seed" ? A.board.order.filter((t) => pool.includes(t)) : [...pool].sort((a, b) => by[sort](b) - by[sort](a) || a - b);
  const keep = scoutKeep;
  const rows = order.map((t, i) => [t, i + 1]).filter(([t]) => keep[scoutFilter](t) || isOpen("scout", t));
  const value = (t) => (sort === "ap" ? apShort(adv.get(t)) : sort === "rating" || sort === "seed" ? S.model.strength(t).toFixed(1) : by[sort](t).toFixed(0));
  // under the number: record here, and advancement points unless they're the big number
  const under = (t) => [tally(facts().get(t)), sort !== "ap" && adv.get(t) ? `${apShort(adv.get(t))} ${P().short}` : ""].filter(Boolean).join(", ");
  const list = rows.map(([t, place]) => `
    <li id="s${t}" class="${t === me() ? "mine" : ""}${isOpen("scout", t) ? " open" : ""}"><button class="row two" data-do="open" data-in="scout" data-team="${t}" aria-expanded="${isOpen("scout", t)}">
      <span class="place num">${place}</span>
      <span class="team num">${t}</span>
      <span class="name">${esc(nameOf(t))}<small data-snip="${t}" data-none="No notes yet">${snip(t, "No notes yet")}</small></span>
      <span class="rating num">${value(t)}<small>${under(t)}</small></span>
    </button>${dropFor("scout", t)}</li>`).join("");
  const some = [...adv.values()];
  const note = !some.length ? "" : [some.some((x) => x.soon) ? "~ is predicted." : "", some.some((x) => !x.posted) ? "Awards aren't counted until they're posted." : ""].filter(Boolean).join(" ");
  return `
    <p class="legend" id="scouted">${scoutedLine()}</p>
    <div class="pickers">
      <label>Sort by<select id="ssort">${Object.keys(names).filter(can).map((k) => `<option value="${k}"${k === sort ? " selected" : ""}>${names[k]}</option>`).join("")}</select></label>
      <label>Show<select id="sfilter">${showKeys().map((k) => `<option value="${k}"${k === scoutFilter ? " selected" : ""}>${showLabel(k)}</option>`).join("")}</select></label>
    </div>
    <div class="cols"><span>Team</span><span>${sort === "seed" ? "rating" : names[sort].toLowerCase()}</span></div>
    ${list ? `<ol class="rows">${list}</ol>` : `<p class="legend">No teams.</p>`}
    ${note && list ? `<p class="legend">${P().short} is ${P().points.toLowerCase()}. ${note}</p>` : ""}`;
}

// which matches sit in which round, by alliance count: [upper bracket rounds, lower bracket rounds]
const ROUNDS = { 4: [[[1, 2], [4]], [[3], [5]]], 6: [[[1, 2], [3, 4], [7]], [[5, 6], [8], [9]]], 8: [[[1, 2, 3, 4], [7, 8], [11]], [[5, 6], [10, 9], [12], [13]]] };

// the double elimination bracket from the playoff matches FTCScout has, or "" if they don't fit one
function bracketView(po) {
  const t = me();
  const caps = new Set(po.flatMap((r) => r.m.teams.filter((x) => x.allianceRole === "Captain").map((x) => x.teamNumber)));
  const n = Math.max(A.board ? A.board.alliances.length : allianceCount(A.pool.length), caps.size);
  if (!ROUNDS[n] || po.some((r) => !r.m.series)) return "";
  const [slots, fin] = bracket(n);
  if (po.some((r) => r.m.series > slots.length + 3)) return "";
  // a replayed tie has more than one match in its series, the last one decides
  const game = (series) => po.filter((r) => r.m.series === series).sort((x, y) => x.m.id - y.m.id).pop();
  const res = {};
  slots.forEach(([name], k) => {
    const r = game(k + 1);
    if (!r || !r.done) return;
    const s = r.m.scores;
    if (s.red.totalPoints === s.blue.totalPoints) return;
    const redWon = s.red.totalPoints > s.blue.totalPoints;
    res["W" + name] = redWon ? r.red : r.blue;
    res["L" + name] = redWon ? r.blue : r.red;
  });
  const nums = (list) => list.map((x) => (x === t ? `<mark>${x}</mark>` : `<span>${x}</span>`)).join("");
  const title = (from) => (from === fin[0] ? "Upper bracket winner" : from === fin[1] ? "Lower bracket winner" : `${from[0] === "W" ? "Winner" : "Loser"} of ${from.slice(1)}`);
  // every alliance has two lives and a loss takes one: hearts show what it has going into a match
  const key = allianceKey;
  const lost = (r) => (r.m.scores.red.totalPoints < r.m.scores.blue.totalPoints ? r.red : r.blue);
  const lowerSet = new Set(ROUNDS[n][1].flat().map((k) => `M${k}`));
  // in FRC the final is best of 3, so both alliances start it with two lives again
  const fresh = !RULES.reset, isFinal = (x) => x.m.series > slots.length;
  const lives = (teams, from, r) => {
    const lostIn = (which) => po.filter((x) => x.done && x.m.scores.red.totalPoints !== x.m.scores.blue.totalPoints && (!r || x.m.id < r.m.id) && which(x) && key(lost(x)) === key(teams)).length;
    if (fresh && (r ? isFinal(r) : from === fin[0] || from === fin[1])) return teams && r ? 2 - lostIn(isFinal) : 2;
    if (teams) return 2 - lostIn(() => true);
    return typeof from === "number" || (from[0] === "W" && !lowerSet.has(from.slice(1))) ? 2 : 1;
  };
  // k hearts left, then one crossed out if it was lost in this very match, then the empty ones
  const hearts = (k, gone = 0) => {
    k = Math.max(0, k);
    const shape = `<path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.9 4.5 6.6 4.5c2 0 3.6 1 5.4 3 1.8-2 3.4-3 5.4-3 3.7 0 5.7 3.9 4.2 7.3C19.5 16.4 12 21 12 21z"/>`;
    const heart = (kind) => `<svg class="${kind}" viewBox="0 0 24 24" aria-hidden="true">${shape}${kind === "gone" ? `<polyline points="12.5,6.5 9.5,10.5 14,13.5 11,21.5"/>` : ""}</svg>`;
    return `<span class="hearts" role="img" aria-label="${k} ${k === 1 ? "life" : "lives"} left${gone ? ", lost one here" : ""}">${heart("on").repeat(k)}${heart("gone").repeat(gone)}${heart("off").repeat(Math.max(0, 2 - k - gone))}</span>`;
  };
  // one alliance in a card: its teams one above the other, or where it comes from
  // which alliance number a pair of teams is, from the seeded slots they started in
  let seeds = null;
  const seedOf = (teams) => {
    if (!seeds) {
      seeds = new Map();
      slots.forEach(([, a, b], k) => {
        const g = game(k + 1);
        if (g && typeof a === "number") seeds.set(key(g.red), a);
        if (g && typeof b === "number") seeds.set(key(g.blue), b);
      });
    }
    return seeds.get(key(teams)) || "";
  };
  const side = (c, teams, from, right, won, r, beaten) => {
    const known = teams || res[from];
    const seed = known ? seedOf(known) : "";
    const who = known ? nums(known)
      : `<span class="from">${typeof from === "number" ? `Seed ${from}` : title(from)}</span>`;
    const left = lives(known, from, r) - (beaten ? 1 : 0);
    return `<span class="bside ${c}${won ? " won" : ""}${beaten && left <= 0 ? " out" : ""}"><i></i><span class="vh">${c}</span><em class="seed num"${seed ? ` title="Alliance ${seed}"` : ""}>${seed ? `<span class="vh">alliance </span>${seed}` : ""}</em><span class="bteams num">${who}</span>${hearts(left, beaten ? 1 : 0)}<b class="num">${right}</b></span>`;
  };
  const card = (name, r, a, b) => {
    let right = ["", ""], won = null;
    if (r && r.done) {
      const s = r.m.scores;
      right = [s.red.totalPoints, s.blue.totalPoints];
      won = right[0] > right[1] ? 0 : right[1] > right[0] ? 1 : null;
    } else if (r && r.p !== null) {
      right = r.guess.map((x) => `<span class="est">${x}</span>`);
      won = r.p >= 0.5 ? 0 : 1;
    }
    // where a lower bracket match gets the alliances that just lost
    const fell = [a, b].filter((x) => typeof x === "string" && x[0] === "L").map((x) => x.slice(1));
    const tag = name[0] !== "M" ? "" : fell.length === 2 ? `losers of ${fell.join(", ")}` : fell.length ? `+ loser of ${fell[0]}` : [a, b].some((x) => typeof x === "number" && typeof a !== typeof b) ? `seed ${typeof a === "number" ? a : b} joins` : "";
    const inner = `<span class="bname">${name}<small>${tag}</small></span>${side("red", r && r.red, a, right[0], won === 0, r, !!(r && r.done) && won === 1)}${side("blue", r && r.blue, b, right[1], won === 1, r, !!(r && r.done) && won === 0)}`;
    const cls = `bcard${r && r.mine ? " mine" : ""}`;
    const foot = r && !r.done && r.p !== null ? `<span class="bfoot">Predicted. ${forecast2(r.p)}.</span>` : "";
    return r && r.can ? `<button class="${cls}" data-slot="${name}" data-do="loadmatch" data-red="${r.red.join(",")}" data-blue="${r.blue.join(",")}" title="Open in Match">${inner}${foot}</button>`
      : `<div class="${cls}" data-slot="${name}">${inner}${foot}</div>`;
  };
  // the final: the upper bracket's alliance has to lose twice
  const finals = po.filter((r) => r.m.series > slots.length).sort((x, y) => x.m.id - y.m.id);
  const upper = res[fin[0]], lower = res[fin[1]];
  const wins = (teams) => finals.filter((r) => r.done && teams && r.m.scores.red.totalPoints !== r.m.scores.blue.totalPoints && key(r.m.scores.red.totalPoints > r.m.scores.blue.totalPoints ? r.red : r.blue) === key(teams)).length;
  const champ = wins(upper) >= (RULES.reset ? 1 : 2) ? upper : wins(lower) >= 2 ? lower : null;
  const last = finals.length ? finals.map((r, i) => card(finals.length > 1 ? `Final ${i + 1}` : "Final", r, fin[0], fin[1])).join("") : card("Final", null, fin[0], fin[1]);
  // each half is its own tree: a line only ever joins a match to the one its winner plays next
  const half = (heading, note, rows) => {
    const inside = new Set(rows.flat().map((k) => `M${k}`));
    const links = slots.filter(([name]) => inside.has(name)).flatMap(([name, a, b]) =>
      [a, b].filter((x) => typeof x === "string" && x[0] === "W" && inside.has(x.slice(1))).map((x) => [x.slice(1), name]));
    return `<h3 class="lane">${heading}<small>${note}</small></h3>
      <div class="tree" data-links="${esc(JSON.stringify(links))}"><svg aria-hidden="true"></svg>
        ${rows.map((row) => `<div class="brow">${row.map((k) => card(`M${k}`, game(k), slots[k - 1][1], slots[k - 1][2])).join("")}</div>`).join("")}
      </div>`;
  };
  // every alliance at a glance: who's still in and with how many lives
  const all = new Map();
  for (const r of po) for (const tm of [r.red, r.blue]) if (!all.has(key(tm))) all.set(key(tm), { teams: tm, seed: 99 });
  slots.forEach(([, a, b], k) => {
    const r = game(k + 1);
    if (r && typeof a === "number") all.get(key(r.red)).seed = a;
    if (r && typeof b === "number") all.get(key(r.blue)).seed = b;
  });
  const table = [...all.values()].sort((x, y) => x.seed - y.seed).map((al) => {
    const losses = po.filter((x) => x.done && x.m.scores.red.totalPoints !== x.m.scores.blue.totalPoints && key(lost(x)) === key(al.teams)).sort((x, y) => x.m.id - y.m.id);
    const finalist = fresh && po.some((x) => isFinal(x) && [x.red, x.blue].some((tm) => key(tm) === key(al.teams)));
    let left = Math.max(0, 2 - (finalist ? losses.filter(isFinal) : losses).length);
    if (finalist && champ && key(champ) !== key(al.teams)) left = 0;
    const end = losses[losses.length - 1];
    const state = champ && key(champ) === key(al.teams) ? "Winner" : left ? "still in" : `out in ${end.m.series > slots.length ? "the Final" : `M${end.m.series}`}`;
    return `<li class="${al.teams.includes(t) ? "mine " : ""}${left ? "" : "dead"}"><em class="num">${al.seed < 99 ? al.seed : ""}</em><span class="num pairs">${named(al.teams)}</span>${hearts(left)}<small>${state}</small></li>`;
  }).join("");
  return `<div class="block-head"><h2>Playoffs</h2></div>
    <h3 class="lane">Lives left</h3>
    <ol class="lives">${table}</ol>
    ${half("Upper bracket", hearts(2), ROUNDS[n][0])}
    ${half("Lower bracket", hearts(1), ROUNDS[n][1])}
    <h3 class="lane">Final</h3>
    <div class="tree"><div class="brow">${last}</div></div>`;
}

// the lines of each tree, measured from where the cards ended up
function drawTree() {
  for (const tree of page.querySelectorAll(".tree[data-links]")) {
    const svg = tree.querySelector("svg"), box = tree.getBoundingClientRect();
    const cards = new Map([...tree.querySelectorAll(".bcard")].map((c) => [c.dataset.slot, c.getBoundingClientRect()]));
    svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    svg.innerHTML = JSON.parse(tree.dataset.links).map(([from, to]) => {
      const a = cards.get(from), b = cards.get(to);
      if (!a || !b) return "";
      const x1 = a.left - box.left + a.width / 2, y1 = a.bottom - box.top;
      const x2 = b.left - box.left + b.width / 2, y2 = b.top - box.top;
      return `<path d="M${x1} ${y1}V${(y1 + y2) / 2}H${x2}V${y2}"/>`;
    }).join("");
  }
}
window.addEventListener("resize", drawTree);

function scoutMatches() {
  const t = me();
  const stations = (m, c) => m.teams.filter((x) => x.alliance === c).sort((a, b) => (a.station < b.station ? -1 : 1)).map((x) => x.teamNumber);
  let playoffs = 0;
  const all = [...(A.event.matches || [])].filter((m) => m.teams && m.teams.length)
    .sort((a, b) => (a.tournamentLevel === "Quals" ? 0 : 1) - (b.tournamentLevel === "Quals" ? 0 : 1) || a.id - b.id)
    .map((m) => {
      const red = stations(m, "Red"), blue = stations(m, "Blue");
      const done = !!(m.hasBeenPlayed && m.scores && m.scores.red);
      const can = red.length === P().per && blue.length === P().per && new Set([...red, ...blue]).size === 2 * P().per;
      const quals = m.tournamentLevel === "Quals";
      return { m, red, blue, done, can, quals, label: quals ? `Q${m.id}` : `P${++playoffs}`,
               counts: !m.teams.some((x) => x.teamNumber === t && x.surrogate), p: !done && can ? winRange(S.model, red, blue)[0] : null,
               guess: !done && can ? [Math.round(scoreRange(S.model, red)[0]), Math.round(scoreRange(S.model, blue)[0])] : null,
               mine: red.includes(t) ? "red" : blue.includes(t) ? "blue" : null };
    });
  if (!all.length) return `<p class="legend">Schedule isn't out yet.</p>`;
  const my = all.filter((r) => r.mine && r.quals && r.counts);
  let about = "";
  if (my.length) {
    const played = my.filter((r) => r.done), left = my.filter((r) => !r.done);
    const won = played.filter((r) => { const s = r.m.scores, o = r.mine === "red" ? "blue" : "red"; return s[r.mine].totalPoints > s[o].totalPoints; }).length;
    const lines = [`${t}: won ${won} of ${played.length}, ${left.length} to go.`];
    const rated = left.filter((r) => r.p !== null);
    if (rated.length) {
      const wins = rated.reduce((sum, r) => sum + (r.mine === "red" ? r.p : 1 - r.p), 0);
      const next = rated[0], side = next.mine, other = side === "red" ? "blue" : "red";
      lines.push(`Expect about ${wins.toFixed(1)} more ${wins.toFixed(1) === "1.0" ? "win" : "wins"}.`);
      lines.push(`Next: ${next.label} with ${next[side].filter((x) => x !== t).join(" and ")} vs ${next[other].join(" and ")}, ${pct(side === "red" ? next.p : 1 - next.p)} to win.`);
    }
    const ap = advance().get(t);
    if (ap) lines.push(`${P().points}: ${apTotal(ap)}.`);
    about = `<div class="block yours">${lines.map((x) => `<p>${x}</p>`).join("")}</div>`;
  }
  const playoff = all.filter((r) => !r.quals);
  const tree = playoff.length ? bracketView(playoff) : "";
  const rows = tree ? all.filter((r) => r.quals) : all; // playoffs are drawn as the bracket when they fit one
  const left = rows.filter((r) => !r.done);
  if ((scoutShow === "mine" && !my.length) || (scoutShow === "left" && (!left.length || left.length === rows.length))) scoutShow = "all";
  const some = scoutShow === "mine" ? rows.filter((r) => r.mine) : scoutShow === "left" ? left : rows;
  // what's coming up first, then the latest result and back from there
  const show = [...some.filter((r) => !r.done), ...some.filter((r) => r.done).reverse()];
  const nums = (list) => list.map((x) => (x === t ? `<mark>${x}</mark>` : `<span>${x}</span>`)).join("");
  const list = show.map((r) => {
    const s = r.m.scores;
    // what each side has on the right: its score, or how often it should win
    const right = { red: "", blue: "" };
    let won = null;
    if (r.done) {
      right.red = s.red.totalPoints;
      right.blue = s.blue.totalPoints;
      won = right.red > right.blue ? "red" : right.blue > right.red ? "blue" : null;
    } else if (r.p !== null) {
      right.red = `<span class="est">${r.guess[0]}</span>`;
      right.blue = `<span class="est">${r.guess[1]}</span>`;
      won = r.p >= 0.5 ? "red" : "blue";
    }
    const label = r.label;
    const line = (c) => `<span class="side2 ${c}${won === c ? " won" : ""}"><i></i><span class="vh">${c}</span><span class="who2 num pairs">${named(r[c])}</span><b class="num">${right[c]}</b></span>`;
    const inner = `<span class="place num">${label}${r.done || r.p === null ? "" : "<small>to play</small>"}</span>${line("red")}${line("blue")}${r.done || r.p === null ? "" : `<span class="pline">Predicted. ${forecast2(r.p)}.</span>`}`;
    return `<li${r.mine ? ' class="mine"' : ""}>${r.can
      ? `<button class="mrow" data-do="loadmatch" data-red="${r.red.join(",")}" data-blue="${r.blue.join(",")}" title="Open in Match">${inner}</button>`
      : `<div class="mrow">${inner}</div>`}</li>`;
  }).join("");
  return `
    ${about}
    ${tree}
    ${tree ? `<div class="block-head"><h2>Qualification matches</h2></div>` : ""}
    ${my.length || (left.length && left.length < rows.length) ? `<div class="chips">${chip("smine", "all", `All ${rows.length}`, scoutShow === "all")}${my.length ? chip("smine", "mine", `${t}'s ${rows.filter((r) => r.mine).length}`, scoutShow === "mine") : ""}${left.length && left.length < rows.length ? chip("smine", "left", `To play ${left.length}`, scoutShow === "left") : ""}</div>` : ""}
    <ol class="rows">${list}</ol>
    <p class="legend">${tree ? "" : playoff.length ? "P is playoffs. " : ""}Tap a match to open it.</p>`;
}

function scoutingPage() {
  const code = currentEvent();
  if (!code && S.wide) {
    const r = (S.teams.get(me()) || {}).region;
    page.innerHTML = `<div class="empty"><h1>Events are by region</h1><p>${esc(REGIONS[S.region])} has rankings and match predictions. Schedules, selection and advancement are in each region.</p></div>
      ${r ? `<div class="actions"><button class="plain" data-region="${esc(r)}">Open ${esc(REGIONS[r] || r)}</button></div>` : ""}`;
    return;
  }
  if (!code) {
    page.innerHTML = `<div class="empty"><h1>No events yet</h1><p>Try Update data when you're online.</p></div>`;
    return;
  }
  openEvent(code);
  const e = A.event;
  let view = settings.get("scout", "teams");
  if (!["teams", "matches", "picks"].includes(view)) view = "teams";
  const seg = [["teams", "Teams"], ["matches", "Matches"], ["picks", "Selection"]].map(([k, label]) =>
    `<button data-do="scout" data-k="${k}" aria-pressed="${k === view}">${label}</button>`).join("");
  page.innerHTML = `<button class="event" data-do="events"><b>${esc(e.name)}</b><small>${day(e.start)}, ${kind(e.type)}, ${A.pool.length} teams</small><span>Change</span></button>
    <div class="seg">${seg}</div>
    <div id="scout">${view === "matches" ? scoutMatches() : view === "picks" ? selection() : scoutTeams()}</div>`;
  wireOpen();
  drawTree();
  const pickers = { ssort: (v) => settings.set("scoutBy", v), sfilter: (v) => (scoutFilter = v) };
  for (const id in pickers) {
    const el = document.getElementById(id);
    if (el) el.addEventListener("change", () => { pickers[id](el.value); scoutingPage(); document.getElementById(id).focus({ preventScroll: true }); });
  }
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

let regionPlace = "All";

// the first screen: which program, your team number, then straight to your region
let welcome = { step: 1, region: null, picking: false, note: "" };

function welcomePage() {
  if (welcome.step === 2) {
    const r = welcome.region;
    page.innerHTML = `<div class="empty"><h1>${me()} plays in ${esc(REGIONS[r])}</h1><p>About 2 MB to download. Works offline after.</p></div>
      <div class="hello"><button class="go" data-region="${esc(r)}">Continue to ${esc(REGIONS[r])}</button>
        <button class="plain" data-do="pickregion">Pick another region</button></div>`;
    return;
  }
  page.innerHTML = `<div class="empty" style="padding-bottom:4px"><h1>FIRST Match Predictor</h1><p>${P().claim}</p></div>
    <div class="seg prog" role="group" aria-label="Program">${Object.entries(PROGRAMS).map(([k, p]) =>
      `<button data-do="program" data-k="${k}" aria-pressed="${k === settings.program}">${p.name}</button>`).join("")}</div>
    <form class="hello" id="hello"><label for="hellome">Your ${P().name} team number</label>
      <input id="hellome" inputmode="numeric" pattern="[0-9]*" maxlength="5" placeholder="Team number" value="${me() || ""}" autocomplete="off">
      <button class="go">Continue</button></form>
    <div class="links"><button data-do="pickregion">No team, just pick a region</button></div>`;
  document.getElementById("hello").addEventListener("submit", async (e) => {
    e.preventDefault();
    const box = document.getElementById("hellome");
    if (!setMe(box.value)) return box.focus();
    const go = e.target.querySelector(".go");
    go.disabled = true;
    go.textContent = "Looking it up...";
    let r = null;
    try {
      r = ((await fetchWide(settings.program, "where.json")) || {})[me()];
    } catch { /* offline or not there yet: pick by hand */ }
    if (r && REGIONS[r]) welcome = { ...welcome, step: 2, region: r };
    else welcome = { ...welcome, picking: true, note: `Couldn't find where ${me()} plays. Pick the region here.` };
    show();
  });
}

function regionPage(first) {
  const every = Object.entries(REGIONS).filter(([c]) => c[0] !== "*");
  const count = (p) => (p === "All" ? every.length : every.filter(([c]) => placeOf(c) === p).length);
  const prog = `<div class="seg prog" role="group" aria-label="Program">${Object.entries(PROGRAMS).map(([k, p]) =>
    `<button data-do="program" data-k="${k}" aria-pressed="${k === settings.program}">${p.name}</button>`).join("")}</div>
    <p class="sota">${P().claim}</p>`;
  if (!every.length) {
    page.innerHTML = `${prog}<div class="empty"><h1>No FRC matches yet</h1><p>They haven't been put on the site. Try again later.</p></div>`;
    return;
  }
  page.innerHTML = `
    ${prog}
    ${welcome.note ? `<p class="old">${esc(welcome.note)}</p>` : ""}
    ${first ? `<div class="empty" style="padding-bottom:8px"><h1>Where do you compete?</h1><p>About 2 MB. Works offline after.</p></div>
      <div class="where-row" style="padding-bottom:0"><input id="firstme" inputmode="numeric" pattern="[0-9]*" maxlength="5" placeholder="Your team number (optional)" value="${me() || ""}" autocomplete="off" aria-label="Your team number"></div>` : ""}
    <div class="where-row"><input type="search" id="rq" placeholder="Search regions" aria-label="Find a region" autocomplete="off"></div>
    <div class="places" role="group" aria-label="Show regions in">${["All", ...PLACES].map((p) =>
      `<button class="chip" data-do="place" data-k="${p}" aria-pressed="${p === regionPlace}">${p === "Latin America and the Caribbean" ? "Latin America" : p}<small>${count(p)}</small></button>`).join("")}</div>
    <div id="regions"></div>`;
  const fill = () => {
    const q = document.getElementById("rq").value.trim().toLowerCase();
    // "wa" finds Washington from its code, "texs" still finds Texas
    const rows = q ? find(q, every, ([c, n]) => [null, n, `${c} ${c.replace(/^(US|CA)(?=..)/, "")} ${placeOf(c)}`], 30) : every.filter(([c]) => regionPlace === "All" || placeOf(c) === regionPlace);
    const at = S ? S.region : settings.get("region");
    // whole areas go first: World under All, All United States under United States
    const whole = areas().filter((a) => (q ? a.name.toLowerCase().includes(q) : a.place === regionPlace));
    document.getElementById("regions").innerHTML = whole.map((a) => `<button class="pick whole" data-region="*${a.code}"${"*" + a.code === at ? ' aria-current="true"' : ""}>
      ${esc(a.name)}<small>${a.teams} teams, rankings and matches</small></button>`).join("") + (rows.map(([c, n]) => `<button class="pick" data-region="${c}"${c === at ? ' aria-current="true"' : ""}>
      ${q ? bold(n, q) : esc(n)}<small>${q || regionPlace === "All" ? esc(placeOf(c)) : c}</small></button>`).join("") || (whole.length ? "" : `<p class="legend">No region by that name.</p>`));
  };
  fill();
  document.getElementById("rq").addEventListener("input", fill);
  const on = page.querySelector('.places [aria-pressed="true"]');
  if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" });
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
let lastTop = null; // the tab or sheet on screen, to know which way the next one slides in
const TABS = ["rankings", "match", "scouting", "notes", "me"];

function slide(kind) {
  page.classList.remove("from-left", "from-right", "rise");
  if (!kind || calm.matches) return;
  void page.offsetWidth;
  page.classList.add(kind);
}

function show() {
  const key = location.hash || "#rankings";
  // what was being typed in, to hand the cursor back after the page is redrawn
  const was = document.activeElement;
  const held = was && page.contains(was) && key === shown ? (was.id ? "#" + was.id : was.classList.contains("note") ? "li.open .note, .note" : "") : "";
  const caret = held && "selectionStart" in was ? was.selectionStart : null;
  if (shown !== null && key !== shown) scrolls[shown] = window.scrollY;
  const route = (location.hash.slice(1) || "rankings").split("/");
  if (route[0] === "alliance") route[0] = "scouting"; // what the tab used to be called
  const sheet = SHEETS.includes(route[0]);
  if (TABS.includes(route[0])) document.getElementById("tabs").style.setProperty("--at", TABS.indexOf(route[0]));
  document.body.classList.toggle("sheet", sheet || !S);
  tabs.forEach((a) => (a.getAttribute("href") === "#" + route[0] ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  bar(route);
  if (busy && !S) {
    page.innerHTML = `<p class="busy">${esc(busy)}</p>`;
    return;
  }
  if (!S && !REGIONS[settings.get("region")] && !welcome.picking && route[0] !== "region") {
    welcomePage();
    if (failed) page.insertAdjacentHTML("afterbegin", `<p class="error">${esc(failed)}</p>`);
    return;
  }
  if (route[0] === "region" || !S) {
    regionPage(!S && !REGIONS[settings.get("region")]);
    if (failed) page.insertAdjacentHTML("afterbegin", `<p class="error">${esc(failed)}</p>`);
    return;
  }
  if (route[0] === "team") teamPage(Number(route[1]));
  else if (route[0] === "match") match();
  else if (route[0] === "notes") notesPage();
  else if (route[0] === "scouting") scoutingPage();
  else if (route[0] === "event") eventPage();
  else if (route[0] === "me") mePage();
  else rankings();
  if (S.stale && route[0] !== "notes" && route[0] !== "event" && (route[0] !== "me" || me())) page.insertAdjacentHTML("afterbegin", `<p class="old">No matches in ${esc(REGIONS[S.region] || S.region)} yet this season. Everything here goes by last season's matches, so take it as a rough guide. It's a new game with new robots.</p>`);
  if (failed) page.insertAdjacentHTML("afterbegin", `<p class="error">${esc(failed)}</p>`);
  if (key !== shown) {
    if (route[0] !== "event") window.scrollTo(0, route[0] === "team" ? 0 : scrolls[key] || 0);
    document.getElementById("toast").hidden = true;
  }
  if (lastTop !== null && route[0] !== lastTop) {
    const from = TABS.indexOf(lastTop), to = TABS.indexOf(route[0]);
    slide(from < 0 || to < 0 ? "rise" : to > from ? "from-right" : "from-left");
  }
  lastTop = route[0];
  shown = key;
  const back = held && page.querySelector(held);
  if (back) {
    back.focus({ preventScroll: true });
    try { if (caret !== null) back.setSelectionRange(caret, caret); } catch { /* number boxes have no caret */ }
  }
}

// trying an award on a team before the real ones are posted
document.addEventListener("change", (e) => {
  const el = e.target.closest("select[data-award]");
  if (!el || !A) return;
  const all = settings.get("whatif", {}), mine = all[A.event.code] || {};
  if (Number(el.value)) mine[el.dataset.award] = Number(el.value);
  else delete mine[el.dataset.award];
  if (Object.keys(mine).length) all[A.event.code] = mine;
  else delete all[A.event.code];
  settings.set("whatif", all);
  show();
});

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
    location.hash = "#scouting";
    return;
  }
  const team = Number(el.dataset.team);
  const act = el.dataset.do, which = el.dataset.k;
  // these redraw the page, so put the focus back on the button that was pressed
  if (["scout", "smine", "nfilter", "seat", "place"].includes(act)) setTimeout(() => {
    const again = page.querySelector(`[data-do="${act}"][data-k="${which}"]`);
    if (again) again.focus({ preventScroll: true });
  }, 0);
  switch (act) {
    case "open": toggleRow(el.closest("li"), el.dataset.in, team); break;
    case "tome": location.hash = "#me"; break;
    case "showme": {
      opened = { in: "rankings", team: me() };
      show();
      const row = document.getElementById("t" + me());
      if (row) row.scrollIntoView({ block: "start" });
      else toast(`${me()} hasn't played in ${REGIONS[S.region]} this season.`);
      break;
    }
    case "place": regionPlace = el.dataset.k; regionPage(!S && !REGIONS[settings.get("region")]); break;
    case "pickregion": welcome = { ...welcome, picking: true }; show(); break;
    case "scout": settings.set("scout", el.dataset.k); scoutingPage(); slide("rise"); break;
    case "smine": scoutShow = el.dataset.k; scoutingPage(); break;
    case "loadmatch":
      settings.set("match", { red: el.dataset.red.split(","), blue: el.dataset.blue.split(",") });
      location.hash = "#match";
      break;
    case "nfilter": noteFilter = el.dataset.k; notesPage(); break;
    case "addnote": addNote(team); break;
    case "delnote":
      lastNote = [team, notes.get(team)];
      notes.set(team, "", "");
      if (isOpen("notes", team)) opened = null;
      show();
      toast(`Note on ${team} deleted.`, "unnote");
      break;
    case "unnote":
      if (lastNote) notes.set(lastNote[0], lastNote[1].note, lastNote[1].flag);
      lastNote = null;
      show();
      document.getElementById("toast").hidden = true;
      break;
    case "copynotes": copyNotes(); break;
    case "unme": settings.set("me", null); show(); document.getElementById("mynum").focus(); break;
    case "toevent": settings.set("event", { ...settings.get("event", {}), [S.region]: el.dataset.code }); break;
    case "back":
      // switched program and picked nothing: back to the region it had before
      if (!S && REGIONS[settings.get("region")]) {
        location.hash = "#rankings";
        load(settings.get("region"));
      } else history.length > 1 ? history.back() : (location.hash = "#rankings");
      break;
    case "region": location.hash = "#region"; break;
    case "program":
      if (el.dataset.k === settings.program) break;
      settings.set("program", el.dataset.k);
      S = null;
      A = null;
      opened = null;
      regionPlace = "All";
      useProgram().then(show);
      break;
    case "update": load(S.region, true); break;
    case "mine":
      settings.set("me", team === me() ? null : team);
      show();
      toast(team === me() ? `${team} is your team.` : `${team} removed.`);
      break;
    case "tomatch": {
      const m = matchTeams();
      const slot = ["red", "blue"].flatMap((c) => m[c].map((x, i) => [c, i])).find(([c, i]) => !m[c][i]) || ["red", 0];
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
    case "seat": A.seat = Number(el.dataset.k); scoutingPage(); break;
    case "undo": undoPick(); break;
    case "restart": restart(); break;
    case "clear": settings.set("match", null); match(); break;
  }
});

window.addEventListener("hashchange", show);
// iOS only shows a button's pressed look when something listens for touches
document.addEventListener("touchstart", () => {}, { passive: true });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {}); // some in-app browsers don't allow it, the app still works online

useProgram().then(() => {
  const start = settings.get("region");
  if (start) load(start);
  else show();
});
