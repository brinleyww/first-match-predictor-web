// Team ratings. The same model as models.py (Split: a Kalman filter on what an alliance
// scores together, plus one on the points each robot scores by itself), so the phone and
// the desktop app give the same numbers. check.mjs compares them.

export const SETTINGS = { a: 2, b: 0.1, ia: 8, ib: 0.2, rookie: 0.5, known: 0.5, e: 0.5, c: 0.75, grow: 0, swing: 0.5, clip: 2.5 };
export const FRC_SETTINGS = { a: 1, b: 0.1, ia: 8, ib: 0.2, rookie: 1, known: 1, e: 0, c: 1, grow: 0.5, swing: 0.5, clip: 0 };
const BIAS_KEEP = 0.5 ** (1 / 50);
// how sure a call is, by the favorite's chance
export const BANDS = [[0.9, "Safe call"], [0.75, "Likely"], [0.6, "Lean"], [0, "Toss-up"]];

export function band(p) {
  const sure = Math.max(p, 1 - p);
  return BANDS.findIndex(([low]) => sure >= low);
}

export function erf(x) {
  // Numerical Recipes erfc, good to about 1e-7
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 +
    t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? 1 - r : r - 1;
}

class Kalman {
  constructor(teams, { a = 1, b = 0.05, known = 1, e = 0, alone = false, swing = 0, clip = 0, carry = null, c = 0, rookies = null, rookie = 1 } = {}) {
    this.teams = [...teams];
    this.idx = new Map(this.teams.map((t, i) => [t, i]));
    const n = this.n = this.teams.length;
    this.mean = new Float64Array(n);
    this.alone = alone;
    this.cov = new Float64Array(alone ? n : n * n);
    this.on = new Uint8Array(n);
    Object.assign(this, { a, b, known, e, c, rookie, swing, clip });
    this.carry = carry || new Map();
    this.rookies = rookies || new Set();
    this.event = new Map();
    this.last = null;
    this.scoreSum = 0;
    this.robots = 0;
  }

  average() {
    return this.robots ? this.scoreSum / this.robots : 0;
  }

  prior(team) {
    const rel = this.carry.get(team);
    if (rel === undefined) return this.average() * (this.rookies.has(team) ? this.rookie : 1);
    return this.average() * Math.max(0, 1 + this.c * (rel - 1));
  }

  own(i) {
    return this.alone ? i : i * this.n + i;
  }

  advance(time) {
    if (this.last !== null) {
      const days = (time - this.last) / 86400000;
      if (days > 0) {
        const add = (this.b * this.average()) ** 2 * days;
        for (let i = 0; i < this.n; i++) if (this.on[i]) this.cov[this.own(i)] += add;
      }
    }
    this.last = time;
  }

  visit(teams, event) {
    for (const t of teams) {
      const i = this.idx.get(t);
      if (this.e && this.on[i] && this.event.has(t) && this.event.get(t) !== event) {
        this.cov[this.own(i)] += (this.e * this.average()) ** 2;
      }
      this.event.set(t, event);
    }
  }

  start(team) {
    const i = this.idx.get(team);
    if (!this.on[i]) {
      this.mean[i] = this.prior(team);
      const a = this.a * (this.carry.has(team) ? this.known : 1);
      this.cov[this.own(i)] = (a * this.average()) ** 2;
      this.on[i] = 1;
    }
    return i;
  }

  seen(team) {
    const i = this.idx.get(team);
    return i !== undefined && !!this.on[i];
  }

  strength(team) {
    return this.seen(team) ? this.mean[this.idx.get(team)] : this.prior(team);
  }

  spread(team) {
    if (!this.seen(team)) return this.a * this.average();
    return Math.sqrt(Math.max(this.cov[this.own(this.idx.get(team))], 0));
  }

  // how unsure it is about these teams, and how those guesses are tied together
  covariance(teams) {
    const k = teams.length;
    const out = Array.from({ length: k }, () => new Float64Array(k));
    for (let x = 0; x < k; x++) {
      if (!this.seen(teams[x])) {
        out[x][x] = this.spread(teams[x]) ** 2;
        continue;
      }
      const i = this.idx.get(teams[x]);
      for (let y = 0; y < k; y++) {
        if (!this.seen(teams[y])) continue;
        const j = this.idx.get(teams[y]);
        out[x][y] = this.alone ? (i === j ? this.cov[i] : 0) : this.cov[i * this.n + j];
      }
    }
    return out;
  }

  learn(teams, score) {
    const ix = teams.map((t) => this.start(t));
    let noise = this.average() ** 2;
    if (noise === 0) return;
    // a score further off than `clip` standard deviations only counts as that far off
    const clipped = (miss, v) => (this.clip ? Math.min(Math.max(miss, -this.clip * Math.sqrt(v)), this.clip * Math.sqrt(v)) : miss);
    if (this.alone) {
      const i = ix[0];
      const gain = this.cov[i] / (this.cov[i] + noise);
      this.mean[i] += gain * clipped(score - this.mean[i], this.cov[i] + noise);
      this.cov[i] -= gain * this.cov[i];
      return;
    }
    const n = this.n, cov = this.cov;
    const tied = [], ph = [];
    for (let k = 0; k < n; k++) {
      let v = 0;
      for (const i of ix) v += cov[k * n + i];
      if (v !== 0) {
        tied.push(k);
        ph.push(v);
      }
    }
    let guess = 0;
    for (const i of ix) guess += this.mean[i];
    // an alliance expected to score a lot is also a noisier one, so its score teaches less
    if (this.swing) {
      const usual = ix.length * this.average();
      noise *= (Math.max(guess, 0.25 * usual) / usual) ** this.swing;
    }
    let s = noise;
    for (const i of ix) for (const j of ix) s += cov[i * n + j];
    const miss = clipped(score - guess, s);
    for (let x = 0; x < tied.length; x++) {
      const gain = ph[x] / s, row = tied[x] * n;
      this.mean[tied[x]] += gain * miss;
      for (let y = 0; y < tied.length; y++) cov[row + tied[y]] -= gain * ph[y];
    }
  }
}

export class Split {
  constructor(teams, { carry = null, rookies = null } = {}, s = SETTINGS) {
    const kw = { carry, c: s.c, rookies, rookie: s.rookie };
    this.shared = new Kalman(teams, { a: s.a, b: s.b, known: s.known, e: s.e, swing: s.swing, clip: s.clip, ...kw });
    this.solo = new Kalman(teams, { a: s.ia, b: s.ib, known: s.known, alone: true, clip: s.clip, ...kw });
    this.scoreSum = 0;
    this.robots = 0;
    this.resSq = 0;
    this.resN = 0;
    // how far off a margin is depends on the match: more when its teams' ratings are still
    // rough, and (grow > 0) more in high scoring matches. A line through (rating doubt,
    // squared miss) on the matches so far says how much more.
    this.grow = s.grow || 0;
    this.law = [0, 0, 0, 0, 0, 0]; // n, sum x, sum y, sum xx, sum xy, sum of predicted totals
    this.fit = [0, 0, 0, 0, 0];
    this.bias = 0;
    this.calls = BANDS.map(() => [0, 0]);
  }

  average() {
    return this.robots ? this.scoreSum / this.robots : 0;
  }

  advance(time) {
    this.shared.advance(time);
    this.solo.advance(time);
  }

  seen(team) {
    return this.shared.seen(team);
  }

  strength(team) {
    return this.shared.strength(team) + this.solo.strength(team);
  }

  spread(team) {
    return Math.hypot(this.shared.spread(team), this.solo.spread(team));
  }

  alliance(teams) {
    return teams.reduce((t, x) => t + this.strength(x), 0);
  }

  margin(red, blue) {
    return this.alliance(red) - this.alliance(blue);
  }

  covariance(teams) {
    const a = this.shared.covariance(teams), b = this.solo.covariance(teams);
    return a.map((row, i) => row.map((v, j) => v + b[i][j]));
  }

  expectedScore(teams) {
    return this.alliance(teams) + this.bias;
  }

  // an alliance score misses the prediction by about sqrt(k * rating uncertainty + noise^2)
  varianceFit() {
    const [n, sx, sy, sxx, sxy] = this.fit;
    if (n < 30) return [0, Math.sqrt(this.resN ? this.resSq / this.resN / 2 : 0)];
    const mx = sx / n, my = sy / n;
    const varX = sxx / n - mx * mx;
    let k = varX > 1e-9 ? (sxy / n - mx * my) / varX : 0;
    k = Math.min(Math.max(k, 0), 2);
    return [k, Math.sqrt(Math.max(my - k * mx, 0.2 * my))];
  }

  sigma() {
    return Math.sqrt(this.resSq / this.resN);
  }

  winProb(margin) {
    if (this.resN < 20) return 0.5;
    return 0.5 * (1 + erf(margin / (this.sigma() * Math.SQRT2)));
  }

  // [how unsure the ratings are about this margin, as a variance, the predicted total]
  doubt(red, blue) {
    const teams = [...red, ...blue], cov = this.covariance(teams);
    let x = 0;
    for (let i = 0; i < teams.length; i++) for (let j = 0; j < teams.length; j++) x += (i < red.length ? 1 : -1) * cov[i][j] * (j < red.length ? 1 : -1);
    return [x, Math.max(this.expectedScore(red) + this.expectedScore(blue), 1)];
  }

  size(total) {
    const n = this.law[0];
    return this.grow && n ? (total / (this.law[5] / n)) ** this.grow : 1;
  }

  // how far off the margin of a match like this usually is
  matchSpread(x, total) {
    const [n, sx, sy, sxx, sxy] = this.law;
    const mx = sx / n, my = sy / n;
    const varX = sxx / n - mx * mx;
    const k = varX > 1e-9 ? Math.max((sxy / n - mx * my) / varX, 0) : 0;
    return Math.sqrt(Math.max(my + k * (x - mx), 0.2 * my) * this.size(total));
  }

  // chance red wins a match between these teams. seen: doubt() from before the ratings moved on
  matchProb(margin, red, blue, seen = null) {
    if (this.resN < 20) return 0.5;
    const sigma = this.matchSpread(...(seen || this.doubt(red, blue)));
    return sigma ? 0.5 * (1 + erf(margin / (sigma * Math.SQRT2))) : this.winProb(margin);
  }

  update(m, margin) {
    const seen = this.doubt(m.red, m.blue);
    // a team that hasn't played yet this season only has a starting guess, so the call
    // isn't counted with the rest
    const fresh = [...m.red, ...m.blue].some((t) => !this.seen(t));
    if (m.event != null) this.shared.visit([...m.red, ...m.blue], m.event);
    let misses = 0;
    for (const side of ["red", "blue"]) {
      const x = this.covariance(m[side]).reduce((t, row) => t + row.reduce((u, v) => u + v, 0), 0);
      const miss = m[side + "Np"] - this.alliance(m[side]);
      misses += miss;
      const f = this.fit, y = miss * miss;
      f[0] += 1; f[1] += x; f[2] += y; f[3] += x * x; f[4] += x * y;
    }
    this.bias = BIAS_KEEP * this.bias + (1 - BIAS_KEEP) * misses / 2;
    this.scoreSum += m.redNp + m.blueNp;
    this.robots += m.red.length + m.blue.length;
    const real = m.redTotal - m.blueTotal;
    if (real && margin && this.resN >= 20 && !fresh) {
      const c = this.calls[band(this.matchProb(margin, m.red, m.blue, seen))];
      c[0] += 1;
      c[1] += (real > 0) === (margin > 0) ? 1 : 0;
    }
    this.resSq += (real - margin) ** 2;
    this.resN += 1;
    const [x, total] = seen, y = (real - margin) ** 2 / this.size(total), l = this.law;
    l[0] += 1; l[1] += x; l[2] += y; l[3] += x * x; l[4] += x * y; l[5] += total;
    for (const side of ["red", "blue"]) {
      const teams = m[side];
      let solo = m[side + "Solo"];
      if (!solo) {
        solo = teams.map((t) => this.solo.strength(t));
      } else {
        teams.forEach((t, i) => {
          this.solo.scoreSum += solo[i];
          this.solo.robots += 1;
          this.solo.learn([t], solo[i]);
        });
      }
      const rest = m[side + "Np"] - solo.reduce((a, b) => a + b, 0);
      this.shared.scoreSum += rest;
      this.shared.robots += teams.length;
      this.shared.learn(teams, rest);
    }
  }

  // every team's strength divided by the average, to carry into next season
  relative() {
    const avg = this.average();
    const out = new Map();
    if (avg) for (const t of this.shared.teams) if (this.seen(t)) out.set(t, this.strength(t) / avg);
    return out;
  }
}

// A stand-in for the model across a whole area. The ratings were worked out ahead of time
// (tools/wide.mjs), so a team only knows its own uncertainty, not how it's tied to others.
export function wideModel(file, grow = 0) {
  const s = file.stats, rows = new Map(file.teams.map((r) => [r[0], r]));
  const m = Object.create(Split.prototype);
  Object.assign(m, { grow, law: s.law, fit: s.fit, resSq: s.resSq, resN: s.resN, bias: s.bias, calls: s.calls });
  m.average = () => s.avg;
  m.seen = (t) => rows.has(t);
  m.strength = (t) => (rows.has(t) ? rows.get(t)[4] : s.avg);
  m.spread = (t) => (rows.has(t) ? rows.get(t)[5] : s.avg);
  m.covariance = (teams) => teams.map((t, i) => teams.map((_, j) => (i === j ? m.spread(t) ** 2 : 0)));
  return m;
}

// separate ratings for auto, teleop and endgame, to see what a team is good at
class Phases {
  constructor(teams) {
    this.k = { auto: new Kalman(teams, { a: 2, b: 0.1 }), tele: new Kalman(teams, { a: 2, b: 0.1 }), end: new Kalman(teams, { a: 2, b: 0.1 }) };
  }

  update(m) {
    for (const k of Object.values(this.k)) k.advance(m.time);
    if (m.redAuto == null) return;
    for (const side of ["red", "blue"]) {
      const auto = m[side + "Auto"], end = m[side + "End"];
      const parts = { auto, end, tele: m[side + "Np"] - auto - end };
      for (const [p, k] of Object.entries(this.k)) {
        k.scoreSum += parts[p];
        k.robots += m[side].length;
        k.learn(m[side], parts[p]);
      }
    }
  }

  strength(team) {
    return { auto: this.k.auto.strength(team), tele: this.k.tele.strength(team), end: this.k.end.strength(team) };
  }
}

export function teamsIn(matches) {
  const out = new Set();
  for (const m of matches) for (const t of [...m.red, ...m.blue]) out.add(t);
  return [...out].sort((a, b) => a - b);
}

// Train on the seasons in order, each starting from the last one's ratings.
// seasons: [{matches (oldest first), rookies: Set}], the last one is the season you want.
export function build(seasons, extraTeams = [], settings = SETTINGS) {
  let carry = null, model = null, matches = [];
  seasons.forEach((s, k) => {
    matches = s.matches;
    const teams = new Set(teamsIn(matches));
    if (k === seasons.length - 1) extraTeams.forEach((t) => teams.add(t));
    model = new Split([...teams].sort((a, b) => a - b), { carry, rookies: s.rookies }, settings);
    for (const m of matches) {
      model.advance(m.time);
      model.update(m, model.margin(m.red, m.blue));
    }
    carry = model.relative();
  });
  if (matches.length) model.advance(matches[matches.length - 1].time);
  const phases = new Phases(teamsIn(matches));
  const played = new Map();
  for (const m of matches) {
    phases.update(m);
    for (const t of [...m.red, ...m.blue]) played.set(t, (played.get(t) || 0) + 1);
  }
  return { model, matches, phases, played };
}

// ---- how sure the predictions are (uncertainty.py) ----

export const Z = 1.2816; // 80% of a normal distribution is within this many standard deviations
const FLOOR = 0.1;

export function ratingScale(model) {
  return Math.max(model.varianceFit()[0], FLOOR);
}

export function plusMinus(model, team) {
  return Z * Math.sqrt(ratingScale(model)) * model.spread(team);
}

// [predicted score, low, high] for one alliance in one match
export function scoreRange(model, teams) {
  const [k, noise] = model.varianceFit();
  const mid = model.expectedScore(teams);
  const total = model.covariance(teams).reduce((t, row) => t + row.reduce((u, v) => u + v, 0), 0);
  const sd = Math.sqrt(Math.max(k * total, 0) + noise * noise);
  return [mid, Math.max(mid - Z * sd, 0), mid + Z * sd];
}

// [chance red wins, low, high]: what the chance could really be if the ratings are off
export function winRange(model, red, blue) {
  const margin = model.margin(red, blue);
  const teams = [...red, ...blue];
  const w = teams.map((_, i) => (i < red.length ? 1 : -1));
  const cov = model.covariance(teams);
  let v = 0;
  for (let i = 0; i < teams.length; i++) for (let j = 0; j < teams.length; j++) v += w[i] * cov[i][j] * w[j];
  const s = Math.sqrt(Math.max(v * ratingScale(model), 0));
  const seen = model.doubt(red, blue);
  return [margin, margin - Z * s, margin + Z * s].map((x) => model.matchProb(x, red, blue, seen));
}

// how often the favorite won in each of BANDS on the test regions, for when a region
// hasn't had enough calls like it yet
const USUAL = [0.94, 0.82, 0.68, 0.58];
const SPAN = ["90% or more", "75 to 90%", "60 to 75%", "under 60%"];

// how far to trust a call: ["Safe call", a sentence with how calls like it have gone]
export function call(model, p, where, usual = USUAL) {
  const k = band(p);
  const [n, won] = model.calls[k];
  const sure = k === BANDS.length - 1 ? "in games this close" : "this strong";
  if (n >= 30) {
    const only = won / n < 0.6 ? "only " : "";
    return [BANDS[k][1], `Favorites ${sure} won ${only}${won} of ${n} in ${where} this season.`];
  }
  return [BANDS[k][1], `Favorites ${sure} usually win about ${Math.round(usual[k] * 100)}%.`];
}
