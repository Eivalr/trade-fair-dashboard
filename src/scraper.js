import axios from "axios";
import * as cheerio from "cheerio";

const HTTP = axios.create({
  timeout: 18000,
  headers: {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Accept-Language": "el-GR,el;q=0.9,en;q=0.8"
  },
  maxRedirects: 5,
  validateStatus: (status) => status >= 200 && status < 400
});

const SOURCES = {
  expos: "https://www.exposgreece.gr/index.php/ektheseis-ellada.html",
  conferences: "https://www.exposgreece.gr/index.php/synedria-ellada.html",
  metropolitan: "https://metropolitanexpo.gr/events",
  sokee: "https://sokee.gr/imerologio-ektheseon"
};

const BENELUX_WATCHLIST = [
  {
    title: "Breakbulk Europe",
    date: "2026-05-19",
    city: "Rotterdam",
    relevance: 5,
    url: "https://europe.breakbulk.com"
  },
  {
    title: "Intermodal Europe",
    date: "2026-11-10",
    city: "Antwerp",
    relevance: 5,
    url: "https://www.intermodaleurope.com"
  },
  {
    title: "Transport & Logistics Antwerp",
    date: "2026-10-13",
    city: "Antwerp",
    relevance: 4,
    url: "https://www.transport-logistic.be"
  }
];

const VENUE_HINTS = [
  "Metropolitan Expo",
  "MEC Παιανίας",
  "ΔΕΘ",
  "Helexpo",
  "Zappeion",
  "OEC",
  "TIF Helexpo"
];

const CITY_HINTS = [
  "Athens",
  "Αθήνα",
  "Thessaloniki",
  "Θεσσαλονίκη",
  "Patra",
  "Πάτρα",
  "Larissa",
  "Λάρισα",
  "Heraklion",
  "Ηράκλειο"
];

const SECTOR_KEYWORDS = {
  logistics: ["logistics", "freight", "transport", "shipping", "supply chain", "intermodal", "warehousing", "customs", "ναυτιλία"],
  food: ["food", "beverage", "τροφ", "wine", "αγρο", "packaging"],
  industrial: ["construction", "building", "marble", "stone", "manufacturing", "machinery", "industrial"],
  horeca: ["horeca", "hospitality", "tourism", "hotel", "retail", "restaurant"],
  consumer: ["fashion", "beauty", "souvenir", "wedding", "lifestyle", "consumer", "gift"]
};

function toAbsoluteUrl(baseUrl, href) {
  if (!href || typeof href !== "string") return null;
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return null;
  }
}

function cleanText(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .replace(/[\u00A0\u2000-\u200B]/g, " ")
    .trim();
}

function normalizeEntryType(value) {
  const v = cleanText(value).toLowerCase();
  if (!v) return "unknown";
  if (v.includes("free")) return "free with registration";
  if (v.includes("paid")) return "paid ticket";
  if (v.includes("unknown")) return "unknown";
  return "unknown";
}

function parseDateToken(raw) {
  const value = cleanText(raw);
  if (!value) return null;

  const direct = new Date(value);
  if (!Number.isNaN(direct.valueOf())) return direct;

  const dmy = value.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]) - 1;
    const year = Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]);
    const d = new Date(year, month, day);
    return Number.isNaN(d.valueOf()) ? null : d;
  }

  return null;
}

function toIsoDate(value) {
  const date = value instanceof Date ? value : parseDateToken(value);
  if (!date || Number.isNaN(date.valueOf())) return null;
  return date.toISOString().slice(0, 10);
}

function extractDateRange(text) {
  const body = cleanText(text);
  if (!body) return { start: null, end: null };

  const rangeRegexes = [
    /(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})\s*(?:-|–|to|έως)\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i,
    /(\d{1,2}[\/.\-]\d{1,2})\s*(?:-|–|to|έως)\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i
  ];

  for (const regex of rangeRegexes) {
    const match = body.match(regex);
    if (!match) continue;

    if (match[1] && match[2] && match[1].split(/[\/.\-]/).length === 2) {
      const end = parseDateToken(match[2]);
      if (!end) continue;
      const [d, m] = match[1].split(/[\/.\-]/).map(Number);
      const start = new Date(end.getFullYear(), m - 1, d);
      if (Number.isNaN(start.valueOf())) continue;
      return { start: toIsoDate(start), end: toIsoDate(end) };
    }

    const start = parseDateToken(match[1]);
    const end = parseDateToken(match[2]);
    if (start && end) {
      return { start: toIsoDate(start), end: toIsoDate(end) };
    }
  }

  const single = body.match(/(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/);
  if (single) {
    const start = parseDateToken(single[1]);
    return { start: toIsoDate(start), end: null };
  }

  return { start: null, end: null };
}

function extractVenue(text) {
  const body = cleanText(text);
  if (!body) return "";

  for (const venue of VENUE_HINTS) {
    const rg = new RegExp(venue, "i");
    if (rg.test(body)) return venue;
  }

  const line = body.match(/(?:venue|χώρος|location|τοποθεσία)\s*[:\-]\s*([^,.;]+)/i);
  if (line) return cleanText(line[1]);
  return "";
}

function extractCity(text) {
  const body = cleanText(text);
  if (!body) return "";

  for (const city of CITY_HINTS) {
    const rg = new RegExp(`\\b${city}\\b`, "i");
    if (rg.test(body)) {
      if (city === "Αθήνα") return "Athens";
      if (city === "Θεσσαλονίκη") return "Thessaloniki";
      if (city === "Πάτρα") return "Patra";
      if (city === "Λάρισα") return "Larissa";
      if (city === "Ηράκλειο") return "Heraklion";
      return city;
    }
  }

  return "";
}

function detectSectors(title, text) {
  const hay = `${cleanText(title)} ${cleanText(text)}`.toLowerCase();
  const sectors = new Set();

  for (const [sector, keywords] of Object.entries(SECTOR_KEYWORDS)) {
    for (const kw of keywords) {
      if (hay.includes(kw.toLowerCase())) {
        sectors.add(sector);
        break;
      }
    }
  }

  return Array.from(sectors);
}

function scoreLogisticsRelevance(title, text, sectors) {
  const hay = `${cleanText(title)} ${cleanText(text)}`.toLowerCase();
  const set = new Set(sectors);

  if (set.has("logistics") || /intermodal|freight|shipping|supply chain|transport logistic|posidonia/i.test(hay)) {
    return 5;
  }

  if (set.has("food") || set.has("industrial") || /export|packaging|agri|construction materials|marble|stone/i.test(hay)) {
    return 4;
  }

  if (set.has("horeca") || /retail|manufacturing|industrial/i.test(hay)) {
    return 3;
  }

  if (/tourism|hospitality|real estate/i.test(hay)) {
    return 2;
  }

  if (set.has("consumer") || /beauty|fashion|souvenir|consumer/i.test(hay)) {
    return 1;
  }

  return 0;
}

function approachSuggestion(score) {
  if (score >= 5) {
    return "Priority networking: pre-book meetings with carriers, NVOCCs and supply-chain technology providers in your target lanes.";
  }

  if (score === 4) {
    return "Focus on exporters/importers with immediate freight demand; collect lane details and offer quick LCL/FCL quote follow-up.";
  }

  if (score === 3) {
    return "Identify manufacturers or distributors expanding abroad and pitch customs, warehousing and value-added handling services.";
  }

  if (score === 2) {
    return "Use selective outreach for niche freight projects and seasonal supply flows; keep this as secondary priority.";
  }

  if (score === 1) {
    return "Low priority unless you already have client overlap in the sector or e-commerce consolidation opportunities.";
  }

  return "No clear freight signal found; validate commercial potential before allocating on-site time.";
}

function dedupeEvents(events) {
  const map = new Map();

  for (const raw of events) {
    const title = cleanText(raw.title);
    if (!title) continue;
    const key = raw.event_url || `${title.toLowerCase()}|${raw.start_date || ""}`;

    const existing = map.get(key);
    if (!existing) {
      map.set(key, raw);
      continue;
    }

    map.set(key, {
      ...existing,
      ...raw,
      venue: raw.venue || existing.venue,
      city: raw.city || existing.city,
      start_date: raw.start_date || existing.start_date,
      end_date: raw.end_date || existing.end_date,
      event_url: raw.event_url || existing.event_url,
      exhibitors_list_url: raw.exhibitors_list_url || existing.exhibitors_list_url,
      sectors: Array.from(new Set([...(existing.sectors || []), ...(raw.sectors || [])]))
    });
  }

  return Array.from(map.values());
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      try {
        results[idx] = await worker(items[idx], idx);
      } catch {
        results[idx] = null;
      }
    }
  }

  const runners = [];
  for (let i = 0; i < Math.max(1, limit); i += 1) {
    runners.push(runWorker());
  }

  await Promise.all(runners);
  return results;
}

async function fetchHtml(url) {
  const response = await HTTP.get(url);
  return { url, html: response.data };
}

function extractEventCandidatesFromPage(html, sourceUrl) {
  const $ = cheerio.load(html);
  const results = [];

  const cardSelectors = [
    "article",
    ".item",
    ".event",
    ".blog-item",
    ".items-row > div",
    ".cat-list-row",
    "li"
  ];

  for (const sel of cardSelectors) {
    $(sel).each((_, node) => {
      const el = $(node);
      const blockText = cleanText(el.text());
      if (!blockText || blockText.length < 30) return;

      const title = cleanText(el.find("h1, h2, h3, h4, .title, .item-title").first().text()) ||
        cleanText(el.find("a").first().text());
      if (!title || title.length < 4) return;

      const preferredLink = el
        .find("a")
        .filter((_, a) => /περισσότερε|more|details/i.test(cleanText($(a).text())))
        .first();

      const href = preferredLink.attr("href") || el.find("a").first().attr("href");
      const eventUrl = toAbsoluteUrl(sourceUrl, href);
      const dates = extractDateRange(blockText);

      const candidate = {
        title,
        start_date: dates.start,
        end_date: dates.end,
        venue: extractVenue(blockText),
        city: extractCity(blockText),
        event_url: eventUrl,
        visitor_entry_type: "unknown",
        visitor_ticket_price: null,
        conference_ticket: null,
        exhibitors_list_url: null,
        exhibitor_count: null,
        sectors: detectSectors(title, blockText),
        logistics_relevance: 0,
        approach_suggestion: ""
      };

      results.push(candidate);
    });

    if (results.length >= 10) break;
  }

  if (results.length === 0) {
    $("a").each((_, a) => {
      const text = cleanText($(a).text());
      if (!text || text.length < 8) return;
      if (!/expo|fair|conference|event|έκθεση|συνέδριο/i.test(text)) return;
      const eventUrl = toAbsoluteUrl(sourceUrl, $(a).attr("href"));
      results.push({
        title: text,
        start_date: null,
        end_date: null,
        venue: "",
        city: "",
        event_url: eventUrl,
        visitor_entry_type: "unknown",
        visitor_ticket_price: null,
        conference_ticket: null,
        exhibitors_list_url: null,
        exhibitor_count: null,
        sectors: detectSectors(text, text),
        logistics_relevance: 0,
        approach_suggestion: ""
      });
    });
  }

  return dedupeEvents(results);
}

async function scrapeExposGreeceListings() {
  const candidateUrls = [
    SOURCES.expos,
    `${SOURCES.expos}?page=1`,
    `${SOURCES.expos}?start=0`,
    ...Array.from({ length: 5 }, (_, i) => `${SOURCES.expos}?page=${i + 1}`),
    ...Array.from({ length: 5 }, (_, i) => `${SOURCES.expos}?start=${i * 10}`)
  ];

  const pages = await mapLimit(candidateUrls, 3, async (url) => {
    try {
      const res = await fetchHtml(url);
      return extractEventCandidatesFromPage(res.html, url);
    } catch {
      return [];
    }
  });

  return dedupeEvents(pages.flat().filter(Boolean));
}

async function scrapeSimpleSource(url) {
  try {
    const { html } = await fetchHtml(url);
    return extractEventCandidatesFromPage(html, url);
  } catch {
    return [];
  }
}

function detectTicketInfoFromText(text) {
  const body = cleanText(text);
  const lower = body.toLowerCase();

  const euroMatches = [...body.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*€/g)].map((m) => m[0]);
  const freeHints = /δωρεάν|free entry|free admission|χωρίς χρέωση/i.test(lower);

  const confSentence = body.match(/([^.!?]*(?:conference|συνέδριο)[^.!?]*(?:\d{1,4}(?:[.,]\d{1,2})?\s*€)[^.!?]*[.!?]?)/i);
  const confTicket = confSentence ? cleanText(confSentence[1]) : null;

  let entryType = "unknown";
  let ticketPrice = null;

  if (freeHints && euroMatches.length === 0) {
    entryType = "free with registration";
  } else if (euroMatches.length > 0) {
    entryType = "paid ticket";
    ticketPrice = euroMatches[0];

    if (/είσοδος[^.!?]{0,40}δωρεάν|free[^.!?]{0,30}registration/i.test(lower)) {
      entryType = "free with registration";
      ticketPrice = null;
    }
  }

  if (entryType === "unknown" && /registration|εγγραφή/i.test(lower) && /δωρεάν|free/i.test(lower)) {
    entryType = "free with registration";
  }

  return { entryType, ticketPrice, conferenceTicket: confTicket };
}

function extractRegistrationHint($, baseUrl) {
  const links = [];
  $("a").each((_, a) => {
    const text = cleanText($(a).text());
    if (!text) return;
    if (!/register|registration|εγγραφή|visitor|επισκέπ|exhibitor|εκθέτ/i.test(text)) return;
    const url = toAbsoluteUrl(baseUrl, $(a).attr("href"));
    if (!url) return;
    links.push(`${text}: ${url}`);
  });

  if (!links.length) return null;
  return links.slice(0, 2).join(" | ");
}

function extractExhibitorsLink($, baseUrl) {
  const link = $("a")
    .filter((_, a) => /εκθέτ|exhibitor|λίστα εκθετών|exhibitors list/i.test(cleanText($(a).text())))
    .first();

  const href = link.attr("href");
  return toAbsoluteUrl(baseUrl, href);
}

function extractExhibitorCount(text) {
  const body = cleanText(text);
  const match = body.match(/(\d{2,5}\+?)\s*(?:εκθέτες|exhibitors)/i);
  return match ? cleanText(match[1]) : null;
}

async function enrichEvent(event) {
  if (!event.event_url) {
    const sectors = event.sectors || detectSectors(event.title, "");
    const score = scoreLogisticsRelevance(event.title, "", sectors);
    return {
      ...event,
      sectors,
      visitor_entry_type: normalizeEntryType(event.visitor_entry_type),
      logistics_relevance: score,
      approach_suggestion: approachSuggestion(score)
    };
  }

  try {
    const { html } = await fetchHtml(event.event_url);
    const $ = cheerio.load(html);
    const pageText = cleanText($("body").text());
    const ticketInfo = detectTicketInfoFromText(pageText);

    const dates = extractDateRange(pageText);
    const venue = event.venue || extractVenue(pageText);
    const city = event.city || extractCity(pageText);
    const sectors = Array.from(new Set([...(event.sectors || []), ...detectSectors(event.title, pageText)]));

    const score = scoreLogisticsRelevance(event.title, pageText, sectors);

    return {
      ...event,
      start_date: event.start_date || dates.start,
      end_date: event.end_date || dates.end,
      venue,
      city,
      visitor_entry_type: normalizeEntryType(event.visitor_entry_type) !== "unknown"
        ? normalizeEntryType(event.visitor_entry_type)
        : ticketInfo.entryType,
      visitor_ticket_price: event.visitor_ticket_price || ticketInfo.ticketPrice,
      conference_ticket: event.conference_ticket || ticketInfo.conferenceTicket,
      exhibitors_list_url: event.exhibitors_list_url || extractExhibitorsLink($, event.event_url),
      exhibitor_count: event.exhibitor_count || extractExhibitorCount(pageText),
      registration_hint: extractRegistrationHint($, event.event_url),
      sectors,
      logistics_relevance: score,
      approach_suggestion: event.approach_suggestion || approachSuggestion(score)
    };
  } catch {
    const sectors = event.sectors || detectSectors(event.title, "");
    const score = scoreLogisticsRelevance(event.title, "", sectors);
    return {
      ...event,
      sectors,
      visitor_entry_type: normalizeEntryType(event.visitor_entry_type),
      logistics_relevance: score,
      approach_suggestion: event.approach_suggestion || approachSuggestion(score)
    };
  }
}

function filterUpcoming(events) {
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  return events.filter((event) => {
    if (!event.start_date) return true;
    const date = new Date(event.start_date);
    if (Number.isNaN(date.valueOf())) return true;
    return date >= now;
  });
}

function sortByStartDate(events) {
  return [...events].sort((a, b) => {
    const da = a.start_date ? new Date(a.start_date).valueOf() : Number.POSITIVE_INFINITY;
    const db = b.start_date ? new Date(b.start_date).valueOf() : Number.POSITIVE_INFINITY;
    return da - db;
  });
}

async function scrapeConferences() {
  try {
    const { html } = await fetchHtml(SOURCES.conferences);
    const items = extractEventCandidatesFromPage(html, SOURCES.conferences)
      .slice(0, 12)
      .map((event) => ({
        title: event.title,
        date: event.start_date,
        city: event.city || "",
        relevance: scoreLogisticsRelevance(event.title, event.title, event.sectors || []),
        url: event.event_url || SOURCES.conferences
      }));

    return items.filter((item) => item.title);
  } catch {
    return [];
  }
}

function normalizeEventShape(event) {
  return {
    title: cleanText(event.title) || "Untitled Event",
    start_date: event.start_date || null,
    end_date: event.end_date || null,
    venue: cleanText(event.venue),
    city: cleanText(event.city),
    event_url: event.event_url || null,
    visitor_entry_type: normalizeEntryType(event.visitor_entry_type),
    visitor_ticket_price: event.visitor_ticket_price || null,
    conference_ticket: event.conference_ticket || null,
    registration_hint: event.registration_hint || null,
    exhibitors_list_url: event.exhibitors_list_url || null,
    exhibitor_count: event.exhibitor_count || null,
    sectors: Array.isArray(event.sectors)
      ? event.sectors.map((s) => cleanText(s).toLowerCase()).filter(Boolean)
      : [],
    logistics_relevance: Number.isFinite(Number(event.logistics_relevance))
      ? Math.max(0, Math.min(5, Math.round(Number(event.logistics_relevance))))
      : 0,
    approach_suggestion: cleanText(event.approach_suggestion)
  };
}

async function gatherListings() {
  const [expos, metro, sokee] = await Promise.all([
    scrapeExposGreeceListings(),
    scrapeSimpleSource(SOURCES.metropolitan),
    scrapeSimpleSource(SOURCES.sokee)
  ]);

  return dedupeEvents([...expos, ...metro, ...sokee]);
}

export async function scrapeDashboardData() {
  const listings = await gatherListings();

  const enriched = await mapLimit(listings, 4, async (event) => {
    const detail = await enrichEvent(event);
    return normalizeEventShape(detail);
  });

  const cleaned = dedupeEvents(enriched.filter(Boolean).map(normalizeEventShape));
  const upcoming = sortByStartDate(filterUpcoming(cleaned));

  const conferences = await scrapeConferences();

  return {
    updated_at: new Date().toISOString(),
    sources: {
      primary: SOURCES.expos,
      secondary: [SOURCES.metropolitan, SOURCES.sokee],
      conferences: SOURCES.conferences
    },
    events: upcoming,
    conferences,
    benelux: BENELUX_WATCHLIST
  };
}
