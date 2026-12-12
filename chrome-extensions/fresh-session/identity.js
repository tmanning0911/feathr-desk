/** Shared fake-identity helpers (loaded by the service worker via importScripts). */

/** Real-person style first names (mix of common + less-generic; US / South lean). */
const FIRST_NAMES = [
  // Women
  "Angela", "Anita", "Autumn", "Beverly", "Brenda", "Candace", "Carmen",
  "Caroline", "Cassandra", "Cynthia", "Dana", "Danielle", "Deanna", "Denise",
  "Diane", "Donna", "Ebony", "Erica", "Felicia", "Frances", "Gabriela",
  "Gloria", "Heather", "Jacqueline", "Janet", "Janice", "Jasmine", "Jeanette",
  "Jennifer", "Jessica", "Jordan", "Joyce", "Judith", "Julia", "Karen",
  "Kathleen", "Katrina", "Kelly", "Kimberly", "Kristen", "Latoya", "Laura",
  "Leslie", "Loretta", "Maggie", "Marcia", "Margaret", "Maria", "Marissa",
  "Melanie", "Melissa", "Michele", "Monica", "Natalie", "Nicole", "Pamela",
  "Patricia", "Paula", "Renee", "Rhonda", "Robin", "Sabrina", "Sandra",
  "Shannon", "Sharon", "Sheila", "Stacey", "Stephanie", "Susan", "Tamara",
  "Tanya", "Teresa", "Tiffany", "Tracy", "Valerie", "Vanessa", "Veronica",
  "Wendy", "Yolanda",
  // Men
  "Andre", "Antonio", "Arthur", "Bernard", "Brandon", "Brett", "Bryan",
  "Carlton", "Cedric", "Charles", "Christopher", "Clarence", "Clifford",
  "Corey", "Curtis", "Dale", "Darnell", "Darius", "Darren", "Dwayne",
  "Edward", "Eric", "Eugene", "Francis", "Frank", "Frederick", "Gerald",
  "Gregory", "Harold", "Harvey", "Herman", "Isaac", "Jamal", "Jeffrey",
  "Jeremy", "Jerome", "Jesse", "Jonathan", "Joseph", "Keith", "Kenneth",
  "Kevin", "Kyle", "Lawrence", "Leonard", "Louis", "Malik", "Marcus",
  "Mario", "Mark", "Maurice", "Melvin", "Michael", "Mitchell", "Nathaniel",
  "Neil", "Nicholas", "Norman", "Patrick", "Paul", "Phillip", "Quentin",
  "Rafael", "Randall", "Raymond", "Reginald", "Richard", "Robert", "Rodney",
  "Ronald", "Russell", "Samuel", "Scott", "Sean", "Stephen", "Terrence",
  "Timothy", "Todd", "Tony", "Travis", "Tyrone", "Vernon", "Victor",
  "Vincent", "Walter", "Wayne", "Willie"
];

/** Surnames with more texture than top-10 lists (hyphen/space handled at generate time). */
const LAST_NAMES = [
  "Abbott", "Abernathy", "Alston", "Atwood", "Bagley", "Banks", "Barnett",
  "Bates", "Beasley", "Beckett", "Bentley", "Bishop", "Blackwell", "Bolton",
  "Booker", "Bowers", "Bradford", "Branch", "Bridges", "Britt", "Brooks",
  "Buchanan", "Burks", "Burnett", "Byrd", "Caldwell", "Callahan", "Cannon",
  "Carpenter", "Carroll", "Carson", "Chambers", "Chandler", "Clayton",
  "Cobb", "Coleman", "Compton", "Conley", "Connell", "Copeland", "Corbett",
  "Crawford", "Crosby", "Cunningham", "Dalton", "Daniels", "Davenport",
  "Dawson", "Delaney", "Dixon", "Donovan", "Douglas", "Duffy", "Dunlap",
  "Durham", "Ellison", "Emerson", "Everett", "Farrell", "Faulkner", "Finley",
  "Fitzgerald", "Fleming", "Fletcher", "Fontaine", "Forbes", "Foster",
  "Fowler", "Franklin", "Frazier", "Fuller", "Galloway", "Gardner", "Garrett",
  "Gibbs", "Gibson", "Gillespie", "Glover", "Goodwin", "Gordon", "Graves",
  "Greenwood", "Griffin", "Hampton", "Hancock", "Hardy", "Harmon", "Hawkins",
  "Hayden", "Henderson", "Hensley", "Hicks", "Higgins", "Hines", "Hodges",
  "Holland", "Holloway", "Holt", "Hood", "Hooper", "Hopkins", "Horne",
  "Houston", "Howell", "Hudson", "Hughes", "Ingram", "Ivey", "Jarvis",
  "Jefferson", "Jennings", "Jordan", "Keaton", "Kelley", "Kendall", "Kennedy",
  "Kirby", "Knox", "Lamb", "Langley", "Lawson", "Lester", "Lindsey", "Little",
  "Livingston", "Lockhart", "Logan", "Lowe", "Maddox", "Malone", "Manning",
  "Marsh", "Massey", "Maxwell", "McBride", "McCoy", "McDaniel", "McDonald",
  "McGee", "McKenzie", "McKinney", "Mercer", "Middleton", "Monroe", "Montgomery",
  "Moody", "Moran", "Morrison", "Morrow", "Morton", "Moss", "Mullins",
  "Murphy", "Myers", "Nash", "Neal", "Newman", "Nichols", "Norris", "Odom",
  "Osborne", "Owens", "Page", "Palmer", "Parker", "Patterson", "Payne",
  "Pearson", "Pendleton", "Perry", "Phelps", "Pierce", "Pittman", "Poole",
  "Porter", "Potter", "Powell", "Pratt", "Prescott", "Price", "Pruitt",
  "Quinn", "Ragland", "Raines", "Randall", "Ray", "Reed", "Reese", "Reynolds",
  "Rhodes", "Rice", "Richardson", "Riley", "Rivers", "Robbins", "Roberson",
  "Rodgers", "Rose", "Rowe", "Roy", "Rush", "Russell", "Sampson", "Sanders",
  "Sawyer", "Sellers", "Sexton", "Shannon", "Sharp", "Shelton", "Shepherd",
  "Sherman", "Sims", "Singleton", "Skinner", "Sloan", "Small", "Snyder",
  "Sparks", "Spencer", "Stafford", "Stanley", "Steele", "Stephens", "Stokes",
  "Stone", "Strickland", "Sullivan", "Summers", "Sutton", "Tate", "Terrell",
  "Terry", "Tucker", "Turner", "Tyler", "Underwood", "Vaughn", "Wade",
  "Wagner", "Wallace", "Walters", "Ward", "Warren", "Watkins", "Watson",
  "Weaver", "Webb", "Welch", "Wells", "West", "Whitley", "Whitney", "Wilcox",
  "Wilkerson", "Wilkins", "Willis", "Winters", "Withers", "Woodard", "Woods",
  "Workman", "Yates", "York"
];

/**
 * Connecticut ZIP / city model (petition location fill + GPS).
 *
 * Tiers (pickPlace):
 *   norwalk  ~70%  — City of Norwalk residential ZIPs only
 *   metro    ~22%  — Surrounding CT (Westport, Stamford, Fairfield, …)
 *   out      ~8%   — Rest of Connecticut (Hartford, New Haven, …)
 *
 * City + ZIP always stay paired (no Stamford ZIP labeled Norwalk).
 */
const CT_PLACES = [
  // —— Norwalk proper (tier: norwalk) ——
  {
    city: "Norwalk",
    state: "CT",
    stateName: "Connecticut",
    tier: "norwalk",
    zips: [
      "06850", "06851", "06853", "06854", "06855",
      // Slightly more weight on common residential codes
      "06850", "06851", "06854", "06855"
    ]
  },
  // —— Surrounding metro (tier: metro) ——
  { city: "Westport", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06880"] },
  { city: "Weston", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06883"] },
  { city: "Wilton", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06897"] },
  { city: "New Canaan", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06840"] },
  { city: "Darien", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06820"] },
  { city: "Stamford", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06901", "06902", "06905", "06906", "06907"] },
  { city: "Greenwich", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06830", "06831"] },
  { city: "Fairfield", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06824", "06825"] },
  { city: "Southport", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06890"] },
  { city: "Bridgeport", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06604", "06605", "06606", "06610"] },
  { city: "Stratford", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06614", "06615"] },
  { city: "Trumbull", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06611"] },
  { city: "Shelton", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06484"] },
  { city: "Monroe", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06468"] },
  { city: "Easton", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06612"] },
  { city: "Redding", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06896"] },
  { city: "Ridgefield", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06877"] },
  { city: "Bethel", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06801"] },
  { city: "Danbury", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06810", "06811"] },
  { city: "Newtown", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06470"] },
  { city: "Brookfield", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06804"] },
  { city: "Milford", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06460"] },
  { city: "Orange", state: "CT", stateName: "Connecticut", tier: "metro", zips: ["06477"] },
  // —— Rest of Connecticut (tier: out) ——
  { city: "New Haven", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06510", "06511", "06513", "06515"] },
  { city: "West Haven", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06516"] },
  { city: "Hamden", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06514", "06517", "06518"] },
  { city: "Hartford", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06103", "06105", "06106", "06112", "06114"] },
  { city: "West Hartford", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06107", "06110", "06117", "06119"] },
  { city: "East Hartford", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06108", "06118"] },
  { city: "Manchester", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06040", "06042"] },
  { city: "Glastonbury", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06033"] },
  { city: "Wethersfield", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06109"] },
  { city: "New Britain", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06051", "06053"] },
  { city: "Bristol", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06010"] },
  { city: "Waterbury", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06702", "06704", "06705", "06706", "06708"] },
  { city: "Meriden", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06450", "06451"] },
  { city: "Middletown", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06457"] },
  { city: "Wallingford", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06492"] },
  { city: "Cheshire", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06410"] },
  { city: "New London", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06320"] },
  { city: "Norwich", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06360"] },
  { city: "Groton", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06340"] },
  { city: "Torrington", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06790"] },
  { city: "Enfield", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06082"] },
  { city: "Southington", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06489"] },
  { city: "Vernon", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06066"] },
  { city: "Farmington", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06032"] },
  { city: "Simsbury", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06070"] },
  { city: "Avon", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06001"] },
  { city: "Guilford", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06437"] },
  { city: "Madison", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06443"] },
  { city: "Branford", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06405"] },
  { city: "Ansonia", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06401"] },
  { city: "Derby", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06418"] },
  { city: "Naugatuck", state: "CT", stateName: "Connecticut", tier: "out", zips: ["06770"] }
];

/** @deprecated alias — use CT_PLACES */
const TN_PLACES = CT_PLACES;
/** @deprecated alias — use CT_PLACES */
const MEMPHIS_PLACES = CT_PLACES;

/** Location mix: Norwalk → surrounding metro → rest of CT. */
const TIER_WEIGHTS = { norwalk: 0.7, metro: 0.22, out: 0.08 };

const CT_BY_TIER = {
  norwalk: CT_PLACES.filter((p) => p.tier === "norwalk"),
  metro: CT_PLACES.filter((p) => p.tier === "metro"),
  out: CT_PLACES.filter((p) => p.tier === "out")
};
/** @deprecated alias */
const TN_BY_TIER = CT_BY_TIER;

/** Cities across the U.S. for nationwide fills. */
const US_PLACES = [
  { city: "New York", state: "NY", stateName: "New York", zips: ["10001", "10002", "10003", "11201", "11211"] },
  { city: "Los Angeles", state: "CA", stateName: "California", zips: ["90001", "90012", "90024", "90028", "90045"] },
  { city: "Chicago", state: "IL", stateName: "Illinois", zips: ["60601", "60614", "60622", "60640", "60657"] },
  { city: "Houston", state: "TX", stateName: "Texas", zips: ["77002", "77019", "77024", "77056", "77098"] },
  { city: "Phoenix", state: "AZ", stateName: "Arizona", zips: ["85001", "85004", "85016", "85018", "85032"] },
  { city: "Philadelphia", state: "PA", stateName: "Pennsylvania", zips: ["19103", "19104", "19107", "19146", "19147"] },
  { city: "San Antonio", state: "TX", stateName: "Texas", zips: ["78205", "78209", "78212", "78216", "78230"] },
  { city: "San Diego", state: "CA", stateName: "California", zips: ["92101", "92103", "92104", "92109", "92122"] },
  { city: "Dallas", state: "TX", stateName: "Texas", zips: ["75201", "75204", "75214", "75219", "75225"] },
  { city: "San Jose", state: "CA", stateName: "California", zips: ["95110", "95112", "95125", "95126", "95128"] },
  { city: "Austin", state: "TX", stateName: "Texas", zips: ["78701", "78702", "78704", "78745", "78757"] },
  { city: "Jacksonville", state: "FL", stateName: "Florida", zips: ["32202", "32204", "32207", "32216", "32225"] },
  { city: "Fort Worth", state: "TX", stateName: "Texas", zips: ["76102", "76104", "76107", "76109", "76116"] },
  { city: "Columbus", state: "OH", stateName: "Ohio", zips: ["43201", "43202", "43206", "43212", "43215"] },
  { city: "Charlotte", state: "NC", stateName: "North Carolina", zips: ["28202", "28203", "28205", "28209", "28211"] },
  { city: "San Francisco", state: "CA", stateName: "California", zips: ["94102", "94103", "94107", "94110", "94114"] },
  { city: "Indianapolis", state: "IN", stateName: "Indiana", zips: ["46201", "46202", "46203", "46204", "46220"] },
  { city: "Seattle", state: "WA", stateName: "Washington", zips: ["98101", "98102", "98103", "98109", "98122"] },
  { city: "Denver", state: "CO", stateName: "Colorado", zips: ["80202", "80203", "80205", "80206", "80218"] },
  { city: "Washington", state: "DC", stateName: "District of Columbia", zips: ["20001", "20002", "20005", "20009", "20036"] },
  { city: "Boston", state: "MA", stateName: "Massachusetts", zips: ["02108", "02109", "02114", "02115", "02116"] },
  { city: "Nashville", state: "TN", stateName: "Tennessee", zips: ["37201", "37203", "37206", "37209", "37212"] },
  { city: "Detroit", state: "MI", stateName: "Michigan", zips: ["48201", "48202", "48214", "48226", "48235"] },
  { city: "Portland", state: "OR", stateName: "Oregon", zips: ["97201", "97202", "97209", "97210", "97214"] },
  { city: "Las Vegas", state: "NV", stateName: "Nevada", zips: ["89101", "89104", "89109", "89117", "89119"] },
  { city: "Baltimore", state: "MD", stateName: "Maryland", zips: ["21201", "21202", "21212", "21218", "21224"] },
  { city: "Atlanta", state: "GA", stateName: "Georgia", zips: ["30303", "30305", "30308", "30309", "30318"] },
  { city: "Miami", state: "FL", stateName: "Florida", zips: ["33125", "33126", "33130", "33131", "33132"] },
  { city: "Minneapolis", state: "MN", stateName: "Minnesota", zips: ["55401", "55403", "55404", "55406", "55408"] },
  { city: "Cleveland", state: "OH", stateName: "Ohio", zips: ["44102", "44103", "44106", "44113", "44114"] },
  { city: "New Orleans", state: "LA", stateName: "Louisiana", zips: ["70112", "70115", "70116", "70118", "70119"] },
  { city: "Tampa", state: "FL", stateName: "Florida", zips: ["33602", "33603", "33604", "33606", "33607"] },
  { city: "St. Louis", state: "MO", stateName: "Missouri", zips: ["63101", "63103", "63104", "63108", "63110"] },
  { city: "Pittsburgh", state: "PA", stateName: "Pennsylvania", zips: ["15201", "15203", "15206", "15212", "15213"] },
  { city: "Cincinnati", state: "OH", stateName: "Ohio", zips: ["45202", "45203", "45206", "45208", "45219"] },
  { city: "Kansas City", state: "MO", stateName: "Missouri", zips: ["64105", "64108", "64111", "64112", "64114"] },
  { city: "Sacramento", state: "CA", stateName: "California", zips: ["95814", "95816", "95817", "95818", "95819"] },
  { city: "Raleigh", state: "NC", stateName: "North Carolina", zips: ["27601", "27603", "27604", "27605", "27608"] },
  { city: "Salt Lake City", state: "UT", stateName: "Utah", zips: ["84101", "84102", "84103", "84105", "84111"] },
  { city: "Richmond", state: "VA", stateName: "Virginia", zips: ["23219", "23220", "23221", "23223", "23225"] },
  { city: "Birmingham", state: "AL", stateName: "Alabama", zips: ["35203", "35205", "35209", "35213", "35222"] },
  { city: "Little Rock", state: "AR", stateName: "Arkansas", zips: ["72201", "72202", "72204", "72205", "72207"] },
  { city: "Oklahoma City", state: "OK", stateName: "Oklahoma", zips: ["73102", "73103", "73104", "73106", "73107"] },
  { city: "Albuquerque", state: "NM", stateName: "New Mexico", zips: ["87102", "87104", "87106", "87108", "87110"] },
  { city: "Tucson", state: "AZ", stateName: "Arizona", zips: ["85701", "85705", "85711", "85712", "85716"] },
  { city: "Buffalo", state: "NY", stateName: "New York", zips: ["14201", "14202", "14203", "14209", "14213"] },
  { city: "Rochester", state: "NY", stateName: "New York", zips: ["14604", "14605", "14607", "14609", "14620"] },
  { city: "Providence", state: "RI", stateName: "Rhode Island", zips: ["02903", "02904", "02906", "02907", "02908"] },
  { city: "Honolulu", state: "HI", stateName: "Hawaii", zips: ["96813", "96814", "96815", "96816", "96817"] },
  { city: "Anchorage", state: "AK", stateName: "Alaska", zips: ["99501", "99503", "99504", "99507", "99508"] }
];

/** Switch from Norwalk-heavy → nationwide after this many successful fills. */
const NATIONWIDE_AFTER = 1400;

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randDigits(n) {
  let s = "";
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 10);
  return s;
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function pickTier(_runCount) {
  // Norwalk-heavy → metro suburbs → rest of Connecticut.
  const r = Math.random();
  if (r < TIER_WEIGHTS.norwalk) return "norwalk";
  if (r < TIER_WEIGHTS.norwalk + TIER_WEIGHTS.metro) return "metro";
  return "out";
}

function pickPlace(_runCount) {
  const tier = pickTier(_runCount);
  const pool = CT_BY_TIER[tier];
  return pick(pool && pool.length ? pool : CT_PLACES);
}

/**
 * Pick a full street address from the bundled CT corpus (same tier weights).
 * Falls back to city+ZIP-only place if corpus missing.
 */
function pickAddress(_runCount) {
  const tier = pickTier(_runCount);
  const pool =
    typeof CT_ADDRESSES_BY_TIER !== "undefined" && CT_ADDRESSES_BY_TIER[tier]?.length
      ? CT_ADDRESSES_BY_TIER[tier]
      : typeof CT_ADDRESSES !== "undefined" && CT_ADDRESSES?.length
        ? CT_ADDRESSES
        : null;
  if (pool?.length) {
    // Prefer real house numbers Google Places will recognize (skip "0 …" GIS placeholders).
    // When tier is norwalk, prefer actual Norwalk city rows — corpus mixes nearby towns.
    for (let i = 0; i < 20; i++) {
      const row = pick(pool);
      const street = String(row?.street || "").trim();
      const city = String(row?.city || "").trim();
      if (!street || /^0\s/.test(street) || !/^\d+/.test(street)) continue;
      if (tier === "norwalk" && city && !/^norwalk$/i.test(city)) continue;
      return row;
    }
    for (let i = 0; i < 12; i++) {
      const row = pick(pool);
      const street = String(row?.street || "").trim();
      if (street && !/^0\s/.test(street) && /^\d+/.test(street)) return row;
    }
    return pick(pool);
  }

  // Emergency fallback: city + ZIP only (no street)
  const place = pickPlace(_runCount);
  const zip = pick(place.zips);
  return {
    street: null,
    city: place.city,
    state: place.state || "CT",
    zip,
    tier: place.tier || tier,
    lat: null,
    lng: null,
    _fallback: true
  };
}

/**
 * Validate a corpus address: required fields, CT ZIP, city|zip (+ street) in index.
 * @returns {{ ok: boolean, reason?: string }}
 */
function validateAddress(addr) {
  if (!addr || typeof addr !== "object") return { ok: false, reason: "missing" };
  const street = String(addr.street || "").trim();
  const city = String(addr.city || "").trim();
  const state = String(addr.state || "").trim().toUpperCase();
  const zip = String(addr.zip || "").trim();
  if (!city) return { ok: false, reason: "no-city" };
  if (!zip) return { ok: false, reason: "no-zip" };
  if (state !== "CT") return { ok: false, reason: "not-ct" };
  if (!isCtZip(zip)) return { ok: false, reason: "bad-zip" };

  // Fallback rows (no corpus) — only allow when street absent and city known in CT_PLACES
  if (addr._fallback || !street) {
    const placeOk = CT_PLACES.some(
      (p) => p.city.toLowerCase() === city.toLowerCase() && p.zips.includes(zip)
    );
    return placeOk
      ? { ok: true, reason: "fallback-place" }
      : { ok: false, reason: "fallback-mismatch" };
  }

  const cityZipKey = `${city.toLowerCase()}|${zip}`;
  if (typeof CT_ADDRESS_CITY_ZIP !== "undefined" && !CT_ADDRESS_CITY_ZIP[cityZipKey]) {
    return { ok: false, reason: "city-zip-not-in-corpus" };
  }
  const fullKey = `${street.toLowerCase()}|${city.toLowerCase()}|${zip}`;
  if (typeof CT_ADDRESS_KEYS !== "undefined" && !CT_ADDRESS_KEYS[fullKey]) {
    return { ok: false, reason: "street-not-in-corpus" };
  }
  return { ok: true };
}

/** CT ZIP: 06000–06999 */
function isCtZip(zip) {
  return /^06\d{3}$/.test(String(zip || ""));
}
/** @deprecated alias — use isCtZip */
function isTnZip(zip) {
  return isCtZip(zip);
}

/** Approx city centers for geolocation spoofing (lat, lng). */
const GEO = {
  Norwalk: [41.1176, -73.4082],
  Westport: [41.1415, -73.3579],
  Weston: [41.2009, -73.3807],
  Wilton: [41.1954, -73.4379],
  "New Canaan": [41.1468, -73.4948],
  Darien: [41.0787, -73.4693],
  Stamford: [41.0534, -73.5387],
  Greenwich: [41.0262, -73.6282],
  Fairfield: [41.1408, -73.2613],
  Southport: [41.1368, -73.2865],
  Bridgeport: [41.1865, -73.1952],
  Stratford: [41.1845, -73.1332],
  Trumbull: [41.2429, -73.2007],
  Shelton: [41.3165, -73.0932],
  Monroe: [41.3326, -73.2073],
  Easton: [41.2529, -73.2973],
  Redding: [41.3026, -73.3837],
  Ridgefield: [41.2815, -73.4982],
  Bethel: [41.3712, -73.4140],
  Danbury: [41.3948, -73.4540],
  Newtown: [41.4140, -73.3037],
  Brookfield: [41.4826, -73.4096],
  Milford: [41.2307, -73.0640],
  Orange: [41.2784, -73.0257],
  "New Haven": [41.3083, -72.9279],
  "West Haven": [41.2707, -72.9470],
  Hamden: [41.3959, -72.8968],
  Hartford: [41.7658, -72.6734],
  "West Hartford": [41.7620, -72.7420],
  "East Hartford": [41.7823, -72.6120],
  Manchester: [41.7759, -72.5215],
  Glastonbury: [41.7123, -72.6082],
  Wethersfield: [41.7143, -72.6526],
  "New Britain": [41.6612, -72.7795],
  Bristol: [41.6718, -72.9493],
  Waterbury: [41.5582, -73.0515],
  Meriden: [41.5382, -72.8070],
  Middletown: [41.5623, -72.6506],
  Wallingford: [41.4570, -72.8231],
  Cheshire: [41.4982, -72.9007],
  "New London": [41.3557, -72.0995],
  Norwich: [41.5243, -72.0759],
  Groton: [41.3501, -72.0781],
  Torrington: [41.8004, -73.1212],
  Enfield: [41.9762, -72.5918],
  Southington: [41.5965, -72.8776],
  Vernon: [41.8187, -72.4806],
  Farmington: [41.7198, -72.8320],
  Simsbury: [41.8762, -72.8093],
  Avon: [41.8098, -72.8307],
  Guilford: [41.2890, -72.6818],
  Madison: [41.2795, -72.5984],
  Branford: [41.2795, -72.8151],
  Ansonia: [41.3462, -73.0790],
  Derby: [41.3207, -73.0837],
  Naugatuck: [41.4859, -73.0507],
  "New York": [40.7128, -74.0060],
  "Los Angeles": [34.0522, -118.2437],
  Chicago: [41.8781, -87.6298],
  Houston: [29.7604, -95.3698],
  Phoenix: [33.4484, -112.0740],
  Philadelphia: [39.9526, -75.1652],
  "San Antonio": [29.4241, -98.4936],
  "San Diego": [32.7157, -117.1611],
  Dallas: [32.7767, -96.7970],
  "San Jose": [37.3382, -121.8863],
  Austin: [30.2672, -97.7431],
  Jacksonville: [30.3322, -81.6557],
  "Fort Worth": [32.7555, -97.3308],
  Columbus: [39.9612, -82.9988],
  Charlotte: [35.2271, -80.8431],
  "San Francisco": [37.7749, -122.4194],
  Indianapolis: [39.7684, -86.1581],
  Seattle: [47.6062, -122.3321],
  Denver: [39.7392, -104.9903],
  Washington: [38.9072, -77.0369],
  Boston: [42.3601, -71.0589],
  Detroit: [42.3314, -83.0458],
  "Las Vegas": [36.1699, -115.1398],
  Baltimore: [39.2904, -76.6122],
  Atlanta: [33.7490, -84.3880],
  Miami: [25.7617, -80.1918],
  Minneapolis: [44.9778, -93.2650],
  "New Orleans": [29.9511, -90.0715],
  Tampa: [27.9506, -82.4572],
  "St. Louis": [38.6270, -90.1994],
  Pittsburgh: [40.4406, -79.9959],
  Cincinnati: [39.1031, -84.5120],
  "Kansas City": [39.0997, -94.5786],
  Sacramento: [38.5816, -121.4944],
  Raleigh: [35.7796, -78.6382],
  "Salt Lake City": [40.7608, -111.8910],
  Richmond: [37.5407, -77.4360],
  Birmingham: [33.5186, -86.8104],
  "Little Rock": [34.7465, -92.2896],
  "Oklahoma City": [35.4676, -97.5164],
  Albuquerque: [35.0844, -106.6504],
  Tucson: [32.2226, -110.9747],
  Buffalo: [42.8864, -78.8784],
  Rochester: [43.1566, -77.6088],
  Providence: [41.8240, -71.4128],
  Honolulu: [21.3069, -157.8583],
  Anchorage: [61.2181, -149.9003]
};

function coordsFor(city) {
  const c = GEO[city] || GEO.Norwalk;
  return { latitude: c[0], longitude: c[1] };
}

function buildLastName() {
  // Mostly single surnames; occasionally hyphenated (still looks real).
  if (Math.random() < 0.08) {
    let a = pick(LAST_NAMES);
    let b = pick(LAST_NAMES);
    let guard = 0;
    while (b === a && guard++ < 5) b = pick(LAST_NAMES);
    return `${a}-${b}`;
  }
  return pick(LAST_NAMES);
}

/**
 * Unique address per identity on the Resend domain.
 * Receiving is enabled so mail is accepted (does not bounce).
 * Nothing is forwarded to the operator — Resend just accepts.
 */
const EMAIL_DOMAIN = "holyrosaryfightsbacktn.com";

/** In-memory used emails (kept in sync with storage). */
let _usedEmails = null;
let _usedEmailsLoading = null;

async function loadUsedEmails() {
  if (_usedEmails) return _usedEmails;
  if (_usedEmailsLoading) return _usedEmailsLoading;
  _usedEmailsLoading = (async () => {
    try {
      const { usedIdentityEmails } = await chrome.storage.local.get({
        usedIdentityEmails: []
      });
      _usedEmails = new Set(
        Array.isArray(usedIdentityEmails)
          ? usedIdentityEmails.map((e) => String(e).toLowerCase())
          : []
      );
    } catch {
      _usedEmails = new Set();
    }
    _usedEmailsLoading = null;
    return _usedEmails;
  })();
  return _usedEmailsLoading;
}

async function markEmailUsed(email) {
  const used = await loadUsedEmails();
  used.add(String(email).toLowerCase());
  // Cap stored history so local storage stays bounded
  if (used.size > 20000) {
    const keep = [...used].slice(-12000);
    used.clear();
    for (const e of keep) used.add(e);
  }
  try {
    await chrome.storage.local.set({ usedIdentityEmails: [...used] });
  } catch {
    /* ignore */
  }
}

function uniqueToken() {
  // Short, collision-resistant local-part suffix (time + entropy)
  const t = Date.now().toString(36);
  const r = Math.floor(Math.random() * 1e9).toString(36);
  return `${t}${r}`.slice(-10);
}

/**
 * Build a unique *@holyrosaryfightsbacktn.com address for this person.
 * Retries until unused (tracked in chrome.storage.local).
 */
async function buildEmail(firstName, lastName) {
  const used = await loadUsedEmails();
  const f = slug(firstName) || "user";
  const l = slug(lastName.split("-")[0]) || "person";
  const initial = f.charAt(0) || "x";
  const domain = EMAIL_DOMAIN;

  for (let attempt = 0; attempt < 40; attempt++) {
    const n2 = randDigits(2);
    const n3 = randDigits(3);
    const n4 = randDigits(4);
    const tok = uniqueToken();
    const year = String(1972 + Math.floor(Math.random() * 35));
    const patterns = [
      `${f}.${l}.${tok}@${domain}`,
      `${f}${l}${n4}@${domain}`,
      `${initial}${l}${n3}${tok.slice(0, 4)}@${domain}`,
      `${f}_${l}_${n3}@${domain}`,
      `${l}.${f}.${n2}${tok.slice(-3)}@${domain}`,
      `${f}.${l}${year.slice(2)}${n2}@${domain}`,
      `${f}${n3}${tok.slice(0, 5)}@${domain}`,
      `${f}.${initial}.${l}.${n3}@${domain}`
    ];
    const email = pick(patterns).toLowerCase();
    if (!used.has(email)) {
      await markEmailUsed(email);
      return email;
    }
  }

  // Absolute fallback — still unique
  const email = `${slug(firstName) || "u"}.${uniqueToken()}.${randDigits(5)}@${EMAIL_DOMAIN}`;
  await markEmailUsed(email);
  return email;
}

/** Comments: unique text lines; emoji-only may repeat. Off by default for safety? No — enabled. */
const COMMENTS_ENABLED = true;
/** Leave a comment about every N fills (1 = every fill). ~every 3rd feels human. */
const COMMENT_EVERY = 3;

/** Emoji-only comments — allowed to repeat (the "unless it's an emoji" exception). */
const EMOJI_ONLY_COMMENTS = [
  "💙",
  "🙏",
  "💛",
  "🤍",
  "💙 🙏",
  "🙏 💛",
  "💪",
  "❤️",
  "💙💙",
  "🙏🙏"
];

/**
 * Short Norwalk petition comments — plain / uneven, like real people typed them.
 * Each text line should stay unique across runs; emojis are irregular on purpose.
 */
const SUPPORT_COMMENTS = [
  "Norwalk kids deserve real funding not another study",
  "Put the $4 million in the budget please",
  "Parents need a seat at that Cabinet table",
  "Stop studying. Start funding.",
  "My kid shouldnt have to wait months for care",
  "Fund the organizations already doing this work",
  "Open the Cabinet meetings to the public",
  "Where is the money for children's mental health?",
  "Norwalk can do better for our students",
  "Signing as a Norwalk parent",
  "We need a real Children's Mental Health Fund",
  "HUSKY acceptance gaps are killing families",
  "Please listen to the Youth Survey numbers",
  "4 million is a start not a press release",
  "Make it a recurring city commitment",
  "Kids can't wait on another committee",
  "From a Norwalk taxpayer — fund it",
  "School-based care needs city dollars",
  "Parents belong in that room",
  "The Gap Analysis already told us what to do",
  "Don't let another grant expire while kids wait",
  "Norwalk Public Schools partners need funding",
  "Mental health is infrastructure",
  "I'm tired of hearing about studies",
  "Follow through Mayor Smyth",
  "Our kids are telling you they're struggling",
  "1 in 5 felt hopeless — that should move you",
  "Please fund Mid-Fairfield and the partners already here",
  "Cabinet without parents is incomplete",
  "Publish the funding plan in 90 days",
  "Norwalk harbor town should take care of its kids",
  "This petition is overdue",
  "I want a budget line not a ribbon cutting",
  "Students need clinicians who take HUSKY",
  "English-language access gaps are real here",
  "Inpatient beds are a gap — fund the continuum",
  "Standing with Patrick Page on this",
  "Neighbors asking for $4M for kids",
  "Do right by Norwalk youth",
  "Tax dollars for children's mental health please",
  "Stop expecting foundations to carry this alone",
  "Public meetings. Parent seats. Real money.",
  "The Cabinet focus on middle school needs funding behind it",
  "I'm signing for the kids who feel invisible",
  "Norwalk ACTS already mapped the gaps — fund the fix",
  "We love this city. That's why we're asking.",
  "Please don't bury this in process",
  "Kids go without when the city stalls",
  "Appropriation first. Then keep paying for it yearly.",
  "Parents have firsthand experience — give them a vote",
  "Local orgs are already serving students — invest in them",
  "This is about continuity of care",
  "Norwalk Current covered the Cabinet — now fund it",
  "Whole Minds Whole Hearts needs a city match",
  "I'm a neighbor who wants kids to get help faster",
  "Long waits for psych care aren't ok",
  "Please treat this like the emergency it is for families",
  "Signed. Fund children's mental health.",
  "Make the ask public and keep it public",
  "Norwalk can afford to care about its kids",
  "Don't wait for another survey cycle",
  "Students said they're lonely — listen",
  "LGBTQ youth numbers are higher — fund affirming care",
  "Black and Hispanic students need access too",
  "This is stewardship of the next generation",
  "City money for Norwalk kids. Period.",
  "I'm with the coalition of parents and former students",
  "Please reverse the habit of underfunding care",
  "A fund with a plan — that's the ask",
  "Ninety days for a public implementation plan",
  "Agendas posted. Minutes posted. Parents in the room.",
  "School based health centers need more than crumbs",
  "We've studied enough",
  "Put children in the budget the way we put roads in the budget",
  "I'm signing because waiting lists are too long",
  "Norwalk deserves honest accounting of MH dollars",
  "Redirected funds should be explained publicly",
  "Care shouldn't depend on a CDC grant ending",
  "Mayor's Ball energy belongs in the city budget too",
  "Please don't make kids pay for adult delay",
  "This is the follow-through moment",
  "Fund it like you mean it",
  "Norwalk kids first",
  "Mental health funding now",
  "Parents are ready to help — invite us in",
  "The petition says what a lot of us feel",
  "I want clinicians in schools funded by the city",
  "Access gaps on HUSKY are personal for families here",
  "Please keep this from becoming another announcement",
  "Signed for every kid who asked for help and waited",
  "Harbor town. Fund the kids.",
  "Do this for the 7th and 8th graders you named",
  "A recurring line item beats a one-time press hit",
  "I'm asking the Common Council to back this",
  "BET should see this as necessary spending",
  "Community orgs are ready — pay them to scale",
  "Transparency on existing MH funding please",
  "Open meetings or it isn't community leadership",
  "Students reported self-harm — act like you heard them",
  "Anxiety 'almost always' is not normal — fund care",
  "Loneliness at 1 in 3 — fund connection and care",
  "I'm a Norwalk resident asking for $4 million",
  "Please make children's mental health a budget priority"
];

/** In-memory used set (kept in sync with storage). */
let _usedComments = null;
let _usedCommentsLoading = null;

async function loadUsedComments() {
  if (_usedComments) return _usedComments;
  if (_usedCommentsLoading) return _usedCommentsLoading;
  _usedCommentsLoading = (async () => {
    try {
      const { usedSupportComments } = await chrome.storage.local.get({
        usedSupportComments: []
      });
      _usedComments = new Set(
        Array.isArray(usedSupportComments) ? usedSupportComments.map(String) : []
      );
    } catch {
      _usedComments = new Set();
    }
    _usedCommentsLoading = null;
    return _usedComments;
  })();
  return _usedCommentsLoading;
}

function isEmojiOnlyComment(comment) {
  const s = String(comment || "").trim();
  if (!s) return false;
  // Letters/digits ⇒ real text (must stay unique). Pure emoji/punct/spaces may repeat.
  return !/[A-Za-z0-9]/.test(s);
}

async function markCommentUsed(comment) {
  // Emoji-only comments are allowed to repeat — don't burn the uniqueness set.
  if (isEmojiOnlyComment(comment)) return;
  const used = await loadUsedComments();
  used.add(String(comment));
  // If we've used the whole text pool, start fresh so we never stall
  if (used.size >= SUPPORT_COMMENTS.length) {
    used.clear();
    used.add(String(comment));
  }
  try {
    await chrome.storage.local.set({ usedSupportComments: [...used] });
  } catch {
    /* ignore */
  }
}

async function pickSupportComment() {
  // ~1 in 5 comment slots: emoji-only (can repeat). Otherwise unique text.
  if (Math.random() < 0.2 && EMOJI_ONLY_COMMENTS.length) {
    return pick(EMOJI_ONLY_COMMENTS);
  }
  const used = await loadUsedComments();
  const fresh = SUPPORT_COMMENTS.filter((c) => !used.has(c));
  const pool = fresh.length ? fresh : SUPPORT_COMMENTS;
  const comment = pick(pool);
  await markCommentUsed(comment);
  return comment;
}

/**
 * @param {number} [runCount] current completed fill count (before this fill)
 */
async function generateIdentity(runCount) {
  const firstName = pick(FIRST_NAMES);
  const lastName = buildLastName();
  const email = await buildEmail(firstName, lastName);

  let addr = null;
  let validated = { ok: false, reason: "untried" };
  for (let i = 0; i < 5; i++) {
    addr = pickAddress(runCount);
    validated = validateAddress(addr);
    if (validated.ok) break;
  }
  if (!validated.ok || !addr) {
    // Last resort: place-only fallback
    addr = pickAddress(runCount);
    if (!addr._fallback) {
      const place = pickPlace(runCount);
      addr = {
        street: null,
        city: place.city,
        state: "CT",
        zip: pick(place.zips),
        tier: place.tier,
        lat: null,
        lng: null,
        _fallback: true
      };
    }
    validated = validateAddress(addr);
  }

  const city = addr.city;
  const state = addr.state || "CT";
  const zip = addr.zip;
  const street = addr.street ? String(addr.street).trim() : null;
  const geo =
    addr.lat != null && addr.lng != null
      ? { latitude: addr.lat, longitude: addr.lng }
      : coordsFor(city);
  const location = street
    ? `${street}, ${city}, ${state} ${zip}`
    : `${city}, ${state} ${zip}`;

  // About every COMMENT_EVERY fills — unique text (emoji-only may repeat).
  const n = Number(runCount) || 0;
  const commentSlot =
    COMMENTS_ENABLED && COMMENT_EVERY > 0 ? n % COMMENT_EVERY === COMMENT_EVERY - 1 : false;
  const comment = commentSlot ? await pickSupportComment() : null;

  return {
    firstName,
    lastName,
    email,
    street,
    address1: street,
    city,
    state,
    stateName: "Connecticut",
    zip,
    location,
    latitude: geo.latitude,
    longitude: geo.longitude,
    phase: addr.tier || "connecticut",
    addressValidated: !!validated.ok,
    addressValidation: validated.reason || null,
    comment,
    commentEvery: COMMENTS_ENABLED ? COMMENT_EVERY : 0,
    commentSlot: commentSlot || null
  };
}
