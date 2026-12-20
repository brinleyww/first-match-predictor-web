// Matches and teams from FTCScout. One request gets a whole region's season.

const API = "https://api.ftcscout.org/graphql";

const SEASON = `query($season: Int!, $region: RegionOption) {
  eventsSearch(season: $season, region: $region) {
    code name type start end hasMatches
    teams { teamNumber }
    awards { teamNumber type placement personName divisionName }
    matches {
      id hasBeenPlayed tournamentLevel series actualStartTime scheduledStartTime
      teams { alliance station teamNumber surrogate allianceRole }
      scores {
        ... on MatchScores2026 { red { ...s26 } blue { ...s26 } }
        ... on MatchScores2025 { red { ...s25 } blue { ...s25 } }
      }
    }
  }
}
fragment s26 on MatchScores2026Alliance { totalPoints totalPointsNp autoPoints dcParkPoints autoLeave1 autoLeave2 autoParkPoints1 autoParkPoints2 dcParkPoints1 dcParkPoints2 swarmRp pollinator1Rp pollinator2Rp }
fragment s25 on MatchScores2025Alliance { totalPoints totalPointsNp autoPoints dcBasePoints autoLeave1 autoLeave2 dcBase1 dcBase2 }`;

const TEAMS = `query($region: RegionOption) {
  teamsSearch(region: $region, limit: 50000) { number name rookieYear location { city } }
}`;

const EVENT = `query($season: Int!, $code: String!) {
  eventByCode(season: $season, code: $code) {
    code name type start regionCode
    teams { teamNumber }
    awards { teamNumber type placement personName divisionName }
    matches {
      id hasBeenPlayed tournamentLevel series actualStartTime scheduledStartTime
      teams { alliance station teamNumber surrogate allianceRole }
      scores {
        ... on MatchScores2026 { red { ...s26 } blue { ...s26 } }
        ... on MatchScores2025 { red { ...s25 } blue { ...s25 } }
      }
    }
  }
}
fragment s26 on MatchScores2026Alliance { totalPoints totalPointsNp autoPoints dcParkPoints autoLeave1 autoLeave2 autoParkPoints1 autoParkPoints2 dcParkPoints1 dcParkPoints2 swarmRp pollinator1Rp pollinator2Rp }
fragment s25 on MatchScores2025Alliance { totalPoints totalPointsNp autoPoints dcBasePoints autoLeave1 autoLeave2 dcBase1 dcBase2 }`;

async function ask(query, variables) {
  let r;
  for (let i = 0; i < 4; i++) {
    r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }) });
    if (r.status !== 429 && r.status < 500) break;
    await new Promise((ok) => setTimeout(ok, 3000 * (i + 1))); // FTCScout is busy, wait and ask again
  }
  if (!r.ok) throw new Error(`FTCScout answered ${r.status}`);
  const out = await r.json();
  if (out.errors) throw new Error(out.errors[0].message);
  return out.data;
}

export async function fetchSeason(region, season) {
  return (await ask(SEASON, { season, region })).eventsSearch;
}

export async function fetchTeams(region) {
  return (await ask(TEAMS, { region })).teamsSearch.map((t) => ({ number: t.number, name: t.name || "", city: (t.location && t.location.city) || "", rookieYear: t.rookieYear }));
}

export async function fetchEvent(season, code) {
  return (await ask(EVENT, { season, code })).eventByCode;
}

// a file made by tools/wide.mjs (a whole area's ratings), or null if it isn't there
export async function fetchWide(program, file) {
  const r = await fetch(`wide/${program}/${file}`, { cache: "no-cache" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`the rankings file answered ${r.status}`);
  return r.json();
}

// a file made by tools/frc-data.mjs, or null if it isn't there
export async function fetchFrc(file) {
  const r = await fetch(`frc/${file}`, { cache: "no-cache" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`the FRC files answered ${r.status}`);
  return r.json();
}

// points each robot scores on its own (leaving, parking), by season
function solo(season, s) {
  if (season === 2025) return [s.autoLeave1 + s.dcBase1, s.autoLeave2 + s.dcBase2];
  if (season === 2026) return [s.autoLeave1 + s.autoParkPoints1 + s.dcParkPoints1, s.autoLeave2 + s.autoParkPoints2 + s.dcParkPoints2];
  return null;
}

function at(match, alliance, station) {
  const t = match.teams.find((x) => x.alliance === alliance && x.station === station);
  return t ? t.teamNumber : null;
}

// one played match the way the model wants it, or null
export function flatten(season, event, match) {
  const s = match.scores;
  if (!match.hasBeenPlayed || !s || !s.red) return null;
  if (event.frc) {
    const side = (c) => match.teams.filter((x) => x.alliance === c).map((x) => x.teamNumber);
    const three = [side("Red"), side("Blue")];
    if (three[0].length < 2 || three[0].length !== three[1].length) return null;
    const parts = [s.red, s.blue].every((x) => x.autoPoints != null && x.endPoints != null);
    return {
      event: event.code, type: event.type, id: match.id, level: match.tournamentLevel,
      time: Math.floor(Date.parse(match.actualStartTime || match.scheduledStartTime || event.start) / 1000) * 1000,
      red: three[0], blue: three[1],
      redTotal: s.red.totalPoints, blueTotal: s.blue.totalPoints, redNp: s.red.totalPointsNp, blueNp: s.blue.totalPointsNp,
      redSolo: null, blueSolo: null,
      redAuto: parts ? s.red.autoPoints : null, blueAuto: parts ? s.blue.autoPoints : null, redEnd: s.red.endPoints, blueEnd: s.blue.endPoints,
    };
  }
  const red = [at(match, "Red", "One"), at(match, "Red", "Two")];
  const blue = [at(match, "Blue", "One"), at(match, "Blue", "Two")];
  if ([...red, ...blue].some((t) => t == null)) return null;
  const when = match.actualStartTime || match.scheduledStartTime || event.start;
  const end = season === 2025 ? "dcBasePoints" : "dcParkPoints";
  return {
    event: event.code, type: event.type, id: match.id, level: match.tournamentLevel,
    time: Math.floor(Date.parse(when) / 1000) * 1000,
    red, blue,
    redTotal: s.red.totalPoints, blueTotal: s.blue.totalPoints,
    redNp: s.red.totalPointsNp, blueNp: s.blue.totalPointsNp,
    redSolo: solo(season, s.red), blueSolo: solo(season, s.blue),
    redAuto: s.red.autoPoints, blueAuto: s.blue.autoPoints, redEnd: s.red[end], blueEnd: s.blue[end],
  };
}

// every played match of a season, oldest first
export function played(season, events) {
  const out = [];
  for (const e of events) for (const m of e.matches || []) {
    const row = flatten(season, e, m);
    if (row) out.push(row);
  }
  return out.sort((a, b) => a.time - b.time || (a.event < b.event ? -1 : a.event > b.event ? 1 : 0) || a.id - b.id);
}
