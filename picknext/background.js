const sessions = new Map();
const pageMetadata = new Map();
const PROGRESS_PREFIX = "progress:";
const FAVORITES_KEY = "favorites";
const HISTORY_KEY = "watchHistory";
const SERIES_PREFIX = "series:";
const SOURCES_PREFIX = "sources:";
const LIVE_SESSIONS_KEY = "liveSessions";
const PAGE_METADATA_KEY = "pageMetadata";
const REMINDERS_KEY = "watchReminders";
const NOTIFICATION_LOG_KEY = "notificationLog";
let nativePort = null;
const pendingPlayerTabs = new Map();
const playLatinCache = new Map();
const justWatchCache = new Map();
const releaseCalendarCache = new Map();

const RELEASE_COUNTRIES = {
  AR: { locale: "es-AR", justWatch: "ar/proximamente", name: "Argentina" },
  MX: { locale: "es-MX", justWatch: "mx/proximamente", name: "México" },
  ES: { locale: "es-ES", justWatch: "es/proximamente", name: "España" },
  CL: { locale: "es-CL", justWatch: "cl/proximamente", name: "Chile" },
  CO: { locale: "es-CO", justWatch: "co/proximamente", name: "Colombia" },
  UY: { locale: "es-UY", justWatch: "uy/proximamente", name: "Uruguay" },
  BR: { locale: "pt-BR", justWatch: "br/lancamentos", name: "Brasil" },
  US: { locale: "en-US", justWatch: "us/upcoming", name: "Estados Unidos" },
  GB: { locale: "en-GB", justWatch: "uk/upcoming", name: "Reino Unido" },
  CA: { locale: "en-CA", justWatch: "ca/upcoming", name: "Canadá" },
  AU: { locale: "en-AU", justWatch: "au/upcoming", name: "Australia" }
};

function normalizeSubtitleTracks(value) {
  return [].concat(value || []).map((track) => ({
    src: track?.src || track?.file || track?.url || "",
    label: track?.label || track?.name || track?.language || track?.lang || "Subtitles",
    language: track?.srclang || track?.language || track?.lang || ""
  })).filter((track) => track.src);
}

async function setupMediaRules() {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [9001],
    addRules: [{
      id: 9001,
      priority: 1,
      action: {
        type: "modifyHeaders",
        requestHeaders: [
          { header: "Referer", operation: "set", value: "https://mxdrop.to/" },
          { header: "Origin", operation: "set", value: "https://mxdrop.to" }
        ],
        responseHeaders: [
          { header: "Access-Control-Allow-Origin", operation: "set", value: "*" },
          { header: "Cross-Origin-Resource-Policy", operation: "remove" }
        ]
      },
      condition: {
        regexFilter: "^https://[^/]+\\.mxcontent\\.(?:net|co)/",
        resourceTypes: ["media", "xmlhttprequest"]
      }
    }]
  });
}
setupMediaRules().catch(() => {});

async function checkPlayLatin(catalogId, mediaType = "movie") {
  if (!/^(?:tt\d{7,10}|\d+)$/i.test(catalogId || "")) return { available: false };
  const type = mediaType === "series" || mediaType === "tv" ? "series" : "movie";
  const cacheKey = `${type}:${catalogId}`;
  const cached = playLatinCache.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < 300000) return cached;

  const path = type === "series" ? "serial" : "movie";
  const url = `https://playlatinsrc.co/${path}/${catalogId}?lang=latino`;
  try {
    const pageResponse = await fetch(url, { signal: AbortSignal.timeout(9000) });
    if (!pageResponse.ok) throw new Error("embed unavailable");
    const html = await pageResponse.text();
    const token = html.match(/token:\s*["']([^"']+)["']/i)?.[1];
    const imdbId = html.match(/\bid:\s*["'](tt\d{7,10})["']/i)?.[1]
      || (/^tt\d{7,10}$/i.test(catalogId) ? catalogId : null);
    if (!token || !imdbId) throw new Error("title unavailable");
    const response = await fetch("https://playlatinsrc.co/api/embed-links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: type === "series" ? "tv" : "movie", id: imdbId, token }),
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("sources unavailable");
    const data = await response.json();
    const sources = type === "series"
      ? (data.tv?.seasons || []).flatMap((season) => season.episodes || []).flatMap((episode) => episode.sources || [])
      : (data.sources || []);
    const result = {
      available: data.ok === true && sources.length > 0,
      checkedAt: Date.now(),
      imdbId,
      mediaType: type,
      url,
      title: data.tv?.title || "",
      poster: data.tv?.backdrop || "",
      subtitles: normalizeSubtitleTracks(data.subtitles || data.tracks),
      versions: [...new Set(sources.map((source) => source.version).filter(Boolean))],
      sources: sources.map((source) => ({
        id: source.id,
        name: source.name,
        url: source.url,
        version: source.version || "",
        subtitles: normalizeSubtitleTracks(source.subtitles || source.tracks)
      }))
    };
    playLatinCache.set(cacheKey, result);
    return result;
  } catch {
    const result = { available: false, checkedAt: Date.now(), catalogId, mediaType: type, url };
    playLatinCache.set(cacheKey, result);
    return result;
  }
}

async function resolveImdbTitle(title = "") {
  const cleaned = String(title)
    .replace(/\s*\(\d{4}\)\s*$/, "")
    .replace(/^.*?\b(?:before|about)\s+/i, "")
    .replace(/\s*[|·-]\s*IMDb.*$/i, "")
    .trim();
  if (cleaned.length < 3) return [];
  try {
    const response = await fetch(`https://v2.sg.media-imdb.com/suggestion/x/${encodeURIComponent(cleaned)}.json`, {
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return [];
    const data = await response.json();
    return (data.d || [])
      .filter((item) => /^tt\d{7,10}$/i.test(item.id || "") && /movie|tvSeries|tvMiniSeries/i.test(item.qid || item.q || ""))
      .slice(0, 5)
      .map((item) => ({ imdbId: item.id.toLowerCase(), title: item.l || cleaned, mediaType: /tv/i.test(item.qid || item.q || "") ? "series" : "movie" }));
  } catch { return []; }
}

function unpackJavascriptPacker(html) {
  const match = [...html.matchAll(/eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('((?:\\.|[^'])*)',(\d+),(\d+),'((?:\\.|[^'])*)'\.split\('\|'\)/g)][0];
  if (!match) return "";
  const unescape = (value) => value.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\\//g, "/").replace(/\\\\/g, "\\");
  let payload = unescape(match[1]);
  const base = Number(match[2]);
  const count = Number(match[3]);
  const words = unescape(match[4]).split("|");
  if (base < 2 || base > 36) return "";
  for (let index = count - 1; index >= 0; index--) {
    if (!words[index]) continue;
    payload = payload.replace(new RegExp(`\\b${index.toString(base)}\\b`, "g"), words[index]);
  }
  return payload;
}

async function resolvePlayLatinMedia(candidate, language = "latino") {
  const sources = candidate.sources || [];
  const preferred = sources.find((source) => /mixdrop|mxdrop/i.test(`${source.name} ${source.url}`) && source.version?.toLowerCase() === language?.toLowerCase())
    || (!language ? sources.find((source) => /mixdrop|mxdrop/i.test(`${source.name} ${source.url}`)) : null);
  if (!preferred?.url) return null;
  const response = await fetch(preferred.url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) return null;
  const unpacked = unpackJavascriptPacker(await response.text());
  const raw = unpacked.match(/MDCore\.wurl\s*=\s*["']([^"']+)/i)?.[1];
  if (!raw) return null;
  return {
    src: new URL(raw, preferred.url).href,
    provider: "Mixdrop",
    language: preferred.version || language,
    subtitles: preferred.subtitles || []
  };
}

async function openPlayLatinPlayer(candidate) {
  const direct = await resolvePlayLatinMedia(candidate).catch(() => null);
  if (direct?.src) {
    const params = new URLSearchParams({
      id: candidate.imdbId, imdb: candidate.imdbId, kind: "video", title: candidate.title || "Reproducir en PickNext",
      src: direct.src, poster: candidate.poster || "", page: candidate.url || "", mediaType: candidate.mediaType || "movie",
      language: direct.language || "", provider: direct.provider
    });
    return chrome.tabs.create({ url: chrome.runtime.getURL(`player.html?${params}`) });
  }
  const params = new URLSearchParams({
    src: candidate.url,
    id: candidate.imdbId,
    imdb: candidate.imdbId,
    mediaType: candidate.mediaType,
    title: candidate.title || "Reproducir en PickNext",
    poster: candidate.poster || ""
  });
  return chrome.tabs.create({ url: chrome.runtime.getURL(`catalog-player.html?${params}`) });
}

async function reminders() {
  return (await chrome.storage.local.get({ [REMINDERS_KEY]: {} }))[REMINDERS_KEY];
}

async function notifyReminder(item) {
  const notificationId = `picknext-available-${item.imdbId}`;
  await chrome.notifications.create(notificationId, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("assets/icon-192.png"),
    title: item.reminderType === "release" ? "Estreno en PickNext" : "Ya está disponible en PickNext",
    message: item.reminderType === "release"
      ? `${item.title || item.imdbId} alcanzó su fecha de estreno.`
      : `${item.title || item.imdbId} ya tiene fuentes para reproducir.`,
    priority: 2
  });
  const stored = await chrome.storage.local.get({ [NOTIFICATION_LOG_KEY]: [] });
  const log = stored[NOTIFICATION_LOG_KEY] || [];
  log.unshift({ imdbId: item.imdbId, title: item.title || item.imdbId, poster: item.poster || "", reminderType: item.reminderType || "availability", notifiedAt: Date.now(), opened: false });
  await chrome.storage.local.set({ [NOTIFICATION_LOG_KEY]: log.slice(0, 100) });
}

async function checkReminders() {
  const items = await reminders();
  let changed = false;
  for (const item of Object.values(items)) {
    if (item.notified) continue;
    item.lastCheckedAt = Date.now();
    let shouldNotify = false;
    if (item.reminderType === "release") {
      const releaseTime = item.releaseDate ? new Date(`${item.releaseDate}T00:00:00`).getTime() : 0;
      shouldNotify = releaseTime > 0 && Date.now() >= releaseTime;
    } else {
      const result = await checkPlayLatin(item.imdbId, item.mediaType);
      item.available = result.available;
      shouldNotify = result.available;
    }
    if (shouldNotify) {
      item.notified = true;
      item.notifiedAt = Date.now();
      await notifyReminder(item);
    }
    changed = true;
  }
  if (changed) await chrome.storage.local.set({ [REMINDERS_KEY]: items });
}

async function openPreferredPlayer(media) {
  if (/^tt\d{7,10}$/i.test(media.imdbId || "")) {
    const candidate = await checkPlayLatin(media.imdbId, media.mediaType);
    if (candidate.available) {
      const tab = await openPlayLatinPlayer({
        ...candidate,
        title: media.title || candidate.title,
        poster: media.poster || candidate.poster
      });
      return { ok: true, catalog: true, tabId: tab.id };
    }
  }

  if (!media.src || media.src.startsWith("blob:")) {
    const waiting = new URLSearchParams({
      waiting: "1", id: media.contentId || "", imdb: media.imdbId || "",
      title: media.title || "Contenido multimedia", poster: media.poster || "", page: media.pageUrl || ""
    });
    const tab = await chrome.tabs.create({ url: chrome.runtime.getURL(`player.html?${waiting}`) });
    pendingPlayerTabs.set(media.contentId, tab.id);
    const count = await broadcast(media.contentId, "capture-player");
    return { ok: count > 0, capturing: true, count, tabId: tab.id };
  }

  const params = new URLSearchParams({
    id: media.contentId || "", imdb: media.imdbId || "", kind: media.kind || "video",
    title: media.title || "Contenido multimedia", src: media.src || "", poster: media.poster || "",
    page: media.pageUrl || "", mediaType: media.mediaType || "movie", seriesId: media.seriesId || "",
    seriesTitle: media.seriesTitle || "", season: media.seasonNumber == null ? "" : String(media.seasonNumber),
    episode: media.episodeNumber == null ? "" : String(media.episodeNumber), episodeTitle: media.episodeTitle || ""
  });
  const tab = await chrome.tabs.create({ url: chrome.runtime.getURL(`player.html?${params}`) });
  return { ok: true, tabId: tab.id };
}

async function bridgeReady() {
  try {
    const response = await fetch("http://127.0.0.1:39877/api/status", { signal: AbortSignal.timeout(700) });
    return response.ok;
  } catch { return false; }
}

async function ensureBridge() {
  if (await bridgeReady()) return true;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      nativePort?.disconnect();
      nativePort = chrome.runtime.connectNative("com.cineshield.castbridge");
      nativePort.onMessage.addListener((message) => finish(message?.ok === true));
      nativePort.onDisconnect.addListener(() => {
        nativePort = null;
        finish(false);
      });
      nativePort.postMessage({ command: "ensure" });
      setTimeout(() => finish(false), 8000);
    } catch { finish(false); }
  });
}

function sessionKey(sender) {
  return `${sender.tab?.id ?? -1}:${sender.frameId ?? 0}`;
}

function safeSession(data, sender, pageOverride = null) {
  const page = pageOverride || pageMetadata.get(sender.tab?.id) || {};
  return {
    key: sessionKey(sender),
    tabId: sender.tab?.id,
    frameId: sender.frameId ?? 0,
    pageUrl: sender.tab?.url || data.pageUrl || "",
    frameUrl: data.frameUrl || sender.url || "",
    contentId: page.imdbId || data.contentId,
    imdbId: page.imdbId || data.imdbId || null,
    title: page.title || data.title || sender.tab?.title || "Contenido multimedia",
    kind: data.kind === "audio" ? "audio" : "video",
    src: data.src || "",
    poster: page.banner || page.poster || data.poster || "",
    description: page.description || data.description || "",
    year: page.year || data.year || "",
    genres: page.genres || data.genres || [],
    mediaType: page.mediaType || data.mediaType || "movie",
    seriesId: page.seriesId || data.seriesId || null,
    seriesTitle: page.seriesTitle || data.seriesTitle || "",
    seasonNumber: page.seasonNumber ?? data.seasonNumber ?? null,
    episodeNumber: page.episodeNumber ?? data.episodeNumber ?? null,
    episodeTitle: page.episodeTitle || data.episodeTitle || "",
    quality: data.quality || "",
    language: data.language || page.language || "",
    currentTime: Number(data.currentTime) || 0,
    duration: Number(data.duration) || 0,
    visualArea: Number(data.visualArea) || 0,
    paused: data.paused !== false,
    updatedAt: Date.now()
  };
}

async function saveProgress(item) {
  if (!item?.contentId || !Number.isFinite(item.currentTime) || item.currentTime < 0) return;
  if (!(item.duration === Infinity || (Number.isFinite(item.duration) && item.duration >= 600))) return;
  const episodeNumber = Number.isInteger(Number(item.episodeNumber)) && Number(item.episodeNumber) > 0
    ? Number(item.episodeNumber) : null;
  const seasonNumber = episodeNumber != null && Number(item.seasonNumber) > 0 ? Number(item.seasonNumber) : null;
  item = {
    ...item,
    mediaType: episodeNumber == null && item.mediaType === "episode" ? "movie" : item.mediaType,
    seriesId: episodeNumber == null ? null : item.seriesId,
    seriesTitle: episodeNumber == null ? "" : item.seriesTitle,
    seasonNumber,
    episodeNumber,
    episodeTitle: episodeNumber == null ? "" : item.episodeTitle
  };
  const progressKey = `${PROGRESS_PREFIX}${item.contentId}`;
  const sourcesKey = `${SOURCES_PREFIX}${item.contentId}`;
  const stored = await chrome.storage.local.get({ [progressKey]: {}, [HISTORY_KEY]: {}, [sourcesKey]: {} });
  const previous = stored[progressKey] || {};
  const completed = item.duration > 0 && item.currentTime / item.duration > 0.96;
  const record = {
      ...previous,
      contentId: item.contentId,
      imdbId: item.imdbId || previous.imdbId || null,
      title: item.title || previous.title || "Contenido multimedia",
      kind: item.kind || previous.kind || "video",
      src: item.src || previous.src || "",
      poster: item.poster || previous.poster || "",
      pageUrl: item.pageUrl || previous.pageUrl || "",
      frameUrl: item.frameUrl || previous.frameUrl || "",
      mediaType: item.mediaType || previous.mediaType || "movie",
      seriesId: item.seriesId || previous.seriesId || null,
      seriesTitle: item.seriesTitle || previous.seriesTitle || "",
      seasonNumber: item.seasonNumber ?? previous.seasonNumber ?? null,
      episodeNumber: item.episodeNumber ?? previous.episodeNumber ?? null,
      episodeTitle: item.episodeTitle || previous.episodeTitle || "",
      quality: item.quality || previous.quality || "",
      language: item.language || previous.language || "",
      currentTime: completed ? 0 : item.currentTime,
      duration: item.duration,
      completed,
      status: completed ? "completed" : (item.paused === false ? "watching" : "paused"),
      updatedAt: Date.now()
  };
  const history = stored[HISTORY_KEY] || {};
  const historyKey = item.imdbId && episodeNumber == null ? item.imdbId.toLowerCase() : item.contentId;
  if (item.imdbId && episodeNumber == null) {
    for (const [key, previousRecord] of Object.entries(history)) {
      const previousEpisode = Number(previousRecord.episodeNumber);
      if (key !== historyKey && previousRecord.imdbId?.toLowerCase() === item.imdbId.toLowerCase()
        && (!Number.isInteger(previousEpisode) || previousEpisode <= 0)) delete history[key];
    }
  }
  history[historyKey] = { ...record, contentId: historyKey };
  const sources = stored[sourcesKey] || {};
  if (record.pageUrl || record.frameUrl) {
    let domain = "";
    try { domain = new URL(record.pageUrl || record.frameUrl).hostname.replace(/^www\./, ""); } catch { /* URL no válida. */ }
    const sourceId = [domain, record.language || "unknown", record.quality || "unknown"].join("|");
    const oldSource = sources[sourceId] || {};
    sources[sourceId] = {
      ...oldSource,
      sourceId,
      domain,
      pageUrl: record.pageUrl || oldSource.pageUrl || "",
      frameUrl: record.frameUrl || oldSource.frameUrl || "",
      quality: record.quality || oldSource.quality || "Sin detectar",
      language: record.language || oldSource.language || "Sin detectar",
      currentTime: Math.max(Number(oldSource.currentTime) || 0, record.currentTime),
      duration: record.duration || oldSource.duration || 0,
      lastSeenAt: Date.now(),
      working: true
    };
  }
  const changes = { [progressKey]: record, [HISTORY_KEY]: history, [sourcesKey]: sources };
  if (record.seriesId) {
    changes[`${SERIES_PREFIX}${record.seriesId}`] = {
      seriesId: record.seriesId,
      seriesTitle: record.seriesTitle,
      seasonNumber: record.seasonNumber,
      episodeNumber: record.episodeNumber,
      episodeTitle: record.episodeTitle,
      contentId: record.contentId,
      pageUrl: record.pageUrl,
      updatedAt: record.updatedAt
    };
  }
  await chrome.storage.local.set(changes);
}

async function getProgress(contentId) {
  const key = `${PROGRESS_PREFIX}${contentId}`;
  return (await chrome.storage.local.get(key))[key] || null;
}

async function broadcast(contentId, command) {
  const target = [...sessions.values()]
    .filter((item) => item.contentId === contentId && item.tabId >= 0)
    .sort((a, b) => primaryMediaScore(b) - primaryMediaScore(a))[0];
  if (!target) return 0;
  await chrome.tabs.sendMessage(target.tabId, { type: "media-command", contentId, command, src: target.src || "" }, { frameId: target.frameId });
  return 1;
}

function primaryMediaScore(item) {
  const duration = Number(item.duration) || 0;
  return (item.kind === "video" ? 1_000_000 : 0)
    + Math.min(Number(item.visualArea) || 0, 1_000_000)
    + Math.min(duration, 14400) * 100
    + (item.paused === false ? 250_000 : 0)
    + Math.min(Number(item.currentTime) || 0, 3600) * 10;
}

async function broadcastTab(tabId, command) {
  const target = liveSessions().filter((item) => item.tabId === tabId && item.kind === "video" && item.src)
    .sort((a, b) => primaryMediaScore(b) - primaryMediaScore(a))[0];
  if (!target) return 0;
  await chrome.tabs.sendMessage(
    target.tabId,
    { type: "media-command", contentId: target.contentId, command, src: target.src },
    { frameId: target.frameId }
  );
  return 1;
}

function liveSessions() {
  const cutoff = Date.now() - 1800000;
  return [...sessions.values()]
    .filter((item) => item.updatedAt >= cutoff)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

async function persistLiveSession(item) {
  const stored = await chrome.storage.session.get({ [LIVE_SESSIONS_KEY]: {} });
  const items = stored[LIVE_SESSIONS_KEY] || {};
  items[item.key] = item;
  const cutoff = Date.now() - 1800000;
  for (const [key, value] of Object.entries(items)) if (value.updatedAt < cutoff) delete items[key];
  await chrome.storage.session.set({ [LIVE_SESSIONS_KEY]: items });
}

function decodeEntities(value = "") {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function cleanHtmlText(value = "") {
  return decodeEntities(String(value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

async function justWatchAvailability(title, mediaType = "movie") {
  const normalizedTitle = String(title || "").trim();
  if (!normalizedTitle) return { url: "https://www.justwatch.com/ar", offers: [] };
  const cacheKey = `${mediaType}:${normalizedTitle.toLowerCase()}`;
  const cached = justWatchCache.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < 1_800_000) return cached;
  const fallback = `https://www.justwatch.com/ar/buscar?q=${encodeURIComponent(normalizedTitle)}`;
  try {
    const searchResponse = await fetch(fallback, {
      headers: { "Accept-Language": "es-AR,es;q=0.9" },
      signal: AbortSignal.timeout(9000)
    });
    if (!searchResponse.ok) throw new Error("JustWatch search unavailable");
    const searchHtml = await searchResponse.text();
    const kind = mediaType === "series" ? "serie" : "pelicula";
    const paths = [...searchHtml.matchAll(/href=["'](https:\/\/www\.justwatch\.com\/ar\/(?:pelicula|serie)\/[^"']+)["']/gi)]
      .map((match) => decodeEntities(match[1]));
    const pageUrl = paths.find((value) => value.includes(`/ar/${kind}/`)) || paths[0] || fallback;
    const pageResponse = await fetch(pageUrl, {
      headers: { "Accept-Language": "es-AR,es;q=0.9" },
      signal: AbortSignal.timeout(9000)
    });
    if (!pageResponse.ok) throw new Error("JustWatch title unavailable");
    const html = await pageResponse.text();
    const offers = [];
    const seen = new Set();
    for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,2600}?)<\/a>/gi)) {
      const body = match[2];
      if (!/provider-icon/i.test(body)) continue;
      const image = body.match(/<img\b[^>]*class=["'][^"']*provider-icon[^"']*["'][^>]*>/i)?.[0] || "";
      const logo = decodeEntities(image.match(/\bsrc=["']([^"']+)/i)?.[1] || "");
      const provider = decodeEntities(image.match(/\b(?:alt|title)=["']([^"']+)/i)?.[1] || "");
      const labelBlock = body.match(/class=["'][^"']*offer__label[^"']*["'][^>]*>([\s\S]{0,500}?)(?:<\/div>|$)/i)?.[1] || "";
      const label = cleanHtmlText(labelBlock).replace(/\s+/g, " ") || "Ver ahora";
      const key = `${provider}|${label}`.toLowerCase();
      if (!provider || !logo || seen.has(key)) continue;
      seen.add(key);
      offers.push({ provider, logo, label, url: decodeEntities(match[1]) });
      if (offers.length >= 18) break;
    }
    const result = { url: pageUrl, offers, checkedAt: Date.now(), country: "AR" };
    justWatchCache.set(cacheKey, result);
    return result;
  } catch {
    const result = { url: fallback, offers: [], checkedAt: Date.now(), country: "AR" };
    justWatchCache.set(cacheKey, result);
    return result;
  }
}

function firstName(value) {
  if (Array.isArray(value)) return value.map(firstName).filter(Boolean);
  if (typeof value === "string") return value;
  return value?.name || "";
}

let tmdbCatalogPromise;
const localizedTmdbCache = new Map();
async function tmdbCatalog() {
  if (tmdbCatalogPromise) return tmdbCatalogPromise;
  tmdbCatalogPromise = (async () => {
    const response = await fetch(chrome.runtime.getURL("assets/tmdb-catalog.json"));
    if (!response.ok) return new Map();
    const root = await response.json();
    const index = new Map();
    const seen = new Set();
    const visit = (value) => {
      if (!value || typeof value !== "object" || seen.has(value)) return;
      seen.add(value);
      if (!Array.isArray(value)) {
        const imdbId = value.imdbId || value.imdb_id;
        if (/^tt\d{7,10}$/i.test(imdbId || "")) {
          const current = index.get(imdbId);
          const score = Number(Boolean(value.overview || value.description)) + Number(Boolean(value.backdrop || value.background)) + Number(Boolean(value.poster));
          const currentScore = current ? Number(Boolean(current.overview || current.description)) + Number(Boolean(current.backdrop || current.background)) + Number(Boolean(current.poster)) : -1;
          if (score >= currentScore) index.set(imdbId.toLowerCase(), value);
        }
      }
      Object.values(value).forEach(visit);
    };
    visit(root);
    return index;
  })().catch(() => new Map());
  return tmdbCatalogPromise;
}

async function localTmdb(imdbId) {
  if (!/^tt\d{7,10}$/i.test(imdbId || "")) return null;
  const item = (await tmdbCatalog()).get(imdbId.toLowerCase());
  if (!item) return null;
  const cast = Array.isArray(item.cast) ? item.cast.map(firstName).filter(Boolean) : [];
  return {
    imdbId: imdbId.toLowerCase(),
    tmdbId: item.tmdbId || item.moviedb_id || (Number.isFinite(Number(item.id)) ? Number(item.id) : null),
    title: item.title || item.name || "",
    originalTitle: item.originalTitle || item.original_name || item.original_title || "",
    poster: item.poster || "",
    banner: item.backdrop || item.background || item.poster || "",
    description: item.overview || item.description || "",
    year: String(item.year || item.releaseDate || item.released || "").match(/\d{4}/)?.[0] || "",
    duration: item.runtime || "",
    genres: item.genres || item.genre || [],
    rating: Number(item.rating || item.imdbRating || item.voteAverage || item.vote_average) || null,
    actors: cast,
    directors: item.directors || item.director || [],
    mediaType: /series|tv/i.test(item.mediaType || item.type || "") ? "series" : "movie",
    popularity: Number(item.popularity || item.popularities?.moviedb || 0) || 0
  };
}

async function localizedTmdb(tmdbId, mediaType = "movie", language = "es-MX") {
  if (!tmdbId) return null;
  const type = mediaType === "series" ? "tv" : "movie";
  const locale = ["es-MX", "en-US", "pt-BR"].includes(language) ? language : "es-MX";
  const cacheKey = `${type}:${tmdbId}:${locale}`;
  if (localizedTmdbCache.has(cacheKey)) return localizedTmdbCache.get(cacheKey);
  try {
    const response = await fetch(`https://www.themoviedb.org/${type}/${tmdbId}?language=${locale}`, {
      headers: { "Accept-Language": `${locale},${locale.slice(0, 2)};q=0.9` },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error("TMDB unavailable");
    const html = await response.text();
    const clean = (value = "") => decodeEntities(value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    const rawTitle = clean(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
    const title = rawTitle.replace(/\s+\(\d{4}\)[\s\S]*$/, "").replace(/\s+[—-]\s+The Movie Database[\s\S]*$/i, "").trim();
    const description = decodeEntities(html.match(/<meta\s+name=["']description["']\s+content=["']([^"']*)/i)?.[1] || "");
    const genresBlock = html.match(/<span\s+class=["']genres["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "";
    const genres = [...genresBlock.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)].map((match) => clean(match[1])).filter(Boolean);
    const duration = clean(html.match(/<span\s+class=["']runtime["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "");
    const result = { title, description, genres, duration };
    localizedTmdbCache.set(cacheKey, result);
    return result;
  } catch {
    return null;
  }
}

async function playerDetails(imdbId, mediaType = "movie", language = "es-MX") {
  if (!/^tt\d{7,10}$/i.test(imdbId || "")) return { metadata: null, similar: [] };
  const normalizedId = imdbId.toLowerCase();
  const [tmdb, catalog] = await Promise.all([localTmdb(normalizedId), tmdbCatalog()]);
  const imdb = !tmdb?.description || !tmdb?.poster || !tmdb?.rating ? await scrapeImdb(normalizedId) : null;
  const localized = await localizedTmdb(tmdb?.tmdbId, tmdb?.mediaType || mediaType, language);
  const scoringGenres = tmdb?.genres?.length ? tmdb.genres : (imdb?.genres || []);
  const metadata = {
    imdbId: normalizedId,
    tmdbId: tmdb?.tmdbId || null,
    title: localized?.title || tmdb?.title || imdb?.title || "",
    originalTitle: tmdb?.originalTitle || imdb?.originalTitle || "",
    poster: tmdb?.poster || imdb?.poster || "",
    banner: tmdb?.banner || imdb?.banner || tmdb?.poster || imdb?.poster || "",
    description: localized?.description || tmdb?.description || imdb?.description || "",
    year: tmdb?.year || imdb?.year || "",
    duration: localized?.duration || tmdb?.duration || imdb?.duration || "",
    genres: localized?.genres?.length ? localized.genres : scoringGenres,
    rating: imdb?.rating || tmdb?.rating || null,
    ratingCount: imdb?.ratingCount || 0,
    actors: tmdb?.actors?.length ? tmdb.actors : (imdb?.actors || []),
    directors: tmdb?.directors?.length ? tmdb.directors : (imdb?.directors || []),
    mediaType: tmdb?.mediaType || mediaType
  };
  const targetGenres = new Set(scoringGenres.map((value) => String(value).toLowerCase()));
  const targetActors = new Set((metadata.actors || []).map((value) => String(firstName(value)).toLowerCase()));
  const similar = [];
  for (const [candidateId] of catalog) {
    if (candidateId === normalizedId) continue;
    const item = await localTmdb(candidateId);
    if (!item?.poster || item.mediaType !== metadata.mediaType) continue;
    const sharedGenres = (item.genres || []).filter((value) => targetGenres.has(String(value).toLowerCase())).length;
    if (!sharedGenres) continue;
    const sharedActors = (item.actors || []).filter((value) => targetActors.has(String(value).toLowerCase())).length;
    const score = sharedGenres * 12 + sharedActors * 3 + (Number(item.rating) || 0) + Math.log10(Math.max(1, item.popularity || 1));
    similar.push({ ...item, score });
  }
  similar.sort((first, second) => second.score - first.score || (second.rating || 0) - (first.rating || 0));
  return { metadata, similar: similar.slice(0, 12) };
}

async function scrapeImdb(imdbId) {
  if (!/^tt\d{7,10}$/i.test(imdbId || "")) return null;
  try {
    const response = await fetch(`https://www.imdb.com/title/${imdbId}/`, {
      headers: { "Accept-Language": "es-ES,es;q=0.9,en;q=0.7" }
    });
    if (!response.ok) throw new Error("IMDb page unavailable");
    const html = await response.text();
    const match = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!match) throw new Error("IMDb structured data unavailable");
    const data = JSON.parse(decodeEntities(match[1]).trim());
    const rating = data.aggregateRating?.ratingValue;
    return {
      imdbId,
      title: data.name || "",
      originalTitle: data.alternateName || "",
      poster: typeof data.image === "string" ? data.image : (data.image?.url || data.image?.[0] || ""),
      banner: typeof data.image === "string" ? data.image : (data.image?.url || data.image?.[0] || ""),
      description: data.description || "",
      releaseDate: String(data.datePublished || "").slice(0, 10),
      year: String(data.datePublished || "").slice(0, 4),
      duration: data.duration || "",
      genres: Array.isArray(data.genre) ? data.genre : (data.genre ? [data.genre] : []),
      rating: rating ? Number(rating) : null,
      ratingCount: Number(data.aggregateRating?.ratingCount) || 0,
      actors: firstName(data.actor),
      directors: firstName(data.director)
    };
  } catch {
    try {
      const response = await fetch(`https://v2.sg.media-imdb.com/suggestion/x/${imdbId}.json`);
      if (!response.ok) return null;
      const data = await response.json();
      const item = data.d?.find((entry) => entry.id === imdbId);
      if (!item) return null;
      return {
        imdbId,
        title: item.l || "",
        originalTitle: "",
        poster: item.i?.imageUrl || "",
        banner: item.i?.imageUrl || "",
        description: "",
        releaseDate: "",
        year: String(item.y || item.tl || ""),
        duration: "",
        genres: [],
        rating: null,
        ratingCount: 0,
        actors: String(item.s || "").split(",").map((name) => name.trim()).filter(Boolean),
        directors: []
      };
    } catch {
      return null;
    }
  }
}

async function releaseCalendar(countryCode = "AR", force = false) {
  const country = RELEASE_COUNTRIES[String(countryCode || "AR").toUpperCase()] || RELEASE_COUNTRIES.AR;
  const code = Object.entries(RELEASE_COUNTRIES).find(([, value]) => value === country)?.[0] || "AR";
  const cached = releaseCalendarCache.get(code);
  if (!force && cached && Date.now() - cached.checkedAt < 6 * 60 * 60 * 1000) return cached;
  const justWatchUrl = `https://www.justwatch.com/${country.justWatch}`;
  const response = await fetch(justWatchUrl, {
    headers: { "Accept-Language": `${country.locale},${country.locale.slice(0, 2)};q=0.9`, "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("No se pudo cargar el calendario de estrenos");
  const html = await response.text();
  const found = [];
  const seen = new Set();
  const pattern = /<div\s+class=["'][^"']*title-list-grid__item[^"']*["'][^>]*data-title=["']([^"']+)["'][\s\S]*?<a[^>]+href=["']([^"']+)["'][\s\S]*?<img[^>]+src=["']([^"']+)["']/gi;
  for (const match of html.matchAll(pattern)) {
    const posterTitle = match[0].match(/<img[^>]+alt=["']([^"']+)["']/i)?.[1] || "";
    const title = decodeEntities(posterTitle || match[1]).trim();
    const href = decodeEntities(match[2]);
    if (!title || !href || seen.has(href)) continue;
    seen.add(href);
    found.push({
      title,
      justWatchUrl: new URL(href, "https://www.justwatch.com").href,
      poster: decodeEntities(match[3]),
      mediaType: /\/(?:serie|tv-show|show)\//i.test(href) ? "series" : "movie"
    });
    if (found.length >= 18) break;
  }
  // Resolve every IMDb identity in parallel. Fetching the full IMDb page for
  // every card made the extension wait for dozens of sequential network calls.
  // JustWatch already supplies the country-specific upcoming list and artwork;
  // the lightweight IMDb suggestion endpoint is enough to deduplicate titles
  // and build direct IMDb/TMDB links without blocking the calendar.
  const resolvedItems = await Promise.all(found.map(async (item) => {
    const match = (await resolveImdbTitle(item.title))[0] || null;
    return {
      ...item,
      imdbId: match?.imdbId || "",
      mediaType: match?.mediaType || item.mediaType,
      title: item.title,
      description: "",
      genres: [],
      year: "",
      releaseDate: "",
      imdbUrl: match?.imdbId ? `https://www.imdb.com/title/${match.imdbId}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(item.title)}`,
      tmdbUrl: `https://www.themoviedb.org/search?query=${encodeURIComponent(item.title)}&language=${country.locale}`
    };
  }));
  const identities = new Set();
  const items = resolvedItems.filter((item) => {
    const identity = item.title.toLocaleLowerCase(country.locale).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (identities.has(identity)) return false;
    identities.add(identity);
    return true;
  });
  items.sort((a, b) => (a.releaseDate || "9999").localeCompare(b.releaseDate || "9999") || a.title.localeCompare(b.title));
  const result = {
    ok: true,
    country: code,
    countryName: country.name,
    checkedAt: Date.now(),
    items,
    sources: {
      imdb: `https://www.imdb.com/calendar/?region=${code}`,
      tmdb: `https://www.themoviedb.org/movie/upcoming?language=${country.locale}`,
      justWatch: justWatchUrl
    }
  };
  releaseCalendarCache.set(code, result);
  return result;
}

async function favorites() {
  return (await chrome.storage.local.get({ [FAVORITES_KEY]: {} }))[FAVORITES_KEY];
}

async function saveFavorite(media) {
  const items = await favorites();
  const identity = /^tt\d{7,10}$/i.test(media.imdbId || "") ? media.imdbId.toLowerCase() : media.contentId;
  const [tmdb, imdb] = media.imdbId ? await Promise.all([localTmdb(media.imdbId), scrapeImdb(media.imdbId)]) : [null, null];
  const favorite = {
    contentId: identity,
    imdbId: media.imdbId || null,
    tmdbId: tmdb?.tmdbId || null,
    title: tmdb?.title || imdb?.title || media.title || "Contenido multimedia",
    originalTitle: tmdb?.originalTitle || imdb?.originalTitle || "",
    poster: tmdb?.poster || imdb?.poster || media.poster || "",
    banner: tmdb?.banner || imdb?.banner || media.poster || "",
    description: tmdb?.description || imdb?.description || media.description || "",
    year: tmdb?.year || imdb?.year || media.year || "",
    duration: tmdb?.duration || imdb?.duration || "",
    genres: tmdb?.genres?.length ? tmdb.genres : (imdb?.genres || media.genres || []),
    rating: imdb?.rating || tmdb?.rating || null,
    imdbRating: imdb?.rating || null,
    tmdbRating: tmdb?.rating || null,
    ratingCount: imdb?.ratingCount || 0,
    actors: tmdb?.actors?.length ? tmdb.actors : (imdb?.actors || []),
    directors: tmdb?.directors?.length ? tmdb.directors : (imdb?.directors || []),
    mediaType: media.mediaType || "movie",
    seriesId: media.seriesId || null,
    seriesTitle: media.seriesTitle || "",
    seasonNumber: media.seasonNumber ?? null,
    episodeNumber: media.episodeNumber ?? null,
    episodeTitle: media.episodeTitle || "",
    kind: media.kind || "video",
    src: media.src || "",
    pageUrl: media.pageUrl || "",
    metadataVersion: 2,
    addedAt: items[identity]?.addedAt || Date.now(),
    updatedAt: Date.now()
  };
  for (const [key, item] of Object.entries(items)) if (key !== identity && item.imdbId === favorite.imdbId) delete items[key];
  items[identity] = favorite;
  await chrome.storage.local.set({ [FAVORITES_KEY]: items });
  return favorite;
}

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [key, item] of sessions) if (item.tabId === tabId) sessions.delete(key);
  pageMetadata.delete(tabId);
  chrome.storage.session.get({ [LIVE_SESSIONS_KEY]: {}, [PAGE_METADATA_KEY]: {} }).then((stored) => {
    const items = stored[LIVE_SESSIONS_KEY] || {};
    for (const [key, item] of Object.entries(items)) if (item.tabId === tabId) delete items[key];
    const metadata = stored[PAGE_METADATA_KEY] || {};
    delete metadata[tabId];
    return chrome.storage.session.set({ [LIVE_SESSIONS_KEY]: items, [PAGE_METADATA_KEY]: metadata });
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "get-release-calendar") {
    releaseCalendar(message.country || "AR", message.force === true)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, items: [], error: error.message }));
    return true;
  }

  if (message.type === "check-playlatin") {
    checkPlayLatin(message.imdbId || message.catalogId, message.mediaType).then(sendResponse);
    return true;
  }

  if (message.type === "resolve-imdb-title") {
    resolveImdbTitle(message.title).then(sendResponse);
    return true;
  }

  if (message.type === "get-player-details") {
    playerDetails(message.imdbId, message.mediaType, message.language)
      .then(sendResponse)
      .catch(() => sendResponse({ metadata: null, similar: [] }));
    return true;
  }

  if (message.type === "get-where-to-watch") {
    justWatchAvailability(message.title, message.mediaType)
      .then(sendResponse)
      .catch(() => sendResponse({ url: `https://www.justwatch.com/ar/buscar?q=${encodeURIComponent(message.title || "")}`, offers: [], country: "AR" }));
    return true;
  }

  if (message.type === "open-similar-title") {
    (async () => {
      const candidate = await checkPlayLatin(message.imdbId, message.mediaType);
      if (candidate.available) {
        await openPlayLatinPlayer({ ...candidate, title: message.title || candidate.title, poster: message.poster || candidate.poster });
        return sendResponse({ ok: true, available: true });
      }
      const tab = await chrome.tabs.create({ url: `https://www.imdb.com/title/${message.imdbId}/` });
      sendResponse({ ok: true, available: false, tabId: tab.id });
    })().catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "open-playlatin") {
    (async () => {
      const candidate = await checkPlayLatin(message.imdbId || message.catalogId, message.mediaType);
      if (!candidate.available) return sendResponse({ ok: false, error: "Este título no está disponible" });
      const metadata = await scrapeImdb(candidate.imdbId);
      await openPlayLatinPlayer({
        ...candidate,
        title: metadata?.title || message.title || candidate.title,
        poster: metadata?.poster || message.poster || candidate.poster
      });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === "page-metadata" && sender.frameId === 0 && sender.tab?.id >= 0) {
    pageMetadata.set(sender.tab.id, message.metadata || {});
    chrome.storage.session.get({ [PAGE_METADATA_KEY]: {} }).then((stored) => {
      const metadata = stored[PAGE_METADATA_KEY] || {};
      metadata[sender.tab.id] = message.metadata || {};
      return chrome.storage.session.set({ [PAGE_METADATA_KEY]: metadata });
    });
    chrome.tabs.sendMessage(sender.tab.id, { type: "title-context", imdbId: message.metadata?.imdbId || null }).catch(() => {});
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "get-title-context") {
    (async () => {
      let page = pageMetadata.get(sender.tab?.id);
      if (!page && sender.tab?.id >= 0) {
        const stored = await chrome.storage.session.get({ [PAGE_METADATA_KEY]: {} });
        page = stored[PAGE_METADATA_KEY]?.[sender.tab.id] || {};
      }
      sendResponse({ imdbId: page?.imdbId || null });
    })();
    return true;
  }

  if (message.type === "get-title-links") {
    (async () => {
      const imdbId = /^tt\d{7,10}$/i.test(message.imdbId || "") ? message.imdbId.toLowerCase() : null;
      if (!imdbId) return sendResponse(null);
      const tmdb = await localTmdb(imdbId);
      const type = message.mediaType === "series" ? "tv" : "movie";
      sendResponse({
        imdbId,
        imdbUrl: `https://www.imdb.com/title/${imdbId}/`,
        tmdbUrl: tmdb?.tmdbId ? `https://www.themoviedb.org/${type}/${tmdb.tmdbId}` : `https://www.themoviedb.org/search?query=${encodeURIComponent(imdbId)}`
      });
    })();
    return true;
  }

  if (message.type === "get-reminders") {
    reminders().then((items) => sendResponse(Object.values(items).sort((a, b) => b.addedAt - a.addedAt)));
    return true;
  }

  if (message.type === "add-reminder") {
    (async () => {
      const media = message.media || {};
      if (!/^tt\d{7,10}$/i.test(media.imdbId || "")) return sendResponse({ ok: false, error: "Falta el código IMDb" });
      const items = await reminders();
      const imdbId = media.imdbId.toLowerCase();
      const availability = await checkPlayLatin(imdbId, media.mediaType);
      const reminderType = media.reminderType === "release" ? "release" : "availability";
      items[imdbId] = {
        ...items[imdbId], imdbId, title: media.title || imdbId, poster: media.poster || "",
        mediaType: media.mediaType === "series" ? "series" : "movie", releaseDate: media.releaseDate || "",
        pageUrl: media.pageUrl || "", available: availability.available, reminderType,
        notified: items[imdbId]?.notified || false, addedAt: items[imdbId]?.addedAt || Date.now(), lastCheckedAt: Date.now()
      };
      if (reminderType === "availability" && availability.available && !items[imdbId].notified) {
        items[imdbId].notified = true;
        items[imdbId].notifiedAt = Date.now();
        await notifyReminder(items[imdbId]);
      }
      await chrome.storage.local.set({ [REMINDERS_KEY]: items });
      sendResponse({ ok: true, reminder: items[imdbId] });
    })();
    return true;
  }

  if (message.type === "remove-reminder") {
    (async () => {
      const items = await reminders();
      delete items[message.imdbId];
      await chrome.storage.local.set({ [REMINDERS_KEY]: items });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === "get-notification-log") {
    chrome.storage.local.get({ [NOTIFICATION_LOG_KEY]: [] }).then((data) => sendResponse(data[NOTIFICATION_LOG_KEY]));
    return true;
  }

  if (message.type === "media-register" || message.type === "media-update") {
    (async () => {
      let page = pageMetadata.get(sender.tab?.id);
      if (!page && sender.tab?.id >= 0) {
        const stored = await chrome.storage.session.get({ [PAGE_METADATA_KEY]: {} });
        page = stored[PAGE_METADATA_KEY]?.[sender.tab.id] || {};
        if (Object.keys(page).length) pageMetadata.set(sender.tab.id, page);
      }
      if (!/^tt\d{7,10}$/i.test(page?.imdbId || "")) return sendResponse({ ok: false, ignored: "missing-imdb" });
      const item = safeSession(message.media, sender, page || {});
      if (!(item.duration === Infinity || (Number.isFinite(item.duration) && item.duration >= 600))) return sendResponse({ ok: false, ignored: "short-media" });
      const competing = [...sessions.values()]
        .filter((entry) => entry.tabId === item.tabId && entry.imdbId === item.imdbId && entry.key !== item.key)
        .sort((a, b) => primaryMediaScore(b) - primaryMediaScore(a))[0];
      if (competing && primaryMediaScore(competing) > primaryMediaScore(item)) {
        return sendResponse({ ok: false, ignored: "secondary-media" });
      }
      for (const [key, entry] of sessions) {
        if (key !== item.key && entry.tabId === item.tabId && entry.imdbId === item.imdbId && primaryMediaScore(entry) <= primaryMediaScore(item)) sessions.delete(key);
      }
      sessions.set(item.key, item);
      await persistLiveSession(item);
      if (message.type === "media-update") await saveProgress(item);
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === "get-progress") {
    getProgress(message.contentId).then(sendResponse);
    return true;
  }

  if (message.type === "remove-progress") {
    (async () => {
      const stored = await chrome.storage.local.get(null);
      const removeKeys = [];
      const isEpisode = Number(message.episodeNumber) > 0;
      for (const [key, record] of Object.entries(stored)) {
        if (!key.startsWith(PROGRESS_PREFIX)) continue;
        const sameContent = record?.contentId === message.contentId || key === `${PROGRESS_PREFIX}${message.contentId}`;
        const sameTitle = !isEpisode && message.imdbId && record?.imdbId?.toLowerCase() === message.imdbId.toLowerCase();
        if (sameContent || sameTitle) removeKeys.push(key);
      }
      const history = { ...(stored[HISTORY_KEY] || {}) };
      for (const [key, record] of Object.entries(history)) {
        const sameContent = record?.contentId === message.contentId || key === message.contentId;
        const sameTitle = !isEpisode && message.imdbId && record?.imdbId?.toLowerCase() === message.imdbId.toLowerCase();
        if (sameContent || sameTitle) delete history[key];
      }
      if (removeKeys.length) await chrome.storage.local.remove(removeKeys);
      await chrome.storage.local.set({ [HISTORY_KEY]: history });
      sendResponse({ ok: true });
    })().catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "get-sessions") {
    chrome.storage.session.get({ [LIVE_SESSIONS_KEY]: {} }).then((stored) => {
      const merged = new Map(Object.values(stored[LIVE_SESSIONS_KEY] || {}).map((item) => [item.key, item]));
      for (const item of liveSessions()) merged.set(item.key, item);
      const cutoff = Date.now() - 1800000;
      const unique = new Map();
      for (const rawItem of [...merged.values()].filter((entry) => entry.updatedAt >= cutoff && /^tt\d{7,10}$/i.test(entry.imdbId || "") && Number(entry.duration) >= 600).sort((a, b) => primaryMediaScore(b) - primaryMediaScore(a) || b.updatedAt - a.updatedAt)) {
        const episodeNumber = Number(rawItem.episodeNumber) > 0 ? Number(rawItem.episodeNumber) : null;
        const item = episodeNumber == null ? { ...rawItem, mediaType: rawItem.mediaType === "episode" ? "movie" : rawItem.mediaType, seasonNumber: null, episodeNumber: null, episodeTitle: "" } : rawItem;
        const key = episodeNumber == null ? item.imdbId : [item.imdbId, item.seasonNumber || 1, episodeNumber].join(":");
        if (!unique.has(key)) unique.set(key, item);
      }
      sendResponse([...unique.values()]);
    });
    return true;
  }

  if (message.type === "get-favorites") {
    (async () => {
      const items = await favorites();
      for (const item of Object.values(items)) {
        if (item.metadataVersion !== 2) await saveFavorite(item);
      }
      const enriched = await favorites();
      const unique = new Map();
      for (const item of Object.values(enriched).filter((entry) => /^tt\d{7,10}$/i.test(entry.imdbId || "")).sort((a, b) => b.addedAt - a.addedAt)) {
        if (!unique.has(item.imdbId)) unique.set(item.imdbId, { ...item, contentId: item.imdbId });
      }
      await chrome.storage.local.set({ [FAVORITES_KEY]: Object.fromEntries(unique) });
      sendResponse([...unique.values()]);
    })();
    return true;
  }

  if (message.type === "get-history") {
    chrome.storage.local.get({ [HISTORY_KEY]: {} }).then(async (data) => {
      const unique = new Map();
      const sorted = Object.values(data[HISTORY_KEY])
        .filter((item) => /^tt\d{7,10}$/i.test(item.imdbId || "") && Number(item.duration) >= 600)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      for (const rawItem of sorted) {
        const episodeNumber = Number(rawItem.episodeNumber) > 0 ? Number(rawItem.episodeNumber) : null;
        let item = episodeNumber == null
          ? { ...rawItem, contentId: rawItem.imdbId.toLowerCase(), mediaType: rawItem.mediaType === "episode" ? "movie" : rawItem.mediaType, seriesId: null, seriesTitle: "", seasonNumber: null, episodeNumber: null, episodeTitle: "" }
          : rawItem;
        const metadata = await localTmdb(item.imdbId);
        if (metadata) item = { ...item, poster: metadata.poster || item.poster, banner: metadata.banner || item.banner };
        const key = episodeNumber == null ? item.imdbId.toLowerCase() : [item.imdbId.toLowerCase(), item.seasonNumber || 1, episodeNumber].join(":");
        if (!unique.has(key)) unique.set(key, item);
      }
      await chrome.storage.local.set({ [HISTORY_KEY]: Object.fromEntries(unique) });
      sendResponse([...unique.values()]);
    });
    return true;
  }

  if (message.type === "get-source-catalog") {
    (async () => {
      const keys = await chrome.storage.local.get(null);
      const catalog = {};
      for (const [key, value] of Object.entries(keys)) {
        if (key.startsWith(SOURCES_PREFIX)) catalog[key.slice(SOURCES_PREFIX.length)] = Object.values(value).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
      }
      sendResponse(catalog);
    })();
    return true;
  }

  if (message.type === "save-favorite") {
    saveFavorite(message.media || {}).then((favorite) => sendResponse({ ok: true, favorite }));
    return true;
  }

  if (message.type === "remove-favorite") {
    (async () => {
      const items = await favorites();
      delete items[message.contentId];
      await chrome.storage.local.set({ [FAVORITES_KEY]: items });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === "open-library") {
    const suffix = message.section === "calendar" ? "#calendar" : "";
    chrome.tabs.create({ url: chrome.runtime.getURL(`library.html${suffix}`) })
      .then((tab) => sendResponse({ ok: true, tabId: tab.id }));
    return true;
  }

  if (message.type === "open-source") {
    chrome.tabs.create({ url: message.url }).then((tab) => sendResponse({ ok: true, tabId: tab.id }));
    return true;
  }

  if (message.type === "control-media") {
    broadcast(message.contentId, message.command).then((count) => sendResponse({ ok: true, count }));
    return true;
  }

  if (message.type === "cast-current-tab") {
    broadcastTab(sender.tab?.id, "start-cast").then((count) => sendResponse({ ok: count > 0, count }));
    return true;
  }

  if (message.type === "open-player") {
    openPreferredPlayer(message.media || {})
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "player-progress") {
    saveProgress(message.media).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === "get-playback-options") {
    (async () => {
      if (!/^tt\d{7,10}$/i.test(message.imdbId || "")) return sendResponse({ languages: [], subtitles: [] });
      const candidate = await checkPlayLatin(message.imdbId, message.mediaType || "movie");
      sendResponse({
        languages: candidate.available ? candidate.versions.map((value) => ({ value, label: value === "latino" ? "Español latino" : value === "castellano" ? "Español castellano" : value })) : [],
        subtitles: candidate.available
          ? [...new Map([...(candidate.subtitles || []), ...candidate.sources.flatMap((source) => source.subtitles || [])].map((track) => [`${track.language}:${track.src}`, track])).values()]
          : []
      });
    })().catch(() => sendResponse({ languages: [], subtitles: [] }));
    return true;
  }

  if (message.type === "switch-playback-language") {
    (async () => {
      const candidate = await checkPlayLatin(message.imdbId, message.mediaType || "movie");
      if (!candidate.available) throw new Error("No hay fuentes disponibles");
      const direct = await resolvePlayLatinMedia(candidate, message.language);
      if (!direct?.src) throw new Error("Ese idioma no está disponible en el reproductor nativo");
      sendResponse({ ok: true, ...direct });
    })().catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "cast-devices") {
    (async () => {
      const ready = await ensureBridge();
      if (!ready) throw new Error("Host nativo no disponible");
      const response = await fetch(`http://127.0.0.1:39877/api/devices${message.force ? "?refresh=1" : ""}`, { signal: AbortSignal.timeout(7000) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "No se pudieron buscar televisores");
      sendResponse(result);
    })().catch((error) => sendResponse({ ok: false, devices: [], error: error.message }));
    return true;
  }

  if (message.type === "cast-source") {
    (async () => {
      const ready = await ensureBridge();
      if (!ready) throw new Error("Host nativo no disponible");
      let src = message.src;
      const sendCurrentSource = async (url) => {
        const response = await fetch("http://127.0.0.1:39877/api/cast-source", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url, startTime: message.startTime || 0, duration: message.duration || 0,
            deviceId: message.deviceId || "", protocol: message.protocol || "", title: message.title || "PickNext",
            imdbId: message.imdbId || "", mediaType: message.mediaType || "movie", language: message.language || "latino",
            seasonNumber: message.seasonNumber || 1, episodeNumber: message.episodeNumber || 1,
            audioGain: Math.max(100, Math.min(250, Number(message.audioGain) || 100))
          }),
          signal: AbortSignal.timeout(10000)
        });
        return { response, result: await response.json().catch(() => ({})) };
      };
      const castAttempt = await sendCurrentSource(src);
      if (!castAttempt.response.ok || !castAttempt.result.ok) throw new Error(castAttempt.result.error || `Cast Bridge respondió ${castAttempt.response.status}`);
      sendResponse(castAttempt.result);
    })().catch((error) => sendResponse({ ok: false, error: error.message || "No se pudo transmitir a la TV" }));
    return true;
  }

  if (message.type === "cast-stop") {
    fetch("http://127.0.0.1:39877/api/stop", { method: "POST" })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "cast-progress") {
    fetch("http://127.0.0.1:39877/api/cast-progress", { signal: AbortSignal.timeout(4000) })
      .then(async (response) => response.ok ? sendResponse(await response.json()) : sendResponse({ ok: false }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "cast-volume") {
    fetch("http://127.0.0.1:39877/api/volume", {
      method: message.volume == null ? "GET" : "POST",
      headers: { "Content-Type": "application/json" },
      body: message.volume == null ? undefined : JSON.stringify({ volume: message.volume }),
      signal: AbortSignal.timeout(5000)
    })
      .then(async (response) => sendResponse(await response.json()))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "bridge-session") {
    const target = message.target === "browser" ? "browser" : "tv";
    const audioGain = Math.max(100, Math.min(250, Number(message.audioGain) || 100));
    ensureBridge()
      .then((ready) => {
        if (!ready) throw new Error("Host nativo no disponible");
        return fetch(`http://127.0.0.1:39877/api/session?target=${target}&audioGain=${audioGain}`);
      })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Cast Bridge respondió ${response.status}`);
        sendResponse({ ok: true, ...(await response.json()) });
      })
      .catch(() => sendResponse({ ok: false, error: "Reinstalá la integración nativa de PickNext" }));
    return true;
  }

  if (message.type === "open-captured-player") {
    const media = message.media || {};
    const params = new URLSearchParams({
      id: media.contentId || "", imdb: media.imdbId || "", kind: "video",
      title: media.title || "Contenido multimedia", src: media.src || "", poster: media.poster || "",
      page: media.pageUrl || "", base: String(media.baseTime || 0), duration: String(media.duration || 0), captured: "1",
      mediaType: media.mediaType || "movie", seriesId: media.seriesId || "",
      seriesTitle: media.seriesTitle || "", season: media.seasonNumber == null ? "" : String(media.seasonNumber),
      episode: media.episodeNumber == null ? "" : String(media.episodeNumber), episodeTitle: media.episodeTitle || ""
    });
    const url = chrome.runtime.getURL(`player.html?${params}`);
    const pendingTabId = pendingPlayerTabs.get(media.contentId);
    pendingPlayerTabs.delete(media.contentId);
    const open = pendingTabId
      ? chrome.tabs.update(pendingTabId, { url, active: true }).catch(() => chrome.tabs.create({ url }))
      : chrome.tabs.create({ url });
    open.then((tab) => sendResponse({ ok: true, tabId: tab.id }));
    return true;
  }

  if (message.type === "prepare-captured-player") {
    const media = message.media || {};
    const waiting = new URLSearchParams({
      waiting: "1", id: media.contentId || "", imdb: media.imdbId || "",
      title: media.title || "Contenido multimedia", poster: media.poster || "", page: media.pageUrl || ""
    });
    chrome.tabs.create({ url: chrome.runtime.getURL(`player.html?${waiting}`) }).then((tab) => {
      pendingPlayerTabs.set(media.contentId, tab.id);
      sendResponse({ ok: true, tabId: tab.id });
    });
    return true;
  }

  if (message.type === "stop-capture") {
    broadcast(message.contentId, "stop-capture").then((count) => sendResponse({ ok: true, count }));
    return true;
  }
});

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("picknext-reminders", { periodInMinutes: 30 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("picknext-reminders", { periodInMinutes: 30 }));
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "picknext-reminders") checkReminders(); });
chrome.notifications.onClicked.addListener(async (notificationId) => {
  const imdbId = notificationId.match(/^picknext-available-(tt\d{7,10})$/i)?.[1];
  if (!imdbId) return;
  const item = (await reminders())[imdbId];
  if (item) {
    const candidate = await checkPlayLatin(imdbId, item.mediaType);
    if (candidate.available) await openPlayLatinPlayer({ ...candidate, title: item.title, poster: item.poster });
  }
  chrome.notifications.clear(notificationId);
});
