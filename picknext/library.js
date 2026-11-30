const container = document.getElementById("favorites");
const empty = document.getElementById("empty");
const template = document.getElementById("cardTemplate");
const continueTemplate = document.getElementById("continueTemplate");
let items = [];
let history = [];
let sourceCatalog = {};
let reminders = [];
let notificationLog = [];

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

(async () => {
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
})();
