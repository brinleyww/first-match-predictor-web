// FTC regions, the same list as regions.py
export const REGIONS = {
  "USARL": "Adventist Robotics League",
  "USAL": "Alabama",
  "USAK": "Alaska",
  "CAAB": "Alberta",
  "AR": "Argentina",
  "USAZ": "Arizona",
  "USAR": "Arkansas",
  "AU": "Australia",
  "BR": "Brazil",
  "CABC": "British Columbia",
  "USCALS": "California - LAUSD",
  "USCALA": "California - Los Angeles",
  "USCANO": "California - NorCal",
  "USCASD": "California - San Diego",
  "USCHS": "Chesapeake (MD, VA, DC)",
  "CN": "China",
  "USCO": "Colorado",
  "USCT": "Connecticut",
  "CY": "Cyprus",
  "USDE": "Delaware",
  "EC": "Ecuador",
  "SV": "El Salvador",
  "USFL": "Florida",
  "USFCT": "Four Corners Tribal",
  "FR": "France",
  "USGA": "Georgia",
  "DE": "Germany",
  "GR": "Greece",
  "HT": "Haiti",
  "USHI": "Hawaii",
  "HKG": "Hong Kong",
  "HU": "Hungary",
  "USID": "Idaho",
  "USIL": "Illinois",
  "IN": "India",
  "USIN": "Indiana",
  "ID": "Indonesia",
  "USIA": "Iowa",
  "IL": "Israel",
  "IT": "Italy",
  "JM": "Jamaica",
  "JP": "Japan",
  "KZ": "Kazakhstan",
  "USKY": "Kentucky",
  "LY": "Libya",
  "LT": "Lithuania",
  "USLA": "Louisiana",
  "MY": "Malaysia",
  "USMA": "Massachusetts",
  "MX": "Mexico",
  "USMI": "Michigan",
  "ONADOD": "Military and Diplomatic",
  "USMN": "Minnesota",
  "USMS": "Mississippi",
  "USMOKS": "Missouri and Kansas",
  "MD": "Moldova",
  "USMT": "Montana",
  "MA": "Morocco",
  "USNE": "Nebraska",
  "NL": "Netherlands",
  "USNV": "Nevada",
  "USNH": "New Hampshire",
  "USNJ": "New Jersey",
  "USNM": "New Mexico",
  "USNYEX": "New York - Excelsior",
  "USNYLI": "New York - Long Island",
  "USNYNY": "New York City",
  "NZ": "New Zealand",
  "CANL": "Newfoundland and Labrador",
  "NG": "Nigeria",
  "USNC": "North Carolina",
  "USND": "North Dakota",
  "USOH": "Ohio",
  "USOK": "Oklahoma",
  "CAON": "Ontario",
  "USOR": "Oregon",
  "PY": "Paraguay",
  "USPA": "Pennsylvania",
  "PL": "Poland",
  "PT": "Portugal",
  "USPR": "Puerto Rico",
  "QA": "Qatar",
  "CAQC": "Quebec",
  "USRI": "Rhode Island",
  "RO": "Romania",
  "ZA": "South Africa",
  "USSC": "South Carolina",
  "KR": "South Korea",
  "TW": "Taiwan",
  "USTN": "Tennessee",
  "USTXCE": "Texas - Central",
  "USTXHO": "Texas - Houston",
  "USTXNO": "Texas - North",
  "USTXSO": "Texas - South",
  "USTXWP": "Texas - West and Panhandle",
  "TH": "Thailand",
  "TT": "Trinidad and Tobago",
  "TR": "Turkey",
  "UA": "Ukraine",
  "AE": "United Arab Emirates",
  "GB": "United Kingdom",
  "USUT": "Utah",
  "USVT": "Vermont",
  "VN": "Vietnam",
  "USWA": "Washington",
  "USWV": "West Virginia",
  "USWI": "Wisconsin",
  "USWY": "Wyoming"
};

// The picker's dropdown: a country when it has several regions, otherwise the continent.
const ELSEWHERE = {
  "Europe": ["CY", "FR", "DE", "GR", "HU", "IT", "LT", "MD", "NL", "PL", "PT", "RO", "UA", "GB"],
  "Asia": ["CN", "HKG", "IN", "ID", "IL", "JP", "KZ", "MY", "QA", "KR", "TW", "TH", "TR", "AE", "VN"],
  "Africa": ["LY", "MA", "NG", "ZA"],
  "Latin America and the Caribbean": ["AR", "BR", "EC", "SV", "HT", "JM", "MX", "PY", "TT"],
  "Oceania": ["AU", "NZ"],
};

const FTC = { ...REGIONS };
let places = null;

// FRC's regions come with its data: [{code, name, place}]. Nothing puts the FTC ones back.
export function useRegions(list) {
  for (const k of Object.keys(REGIONS)) delete REGIONS[k];
  places = list ? new Map(list.map((r) => [r.code, r.place])) : null;
  Object.assign(REGIONS, list ? Object.fromEntries(list.map((r) => [r.code, r.name])) : FTC);
  const first = ["United States", "Canada"];
  const all = list ? [...new Set(list.map((r) => r.place))].sort((a, b) => (first.indexOf(a) + 9) % 9 - (first.indexOf(b) + 9) % 9 || (a < b ? -1 : 1)) : FTC_PLACES;
  PLACES.splice(0, PLACES.length, ...all);
}

export function placeOf(code) {
  if (places) return places.get(code) || "Elsewhere";
  if (code === "ONADOD" || (code.startsWith("US") && code.length > 2)) return "United States";
  if (code.startsWith("CA") && code.length > 2) return "Canada";
  return Object.keys(ELSEWHERE).find((k) => ELSEWHERE[k].includes(code)) || "Asia";
}

const FTC_PLACES = ["United States", "Canada", ...Object.keys(ELSEWHERE)];
export const PLACES = [...FTC_PLACES];
