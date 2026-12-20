// Builds the small files behind "World" and "All United States": every team's rating across
// a whole area, worked out region by region with the same model the phone uses.
//
//   node tools/wide.mjs ftc [folder, default wide]     from FTCScout, no key needed
//   node tools/wide.mjs frc [folder] [frc folder]      from the files frc-data.mjs made
//
// Writes  <folder>/<program>/index.json   the areas there are
//         <folder>/<program>/<area>.json  that area's teams, best first
//         <folder>/<program>/where.json   team -> the region it plays in

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { fetchSeason, fetchTeams, played } from "../data.js";
import { FRC_SETTINGS, SETTINGS, build } from "../model.js";
import { REGIONS, placeOf } from "../regions.js";

const PROGRAM = process.argv[2];
const OUT = path.join(process.argv[3] || "wide", PROGRAM || "");
const FRC = process.argv[4] || "frc";
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");

async function json(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

// one region: its teams' ratings and how its predictions have gone
function rate(code, last, now, teams, year, settings) {
  const rookies = (y) => new Set(teams.filter((t) => t.rookieYear === y).map((t) => t.number));
  const before = { matches: played(year - 1, last), rookies: rookies(year - 1) };
  const cur = { matches: played(year, now), rookies: rookies(year) };
  if (!cur.matches.length && !before.matches.length) return null;
  const old = !cur.matches.length;
  const { model, phases, played: count } = build(old ? [before] : [before, cur], [], settings);
  const names = new Map(teams.map((t) => [t.number, t]));
  const rows = [...count.keys()].map((t) => {
    const p = phases.strength(t), info = names.get(t) || {};
    return [t, info.name || "", info.city || "", code, round(model.strength(t), 2), round(model.spread(t), 2),
            round(p.auto, 1), round(p.tele, 1), round(p.end, 1), count.get(t), old ? 1 : 0];
  });
  return { old, rows, stats: { law: model.law, fit: model.fit, resSq: model.resSq, resN: model.resN, bias: model.bias, calls: model.calls, avg: model.average() } };
}

function pooled(list) {
  const add = (a, b) => a.map((v, i) => v + b[i]);
  const out = { law: [0, 0, 0, 0, 0, 0], fit: [0, 0, 0, 0, 0], resSq: 0, resN: 0, bias: 0, avg: 0, calls: [[0, 0], [0, 0], [0, 0], [0, 0]] };
  for (const s of list) {
    out.law = add(out.law, s.law);
    out.fit = add(out.fit, s.fit);
    out.resSq += s.resSq;
    out.resN += s.resN;
    out.bias += s.bias * s.resN;
    out.avg += s.avg * s.resN;
    out.calls = out.calls.map((c, i) => add(c, s.calls[i]));
  }
  out.bias = out.resN ? round(out.bias / out.resN, 3) : 0;
  out.avg = out.resN ? round(out.avg / out.resN, 3) : 0;
  out.law = out.law.map((v) => round(v, 2));
  out.fit = out.fit.map((v) => round(v, 2));
  out.resSq = round(out.resSq, 2);
  return out;
}

async function ftc() {
  const now = new Date();
  const year = now.getUTCMonth() >= 8 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const regions = [];
  for (const [code, name] of Object.entries(REGIONS)) {
    let got = null;
    for (let i = 0; i < 4 && !got; i++) {
      try {
        got = [await fetchSeason(code, year - 1), await fetchSeason(code, year), await fetchTeams(code)];
      } catch (e) {
        // FTCScout doesn't know every region on the list: that's nothing to rate, not a failure
        if (!/answered|fetch failed|network/i.test(e.message)) got = [[], [], []];
        else await wait(8000 * (i + 1));
      }
    }
    if (!got) throw new Error(`couldn't get ${code} from FTCScout, leaving the files as they were`);
    const [last, cur, teams] = got;
    regions.push({ code, name, place: placeOf(code), teams, rated: rate(code, last, cur, teams, year, SETTINGS) });
    console.log(`${code.padEnd(8)} ${String(teams.length).padStart(5)} teams ${regions.at(-1).rated ? regions.at(-1).rated.rows.length : 0} rated`);
    await wait(700);
  }
  return { year, regions };
}

async function frc() {
  const index = await json(path.join(FRC, "index.json"), null);
  if (!index) throw new Error(`no ${FRC}/index.json, run frc-data.mjs first`);
  const regions = [];
  for (const r of index.regions) {
    const last = await json(path.join(FRC, String(index.year - 1), `${r.code}.json`), []);
    const cur = await json(path.join(FRC, String(index.year), `${r.code}.json`), []);
    const teams = await json(path.join(FRC, "teams", `${r.code}.json`), []);
    regions.push({ ...r, teams, rated: rate(r.code, last, cur, teams, index.year, FRC_SETTINGS) });
  }
  return { year: index.year, regions };
}

let changed = 0;

async function save(file, value) {
  const full = path.join(OUT, file), text = JSON.stringify(value);
  if ((await readFile(full, "utf8").catch(() => null)) === text) return;
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, text);
  changed += 1;
}

async function main() {
  if (PROGRAM !== "ftc" && PROGRAM !== "frc") throw new Error("say which: node tools/wide.mjs ftc | frc");
  const { year, regions } = await (PROGRAM === "ftc" ? ftc() : frc());
  // a region that hasn't played yet this season is still on last season's game, so its
  // ratings can't sit in one list with this season's. Unless nobody has played yet.
  const fresh = regions.filter((r) => r.rated && !r.rated.old);
  const rated = fresh.length ? fresh : regions.filter((r) => r.rated);

  // a team that shows up in two regions counts where it has played the most
  const home = new Map();
  for (const r of rated) for (const row of r.rated.rows) {
    const had = home.get(row[0]);
    const better = !had || (had[3] === "cmp") > (row[3] === "cmp") || ((had[3] === "cmp") === (row[3] === "cmp") && row[9] > had[9]);
    if (better) home.set(row[0], row);
  }
  const where = {};
  for (const r of regions) for (const t of r.teams) if (!(t.number in where)) where[t.number] = r.code;
  for (const [t, row] of home) where[t] = row[3];
  // where a team from a left-out region played last season still says where it belongs
  for (const r of regions) if (r.rated && !rated.includes(r)) for (const row of r.rated.rows) if (!(row[0] in where)) where[row[0]] = r.code;
  await save("where.json", where);

  const areas = [{ code: "world", name: "World", place: "All", of: rated }];
  for (const place of [...new Set(rated.map((r) => r.place))]) {
    const of = rated.filter((r) => r.place === place);
    if (of.length > 1 && place !== "Championship") areas.push({ code: slug(place), name: place === "Elsewhere" ? "Rest of the world" : `All ${place}`, place, of });
  }
  const list = [];
  for (const a of areas) {
    const codes = new Set(a.of.map((r) => r.code));
    const teams = [...home.values()].filter((row) => codes.has(row[3])).sort((x, y) => y[4] - x[4] || x[0] - y[0]);
    await save(`${a.code}.json`, { program: PROGRAM, code: a.code, name: a.name, season: year, regions: [...codes].sort(), stats: pooled(a.of.map((r) => r.rated.stats)), teams });
    list.push({ code: a.code, name: a.name, place: a.place, teams: teams.length, regions: codes.size });
    console.log(`${a.name}: ${teams.length} teams in ${codes.size} regions`);
  }
  const was = await json(path.join(OUT, "index.json"), null);
  if (changed || !was) await save("index.json", { season: year, updated: new Date().toISOString(), areas: list });
  console.log(`${changed} files changed`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
