// Seeds, alliance selection and the playoffs for an FTC event. The same as standings.py
// and draft.py, worked out from the season that's already on the phone.

import { Z, ratingScale } from "./model.js";

// what differs between FTC and FRC. FTC's are the defaults, setRules() swaps them.
//   plays   robots on the field per alliance
//   fixed   alliances at every event, or 0 to go by how many teams there are
//   reset   the upper bracket's alliance has to lose the final twice (otherwise best of 3)
//   qual, draft, places   the numbers behind advancement (FTC) or district (FRC) points
export const RULES = { plays: 2, fixed: 0, reset: true, qual: [7, 9], draft: 21, places: [40, 20, 10, 5] };
export function setRules(rules) {
  Object.assign(RULES, rules);
}
// how real captains pick, see PICK_STYLE in draft.py
export const PICK_STYLE = { rating: 1.60, seed: -0.79, together: 0.68, events: 0.66, city: 0.78, captain: -0.56 };
const PER_TEAM = 5;
const MIN_BONUS = 20;

// ---- random numbers that come out the same every time ----

export function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  return {
    next,
    int: (n) => Math.floor(next() * n),
    normal() {
      if (spare !== null) {
        const v = spare;
        spare = null;
        return v;
      }
      const r = Math.sqrt(-2 * Math.log(1 - next())), th = 2 * Math.PI * next();
      spare = r * Math.sin(th);
      return r * Math.cos(th);
    },
    shuffled(list) {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

// n sets of ratings the teams could really have
export function draws(model, teams, n, seed = 7) {
  const k = teams.length;
  const scale = ratingScale(model);
  const cov = model.covariance(teams).map((row) => Array.from(row, (v) => v * scale));
  const root = Array.from({ length: k }, () => new Float64Array(k));
  for (let j = 0; j < k; j++) {
    let d = (cov[j][j] + cov[j][j]) / 2;
    for (let x = 0; x < j; x++) d -= root[j][x] ** 2;
    if (d <= 1e-12) continue;
    root[j][j] = Math.sqrt(d);
    for (let i = j + 1; i < k; i++) {
      let v = (cov[i][j] + cov[j][i]) / 2;
      for (let x = 0; x < j; x++) v -= root[i][x] * root[j][x];
      root[i][j] = v / root[j][j];
    }
  }
  const mean = teams.map((t) => model.strength(t));
  const rng = random(seed);
  const out = [];
  const z = new Float64Array(k);
  for (let s = 0; s < n; s++) {
    for (let j = 0; j < k; j++) z[j] = rng.normal();
    const row = new Float64Array(k);
    for (let i = 0; i < k; i++) {
      let v = mean[i];
      for (let j = 0; j <= i; j++) v += root[i][j] * z[j];
      row[i] = v;
    }
    out.push(row);
  }
  return out;
}

// ---- an event's quals ----

export function allianceCount(teams) {
  if (RULES.fixed) return RULES.fixed;
  return teams <= 10 ? 2 : teams <= 20 ? 4 : teams <= 40 ? 6 : 8;
}

// Quals matches split up:
//   done   Map team -> [[ranking points, score without penalties, points for the result, bonus names]] for the played ones
//   left   [[red teams, blue teams, Set of teams it counts for]] still to play
//   bonus  [[score without penalties, bonus ranking points]] of every alliance that played
export function read(matches) {
  const done = new Map(), left = [], bonus = [];
  for (const m of [...matches].sort((a, b) => a.id - b.id)) {
    if (m.tournamentLevel !== "Quals") continue;
    const side = { Red: m.teams.filter((t) => t.alliance === "Red"), Blue: m.teams.filter((t) => t.alliance === "Blue") };
    const s = m.scores;
    if (m.hasBeenPlayed && s && s.red) {
      for (const [c, mine, them] of [["Red", s.red, s.blue], ["Blue", s.blue, s.red]]) {
        const names = Object.keys(mine).filter((k) => k.endsWith("Rp") && mine[k]);
        const extra = names.length;
        const won = mine.totalPoints > them.totalPoints ? 3 : mine.totalPoints === them.totalPoints ? 1 : 0;
        const rp = won + extra;
        const pts = mine.totalPointsNp ?? mine.totalPoints;
        bonus.push([pts, extra]);
        for (const t of side[c]) {
          if (t.surrogate) continue;
          if (!done.has(t.teamNumber)) done.set(t.teamNumber, []);
          done.get(t.teamNumber).push([rp, pts, won, names]);
        }
      }
    } else if (!m.hasBeenPlayed && side.Red.length === side.Blue.length && side.Red.length > 0) {
      left.push([side.Red.map((t) => t.teamNumber), side.Blue.map((t) => t.teamNumber),
                 new Set(m.teams.filter((t) => !t.surrogate).map((t) => t.teamNumber))]);
    }
  }
  return { done, left, bonus };
}

const better = (a, b) => b[0] - a[0] || b[1] - a[1];

// Map team -> its best 10 league meet matches, which count toward the seeds at a league tournament
export function leagueMatches(events) {
  const all = new Map();
  for (const e of events) {
    if (e.type !== "LeagueMeet" || !e.hasMatches) continue;
    for (const [t, ms] of read(e.matches || []).done) {
      if (!all.has(t)) all.set(t, []);
      all.get(t).push(...ms);
    }
  }
  for (const [t, ms] of all) all.set(t, ms.sort(better).slice(0, 10));
  return all;
}

// teams in seed order from what they've played: average ranking points, then average score.
// Teams with nothing go last, best rated first.
export function finalOrder(pool, done, base, strength) {
  const key = new Map(pool.map((t) => {
    const ms = [...((base && base.get(t)) || []), ...(done.get(t) || [])];
    if (!ms.length) return [t, [-1, strength ? strength(t) : 0]];
    return [t, [ms.reduce((a, m) => a + m[0], 0) / ms.length, ms.reduce((a, m) => a + m[1], 0) / ms.length]];
  }));
  return [...pool].sort((a, b) => better(key.get(a), key.get(b)));
}

// a random schedule where every team plays `per` matches
export function madeUp(teams, per, rng) {
  const out = [];
  for (let r = 0; r < per; r++) {
    const order = rng.shuffled(teams);
    const size = 2 * RULES.plays;
    for (let k = 0; k < order.length; k += size) {
      let four = order.slice(k, k + size);
      const counts = new Set(four);
      if (four.length < size) {
        const spare = rng.shuffled(order.slice(0, k).filter((t) => !counts.has(t)));
        four = four.concat(spare.slice(0, size - four.length));
      }
      if (four.length === size) out.push([four.slice(0, size / 2), four.slice(size / 2), counts]);
    }
  }
  return out;
}

function lowerBound(sorted, v) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Seed of every team (1 = first) in each of `sims` ways the rest of quals could go.
// Returns [Int16Array per sim], in the order of `teams`.
export function simulate(model, teams, done, left, bonus = [], base = null, sims = 2000, seed = 1, schedules = null, keep = null) {
  const k = teams.length;
  const col = new Map(teams.map((t, i) => [t, i]));
  const rng = random(seed);
  const rp0 = new Float64Array(k), pts0 = new Float64Array(k), n0 = new Float64Array(k), won0 = new Float64Array(k);
  for (const src of [base || new Map(), done]) {
    for (const [t, ms] of src) {
      const i = col.get(t);
      if (i === undefined) continue;
      for (const [r, p, w] of ms) {
        rp0[i] += r;
        pts0[i] += p;
        won0[i] += w || 0;
      }
      n0[i] += ms.length;
    }
  }
  if (keep) Object.assign(keep, { now: Array.from(rp0), played: Array.from(n0), wonNow: Array.from(won0), won: new Float64Array(k), rp: [], n: [] });
  const noise = model.varianceFit()[1];
  const b = [...bonus].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const bScore = b.map((x) => x[0]);
  const width = Math.max(Math.floor(b.length / 10), 5);
  const plans = schedules || [left];
  const ranks = [];
  const rp = new Float64Array(k), pts = new Float64Array(k), played = new Float64Array(k), key = new Float64Array(k);
  const each = Math.floor(sims / plans.length), more = sims % plans.length;
  let first = 0;
  plans.forEach((plan, p) => {
    const n = each + (p < more ? 1 : 0);
    if (!n) return;
    const truth = draws(model, teams, n, seed + first);
    first += n;
    for (let s = 0; s < n; s++) {
      const row = truth[s];
      rp.set(rp0);
      pts.set(pts0);
      played.set(n0);
      for (const [red, blue, counts] of plan) {
        const score = [red, blue].map((side) => {
          let mu = model.bias;
          for (const t of side) mu += col.has(t) ? row[col.get(t)] : model.strength(t);
          return Math.max(Math.round(mu + noise * rng.normal()), 0);
        });
        [red, blue].forEach((side, x) => {
          const result = score[x] > score[1 - x] ? 3 : score[x] === score[1 - x] ? 1 : 0;
          let got = result;
          if (b.length >= MIN_BONUS) {
            const near = lowerBound(bScore, score[x]) + rng.int(2 * width + 1) - width;
            got += b[Math.min(Math.max(near, 0), b.length - 1)][1];
          }
          for (const t of side) {
            const i = col.get(t);
            if (i === undefined || !counts.has(t)) continue;
            rp[i] += got;
            if (keep) keep.won[i] += result;
            pts[i] += score[x];
            played[i] += 1;
          }
        });
      }
      if (keep) {
        keep.rp.push(Float32Array.from(rp));
        keep.n.push(Float32Array.from(played));
      }
      for (let i = 0; i < k; i++) key[i] = played[i] > 0 ? (rp[i] / played[i]) * 1e5 + pts[i] / played[i] : -1e9 + row[i];
      const order = Array.from({ length: k }, (_, i) => i).sort((x, y) => key[y] - key[x] || x - y);
      const rank = new Int16Array(k);
      order.forEach((i, place) => (rank[i] = place + 1));
      ranks.push(rank);
    }
  });
  return ranks;
}

function percentile(sorted, q) {
  const at = (sorted.length - 1) * q, lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (at - lo);
}

// teams: Map team -> {seed (average), low, high (where it lands 4 times out of 5), captain, first},
// order: the likeliest seed order, orders: some of the simulated ones
export function summary(teams, ranks, alliances) {
  const out = new Map();
  teams.forEach((t, i) => {
    const mine = Array.from(ranks, (r) => r[i]).sort((a, b) => a - b);
    out.set(t, {
      seed: mine.reduce((a, b) => a + b, 0) / mine.length,
      low: Math.round(percentile(mine, 0.1)), high: Math.round(percentile(mine, 0.9)),
      captain: mine.filter((r) => r <= alliances).length / mine.length,
      first: mine.filter((r) => r === 1).length / mine.length,
    });
  });
  const order = [...teams].sort((a, b) => out.get(a).seed - out.get(b).seed);
  const step = Math.max(Math.floor(ranks.length / 200), 1);
  const orders = [];
  for (let s = 0; s < ranks.length; s += step) {
    const r = ranks[s];
    orders.push(Array.from({ length: teams.length }, (_, i) => i).sort((a, b) => r[a] - r[b]).map((i) => teams[i]));
  }
  return { teams: out, order, orders };
}

// quals matches a team usually plays at this kind of event
export function perTeam(seasonMatches, kind) {
  const by = new Map();
  for (const m of seasonMatches) {
    if (m.level !== "Quals" || m.type !== kind) continue;
    if (!by.has(m.event)) by.set(m.event, { n: 0, teams: new Set() });
    const e = by.get(m.event);
    e.n += 1;
    for (const t of [...m.red, ...m.blue]) e.teams.add(t);
  }
  if (!by.size) return PER_TEAM;
  const per = [...by.values()].map((e) => (2 * RULES.plays * e.n) / e.teams.size).sort((a, b) => a - b);
  return Math.max(Math.round(percentile(per, 0.5)), 1);
}

// Seeds at an event that hasn't finished quals, or null once they're done (then the
// rankings are the seeds). base: leagueMatches() at a league tournament.
export function forecast(model, event, pool, seasonMatches, base = null, sims = 2000) {
  const ms = event.matches || [];
  if (ms.some((m) => m.tournamentLevel !== "Quals")) return null;
  const { done, left, bonus } = read(ms);
  let played = 0;
  for (const v of done.values()) played += v.length;
  played = Math.floor(played / (2 * RULES.plays));
  if (done.size && !left.length) return null;
  let schedules = null;
  if (!left.length) {
    const rng = random(5);
    const per = perTeam(seasonMatches, event.type);
    schedules = Array.from({ length: 40 }, () => madeUp(pool, per, rng));
  }
  const keep = {};
  const ranks = simulate(model, pool, done, left, bonus, base, sims, 1, schedules, keep);
  // ranking points: Map team -> {now, played, total, low, high (4 times out of 5), matches by the end,
  // wonNow, wonLater: the part of now and of what's still to come that is for winning}
  const points = new Map();
  pool.forEach((t, i) => {
    const all = keep.rp.map((r) => r[i]).sort((a, b) => a - b);
    points.set(t, {
      now: keep.now[i], played: keep.played[i],
      total: all.reduce((a, b) => a + b, 0) / all.length, low: percentile(all, 0.1), high: percentile(all, 0.9),
      matches: keep.n.reduce((a, r) => a + r[i], 0) / keep.n.length,
      wonNow: keep.wonNow[i], wonLater: keep.won[i] / keep.rp.length,
    });
  });
  // advancement points each team should get for its quals rank
  const table = pool.map((_, r) => qualPoints(r + 1, pool.length));
  const quals = new Map(pool.map((t, i) => [t, ranks.reduce((a, r) => a + table[r[i] - 1], 0) / ranks.length]));
  return { ...summary(pool, ranks, allianceCount(pool.length)), played, left: left.length || null, points, quals };
}

// ---- who knows who ----

// What ties teams at an event to each other: Map "a,b" -> [played together in quals here,
// log(1 + earlier events both were at), same city]. matches: the season's, oldest first.
export function links(matches, event, teams, cityOf) {
  const here = new Set(teams);
  const out = new Map();
  const at = (a, b) => {
    const key = `${a},${b}`;
    if (!out.has(key)) out.set(key, [0, 0, 0]);
    return out.get(key);
  };
  const pairs = (list, mark) => {
    for (const a of list) for (const b of list) if (a !== b) mark(a, b);
  };
  let start = Infinity;
  for (const m of matches) if (m.event === event) start = Math.min(start, m.time);
  const earlier = new Map();
  for (const m of matches) {
    if (m.event === event && m.level === "Quals") for (const side of [m.red, m.blue]) pairs(side, (a, b) => (at(a, b)[0] = 1));
    if (m.time < start) {
      if (!earlier.has(m.event)) earlier.set(m.event, new Set());
      for (const t of [...m.red, ...m.blue]) if (here.has(t)) earlier.get(m.event).add(t);
    }
  }
  const both = new Map();
  for (const there of earlier.values()) pairs([...there], (a, b) => both.set(`${a},${b}`, (both.get(`${a},${b}`) || 0) + 1));
  for (const [key, n] of both) {
    const [a, b] = key.split(",");
    at(a, b)[1] = Math.log1p(n);
  }
  const where = new Map();
  for (const t of here) {
    const c = String((cityOf && cityOf(t)) || "").trim().toLowerCase();
    if (!c) continue;
    if (!where.has(c)) where.set(c, []);
    where.get(c).push(t);
  }
  for (const same of where.values()) pairs(same, (a, b) => (at(a, b)[2] = 1));
  return out;
}

// ---- alliance selection ----

function choose(pool, strength, spread, style, rng, extra) {
  let best = -Infinity;
  for (const t of pool) best = Math.max(best, strength.get(t) || 0);
  const u = pool.map((t, k) => style.rating * ((strength.get(t) || 0) - best) / spread + style.seed * Math.log1p(k) + (extra ? extra[k] : 0));
  let top = 0;
  for (let k = 1; k < u.length; k++) if (u[k] > u[top]) top = k;
  if (!rng) return pool[top];
  const w = u.map((x) => Math.exp(x - u[top]));
  let at = rng.next() * w.reduce((a, b) => a + b, 0);
  for (let k = 0; k < w.length; k++) {
    at -= w[k];
    if (at < 0) return pool[k];
  }
  return pool[pool.length - 1];
}

// Alliance selection as it happens. Captains come from the seed order, pick() records a
// real pick, take() a team that's gone, and finish() fills in the rest.
export class Board {
  constructor(order, alliances, picks = 1, style = PICK_STYLE, ties = null) {
    this.order = [...order];
    this.size = picks + 1;
    this.style = style;
    this.links = ties || new Map();
    this.alliances = this.order.slice(0, alliances).map((t) => [t]);
    this.out = new Set();
    this.history = [];
  }

  where(team) {
    const i = this.alliances.findIndex((a) => a.includes(team));
    return i < 0 ? null : i;
  }

  available() {
    return this.order.filter((t) => this.where(t) === null && !this.out.has(t));
  }

  save() {
    this.history.push([this.alliances.map((a) => [...a]), new Set(this.out)]);
  }

  steps(n = this.alliances.length) {
    const out = [];
    for (let rnd = 0; rnd < this.size - 1; rnd++) {
      for (let x = 0; x < n; x++) out.push([rnd, rnd % 2 === 0 ? x : n - 1 - x]);
    }
    return out;
  }

  // the alliance whose pick it is, or null when they're all full
  turn() {
    const s = this.steps().find(([rnd, i]) => this.alliances[i].length < rnd + 2);
    return s ? s[1] : null;
  }

  // null if alliance k can pick team, otherwise why not
  cant(team, k) {
    if (this.alliances[k].length >= this.size) return `Alliance ${k + 1} is already full.`;
    const j = this.where(team);
    if (j !== null && (j <= k || this.alliances[j].length > 1)) return `${team} is already on alliance ${j + 1}.`;
    return null;
  }

  pick(team, k) {
    const no = this.cant(team, k);
    if (no) throw new Error(no);
    const j = this.where(team);
    this.save();
    this.out.delete(team);
    if (j !== null) {
      // a lower captain got picked: alliances below move up, the next seed left becomes the last captain
      this.alliances.splice(j, 1);
      const next = this.order.find((t) => this.where(t) === null && !this.out.has(t) && t !== team);
      if (next !== undefined) this.alliances.push([next]);
    }
    this.alliances[k].push(team);
  }

  take(team) {
    if (this.where(team) === null && !this.out.has(team)) {
      this.save();
      this.out.add(team);
    }
  }

  undo() {
    if (this.history.length) [this.alliances, this.out] = this.history.pop();
  }

  picksMade() {
    return this.alliances.reduce((n, a) => n + a.length - 1, 0);
  }

  spread(strength) {
    const v = this.order.map((t) => strength.get(t) || 0);
    if (v.length < 2) return 1;
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) || 1;
  }

  pull(captain, pool, caps) {
    const s = this.style;
    if (!s) return null;
    return pool.map((t) => {
      const tie = this.links.get(`${captain},${t}`);
      let u = caps.has(t) ? s.captain : 0;
      if (tie) u += s.together * tie[0] + s.events * tie[1] + s.city * tie[2];
      return u;
    });
  }

  // every pick that hasn't happened yet, in serpentine order: [alliances, Set of predicted picks]
  finish(strength, rng = null) {
    const al = this.alliances.map((a) => [...a]);
    const taken = new Set([...al.flat(), ...this.out]);
    return this.play(al, taken, strength, this.spread(strength), rng);
  }

  // The picks from pick number `start` on, changing al and taken. stop: a team, to stop right
  // before its next pick as a captain and return {al, taken, step, pool}. force: what `stop`
  // picks at that turn instead.
  play(al, taken, strength, spread, rng = null, start = 0, stop = null, force = null) {
    const steps = this.steps(al.length);
    const predicted = new Set();
    for (let step = start; step < steps.length; step++) {
      const [rnd, i] = steps[step];
      if (i >= al.length || al[i].length >= rnd + 2) continue;
      const caps = new Set(rnd === 0 ? al.slice(i + 1).filter((a) => a.length === 1).map((a) => a[0]) : []);
      const pool = this.order.filter((t) => !taken.has(t) || caps.has(t));
      if (!pool.length) continue;
      let t;
      if (stop !== null && al[i][0] === stop) {
        if (force === null) return { al, taken, step, pool };
        t = force;
        stop = null;
      } else {
        t = this.style ? choose(pool, strength, spread, this.style, rng, this.pull(al[i][0], pool, caps))
          : pool.reduce((a, b) => ((strength.get(b) || 0) > (strength.get(a) || 0) ? b : a));
      }
      if (caps.has(t)) {
        al.splice(al.findIndex((a, j) => j > i && a[0] === t), 1);
        const next = this.order.find((x) => !taken.has(x) && x !== t);
        if (next !== undefined) {
          al.push([next]);
          taken.add(next);
        }
      }
      al[i].push(t);
      taken.add(t);
      predicted.add(t);
    }
    return [al, predicted];
  }
}

// ---- advancement points ----

function erf(x) {
  let term = x, sum = x;
  for (let n = 1; n < 60; n++) {
    term *= -x * x / n;
    sum += term / (2 * n + 1);
  }
  return (2 / Math.sqrt(Math.PI)) * sum;
}

function erfInv(y) {
  const a = 0.147, l = Math.log(1 - y * y);
  const u = 2 / (Math.PI * a) + l / 2;
  let x = Math.sign(y) * Math.sqrt(Math.sqrt(u * u - l / a) - u);
  for (let i = 0; i < 4; i++) x -= (erf(x) - y) / ((2 / Math.sqrt(Math.PI)) * Math.exp(-x * x));
  return x;
}

// points for finishing quals in `rank` of n teams: 16 for first in FTC (22 in FRC), down a curve
export function qualPoints(rank, n) {
  const alpha = 1.07;
  return Math.ceil(erfInv((n - 2 * rank + 2) / (alpha * n)) * (RULES.qual[0] / erfInv(1 / alpha)) + RULES.qual[1]);
}

// for the captain (x = 0) or a pick of alliance k, counted from 0: 21 (17 in FRC) minus the
// alliance or the place in the draft. Nothing for a backup.
export function draftPoints(k, x, n) {
  if (x <= 1) return RULES.draft - (k + 1);
  return Math.max(RULES.draft - ((x - 1) * n + ((x - 1) % 2 === 0 ? k + 1 : n - k)), 0);
}
// the lower bracket match whose loser ends up fourth
export const FOURTH = { 4: "M3", 6: "M8", 8: "M12" };

// ---- playoffs ----

// FIRST double elimination: [[name, a, b]] where a and b are a seed number or "W<match>" /
// "L<match>", and who meets in the final
export function bracket(n) {
  if (n === 2) return [[], [1, 2]];
  if (n === 4) return [[["M1", 1, 4], ["M2", 2, 3], ["M3", "LM1", "LM2"], ["M4", "WM1", "WM2"], ["M5", "LM4", "WM3"]], ["WM4", "WM5"]];
  if (n === 6) {
    return [[["M1", 4, 5], ["M2", 3, 6], ["M3", 1, "WM1"], ["M4", 2, "WM2"],
             ["M5", "LM3", "LM2"], ["M6", "LM4", "LM1"], ["M7", "WM3", "WM4"], ["M8", "WM6", "WM5"],
             ["M9", "LM7", "WM8"]], ["WM7", "WM9"]];
  }
  if (n === 8) {
    return [[["M1", 1, 8], ["M2", 4, 5], ["M3", 2, 7], ["M4", 3, 6],
             ["M5", "LM1", "LM2"], ["M6", "LM3", "LM4"], ["M7", "WM1", "WM2"], ["M8", "WM3", "WM4"],
             ["M9", "LM7", "WM6"], ["M10", "LM8", "WM5"],
             ["M11", "WM7", "WM8"], ["M12", "WM10", "WM9"],
             ["M13", "LM11", "WM12"]], ["WM11", "WM13"]];
  }
  throw new Error("only 2, 4, 6 or 8 alliances");
}

// chance each alliance wins the bracket, given each one's predicted score. In the FTC final
// the alliance from the upper bracket has to lose twice.
// places: one [first, second, third, fourth] per alliance, counted up over the sims
export function bracketOdds(model, pw, sims, rng, places = null) {
  const n = pw.length;
  const p = pw.map((a) => pw.map((b) => model.winProb(a - b)));
  const [matches, final] = bracket(n);
  const wins = new Array(n).fill(0);
  const res = {};
  const who = (x) => (typeof x === "number" ? x - 1 : res[x]);
  for (let s = 0; s < sims; s++) {
    for (const [name, a, b] of matches) {
      const i = who(a), j = who(b);
      const won = rng.next() < p[i][j];
      res["W" + name] = won ? i : j;
      res["L" + name] = won ? j : i;
    }
    const i = who(final[0]), j = who(final[1]);
    let wonI;
    if (n > 2 && RULES.reset) wonI = rng.next() < p[i][j] || rng.next() < p[i][j];
    else wonI = [0, 0, 0].filter(() => rng.next() < p[i][j]).length >= 2;
    wins[wonI ? i : j] += 1;
    if (places) {
      places[wonI ? i : j][0] += 1;
      places[wonI ? j : i][1] += 1;
      if (matches.length) places[res["L" + matches[matches.length - 1][0]]][2] += 1;
      if (FOURTH[n]) places[res["L" + FOURTH[n]]][3] += 1;
    }
  }
  return wins.map((w) => w / sims);
}

function power(row, col, alliance) {
  return alliance.map((t) => row[col.get(t)]).sort((a, b) => b - a).slice(0, RULES.plays).reduce((a, b) => a + b, 0);
}

function strengths(model, teams) {
  return new Map(teams.map((t) => [t, model.strength(t)]));
}

function ranged(rows, perGroup) {
  // rows: one array per group of chances. Mean, and a range with the sampling noise taken out.
  const n = rows[0].length, g = rows.length;
  return Array.from({ length: n }, (_, i) => {
    let c = 0, sq = 0, samp = 0;
    for (const r of rows) {
      c += r[i];
      sq += r[i] * r[i];
      samp += r[i] * (1 - r[i]);
    }
    c /= g;
    const sd = Math.sqrt(Math.max(sq / g - c * c - samp / g / perGroup, 0));
    return [c, Math.max(c - Z * sd, 0), Math.min(c + Z * sd, 1)];
  });
}

// Plays the rest of selection and the playoffs many times. orders: seed orders quals could
// still end in (forecast), then every draft starts from one of those. Returns
//   final, predicted   the likeliest alliances and which of those picks haven't happened
//   power              their predicted scores
//   chances            [chance, low, high] that each alliance wins the event
//   team               Map team -> [chance it wins the event, low, high]
//   by                 Map team -> [chance it gets picked by alliance 1, 2, ...]
//   picked             Map team -> chance it ends up on an alliance as a pick
//   adv                Map team -> advancement points it should get from [selection, the playoffs]
export function eventOdds(model, board, { groups = 40, drafts = 10, sims = 25, seed = 1, orders = null } = {}) {
  const strength = strengths(model, board.order);
  const [final, predicted] = board.finish(strength);
  const teams = board.order;
  const col = new Map(teams.map((t, i) => [t, i]));
  const truth = draws(model, teams, groups, seed);
  const rng = random(seed);
  const n = final.length;
  const seat = [], team = [];
  const by = teams.map(() => new Float64Array(n));
  const picked = new Float64Array(teams.length);
  const adv = teams.map(() => new Float64Array(2));
  const one = 1 / (groups * drafts);
  for (let g = 0; g < groups; g++) {
    const s = new Float64Array(n), tm = new Float64Array(teams.length);
    for (let d = 0; d < drafts; d++) {
      const b = orders ? new Board(orders[rng.int(orders.length)], n, board.size - 1, board.style, board.links) : board;
      const al = b.finish(strength, rng)[0];
      const places = al.map(() => new Float64Array(4));
      const ch = bracketOdds(model, al.map((a) => power(truth[g], col, a)), sims, rng, places);
      al.forEach((a, k) => {
        s[k] += ch[k] / drafts;
        const finish = places[k].reduce((sum, c, x) => sum + c * RULES.places[x], 0) / sims;
        a.forEach((t, x) => {
          tm[col.get(t)] += ch[k] / drafts;
          adv[col.get(t)][0] += one * draftPoints(k, x, al.length);
          adv[col.get(t)][1] += one * finish;
          if (x) {
            by[col.get(t)][k] += one;
            picked[col.get(t)] += one;
          }
        });
      });
    }
    seat.push(s);
    team.push(tm);
  }
  const tr = ranged(team, drafts * sims);
  return {
    final, predicted,
    power: final.map((a) => a.map((t) => strength.get(t)).sort((x, y) => y - x).slice(0, RULES.plays).reduce((x, y) => x + y, 0)),
    chances: ranged(seat, drafts * sims),
    team: new Map(teams.map((t, i) => [t, tr[i]])),
    by: new Map(teams.map((t, i) => [t, Array.from(by[i])])),
    picked: new Map(teams.map((t, i) => [t, picked[i]])),
    adv: new Map(teams.map((t, i) => [t, Array.from(adv[i])])),
  };
}

// For `me` making its next pick as a captain, now or later in the order. Null if it never
// gets to pick, otherwise
//   turn      chance it gets to pick as a captain at all
//   options   [{team, left, win, range}] best first: the chance the team is still there at
//             your turn, and your chance to win the event if you pick it then
//   gets      [[team, chance]] who you end up with if you always take the best one left
export function captainPlan(model, board, me, { drafts = 200, top = 10, groups = 20, sims = 10, seed = 2 } = {}) {
  const strength = strengths(model, board.order);
  const spread = board.spread(strength);
  const rng = random(seed);
  const turns = [];
  let tries = 0;
  while (turns.length < drafts && tries < drafts * 10) {
    tries += 1;
    const al = board.alliances.map((a) => [...a]);
    const r = board.play(al, new Set([...al.flat(), ...board.out]), strength, spread, rng, 0, me);
    if (!Array.isArray(r)) turns.push(r);
  }
  if (!turns.length) return null;
  const teams = board.order;
  const col = new Map(teams.map((t, i) => [t, i]));
  const truth = draws(model, teams, groups, seed);
  const seen = new Map();
  for (const t of turns) for (const x of t.pool) seen.set(x, (seen.get(x) || 0) + 1);
  const options = [];
  for (const t of [...seen.keys()].sort((a, b) => strength.get(b) - strength.get(a)).slice(0, top)) {
    const wins = new Float64Array(groups), count = new Float64Array(groups);
    turns.forEach((turn, k) => {
      if (!turn.pool.includes(t)) return;
      const [final] = board.play(turn.al.map((a) => [...a]), new Set(turn.taken), strength, spread, rng, turn.step, me, t);
      const g = k % groups;
      wins[g] += bracketOdds(model, final.map((a) => power(truth[g], col, a)), sims, rng)[final.findIndex((a) => a.includes(me))];
      count[g] += 1;
    });
    let w = 0, c = 0, samp = 0, used = 0;
    const per = [];
    for (let g = 0; g < groups; g++) {
      if (!count[g]) continue;
      w += wins[g];
      c += count[g];
      const p = wins[g] / count[g];
      per.push(p);
      samp += (p * (1 - p)) / (count[g] * sims);
      used += 1;
    }
    const win = w / c;
    const mean = per.reduce((a, b) => a + b, 0) / used;
    const sd = Math.sqrt(Math.max(per.reduce((a, b) => a + (b - mean) ** 2, 0) / used - samp / used, 0));
    options.push({ team: t, left: seen.get(t) / turns.length, win, range: [Math.max(win - Z * sd, 0), Math.min(win + Z * sd, 1)] });
  }
  options.sort((a, b) => b.win - a.win);
  const value = new Map(options.map((o) => [o.team, o.win]));
  const gets = new Map();
  for (const turn of turns) {
    const best = turn.pool.reduce((a, b) => {
      const va = value.get(a) ?? -1, vb = value.get(b) ?? -1;
      return vb > va || (vb === va && strength.get(b) > strength.get(a)) ? b : a;
    });
    gets.set(best, (gets.get(best) || 0) + 1);
  }
  return { turn: turns.length / tries, options,
           gets: [...gets].map(([t, n]) => [t, n / turns.length]).sort((a, b) => b[1] - a[1]) };
}
