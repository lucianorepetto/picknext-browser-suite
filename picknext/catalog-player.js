const params = new URLSearchParams(location.search);
const source = params.get("src") || "";
const imdbId = params.get("imdb") || params.get("id") || "";
const mediaType = params.get("mediaType") === "series" ? "series" : "movie";
const title = params.get("title") || "Contenido multimedia";
const poster = params.get("poster") || "";
const frame = document.getElementById("embed");
const stage = document.getElementById("stage");
const status = document.getElementById("status");
const castButton = document.getElementById("cast");
let lastSave = 0;
let currentTime = 0;
let duration = 0;
let seasonNumber = null;
let episodeNumber = null;
let episodeTitle = "";

if (!/^https:\/\/playlatinsrc\.co\/(?:movie|serial)\/tt\d{7,10}/i.test(source)) {
  status.textContent = "La fuente no es válida";
  throw new Error("Invalid catalog source");
}

document.title = `${title} · PickNext`;
document.getElementById("title").textContent = title;
document.getElementById("meta").textContent = `${mediaType === "series" ? "Serie" : "Película"} · ${imdbId}`;
frame.src = source;

function payloadValue(data, ...keys) {
  for (const key of keys) {
    const value = data?.[key] ?? data?.detail?.[key] ?? data?.payload?.[key];
    if (value != null) return value;
  }
  return null;
}

function command(command, args = []) {
  frame.contentWindow?.postMessage({ type: "playlatinsrc:command", command, args }, "https://playlatinsrc.co");
}

async function restore() {
  const baseId = mediaType === "series" && seasonNumber != null && episodeNumber != null
    ? `${imdbId}:s${seasonNumber}e${episodeNumber}` : imdbId;
  const progress = await chrome.runtime.sendMessage({ type: "get-progress", contentId: baseId });
  if (progress?.currentTime > 3) {
    command("seek", [progress.currentTime]);
    status.textContent = `Continuando desde ${Math.floor(progress.currentTime / 60)} min`;
  }
}

async function save(paused = false) {
  const now = Date.now();
  if (now - lastSave < 2500 && !paused) return;
  lastSave = now;
  const contentId = mediaType === "series" && seasonNumber != null && episodeNumber != null
    ? `${imdbId}:s${seasonNumber}e${episodeNumber}` : imdbId;
  await chrome.runtime.sendMessage({
    type: "player-progress",
    media: {
      contentId, imdbId, title, pageUrl: source, mediaType,
      seriesId: mediaType === "series" ? imdbId : null,
      seriesTitle: mediaType === "series" ? title : "",
      seasonNumber, episodeNumber, episodeTitle,
      kind: "video", src: source, poster, currentTime, duration, paused
    }
  });
  status.textContent = "Progreso guardado";
}

window.addEventListener("message", (event) => {
  if (event.origin !== "https://playlatinsrc.co" || event.source !== frame.contentWindow) return;
  const data = event.data || {};
  const type = String(data.type || data.event || "");
  const nextTime = Number(payloadValue(data, "currentTime", "time"));
  const nextDuration = Number(payloadValue(data, "duration"));
  if (Number.isFinite(nextTime) && nextTime >= 0) currentTime = nextTime;
  if (Number.isFinite(nextDuration) && nextDuration > 0) duration = nextDuration;
  seasonNumber = Number(payloadValue(data, "season", "seasonNumber")) || seasonNumber;
  episodeNumber = Number(payloadValue(data, "episode", "episodeNumber")) || episodeNumber;
  episodeTitle = payloadValue(data, "episodeTitle", "title") || episodeTitle;

  if (type === "playlatinsrc:ready") {
    status.textContent = "Fuente lista";
    command("getCurrentTime");
    command("getDuration");
    restore();
  }
  if (type === "playlatinsrc:loadedmetadata") restore();
  if (type === "playlatinsrc:timeupdate") save(false);
  if (type === "playlatinsrc:pause" || type === "playlatinsrc:ended") save(true);
  if (type === "playlatinsrc:error") status.textContent = "La fuente no pudo reproducirse";
});

document.getElementById("fullscreen").addEventListener("click", () => stage.requestFullscreen().catch(() => {}));
document.getElementById("source").addEventListener("click", () => chrome.tabs.create({ url: source }));
castButton.addEventListener("click", async () => {
  castButton.disabled = true;
  castButton.classList.remove("ready", "error");
  castButton.textContent = "Buscando Samsung TV…";
  const result = await chrome.runtime.sendMessage({ type: "cast-current-tab" }).catch(() => null);
  if (!result?.ok) {
    castButton.disabled = false;
    castButton.classList.add("error");
    castButton.textContent = "Primero iniciá el video";
    setTimeout(() => { castButton.classList.remove("error"); castButton.textContent = "Ver en Samsung TV"; }, 2600);
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== "picknext-cast-status") return;
  castButton.classList.remove("ready", "error");
  if (message.state === "searching") castButton.textContent = "Buscando Samsung TV…";
  if (message.state === "buffering") castButton.textContent = `Preparando ${message.device || "TV"}…`;
  if (message.state === "ready") {
    castButton.disabled = false;
    castButton.classList.add("ready");
    castButton.textContent = `${message.device || "Samsung TV"} conectada`;
    status.textContent = `Transmitiendo en 1080p · buffer ${message.bufferSeconds || 24}s`;
  }
  if (message.state === "error") {
    castButton.disabled = false;
    castButton.classList.add("error");
    castButton.textContent = "No se pudo conectar";
    status.textContent = message.error || "Error de transmisión";
  }
  if (message.state === "stopped") {
    castButton.disabled = false;
    castButton.textContent = "Ver en Samsung TV";
  }
});
window.addEventListener("beforeunload", () => save(true));
