const list = document.getElementById("mediaList");
const empty = document.getElementById("empty");
const nowPlaying = document.getElementById("nowPlaying");
const continueSection = document.getElementById("continueSection");
const continueList = document.getElementById("continueList");
const watchlistSection = document.getElementById("watchlistSection");
const watchlist = document.getElementById("watchlist");
const reminderSection = document.getElementById("reminderSection");
const reminderList = document.getElementById("reminderList");
const notificationSection = document.getElementById("notificationSection");
const catalogSection = document.getElementById("catalogSection");
const titleLinks = document.getElementById("titleLinks");
let catalogCandidate = null;
let detectedLinks = null;
const ADBLOCK_ID = "mpihkbglnmnfdckeeofcniijghpjkbgb";
const adblockToggle = document.getElementById("adblockToggle");
const adblockStatus = document.getElementById("adblockStatus");
const adblockSite = document.getElementById("adblockSite");
let adblockHost = "";

function domainMatches(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

async function activePage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const url = new URL(tab?.url || "");
    return /^https?:$/.test(url.protocol) ? { tab, host: url.hostname.toLowerCase() } : { tab, host: "" };
  } catch {
    return { tab, host: "" };
  }
}

function renderAdBlock(settings) {
  const globallyEnabled = settings?.enabled !== false;
  const siteProtected = Boolean(adblockHost) && globallyEnabled
    && !(settings?.allowedSites || []).some((domain) => domainMatches(adblockHost, domain));
  adblockToggle.checked = siteProtected;
  adblockToggle.disabled = !adblockHost;
  adblockSite.textContent = adblockHost || "Página no compatible";
  adblockStatus.className = siteProtected ? "active" : "paused";
  adblockStatus.textContent = !globallyEnabled
    ? "AstraBlock está pausado"
    : (siteProtected ? "Protección activa en este sitio" : "Sitio permitido sin bloqueo");
}

async function adblockMessage(message) {
  return chrome.runtime.sendMessage(ADBLOCK_ID, message);
}

async function initAdBlocker() {
  try {
    adblockHost = (await activePage()).host;
    const settings = await adblockMessage({ type: "get-settings" });
    renderAdBlock(settings);
  } catch {
    adblockToggle.disabled = true;
    adblockSite.textContent = adblockHost || "Página actual";
    adblockStatus.className = "";
    adblockStatus.textContent = "AstraBlock está desactivado en Chrome";
  }
}

adblockToggle.addEventListener("change", async () => {
  adblockToggle.disabled = true;
  try {
    const current = await adblockMessage({ type: "get-settings" });
    const allowedSites = new Set(current?.allowedSites || []);
    if (adblockToggle.checked) {
      for (const domain of allowedSites) if (domainMatches(adblockHost, domain)) allowedSites.delete(domain);
    } else {
      allowedSites.add(adblockHost);
    }
    const settings = await adblockMessage({
      type: "update-settings",
      changes: { enabled: adblockToggle.checked ? true : current?.enabled !== false, allowedSites: [...allowedSites] }
    });
    renderAdBlock(settings);
  } catch {
    adblockToggle.checked = !adblockToggle.checked;
    adblockStatus.className = "";
    adblockStatus.textContent = "No se pudo cambiar la protección";
  } finally {
    if (adblockHost) adblockToggle.disabled = false;
  }
});

function time(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function uniqueSessions(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = Number(item.episodeNumber) > 0
      ? [item.imdbId || item.contentId, item.seasonNumber || 1, item.episodeNumber].join(":")
      : (item.imdbId || item.contentId);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 5);
}

function uniqueTitles(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (!/^tt\d{7,10}$/i.test(item.imdbId || "")) return false;
    const key = Number(item.episodeNumber) > 0
      ? [item.imdbId, item.seasonNumber || 1, item.episodeNumber].join(":")
      : item.imdbId;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function button(label, className, action, disabled = false) {
  const element = document.createElement("button");
  element.textContent = label;
  element.className = className;
  element.disabled = disabled;
  element.addEventListener("click", action);
  return element;
}

function card(media, favoriteIds) {
  const article = document.createElement("article");
  article.className = "card";

  const title = document.createElement("div");
  title.className = "title";
  const kind = document.createElement("div");
  kind.className = "kind";
  kind.textContent = media.kind === "audio" ? "♪" : "▶";
  const copy = document.createElement("div");
  copy.className = "copy";
  const strong = document.createElement("strong");
  strong.textContent = media.title;
  const meta = document.createElement("span");
  const episode = Number(media.episodeNumber) > 0 ? `T${media.seasonNumber || 1} E${media.episodeNumber}` : "";
  meta.textContent = [media.imdbId || "Sin IMDb", episode, media.quality, media.language, `${time(media.currentTime)} / ${time(media.duration)}`].filter(Boolean).join(" · ");
  copy.append(strong, meta);
  title.append(kind, copy);

  const progress = document.createElement("div");
  progress.className = "progress";
  const fill = document.createElement("i");
  fill.style.width = `${media.duration ? Math.min(100, media.currentTime / media.duration * 100) : 0}%`;
  progress.append(fill);

  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(
    button(media.currentTime > 3 ? "Continuar" : "Reproducir", "", () => chrome.runtime.sendMessage({ type: "control-media", contentId: media.contentId, command: "play" })),
    button("Pausar", "", () => chrome.runtime.sendMessage({ type: "control-media", contentId: media.contentId, command: "pause" })),
    button(favoriteIds.has(media.contentId) ? "En mi lista" : "+ Mi lista", "", async (event) => {
      const target = event.currentTarget;
      target.disabled = true;
      await chrome.runtime.sendMessage({ type: "save-favorite", media });
      target.textContent = "En mi lista";
      target.disabled = false;
    }),
    button(media.src?.startsWith("blob:") ? "Ver en PickNext" : "Abrir en PickNext", "primary", () => chrome.runtime.sendMessage({ type: "open-player", media }), !media.src)
  );

  article.append(title, progress, actions);
  return article;
}

function shelfCard(item, withProgress = false) {
  const card = document.createElement("article");
  card.className = "shelf-card";
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", `Ver ${item.title || "contenido"} en PickNext`);

  const image = document.createElement("img");
  image.src = item.poster || item.banner || "";
  image.alt = "";
  image.addEventListener("error", () => image.remove());

  const info = document.createElement("div");
  info.className = "shelf-info";
  const title = document.createElement("strong");
  title.textContent = item.episodeTitle || item.title || "Sin título";
  const meta = document.createElement("span");
  const episode = Number(item.episodeNumber) > 0 ? `T${item.seasonNumber || 1} E${item.episodeNumber}` : "";
  const imdbRating = item.imdbRating ? `IMDb ${Number(item.imdbRating).toFixed(1)}` : (item.imdbId || "");
  const tmdbRating = item.tmdbRating ? `TMDB ${Number(item.tmdbRating).toFixed(1)}` : "";
  meta.textContent = [episode, item.year, imdbRating, tmdbRating].filter(Boolean).join(" · ");
  info.append(title, meta);
  card.append(image, info);

  if (withProgress) {
    const progress = document.createElement("div");
    progress.className = "shelf-progress";
    const fill = document.createElement("i");
    fill.style.width = `${item.duration ? Math.min(100, (item.currentTime || 0) / item.duration * 100) : 0}%`;
    progress.append(fill);
    card.append(progress);
  }

  const open = () => chrome.runtime.sendMessage({ type: "open-player", media: item });
  card.addEventListener("click", open);
  card.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
  });
  return card;
}

function reminderCard(item) {
  const card = shelfCard(item, false);
  const meta = card.querySelector(".shelf-info span");
  meta.classList.add("reminder-state");
  meta.textContent = item.reminderType === "release"
    ? `Estreno ${item.releaseDate}`
    : (item.available ? "Disponible ahora" : "Esperando disponibilidad");
  const replacement = card.cloneNode(true);
  replacement.tabIndex = 0;
  const open = () => item.available
    ? chrome.runtime.sendMessage({ type: "open-playlatin", ...item })
    : chrome.runtime.sendMessage({ type: "open-source", url: item.pageUrl });
  replacement.addEventListener("click", open);
  replacement.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
  return replacement;
}

function renderNotifications(items) {
  const container = document.getElementById("notificationList");
  container.replaceChildren(...items.slice(0, 3).map((item) => {
    const row = document.createElement("article"); row.className = "notice";
    const dot = document.createElement("i"); const copy = document.createElement("div");
    const title = document.createElement("strong"); title.textContent = item.reminderType === "release" ? `${item.title} se estrenó` : `${item.title} ya está disponible`;
    const date = document.createElement("span"); date.textContent = new Date(item.notifiedAt).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
    copy.append(title, date); row.append(dot, copy); return row;
  }));
  notificationSection.classList.toggle("hidden", items.length === 0);
}

async function init() {
  const [rawSessions, favorites, history, reminders, notificationLog] = await Promise.all([
    chrome.runtime.sendMessage({ type: "get-sessions" }),
    chrome.runtime.sendMessage({ type: "get-favorites" }),
    chrome.runtime.sendMessage({ type: "get-history" }),
    chrome.runtime.sendMessage({ type: "get-reminders" }),
    chrome.runtime.sendMessage({ type: "get-notification-log" })
  ]);
  const sessions = uniqueSessions(rawSessions);
  const favoriteIds = new Set(favorites.map((item) => item.imdbId || item.contentId));
  const continuing = uniqueTitles(history.filter((item) => !item.completed && Number(item.currentTime) > 3)).slice(0, 6);
  const hasContent = sessions.length > 0 || continuing.length > 0 || favorites.length > 0 || reminders.length > 0;
  empty.classList.toggle("hidden", hasContent || Boolean(catalogCandidate));
  nowPlaying.classList.toggle("hidden", sessions.length === 0);
  continueSection.classList.toggle("hidden", continuing.length === 0);
  watchlistSection.classList.toggle("hidden", favorites.length === 0);
  reminderSection.classList.toggle("hidden", reminders.length === 0);
  sessions.forEach((media) => list.append(card(media, favoriteIds)));
  continueList.replaceChildren(...continuing.map((item) => shelfCard(item, true)));
  watchlist.replaceChildren(...favorites.slice(0, 8).map((item) => shelfCard(item)));
  reminderList.replaceChildren(...reminders.slice(0, 8).map(reminderCard));
  renderNotifications(notificationLog || []);
}

function showCatalog(candidate) {
  catalogCandidate = candidate;
  catalogSection.classList.remove("hidden");
  empty.classList.add("hidden");
  document.getElementById("catalogTitle").textContent = candidate.title || candidate.imdbId;
  document.getElementById("catalogMeta").textContent = `${candidate.mediaType === "series" ? "Serie" : "Película"} · ${candidate.imdbId}`;
  const poster = document.getElementById("catalogPoster");
  const fallbackPoster = chrome.runtime.getURL("assets/icon-192.png");
  poster.classList.toggle("is-fallback", !candidate.poster);
  poster.src = candidate.poster || fallbackPoster;
  poster.onerror = () => {
    poster.onerror = null;
    poster.classList.add("is-fallback");
    poster.src = fallbackPoster;
  };
}

async function initCatalogPlayback() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const page = await chrome.tabs.sendMessage(tab.id, { type: "get-page-title-context" }).catch(() => null);
    let candidate = null;
    if (page?.imdbId) {
      const availability = await chrome.runtime.sendMessage({ type: "check-playlatin", imdbId: page.imdbId, mediaType: page.mediaType });
      if (availability?.available) candidate = { ...page, ...availability, title: page.title || availability.title };
      if (!/^(imdb\.com|themoviedb\.org)$/.test(page.hostname || "")) {
        detectedLinks = await chrome.runtime.sendMessage({ type: "get-title-links", imdbId: page.imdbId, mediaType: page.mediaType });
        if (detectedLinks) {
          titleLinks.classList.remove("hidden");
          document.getElementById("titleLinksName").textContent = `${page.title || page.imdbId} · ${page.imdbId}`;
        }
      }
    }
    if (!candidate) candidate = await chrome.tabs.sendMessage(tab.id, { type: "get-catalog-candidate" }).catch(() => null);
    if (candidate?.available) showCatalog(candidate);
  } catch { /* La pestaña activa no es una ficha compatible. */ }
}

document.getElementById("openImdb").addEventListener("click", () => detectedLinks?.imdbUrl && chrome.runtime.sendMessage({ type: "open-source", url: detectedLinks.imdbUrl }));
document.getElementById("openTmdb").addEventListener("click", () => detectedLinks?.tmdbUrl && chrome.runtime.sendMessage({ type: "open-source", url: detectedLinks.tmdbUrl }));

document.getElementById("catalogPlay").addEventListener("click", async (event) => {
  if (!catalogCandidate) return;
  event.currentTarget.disabled = true;
  await chrome.runtime.sendMessage({ type: "open-playlatin", ...catalogCandidate });
  event.currentTarget.disabled = false;
});

document.getElementById("openLibrary").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "open-library" });
});
document.querySelectorAll(".see-all").forEach((button) => button.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "open-library" });
}));

init();
initAdBlocker();
initCatalogPlayback();
