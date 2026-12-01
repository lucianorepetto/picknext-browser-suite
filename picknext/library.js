const container = document.getElementById("favorites");
const empty = document.getElementById("empty");
const template = document.getElementById("cardTemplate");
const continueTemplate = document.getElementById("continueTemplate");
let items = [];
let history = [];
let sourceCatalog = {};
let reminders = [];
let notificationLog = [];
let calendarSources = {};

function openUrl(url) {
  if (url) chrome.runtime.sendMessage({ type: "open-source", url });
}

function releaseDateLabel(value) {
  if (!value) return "Próximamente";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "Próximamente" : new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", year: "numeric" }).format(date);
}

function renderCalendarSources(sources = {}) {
  calendarSources = sources;
  const names = { imdb: "IMDb Estrenos", tmdb: "TMDB Próximamente", justWatch: "JustWatch" };
  document.getElementById("calendarSources").replaceChildren(...Object.entries(names).map(([key, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.source = key;
    button.textContent = label;
    button.disabled = !sources[key];
    button.addEventListener("click", () => openUrl(sources[key]));
    return button;
  }));
}

function renderReleaseCalendar(items = []) {
  const reminderIds = new Set(reminders.map((item) => item.imdbId));
  document.getElementById("releaseCalendar").replaceChildren(...items.map((item) => {
    const card = document.createElement("article"); card.className = "release-card";
    const image = document.createElement("img"); image.src = item.poster || "assets/picknext-icon.webp"; image.alt = item.title || ""; image.referrerPolicy = "no-referrer";
    const date = document.createElement("span"); date.className = "release-date"; date.textContent = releaseDateLabel(item.releaseDate);
    const copy = document.createElement("div"); copy.className = "release-copy";
    const kind = document.createElement("span"); kind.textContent = item.mediaType === "series" ? "Serie" : "Película";
    const title = document.createElement("h3"); title.textContent = item.title;
    const actions = document.createElement("div"); actions.className = "release-actions";
    const notify = document.createElement("button"); notify.type = "button"; notify.className = "notify";
    notify.textContent = reminderIds.has(item.imdbId) ? "Aviso activo" : "Avisarme";
    notify.disabled = !item.imdbId || reminderIds.has(item.imdbId);
    notify.addEventListener("click", async () => {
      notify.disabled = true; notify.textContent = "Guardando…";
      const result = await chrome.runtime.sendMessage({
        type: "add-reminder",
        media: { ...item, reminderType: item.releaseDate ? "release" : "availability", pageUrl: item.justWatchUrl }
      }).catch(() => null);
      notify.textContent = result?.ok ? "Aviso activo" : "Reintentar";
      notify.disabled = result?.ok === true;
    });
    const links = document.createElement("div"); links.className = "release-links";
    for (const [label, className, url] of [["IMDb", "imdb", item.imdbUrl], ["TMDB", "tmdb", item.tmdbUrl], ["JW", "jw", item.justWatchUrl]]) {
      const button = document.createElement("button"); button.type = "button"; button.className = className; button.textContent = label; button.title = label === "JW" ? "Ver en JustWatch" : `Ver en ${label}`; button.addEventListener("click", () => openUrl(url)); links.append(button);
    }
    actions.append(notify, links); copy.append(kind, title, actions); card.append(image, date, copy); return card;
  }));
}

async function loadReleaseCalendar(force = false) {
  const country = document.getElementById("releaseCountry").value;
  document.getElementById("calendarStatus").textContent = "Buscando próximos estrenos…";
  document.getElementById("releaseCalendar").replaceChildren();
  const result = await chrome.runtime.sendMessage({ type: "get-release-calendar", country, force }).catch(() => null);
  if (!result?.ok) {
    document.getElementById("calendarStatus").textContent = result?.error || "No se pudo cargar el calendario.";
    return;
  }
  document.getElementById("calendarStatus").textContent = result.items.length
    ? `${result.items.length} próximos lanzamientos en ${result.countryName}`
    : `No encontramos próximos lanzamientos para ${result.countryName}.`;
  renderCalendarSources(result.sources);
  renderReleaseCalendar(result.items);
}

function textList(value) {
  if (!value) return [];
  return Array.isArray(value) ? value.filter(Boolean) : [value];
}

function renderCard(item) {
  const card = template.content.firstElementChild.cloneNode(true);
  const image = card.querySelector("img");
  image.src = item.banner || item.poster || "";
  image.alt = item.title ? `Imagen de ${item.title}` : "";
  image.addEventListener("error", () => image.remove());
  const ratings = [
    item.imdbRating && `IMDb ${Number(item.imdbRating).toFixed(1)}`,
    item.tmdbRating && `TMDB ${Number(item.tmdbRating).toFixed(1)}`
  ].filter(Boolean);
  card.querySelector(".rating").textContent = ratings.join(" · ") || (item.rating ? `★ ${Number(item.rating).toFixed(1)}` : "");

  const genres = textList(item.genres);
  const episode = Number(item.episodeNumber) > 0 ? `T${item.seasonNumber || 1} · E${item.episodeNumber}` : "";
  card.querySelector(".eyebrow").textContent = [episode, item.year, ...genres.slice(0, 2)].filter(Boolean).join(" · ");
  card.querySelector("h2").textContent = item.title || "Sin título";
  card.querySelector(".description").textContent = item.description || "Sinopsis no disponible.";

  const directors = textList(item.directors).slice(0, 2).join(", ");
  const actors = textList(item.actors).slice(0, 3).join(", ");
  card.querySelector(".credits").textContent = [directors && `Dirección: ${directors}`, actors && `Reparto: ${actors}`].filter(Boolean).join(" · ");

  const sources = sourceCatalog[item.contentId] || [];
  card.querySelector(".sources summary b").textContent = `(${sources.length})`;
  card.querySelector(".source-list").replaceChildren(...sources.map((streamSource) => {
    const row = document.createElement("div");
    row.className = "source-item";
    const name = document.createElement("strong");
    name.textContent = streamSource.domain || "Página original";
    const meta = document.createElement("span");
    meta.textContent = [streamSource.quality, streamSource.language].filter(Boolean).join(" · ");
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = "Abrir";
    open.disabled = !streamSource.pageUrl;
    open.addEventListener("click", () => chrome.runtime.sendMessage({ type: "open-source", url: streamSource.pageUrl }));
    row.append(name, meta, open);
    return row;
  }));

  const watch = card.querySelector(".watch");
  watch.disabled = !item.src;
  watch.addEventListener("click", () => chrome.runtime.sendMessage({ type: "open-player", media: item }));

  const source = card.querySelector(".source");
  source.disabled = !item.pageUrl;
  source.addEventListener("click", () => chrome.runtime.sendMessage({ type: "open-source", url: item.pageUrl }));

  card.querySelector(".remove").addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "remove-favorite", contentId: item.contentId });
    items = items.filter((entry) => entry.contentId !== item.contentId);
    render(items);
  });
  return card;
}

function clock(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function sourceName(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Sitio original"; }
}

function renderContinue(item) {
  const card = continueTemplate.content.firstElementChild.cloneNode(true);
  const image = card.querySelector("img");
  image.src = item.poster || "";
  image.alt = item.title ? `Imagen de ${item.title}` : "";
  image.addEventListener("error", () => image.remove());
  const episode = Number(item.episodeNumber) > 0
    ? `${item.seriesTitle || "Serie"} · Temporada ${item.seasonNumber || 1}, episodio ${item.episodeNumber}`
    : (item.completed ? "Vista" : "Película");
  card.querySelector(".episode").textContent = episode;
  card.querySelector("h3").textContent = item.episodeTitle || item.title || "Contenido multimedia";
  const streamInfo = [item.quality, item.language].filter(Boolean).join(" · ");
  card.querySelector(".location").textContent = `${item.status === "watching" ? "Viendo ahora" : "Vista en"} ${sourceName(item.pageUrl)}${streamInfo ? ` · ${streamInfo}` : ""}`;
  const percent = item.duration ? Math.min(100, item.currentTime / item.duration * 100) : 0;
  card.querySelector(".watch-progress i").style.width = `${percent}%`;
  card.querySelector(".time").textContent = item.completed ? "Completada" : `${clock(item.currentTime)} de ${clock(item.duration)}`;
  const button = card.querySelector(".continue");
  button.disabled = !item.src;
  button.addEventListener("click", () => chrome.runtime.sendMessage({ type: "open-player", media: item }));
  return card;
}

function render(list) {
  container.replaceChildren(...list.map(renderCard));
  empty.classList.toggle("hidden", list.length > 0);
}

function renderHistory(list) {
  const visible = list.filter((item) => !item.completed || Number(item.episodeNumber) > 0).slice(0, 8);
  document.getElementById("continueList").replaceChildren(...visible.map(renderContinue));
  document.getElementById("continueSection").classList.toggle("hidden", visible.length === 0);
}

function renderReminders(list) {
  const cards = list.map((item) => {
    const card = document.createElement("article"); card.className = "reminder-card";
    const image = document.createElement("img"); image.src = item.poster || ""; image.alt = ""; image.addEventListener("error", () => image.remove());
    const copy = document.createElement("div"); const title = document.createElement("h3"); title.textContent = item.title || item.imdbId;
    const meta = document.createElement("p"); meta.textContent = [item.imdbId, item.releaseDate && `Estreno ${item.releaseDate}`].filter(Boolean).join(" · ");
    const availability = document.createElement("p"); availability.className = "availability"; availability.textContent = item.reminderType === "release"
      ? `Te avisaremos el ${item.releaseDate}`
      : (item.available ? "Disponible en PickNext" : "Te avisaremos cuando aparezca");
    const actions = document.createElement("div"); actions.className = "mini-actions";
    const open = document.createElement("button"); open.textContent = item.available ? "Reproducir" : "Abrir ficha";
    open.addEventListener("click", () => chrome.runtime.sendMessage(item.available ? { type: "open-playlatin", ...item } : { type: "open-source", url: item.pageUrl }));
    const remove = document.createElement("button"); remove.textContent = "Quitar"; remove.className = "remove";
    remove.addEventListener("click", async () => { await chrome.runtime.sendMessage({ type: "remove-reminder", imdbId: item.imdbId }); reminders = reminders.filter((entry) => entry.imdbId !== item.imdbId); renderReminders(reminders); });
    actions.append(open, remove); copy.append(title, meta, availability, actions); card.append(image, copy); return card;
  });
  document.getElementById("reminders").replaceChildren(...cards);
  document.getElementById("remindersSection").classList.toggle("hidden", list.length === 0);
}

function renderNotificationLog(list) {
  document.getElementById("notifications").replaceChildren(...list.map((item) => {
    const row = document.createElement("article"); row.className = "library-notice";
    const dot = document.createElement("i"); const title = document.createElement("strong"); title.textContent = item.reminderType === "release" ? `${item.title} se estrenó` : `${item.title} ya está disponible`;
    const date = document.createElement("span"); date.textContent = new Date(item.notifiedAt).toLocaleString("es-AR");
    row.append(dot, title, date); return row;
  }));
  document.getElementById("notificationsSection").classList.toggle("hidden", list.length === 0);
}

document.getElementById("search").addEventListener("input", (event) => {
  const query = event.target.value.toLowerCase().trim();
  render(items.filter((item) => [item.title, item.originalTitle, item.year, ...textList(item.genres), ...textList(item.actors)]
    .filter(Boolean).join(" ").toLowerCase().includes(query)));
});

document.getElementById("releaseCountry").addEventListener("change", async (event) => {
  await chrome.storage.local.set({ releaseCountry: event.target.value });
  loadReleaseCalendar();
});
document.getElementById("refreshCalendar").addEventListener("click", () => loadReleaseCalendar(true));

(async () => {
  const preference = await chrome.storage.local.get({ releaseCountry: "AR" });
  document.getElementById("releaseCountry").value = preference.releaseCountry;
  [items, history, sourceCatalog, reminders, notificationLog] = await Promise.all([
    chrome.runtime.sendMessage({ type: "get-favorites" }),
    chrome.runtime.sendMessage({ type: "get-history" }),
    chrome.runtime.sendMessage({ type: "get-source-catalog" }),
    chrome.runtime.sendMessage({ type: "get-reminders" }),
    chrome.runtime.sendMessage({ type: "get-notification-log" })
  ]);
  render(items);
  renderHistory(history);
  renderReminders(reminders);
  renderNotificationLog(notificationLog);
  await loadReleaseCalendar();
  if (location.hash === "#calendar") document.getElementById("calendar").scrollIntoView({ behavior: "smooth", block: "start" });
})();
