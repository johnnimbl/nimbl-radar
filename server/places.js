// Which country a saved location is in. LinkedIn often leaves it out ("Greater Buenos Aires", "Belgrade Metropolitan
// Area"), so the big cities are listed here. A city name that exists in several countries (Cordoba, Valencia,
// Santiago, San Jose…) is left out on purpose: better to say "country not known" than to guess.
const flat = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u0142\u0141]/g, "l").replace(/\s+/g, " ").toLowerCase();
const LATAM = {
  Argentina: "buenos aires|rosario|mendoza|la plata|mar del plata|tucuman|neuquen|bahia blanca", Bolivia: "santa cruz de la sierra|cochabamba|sucre",
  Brazil: "sao paulo|rio de janeiro|belo horizonte|brasilia|curitiba|porto alegre|recife|fortaleza|salvador da bahia|campinas|florianopolis|goiania|manaus|joinville|ribeirao preto|vitoria, es", Chile: "valparaiso|vina del mar|antofagasta|concepcion, chile",
  Colombia: "bogota|medellin|cali|barranquilla|bucaramanga|pereira|manizales|cucuta", "Costa Rica": "heredia|alajuela|gran area metropolitana", Cuba: "havana|la habana", "Dominican Republic": "santo domingo|punta cana", Ecuador: "quito|guayaquil|cuenca, ecuador",
  "El Salvador": "san salvador", Guatemala: "guatemala city|ciudad de guatemala", Honduras: "tegucigalpa|san pedro sula", Mexico: "mexico city|ciudad de mexico|cdmx|guadalajara|monterrey|puebla|queretaro|tijuana|cancun|toluca|aguascalientes|hermosillo|chihuahua|san luis potosi|culiacan|ciudad juarez",
  Nicaragua: "managua", Panama: "", Paraguay: "asuncion|ciudad del este", Peru: "lima|arequipa|trujillo, peru|cusco", Uruguay: "montevideo|punta del este", Venezuela: "caracas|maracaibo|barquisimeto",
};
const EUROPE = {
  Albania: "tirana", Austria: "vienna|graz|linz|salzburg|innsbruck", Belgium: "brussels|antwerp|ghent|leuven", "Bosnia and Herzegovina": "sarajevo|banja luka|mostar", Bulgaria: "sofia|plovdiv|varna|burgas", Croatia: "zagreb|rijeka|osijek|zadar", Cyprus: "nicosia|limassol",
  Czechia: "prague|brno|ostrava|plzen|olomouc", Denmark: "copenhagen|aarhus|odense", Estonia: "tallinn|tartu", Finland: "helsinki|tampere|turku|espoo|oulu", France: "paris|lyon|marseille|toulouse|bordeaux|lille|nantes|strasbourg|montpellier|grenoble",
  Germany: "berlin|munich|hamburg|frankfurt|cologne|stuttgart|dusseldorf|leipzig|dresden|nuremberg|hannover|rhine-ruhr", Greece: "athens|attiki|thessaloniki|patras|heraklion", Hungary: "budapest|debrecen|szeged", Ireland: "dublin|galway|limerick", Italy: "rome|milan|turin|naples|bologna|florence|genoa|palermo",
  Kosovo: "pristina|prishtina", Latvia: "riga", Lithuania: "vilnius|kaunas|klaipeda", Luxembourg: "", Malta: "valletta", Moldova: "chisinau", Montenegro: "podgorica", Netherlands: "amsterdam|rotterdam|the hague|utrecht|eindhoven|randstad", "North Macedonia": "skopje|bitola", Norway: "oslo|bergen|trondheim|stavanger",
  Poland: "warsaw|krakow|cracow|wroclaw|poznan|gdansk|gdynia|tricity|katowice|lodz|lublin|szczecin|bydgoszcz|rzeszow|bialystok", Portugal: "lisbon|lisboa|porto|braga|coimbra|aveiro", Romania: "bucharest|bucuresti|cluj|timisoara|iasi|brasov|craiova|sibiu|oradea",
  Serbia: "belgrade|beograd|novi sad|subotica", Slovakia: "bratislava|kosice|nitra|zilina|presov", Slovenia: "ljubljana|maribor", Spain: "madrid|barcelona|seville|sevilla|malaga|bilbao|zaragoza|alicante|murcia|palma de mallorca|las palmas|a coruna", Sweden: "stockholm|gothenburg|malmo|uppsala", Switzerland: "zurich|geneva|basel|lausanne|bern",
  Ukraine: "kyiv|kiev|lviv|kharkiv|odesa|odessa|dnipro", "United Kingdom": "london|manchester|birmingham, england|edinburgh|glasgow|bristol|leeds|liverpool|belfast|cardiff",
};
const OTHER = { "United States": "new york|los angeles|san francisco|chicago|dallas|austin, texas|boston|seattle|atlanta|miami|denver", Canada: "toronto|montreal|vancouver|calgary|ottawa", India: "bengaluru|bangalore|hyderabad|mumbai|pune|chennai|new delhi|kolkata|noida|gurugram", Turkey: "istanbul|ankara|izmir", "South Africa": "johannesburg|cape town", Australia: "sydney|melbourne|brisbane", "Puerto Rico": "" };
// Other ways the same country gets written.
const ALSO = { brasil: "Brazil", "czech republic": "Czechia", czech: "Czechia", rumania: "Romania", polonia: "Poland", polska: "Poland", espana: "Spain", macedonia: "North Macedonia", bosnia: "Bosnia and Herzegovina", england: "United Kingdom", scotland: "United Kingdom", wales: "United Kingdom", "northern ireland": "United Kingdom", "great britain": "United Kingdom", uk: "United Kingdom", usa: "United States", turkiye: "Turkey", holland: "Netherlands", "the netherlands": "Netherlands" };
const ALL = Object.assign({}, LATAM, EUROPE, OTHER), NAMES = Object.keys(ALL);
const has = (text, w) => new RegExp("(^|[^a-z0-9])" + w + "(?![a-z0-9])").test(text);
const SAID = NAMES.map((c) => [flat(c), c]).concat(Object.entries(ALSO)).sort((a, b) => b[0].length - a[0].length);
const CITIES = NAMES.flatMap((c) => ALL[c].split("|").filter(Boolean).map((x) => [x, c])).sort((a, b) => b[0].length - a[0].length);

// "" when it isn't clear. The country comes last in a location, so look there first: "Barcelona, Venezuela".
function countryOf(location) {
  const l = flat(location).replace(/new mexico/g, "united states"), last = l.split(",").pop();
  const hit = SAID.find((x) => has(last, x[0])) || SAID.find((x) => has(l, x[0])) || CITIES.find((x) => has(l, x[0]));
  return hit ? hit[1] : "";
}
const regionOf = (country) => (country in LATAM || country === "Puerto Rico" ? "Latin America" : country in EUROPE ? "Europe" : "");
module.exports = { countryOf, regionOf, SAID, flat };
