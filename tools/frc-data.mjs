// Builds the FRC files the phone app reads, from The Blue Alliance, in the same shape
// FTCScout gives FTC events. Runs on a schedule (frc-data.yml) with TBA_KEY set.
//
//   node tools/frc-data.mjs [folder, default frc]
//
// Writes  index.json            the season and the regions there are
//         <year>/<region>.json  that region's events, with matches and awards
//         teams/<region>.json   the teams seen there
// An event that ended a few days ago is kept as it is, so most runs ask for very little.

import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const TBA = "https://www.thebluealliance.com/api/v3";
const KEY = process.env.TBA_KEY;
const OUT = process.argv[2] || "frc";
const SETTLED = 3 * 86400000;

const TYPES = { 0: "Regional", 1: "District", 2: "DistrictChampionship", 3: "ChampionshipDivision", 4: "Championship", 5: "DistrictChampionshipDivision", 6: "FestivalOfChampions" };
const LEVELS = ["qm", "ef", "qf", "sf", "f"];
const STATIONS = ["One", "Two", "Three", "Four"];
const ROLES = ["Captain", "FirstPick", "SecondPick", "Backup"];
const AWARDS = { 0: "Impact", 1: "Winner", 2: "Finalist", 9: "EngineeringInspiration", 10: "RookieAllStar" };
const STATES = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", PR: "Puerto Rico", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming" };

let asked = 0;

async function get(route) {
  for (let i = 0; i < 5; i++) {
    asked += 1;
    let r;
    try {
      r = await fetch(TBA + route, { headers: { "X-TBA-Auth-Key": KEY } });
    } catch {
      r = null;
    }
    if (r && r.status === 404) return null;
    if (r && r.ok) return r.json();
    if (r && r.status === 401) throw new Error("The Blue Alliance didn't accept TBA_KEY");
    await new Promise((ok) => setTimeout(ok, 2000 * (i + 1)));
  }
  throw new Error(`${route} keeps failing`);
}

// run work(item) for every item, a few at a time
async function each(items, work, at = 6) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: at }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  }));
  return out;
}

const num = (key) => Number(String(key).replace("frc", ""));
const iso = (s) => (s ? new Date(s * 1000).toISOString() : null);

// [code, name, where the picker files it] of the region an event belongs to
function regionOf(e) {
  const usa = e.country === "USA";
  if ([3, 4, 6].includes(e.event_type)) return ["cmp", "Championship", "Championship"];
  if (e.district) {
    const name = e.district.display_name.replace(/\s+-\s+FIRST.*$/i, "").replace(/^FIRST\s+(in\s+)?/i, "").replace(/^Canada\s+-\s+/i, "").replace(/\s+(District|Robotics)$/i, "");
    return [e.district.abbreviation, name, usa ? "United States" : e.country === "Canada" ? "Canada" : "Elsewhere"];
  }
  if (usa && e.state_prov) {
    const st = Object.keys(STATES).find((k) => k === e.state_prov || STATES[k] === e.state_prov);
    if (st) return [`us-${st.toLowerCase()}`, STATES[st], "United States"];
  }
  const country = e.country || "Elsewhere";
  return [country.toLowerCase().normalize("NFD").replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "") || "elsewhere", country, country === "Canada" ? "Canada" : "Elsewhere"];
}

// the end of the match that isn't auto or teleop, whatever this year's game calls it
function endPoints(b) {
  const keys = Object.keys(b).filter((k) => /^end.?game.*points$/i.test(k) && typeof b[k] === "number");
  const k = keys.find((x) => /total/i.test(x)) || keys[0];
  return k ? b[k] : null;
}

function side(m, colour, roles, odd) {
  const a = m.alliances[colour], b = (m.score_breakdown || {})[colour] || null;
  const out = { totalPoints: a.score, totalPointsNp: a.score - ((b && b.foulPoints) || 0), autoPoints: b && typeof b.autoPoints === "number" ? b.autoPoints : null, endPoints: b ? endPoints(b) : null };
  if (!b) return out;
  let bonus = 0;
  for (const [k, v] of Object.entries(b)) {
    if (typeof v !== "boolean" || !/Achieved$/.test(k) || /coop/i.test(k)) continue;
    out[k.replace(/(Bonus)?Achieved$/, "") + "Rp"] = v;
    bonus += v ? 1 : 0;
  }
  if (m.comp_level === "qm" && typeof b.rp === "number") {
    const other = m.alliances[colour === "red" ? "blue" : "red"].score;
    if ((a.score > other ? 3 : a.score === other ? 1 : 0) + bonus !== b.rp) odd.n += 1;
  }
  return out;
}

function matchesOf(list, roles, odd) {
  const order = [...list].sort((x, y) => LEVELS.indexOf(x.comp_level) - LEVELS.indexOf(y.comp_level) || x.set_number - y.set_number || x.match_number - y.match_number);
  return order.map((m, i) => {
    const red = m.alliances.red, blue = m.alliances.blue;
    const played = red.score != null && blue.score != null && red.score >= 0 && blue.score >= 0 && !!(m.actual_time || m.post_result_time || m.score_breakdown);
    const teams = [["Red", red], ["Blue", blue]].flatMap(([c, a]) => a.team_keys.map((k, x) => ({
      alliance: c, station: STATIONS[x] || "Four", teamNumber: num(k), surrogate: (a.surrogate_team_keys || []).includes(k), allianceRole: m.comp_level === "qm" ? null : roles.get(num(k)) || null })));
    return {
      id: i + 1, key: m.key, hasBeenPlayed: played,
      tournamentLevel: m.comp_level === "qm" ? "Quals" : "DoubleElim",
      series: m.comp_level === "sf" ? m.set_number : m.comp_level === "f" ? 13 + m.match_number : null,
      actualStartTime: iso(m.actual_time), scheduledStartTime: iso(m.time || m.predicted_time),
      teams, scores: played ? { red: side(m, "red", roles, odd), blue: side(m, "blue", roles, odd) } : null,
    };
  });
}

function awardsOf(list, alliances) {
  const out = [];
  for (const a of list) for (const r of a.recipient_list || []) {
    if (!r.team_key) continue;
    const t = num(r.team_key);
    const al = alliances.find((x) => x.includes(t));
    out.push({
      teamNumber: t, type: AWARDS[a.award_type] || "Other", kind: a.award_type,
      name: a.name.replace(/\s+sponsored by.*$/i, "").replace(/^(District Championship|District Event|District|Regional|Championship Division|Championship|Division)\s+/i, "").trim(),
      placement: (a.award_type === 1 || a.award_type === 2) && al ? al.indexOf(t) + 1 : null,
      personName: r.awardee || null, divisionName: null,
    });
  }
  return out;
}

async function eventOf(e, people, odd) {
  const [ms, teams, awards, picked] = await Promise.all([
    get(`/event/${e.key}/matches`), get(`/event/${e.key}/teams`), get(`/event/${e.key}/awards`), get(`/event/${e.key}/alliances`)]);
  const alliances = (picked || []).map((a) => a.picks.map(num));
  const roles = new Map(alliances.flatMap((a) => a.map((t, x) => [t, ROLES[Math.min(x, 3)]])));
  for (const t of teams || []) people.set(t.team_number, { number: t.team_number, name: t.nickname || "", city: t.city || "", rookieYear: t.rookie_year || null });
  const matches = matchesOf(ms || [], roles, odd);
  return {
    frc: true, code: e.key, name: e.short_name || e.name, type: TYPES[e.event_type], start: e.start_date, end: e.end_date,
    hasMatches: matches.some((m) => m.hasBeenPlayed), teams: (teams || []).map((t) => ({ teamNumber: t.team_number })).sort((a, b) => a.teamNumber - b.teamNumber),
    alliances, awards: awardsOf(awards || [], alliances), matches,
    settled: Date.parse(e.end_date) + SETTLED < Date.now(),
  };
}

async function old(file, fallback) {
  try {
    return JSON.parse(await readFile(path.join(OUT, file), "utf8"));
  } catch {
    return fallback;
  }
}

let changed = 0;

async function save(file, value) {
  const full = path.join(OUT, file), text = JSON.stringify(value);
  let was = null;
  try {
    was = await readFile(full, "utf8");
  } catch { /* new file */ }
  if (was === text) return;
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, text);
  changed += 1;
}

async function main() {
  if (!KEY) throw new Error("Set TBA_KEY first (a read key from thebluealliance.com/account)");
  const year = new Date().getUTCFullYear();
  const regions = new Map(), people = new Map(), odd = { n: 0 };
  const lists = new Map();
  for (const y of [year, year - 1]) lists.set(y, ((await get(`/events/${y}`)) || []).filter((e) => e.event_type in TYPES));
  // A district can get a new code, or a state can become a district, between seasons.
  // Last season's events go under this season's region so the two line up.
  const byName = new Map(), byState = new Map(), now = new Set();
  for (const e of lists.get(year)) {
    const [code, name] = regionOf(e);
    now.add(code);
    byName.set(name, code);
    if (e.district && e.country === "USA" && e.state_prov) byState.set(e.state_prov, code);
  }
  const home = (e) => {
    const r = regionOf(e);
    if (now.has(r[0]) || !now.size) return r;
    const code = byName.get(r[1]) || (e.country === "USA" && byState.get(e.state_prov));
    return code ? regionOf(lists.get(year).find((x) => regionOf(x)[0] === code)) : r;
  };
  for (const y of [year, year - 1]) {
    const events = lists.get(y);
    const groups = new Map();
    for (const e of events) {
      const [code, name, place] = home(e);
      if (!regions.has(code)) regions.set(code, { code, name, place });
      if (!groups.has(code)) groups.set(code, []);
      groups.get(code).push(e);
      if (!people.has(code)) people.set(code, new Map((await old(`teams/${code}.json`, [])).map((t) => [t.number, t])));
    }
    for (const [code, list] of groups) {
      const kept = new Map((await old(`${y}/${code}.json`, [])).map((e) => [e.code, e]));
      const done = await each(list.sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : a.key < b.key ? -1 : 1)), (e) => {
        const have = kept.get(e.key);
        return have && have.settled ? have : eventOf(e, people.get(code), odd);
      });
      await save(`${y}/${code}.json`, done);
      console.log(`${y} ${code.padEnd(14)} ${String(done.length).padStart(3)} events, ${done.reduce((n, e) => n + e.matches.length, 0)} matches`);
    }
  }
  for (const [code, map] of people) await save(`teams/${code}.json`, [...map.values()].sort((a, b) => a.number - b.number));
  const list = [...regions.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  // files of a region that no longer exists under that code
  for (const dir of [String(year - 1), String(year), "teams"]) {
    for (const f of await readdir(path.join(OUT, dir)).catch(() => [])) {
      if (f.endsWith(".json") && !regions.has(f.slice(0, -5))) {
        await rm(path.join(OUT, dir, f));
        changed += 1;
      }
    }
  }
  const was = await old("index.json", null);
  if (changed || !was || JSON.stringify(was.regions) !== JSON.stringify(list) || was.year !== year) {
    await save("index.json", { year, updated: new Date().toISOString(), regions: list });
  }
  if (odd.n) console.log(`${odd.n} quals alliances whose ranking points don't add up from the result and bonuses`);
  console.log(`${asked} requests, ${changed} files changed`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
