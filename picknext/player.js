const params = new URLSearchParams(location.search);
const media = document.createElement(params.get("kind") === "audio" ? "audio" : "video");
const contentId = params.get("id") || `url:${encodeURIComponent(params.get("src") || "unknown")}`;
let source = params.get("src") || "";
let catalogPoster = params.get("poster") || "";
const waiting = params.get("waiting") === "1";
const captured = params.get("captured") === "1";
const baseTime = Number(params.get("base")) || 0;
const originalDuration = Number(params.get("duration")) || 0;
const title = params.get("title") || "Contenido multimedia";
const imdbId = params.get("imdb") || null;
const pageUrl = params.get("page") || "";
const mediaType = params.get("mediaType") || "movie";
let currentLanguage = params.get("language") || "";
let currentProvider = params.get("provider") || "";
const seriesId = params.get("seriesId") || null;
const seriesTitle = params.get("seriesTitle") || "";
const seasonNumber = params.get("season") === "" ? null : Number(params.get("season"));
const episodeNumber = params.get("episode") === "" ? null : Number(params.get("episode"));
const episodeTitle = params.get("episodeTitle") || "";
let lastSave = 0;
let playbackOrigin = 0;
let activeCast = null;
let castAttempt = 0;
let castProgressTimer = null;
let selectedCastDevice = null;
const CAST_GAIN_KEY = "picknext-cast-audio-gain";
let castAudioGain = Math.max(100, Math.min(250, Number(localStorage.getItem(CAST_GAIN_KEY)) || 100));
let displayTitle = title;
let detailsRequest = 0;
let watchRequest = 0;
let justWatchPageUrl = `https://www.justwatch.com/ar/buscar?q=${encodeURIComponent(title)}`;
let progressRemoved = false;
let uiLanguage = localStorage.getItem("picknext-ui-language") || "es-MX";
const UI_TEXT = {
  "es-MX": {
    language: "Idioma", synced: "Progreso sincronizado con", source: "Progreso sincronizado con esta fuente",
    movie: "Película", series: "Serie", direction: "Dirección", cast: "Reparto", open: "Abrir",
    similarEyebrow: "PARA SEGUIR VIENDO", similar: (name) => `Si te gustó ${name}, también te puede gustar`,
    audio: "Audio", subtitles: "CC / Subtítulos", off: "Desactivados", subtitle: "Subtítulos",
    localProgress: "Progreso local activado", saved: "Progreso guardado", restart: "Empezar de nuevo",
    sendTv: "Enviar a Samsung TV", searching: "Buscando Samsung…", sending: "Enviando a Samsung…",
    playing: (device) => `Reproduciendo en ${device} · Detener`, preparing: (device) => `Enviando a ${device}…`,
    changingAudio: "Cambiando audio…", audioUnavailable: "Ese audio no está disponible",
    audioSelected: (label) => `Audio: ${label}`, continueFrom: (minutes) => `Continuar desde ${minutes} min`,
    continuingFrom: (minutes) => `Continuando desde ${minutes} min`, waiting: "Preparando video…",
    latino: "Español latino", castellano: "Español castellano", viewImdb: "Ver en IMDb", viewTmdb: "Ver en TMDB", viewJustWatch: "Ver en JustWatch",
    retryCast: "Buscar nuevamente", castTimeout: "La TV no respondió.", castTitle: "Transmitir",
    chooseScreen: "Elegí una pantalla", searchingScreens: "Buscando televisores…", noScreens: "No se encontraron pantallas",
    available: "Disponible", stopCast: "Detener transmisión", tvVolume: "Volumen de envío",
    play: "Reproducir", removeContinue: "Quitar de Continuar viendo", removedContinue: "Quitado de Continuar viendo",
    whereToWatch: "Dónde ver", checkingWatch: "Buscando disponibilidad…", noWatchOffers: "Todavía no hay opciones disponibles en Argentina.", openJustWatch: "Abrir JustWatch", argentina: "JUSTWATCH · ARGENTINA"
  },
  "en-US": {
    language: "Language", synced: "Progress synced with", source: "Progress synced with this source",
    movie: "Movie", series: "Series", direction: "Director", cast: "Cast", open: "Open",
    similarEyebrow: "KEEP WATCHING", similar: (name) => `Because you watched ${name}`,
    audio: "Audio", subtitles: "CC / Subtitles", off: "Off", subtitle: "Subtitles",
    localProgress: "Local progress enabled", saved: "Progress saved", restart: "Start over",
    sendTv: "Send to Samsung TV", searching: "Looking for Samsung…", sending: "Sending to Samsung…",
    playing: (device) => `Playing on ${device} · Stop`, preparing: (device) => `Sending to ${device}…`,
    changingAudio: "Changing audio…", audioUnavailable: "That audio track is unavailable",
    audioSelected: (label) => `Audio: ${label}`, continueFrom: (minutes) => `Resume from ${minutes} min`,
    continuingFrom: (minutes) => `Resuming from ${minutes} min`, waiting: "Preparing video…",
    latino: "Latin American Spanish", castellano: "Spanish (Spain)", viewImdb: "View on IMDb", viewTmdb: "View on TMDB", viewJustWatch: "View on JustWatch",
    retryCast: "Search again", castTimeout: "The TV did not respond.", castTitle: "Cast",
    chooseScreen: "Choose a screen", searchingScreens: "Looking for screens…", noScreens: "No screens found",
    available: "Available", stopCast: "Stop casting", tvVolume: "Cast volume boost",
    play: "Play", removeContinue: "Remove from Continue watching", removedContinue: "Removed from Continue watching",
    whereToWatch: "Where to watch", checkingWatch: "Checking availability…", noWatchOffers: "No options are currently available in Argentina.", openJustWatch: "Open JustWatch", argentina: "JUSTWATCH · ARGENTINA"
  },
  "pt-BR": {
    language: "Idioma", synced: "Progresso sincronizado com", source: "Progresso sincronizado com esta fonte",
    movie: "Filme", series: "Série", direction: "Direção", cast: "Elenco", open: "Abrir",
    similarEyebrow: "CONTINUE ASSISTINDO", similar: (name) => `Se você gostou de ${name}, talvez também goste`,
    audio: "Áudio", subtitles: "CC / Legendas", off: "Desativadas", subtitle: "Legendas",
    localProgress: "Progresso local ativado", saved: "Progresso salvo", restart: "Começar de novo",
    sendTv: "Enviar para Samsung TV", searching: "Procurando Samsung…", sending: "Enviando para Samsung…",
    playing: (device) => `Reproduzindo em ${device} · Parar`, preparing: (device) => `Enviando para ${device}…`,
    changingAudio: "Alterando áudio…", audioUnavailable: "Essa faixa de áudio não está disponível",
    audioSelected: (label) => `Áudio: ${label}`, continueFrom: (minutes) => `Continuar em ${minutes} min`,
    continuingFrom: (minutes) => `Continuando em ${minutes} min`, waiting: "Preparando vídeo…",
    latino: "Espanhol latino", castellano: "Espanhol da Espanha", viewImdb: "Ver no IMDb", viewTmdb: "Ver no TMDB", viewJustWatch: "Ver no JustWatch",
    retryCast: "Buscar novamente", castTimeout: "A TV não respondeu.", castTitle: "Transmitir",
    chooseScreen: "Escolha uma tela", searchingScreens: "Procurando telas…", noScreens: "Nenhuma tela encontrada",
    available: "Disponível", stopCast: "Parar transmissão", tvVolume: "Volume do envio",
    play: "Reproduzir", removeContinue: "Remover de Continuar assistindo", removedContinue: "Removido de Continuar assistindo",
    whereToWatch: "Onde assistir", checkingWatch: "Buscando disponibilidade…", noWatchOffers: "Ainda não há opções disponíveis na Argentina.", openJustWatch: "Abrir JustWatch", argentina: "JUSTWATCH · ARGENTINA"
  }
};
const t = (key, ...args) => {
  const value = (UI_TEXT[uiLanguage] || UI_TEXT["es-MX"])[key];
  return typeof value === "function" ? value(...args) : value;
};

document.title = `${title} · PickNext`;
document.getElementById("title").textContent = title;
const sourceDetails = [currentLanguage, currentProvider].filter(Boolean).join(" · ");
document.getElementById("meta").textContent = [
  imdbId ? `Progreso sincronizado con ${imdbId}` : "Progreso sincronizado con esta fuente",
  sourceDetails
].filter(Boolean).join(" · ");

function updateMeta() {
  const details = [currentLanguage, currentProvider].filter(Boolean).join(" · ");
  document.getElementById("meta").textContent = [
    imdbId ? `${t("synced")} ${imdbId}` : t("source"),
    details
  ].filter(Boolean).join(" · ");
}

function setImage(element, src, alt = "") {
  if (!src) return;
  element.src = src;
  element.alt = alt;
  element.referrerPolicy = "no-referrer";
  element.hidden = false;
}

function similarCard(item) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "similar-card";
  card.title = `${t("open")} ${item.title}`;
  const visual = document.createElement("span");
  visual.className = "similar-visual";
  const poster = document.createElement("img");
  poster.src = item.poster;
  poster.alt = "";
  poster.loading = "lazy";
  poster.referrerPolicy = "no-referrer";
  visual.append(poster);
  if (item.rating) {
    const rating = document.createElement("span");
    rating.className = "card-rating";
    rating.textContent = `★ ${Number(item.rating).toFixed(1)}`;
    visual.append(rating);
  }
  const copy = document.createElement("span");
  copy.className = "similar-copy";
  const name = document.createElement("strong");
  name.textContent = item.title;
  const facts = document.createElement("small");
  facts.textContent = [item.year, item.mediaType === "series" ? t("series") : t("movie")].filter(Boolean).join(" · ");
  copy.append(name, facts);
  card.append(visual, copy);
  card.addEventListener("click", async () => {
    card.disabled = true;
    await chrome.runtime.sendMessage({
      type: "open-similar-title", imdbId: item.imdbId, mediaType: item.mediaType, title: item.title, poster: item.poster
    }).catch(() => null);
    card.disabled = false;
  });
  return card;
}

function watchOfferCard(offer) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "watch-offer";
  card.title = `${offer.provider} · ${offer.label}`;
  const logo = document.createElement("img");
  logo.src = offer.logo;
  logo.alt = offer.provider;
  logo.loading = "lazy";
  logo.referrerPolicy = "no-referrer";
  const provider = document.createElement("strong");
  provider.textContent = offer.provider;
  const label = document.createElement("small");
  label.textContent = offer.label;
  card.append(logo, provider, label);
  card.addEventListener("click", () => chrome.runtime.sendMessage({ type: "open-source", url: offer.url }));
  return card;
}

async function loadWhereToWatch(watchTitle = displayTitle, watchType = mediaType) {
  const requestId = ++watchRequest;
  const offers = document.getElementById("where-offers");
  offers.replaceChildren(Object.assign(document.createElement("p"), { id: "where-status", textContent: t("checkingWatch") }));
  const result = await chrome.runtime.sendMessage({ type: "get-where-to-watch", title: watchTitle, mediaType: watchType }).catch(() => null);
  if (requestId !== watchRequest) return;
  justWatchPageUrl = result?.url || `https://www.justwatch.com/ar/buscar?q=${encodeURIComponent(watchTitle)}`;
  document.getElementById("open-justwatch").dataset.url = justWatchPageUrl;
  const items = result?.offers || [];
  if (items.length) offers.replaceChildren(...items.map(watchOfferCard));
  else offers.replaceChildren(Object.assign(document.createElement("p"), { id: "where-status", textContent: t("noWatchOffers") }));
}

async function loadPlayerDetails() {
  if (!imdbId) return;
  const requestId = ++detailsRequest;
  const result = await chrome.runtime.sendMessage({ type: "get-player-details", imdbId, mediaType, language: uiLanguage }).catch(() => null);
  if (requestId !== detailsRequest) return;
  const details = result?.metadata;
  if (details) {
    displayTitle = details.title || title;
    document.getElementById("title").textContent = displayTitle;
    document.title = `${displayTitle} · PickNext`;
    setImage(document.getElementById("info-backdrop"), details.banner, "");
    setImage(document.getElementById("info-poster"), details.poster, details.title || title);
    if (details.poster) catalogPoster = details.poster;
    document.getElementById("info-type").textContent = (details.mediaType === "series" ? t("series") : t("movie")).toUpperCase();
    const facts = [details.year, details.duration, details.rating ? `★ ${Number(details.rating).toFixed(1)} IMDb` : ""].filter(Boolean);
    document.getElementById("info-facts").replaceChildren(...facts.map((value) => {
      const span = document.createElement("span");
      span.textContent = value;
      return span;
    }));
    const description = document.getElementById("info-description");
    description.textContent = details.description || "";
    description.hidden = !details.description;
    const creditParts = [];
    if (details.directors?.length) creditParts.push(`${t("direction")}: ${details.directors.slice(0, 2).join(", ")}`);
    if (details.actors?.length) creditParts.push(`${t("cast")}: ${details.actors.slice(0, 4).join(", ")}`);
    const credits = document.getElementById("info-credits");
    credits.textContent = creditParts.join("  ·  ");
    credits.hidden = creditParts.length === 0;
    document.getElementById("info-genres").replaceChildren(...(details.genres || []).slice(0, 4).map((value) => {
      const span = document.createElement("span");
      span.textContent = value;
      return span;
    }));
    const imdbButton = document.getElementById("open-imdb");
    imdbButton.hidden = !details.imdbId;
    imdbButton.dataset.url = details.imdbId ? `https://www.imdb.com/title/${details.imdbId}/` : "";
    const tmdbButton = document.getElementById("open-tmdb");
    tmdbButton.hidden = !details.tmdbId;
    tmdbButton.dataset.url = details.tmdbId ? `https://www.themoviedb.org/${details.mediaType === "series" ? "tv" : "movie"}/${details.tmdbId}?language=${uiLanguage}` : "";
    const justWatchButton = document.getElementById("open-justwatch");
    justWatchButton.hidden = false;
    justWatchButton.dataset.url = `https://www.justwatch.com/ar/buscar?q=${encodeURIComponent(details.title || displayTitle || title)}`;
    if (details.banner) media.poster = details.banner;
    loadWhereToWatch(details.title || displayTitle, details.mediaType || mediaType);
  }
  if (!details) loadWhereToWatch(displayTitle, mediaType);
  const similar = (result?.similar || []).filter((item) => item.imdbId && item.poster);
  if (similar.length) {
    document.getElementById("similar-title").textContent = t("similar", displayTitle);
    document.getElementById("similar-list").replaceChildren(...similar.map(similarCard));
    document.getElementById("similar").hidden = false;
  }
}

function applyUiLanguage() {
  document.documentElement.lang = uiLanguage.slice(0, 2);
  document.getElementById("ui-language").value = uiLanguage;
  document.getElementById("ui-language-label").textContent = t("language");
  document.getElementById("audio-label").textContent = t("audio");
  document.getElementById("subtitle-label").textContent = t("subtitles");
  document.getElementById("restart").textContent = t("restart");
  document.getElementById("similar-eyebrow").textContent = t("similarEyebrow");
  document.getElementById("open-imdb").textContent = t("viewImdb");
  document.getElementById("open-tmdb").textContent = t("viewTmdb");
  document.getElementById("open-justwatch").textContent = t("viewJustWatch");
  document.querySelector("#hero-play span").textContent = t("play");
  document.querySelector("#remove-continue span").textContent = progressRemoved ? t("removedContinue") : t("removeContinue");
  document.getElementById("where-eyebrow").textContent = t("argentina");
  document.getElementById("where-title").textContent = t("whereToWatch");
  document.getElementById("where-open").textContent = t("openJustWatch");
  document.getElementById("retry-cast").title = t("retryCast");
  document.getElementById("retry-cast").setAttribute("aria-label", t("retryCast"));
  document.getElementById("cast").title = t("castTitle");
  document.getElementById("cast").setAttribute("aria-label", t("castTitle"));
  document.getElementById("cast-popover-title").textContent = t("castTitle");
  document.getElementById("cast-popover-subtitle").textContent = t("chooseScreen");
  document.getElementById("stop-cast").textContent = t("stopCast");
  document.querySelector("#cast-volume-control span").textContent = t("tvVolume");
  document.getElementById("stage").dataset.waitingLabel = t("waiting");
  for (const option of languageSelect.options) option.textContent = t(option.value) || option.textContent;
  document.getElementById("saved").textContent = t("localProgress");
  updateMeta();
  refreshTextTracks();
}

document.getElementById("ui-language").addEventListener("change", (event) => {
  uiLanguage = event.target.value;
  localStorage.setItem("picknext-ui-language", uiLanguage);
  applyUiLanguage();
  loadPlayerDetails();
});

for (const button of document.querySelectorAll("#open-imdb, #open-tmdb, #open-justwatch")) {
  button.addEventListener("click", () => {
    if (button.dataset.url) chrome.runtime.sendMessage({ type: "open-source", url: button.dataset.url });
  });
}

document.getElementById("hero-play").addEventListener("click", () => {
  document.getElementById("stage").scrollIntoView({ behavior: "smooth", block: "center" });
  media.play().catch(() => {});
});

document.getElementById("where-open").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "open-source", url: justWatchPageUrl });
});

document.getElementById("remove-continue").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  progressRemoved = true;
  const result = await chrome.runtime.sendMessage({
    type: "remove-progress", contentId, imdbId, seasonNumber, episodeNumber
  }).catch(() => ({ ok: false }));
  if (!result?.ok) progressRemoved = false;
  button.disabled = false;
  button.classList.toggle("removed", progressRemoved);
  button.querySelector("span").textContent = progressRemoved ? t("removedContinue") : t("removeContinue");
  document.getElementById("saved").textContent = progressRemoved ? t("removedContinue") : t("localProgress");
});

media.controls = true;
media.autoplay = false;
media.preload = "metadata";
media.crossOrigin = "anonymous";
if (/\.m3u8(?:$|\?)/i.test(source) && globalThis.Hls?.isSupported()) {
  const hls = new Hls({
    enableWorker: true,
    lowLatencyMode: false,
    maxBufferLength: 30,
    maxMaxBufferLength: 60,
    backBufferLength: 30
  });
  hls.loadSource(source);
  hls.attachMedia(media);
} else {
  media.src = source;
}
if (media.tagName === "VIDEO") media.poster = params.get("poster") || "";
document.getElementById("stage").append(media);
if (waiting) {
  document.getElementById("stage").classList.add("waiting");
  document.getElementById("saved").textContent = t("waiting");
}

const playbackOptions = document.getElementById("playback-options");
const languageControl = document.getElementById("language-control");
const languageSelect = document.getElementById("language");
const subtitleControl = document.getElementById("subtitle-control");
const subtitleSelect = document.getElementById("subtitles");

function updateOptionsVisibility() {
  playbackOptions.hidden = languageControl.hidden && subtitleControl.hidden;
}

function refreshTextTracks() {
  const selected = subtitleSelect.value;
  const tracks = [...media.textTracks];
  subtitleSelect.replaceChildren(new Option(t("off"), "off"));
  tracks.forEach((track, index) => {
    subtitleSelect.add(new Option(track.label || track.language || `${t("subtitle")} ${index + 1}`, String(index)));
  });
  if ([...subtitleSelect.options].some((option) => option.value === selected)) subtitleSelect.value = selected;
  subtitleControl.hidden = tracks.length === 0;
  updateOptionsVisibility();
}

function addSubtitleTracks(tracks = []) {
  for (const track of tracks) {
    if (!track?.src || [...media.querySelectorAll("track")].some((item) => item.src === track.src)) continue;
    const element = document.createElement("track");
    element.kind = "subtitles";
    element.src = track.src;
    element.label = track.label || track.language || t("subtitle");
    element.srclang = track.language || "es";
    media.append(element);
  }
  setTimeout(refreshTextTracks, 0);
}

async function setupPlaybackOptions() {
  const options = await chrome.runtime.sendMessage({
    type: "get-playback-options", imdbId, mediaType
  }).catch(() => ({ languages: [], subtitles: [] }));
  const languages = options?.languages || [];
  languageSelect.replaceChildren(...languages.map((item) => new Option(t(item.value) || item.label, item.value)));
  if (currentLanguage && languages.some((item) => item.value === currentLanguage)) languageSelect.value = currentLanguage;
  languageControl.hidden = languages.length < 2;
  addSubtitleTracks(options?.subtitles || []);
  refreshTextTracks();
  updateOptionsVisibility();
}

subtitleSelect.addEventListener("change", () => {
  [...media.textTracks].forEach((track, index) => {
    track.mode = subtitleSelect.value === String(index) ? "showing" : "disabled";
  });
});

languageSelect.addEventListener("change", async () => {
  const selectedLanguage = languageSelect.value;
  const previousLanguage = currentLanguage;
  const previousTime = Number(media.currentTime) || 0;
  const shouldResume = !media.paused;
  languageSelect.disabled = true;
  document.getElementById("saved").textContent = t("changingAudio");
  const result = await chrome.runtime.sendMessage({
    type: "switch-playback-language", imdbId, mediaType, language: selectedLanguage
  }).catch(() => ({ ok: false, error: t("audioUnavailable") }));
  if (!result?.ok || !result.src) {
    languageSelect.value = previousLanguage;
    languageSelect.disabled = false;
    document.getElementById("saved").textContent = result?.error || t("audioUnavailable");
    return;
  }
  if (activeCast) stopCast();
  source = result.src;
  currentLanguage = result.language || selectedLanguage;
  currentProvider = result.provider || "";
  updateMeta();
  media.querySelectorAll("track").forEach((track) => track.remove());
  refreshTextTracks();
  media.addEventListener("loadedmetadata", () => {
    if (previousTime > 0 && Number.isFinite(media.duration)) media.currentTime = Math.min(previousTime, Math.max(0, media.duration - 1));
    if (shouldResume) media.play().catch(() => {});
    languageSelect.disabled = false;
    document.getElementById("saved").textContent = t("audioSelected", languageSelect.selectedOptions[0]?.textContent || currentLanguage);
    refreshTextTracks();
  }, { once: true });
  media.src = source;
  media.load();
  addSubtitleTracks(result.subtitles || []);
});

media.textTracks.addEventListener?.("addtrack", refreshTextTracks);
applyUiLanguage();
setupPlaybackOptions();
loadPlayerDetails();

async function restore() {
  if (captured) {
    playbackOrigin = Number(media.currentTime) || 0;
    document.getElementById("saved").textContent = t("continuingFrom", Math.floor(baseTime / 60));
    return;
  }
  const progress = await chrome.runtime.sendMessage({ type: "get-progress", contentId });
  if (!progress?.currentTime) return;
  media.currentTime = progress.currentTime;
  document.getElementById("saved").textContent = t("continueFrom", Math.floor(progress.currentTime / 60));
}

async function save() {
  if (progressRemoved) return;
  const now = Date.now();
  if (now - lastSave < 2500) return;
  lastSave = now;
  const absoluteTime = captured ? baseTime + Math.max(0, media.currentTime - playbackOrigin) : media.currentTime;
  await chrome.runtime.sendMessage({
    type: "player-progress",
    media: {
      contentId, imdbId, title, pageUrl, mediaType, seriesId, seriesTitle,
      seasonNumber, episodeNumber, episodeTitle,
      kind: media.tagName === "AUDIO" ? "audio" : "video",
      src: source,
      poster: catalogPoster || media.poster || "",
      currentTime: absoluteTime,
      duration: originalDuration || (Number.isFinite(media.duration) ? media.duration : 0),
      paused: media.paused
    }
  });
  document.getElementById("saved").textContent = t("saved");
}

async function saveTvProgress(currentTime, duration) {
  if (progressRemoved) return;
  if (!(Number(currentTime) > 0)) return;
  lastSave = Date.now();
  await chrome.runtime.sendMessage({
    type: "player-progress",
    media: {
      contentId, imdbId, title: displayTitle || title, pageUrl, mediaType, seriesId, seriesTitle,
      seasonNumber, episodeNumber, episodeTitle,
      kind: media.tagName === "AUDIO" ? "audio" : "video",
      src: source,
      poster: catalogPoster || media.poster || "",
      currentTime: Number(currentTime),
      duration: Number(duration) || originalDuration || (Number.isFinite(media.duration) ? media.duration : 0),
      paused: false
    }
  });
  document.getElementById("saved").textContent = t("saved");
}

async function pollCastProgress() {
  if (!activeCast) return;
  const progress = await chrome.runtime.sendMessage({ type: "cast-progress" }).catch(() => null);
  if (progress?.ok) await saveTvProgress(progress.currentTime, progress.duration);
}

function startCastProgressTracking() {
  clearInterval(castProgressTimer);
  setTimeout(pollCastProgress, 1200);
  castProgressTimer = setInterval(pollCastProgress, 5000);
}

media.addEventListener("loadedmetadata", restore, { once: true });
media.addEventListener("timeupdate", save);
media.addEventListener("pause", save);

document.getElementById("restart").addEventListener("click", () => {
  media.currentTime = 0;
  media.play().catch(() => {});
});

if (captured) document.getElementById("restart").hidden = true;

function setCastStatus(message = "") {
  document.getElementById("cast-status").textContent = message;
}

function stopCast(message = "", invalidate = true) {
  const button = document.getElementById("cast");
  if (invalidate) castAttempt++;
  clearInterval(castProgressTimer);
  castProgressTimer = null;
  if (activeCast?.direct) chrome.runtime.sendMessage({ type: "cast-stop" }).catch(() => {});
  if (activeCast?.recorder?.state !== "inactive") activeCast.recorder.stop();
  if (activeCast?.socket?.readyState < WebSocket.CLOSING) activeCast.socket.close();
  activeCast = null;
  button.classList.remove("active");
  button.disabled = false;
  document.getElementById("stop-cast").hidden = true;
  setCastStatus(message);
}

function renderCastAudioGain() {
  const slider = document.getElementById("cast-volume");
  const output = document.getElementById("cast-volume-value");
  slider.value = String(castAudioGain);
  output.value = `${castAudioGain}%`;
}

function deviceIcon(protocol) {
  return protocol === "googlecast"
    ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 16.1A5 5 0 0 1 7.9 22"></path><path d="M2 12.05A9 9 0 0 1 11.95 22"></path><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"></path><circle cx="2" cy="22" r="1"></circle></svg>`
    : `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"></rect><path d="M8 21h8M12 17v4"></path></svg>`;
}

function deviceProtocolLabel(protocol) {
  if (protocol === "googlecast") return "Google Cast";
  if (protocol === "airplay") return "AirPlay";
  return "DLNA";
}

function renderCastDevices(devices = []) {
  const list = document.getElementById("cast-devices");
  list.replaceChildren(...devices.map((device) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cast-device";
    const icon = document.createElement("span");
    icon.className = "cast-device-icon";
    icon.innerHTML = deviceIcon(device.protocol);
    const copy = document.createElement("span");
    copy.className = "cast-device-copy";
    const name = document.createElement("strong");
    name.textContent = device.name || device.type;
    const type = document.createElement("small");
    type.textContent = `${device.type || "TV"} · ${deviceProtocolLabel(device.protocol)}`;
    copy.append(name, type);
    const state = document.createElement("span");
    state.className = "cast-device-state";
    state.textContent = t("available");
    button.append(icon, copy, state);
    button.addEventListener("click", () => {
      selectedCastDevice = device;
      startCast(device);
    });
    return button;
  }));
  setCastStatus(devices.length ? "" : t("noScreens"));
}

async function loadCastDevices() {
  const retry = document.getElementById("retry-cast");
  retry.disabled = true;
  retry.classList.add("spinning");
  setCastStatus(t("searchingScreens"));
  document.getElementById("cast-devices").replaceChildren();
  const result = await chrome.runtime.sendMessage({ type: "cast-devices", force: retry.dataset.manual === "1" }).catch(() => null);
  retry.dataset.manual = "0";
  renderCastDevices(result?.devices || []);
  if (!result?.ok && result?.error) setCastStatus(result.error);
  retry.disabled = false;
  retry.classList.remove("spinning");
}

function withTimeout(promise, milliseconds) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(t("castTimeout"))), milliseconds))
  ]);
}

async function startCast(device = selectedCastDevice) {
  const button = document.getElementById("cast");
  if (activeCast) {
    stopCast();
    await chrome.runtime.sendMessage({ type: "cast-stop" }).catch(() => {});
  }

  const attempt = ++castAttempt;
  if (!device) return loadCastDevices();
  button.disabled = true;
  setCastStatus(`${t("sending")} ${device.name || ""}`.trim());
  try {
    if (/^https:\/\/[^/]+\.mxcontent\.(?:net|co)\//i.test(source)) {
      const result = await withTimeout(chrome.runtime.sendMessage({
        type: "cast-source", src: source, startTime: media.currentTime, duration: media.duration, imdbId, mediaType,
        language: currentLanguage, deviceId: device.id, protocol: device.protocol, title: displayTitle || title,
        seasonNumber, episodeNumber, audioGain: castAudioGain
      }), 25000);
      if (attempt !== castAttempt) return;
      if (!result?.ok) throw new Error(result?.error || "No se pudo iniciar PickNext Cast");
      activeCast = { direct: true, device, protocol: result.protocol || device.protocol };
      startCastProgressTracking();
      media.pause();
      button.disabled = false;
      button.classList.add("active");
      document.getElementById("stop-cast").hidden = false;
      renderCastAudioGain();
      setCastStatus(t("playing", result.selected || device.name || "TV"));
      return;
    }

    const session = await withTimeout(chrome.runtime.sendMessage({ type: "bridge-session", target: "tv", audioGain: castAudioGain }), 10000);
    if (attempt !== castAttempt) return;
    if (!session?.ok) throw new Error(session?.error || "No se pudo iniciar PickNext Cast");
    if (!session.selected) throw new Error("No se encontró una Samsung TV en la red");

    await media.play();
    const capture = media.captureStream || media.mozCaptureStream;
    if (!capture) throw new Error("Chrome no permite capturar este video");
    const stream = capture.call(media);
    const mimeType = ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"]
      .find((value) => MediaRecorder.isTypeSupported(value));
    if (!mimeType) throw new Error("Chrome no tiene un codificador compatible");

    const socket = new WebSocket(session.ingestUrl);
    socket.binaryType = "arraybuffer";
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 12_000_000,
      audioBitsPerSecond: 192_000
    });
    activeCast = { socket, recorder };

    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size && socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 24_000_000) {
        socket.send(event.data);
      }
    });
    socket.addEventListener("open", () => {
      if (attempt !== castAttempt) return socket.close();
      recorder.start(1000);
      button.disabled = false;
      setCastStatus(t("preparing", session.selected));
    });
    socket.addEventListener("message", (event) => {
      if (attempt !== castAttempt) return;
      try {
        const status = JSON.parse(event.data);
        if (status.type === "ready") {
          button.classList.add("active");
          document.getElementById("stop-cast").hidden = false;
          renderCastAudioGain();
          setCastStatus(t("playing", status.device || session.selected));
          startCastProgressTracking();
        }
        if (status.type === "cast-error") throw new Error(status.message);
      } catch (error) {
        if (!(error instanceof SyntaxError)) stopCast(error.message || "Error al transmitir");
      }
    });
    socket.addEventListener("close", () => {
      if (activeCast?.socket === socket) stopCast();
    });
    socket.addEventListener("error", () => stopCast("No se pudo conectar con la TV"));
  } catch (error) {
    if (attempt === castAttempt) stopCast(error.message || "No se encontró una pantalla", false);
  }
}

document.getElementById("cast").addEventListener("click", () => {
  const popover = document.getElementById("cast-popover");
  popover.hidden = !popover.hidden;
  document.getElementById("cast").setAttribute("aria-expanded", String(!popover.hidden));
  if (!popover.hidden && !document.getElementById("cast-devices").children.length) loadCastDevices();
});
document.getElementById("retry-cast").addEventListener("click", (event) => {
  event.currentTarget.dataset.manual = "1";
  loadCastDevices();
});
document.getElementById("stop-cast").addEventListener("click", () => stopCast());
let castVolumeTimer = null;
document.getElementById("cast-volume").addEventListener("input", (event) => {
  castAudioGain = Math.max(100, Math.min(250, Number(event.target.value) || 100));
  localStorage.setItem(CAST_GAIN_KEY, String(castAudioGain));
  document.getElementById("cast-volume-value").value = `${castAudioGain}%`;
});
document.getElementById("cast-volume").addEventListener("change", () => {
  clearTimeout(castVolumeTimer);
  if (!activeCast || !selectedCastDevice) return;
  castVolumeTimer = setTimeout(async () => {
    const progress = await chrome.runtime.sendMessage({ type: "cast-progress" }).catch(() => null);
    if (progress?.ok && Number.isFinite(Number(progress.currentTime))) media.currentTime = Number(progress.currentTime);
    setCastStatus(`Aplicando volumen ${castAudioGain}%…`);
    startCast(selectedCastDevice);
  }, 250);
});
renderCastAudioGain();
document.addEventListener("pointerdown", (event) => {
  if (event.target.closest(".cast-control")) return;
  document.getElementById("cast-popover").hidden = true;
  document.getElementById("cast").setAttribute("aria-expanded", "false");
});

window.addEventListener("beforeunload", () => {
  if (captured) chrome.runtime.sendMessage({ type: "stop-capture", contentId }).catch(() => {});
  if (activeCast) stopCast();
});
