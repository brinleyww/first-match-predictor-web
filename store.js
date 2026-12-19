// What the app keeps on the phone. Downloads go in IndexedDB (a season is close to a
// megabyte), settings and notes in localStorage.

let opening = null;

function db() {
  opening ||= new Promise((ok, fail) => {
    const r = indexedDB.open("first-match-predictor", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("downloads");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  return opening;
}

function run(mode, work) {
  return db().then((d) => new Promise((ok, fail) => {
    const r = work(d.transaction("downloads", mode).objectStore("downloads"));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }));
}

export const downloads = {
  get: (key) => run("readonly", (s) => s.get(key)),
  set: (key, value) => run("readwrite", (s) => s.put(value, key)),
};

function read(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

// what FTC and FRC each keep their own copy of
const PER = new Set(["me", "region", "match", "event", "picks", "scoutBy", "whatif"]);

export const settings = {
  all: read("settings", {}),
  get program() {
    return this.all.program === "frc" ? "frc" : "ftc";
  },
  key(key) {
    return this.program !== "ftc" && PER.has(key) ? `${this.program}:${key}` : key;
  },
  get(key, fallback = null) {
    return this.all[this.key(key)] ?? fallback;
  },
  set(key, value) {
    this.all[this.key(key)] = value;
    localStorage.setItem("settings", JSON.stringify(this.all));
  },
};

// {team: {note, flag}} where flag is "", "want" or "avoid"
export const notes = {
  file: "notes",
  all: read("notes", {}),
  // FTC and FRC number their teams separately, so each has its own notes
  use(program) {
    this.file = program === "ftc" ? "notes" : `notes_${program}`;
    this.all = read(this.file, {});
  },
  get(team) {
    return this.all[team] || { note: "", flag: "" };
  },
  set(team, note, flag) {
    if (note || flag) this.all[team] = { note, flag };
    else delete this.all[team];
    localStorage.setItem(this.file, JSON.stringify(this.all));
  },
};
