(() => {
  const tracked = new WeakSet();
  const pendingDuration = new WeakSet();
  const players = new WeakMap();
  const castSessions = new WeakMap();
  let scanScheduled = false;
  let cachedPage = {};
  let authorizedImdbId = null;

  function promoteFrame(frame) {
    if (!frame) return;
    const position = getComputedStyle(frame).position;
    if (position === "static") frame.style.setProperty("position", "relative", "important");
    frame.style.setProperty("z-index", "2147483646", "important");
    frame.style.setProperty("isolation", "isolate", "important");
    frame.setAttribute("allowfullscreen", "");
  }

  function toggleFloatingFrame(frame) {
    const backdropId = "cineshield-floating-backdrop";
    if (frame.dataset.cineshieldFloating === "true") {
      const original = frame.dataset.cineshieldOriginalStyle;
      if (original) frame.setAttribute("style", original);
      else frame.removeAttribute("style");
      delete frame.dataset.cineshieldFloating;
      delete frame.dataset.cineshieldOriginalStyle;
      document.getElementById(backdropId)?.remove();
      document.documentElement.style.removeProperty("overflow");
      return;
    }

    frame.dataset.cineshieldOriginalStyle = frame.getAttribute("style") || "";
    frame.dataset.cineshieldFloating = "true";
    const backdrop = document.createElement("div");
    backdrop.id = backdropId;
    backdrop.style.cssText = "position:fixed;inset:0;z-index:2147483644;background:rgba(1,5,14,.82);backdrop-filter:blur(10px)";
    backdrop.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      toggleFloatingFrame(frame);
    });
    document.documentElement.append(backdrop);
    document.documentElement.style.setProperty("overflow", "hidden", "important");
    const styles = {
      position: "fixed", left: "50%", top: "50%", transform: "translate(-50%,-50%)",
      width: "min(1280px,calc(100vw - 32px))", height: "min(760px,calc(100vh - 32px))",
      zIndex: "2147483646", border: "1px solid rgba(75,161,255,.55)", borderRadius: "18px",
      background: "#020611", boxShadow: "0 30px 100px rgba(0,0,0,.72)"
    };
    for (const [property, value] of Object.entries(styles)) {
      frame.style.setProperty(property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), value, "important");
    }
  }

  window.addEventListener("message", (event) => {
    if (event.data?.source !== "cineshield-play") return;
    const frame = [...document.querySelectorAll("iframe")].find((candidate) => candidate.contentWindow === event.source);
    if (event.data.type === "promote-player") promoteFrame(frame);
    if (event.data.type === "toggle-floating" && window === top && frame) toggleFloatingFrame(frame);
    if (window !== top && ["promote-player", "toggle-floating"].includes(event.data.type)) {
      window.parent.postMessage(event.data, "*");
    }
  });

  function removeKnownMediaAds() {
    const marker = /Ad Blocker Unlimited|Bloquea los anuncios donde importan|Añadir a Chrome/i;
    for (const frame of document.querySelectorAll("iframe[srcdoc]")) {
      if (marker.test(frame.getAttribute("srcdoc") || "")) frame.remove();
    }
    if (location.href === "about:srcdoc" && marker.test(document.body?.innerText || "")) {
      try { window.frameElement?.remove(); } catch { /* El marco padre puede pertenecer a otro origen. */ }
      document.documentElement.style.cssText = "display:none!important;background:transparent!important;pointer-events:none!important";
    }
  }

  function formatTime(value) {
    const seconds = Math.max(0, Math.floor(Number(value) || 0));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const tail = `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}` : tail;
  }

  function installPlayerStyles() {
    if (document.getElementById("cineshield-player-styles")) return;
    const style = document.createElement("style");
    style.id = "cineshield-player-styles";
    style.textContent = `
      [data-cineshield-player] > :not(video):not(audio):not([data-cineshield-ui]):not(.vjs-text-track-display) {
        display: none !important;
      }
      [data-cineshield-player] .vjs-control-bar,
      [data-cineshield-player] .vjs-big-play-button,
      [data-cineshield-player] .vjs-loading-spinner,
      [data-cineshield-player] .vjs-poster,
      [data-cineshield-player] .plyr__controls,
      [data-cineshield-player] .jw-controls,
      [data-cineshield-player] .fluid_controls_container,
      [data-cineshield-player] .fp-controls { display: none !important; }
      [data-cineshield-player]:fullscreen {
        width: 100vw !important;
        height: 100vh !important;
        background: #000 !important;
        border: 0 !important;
      }
      [data-cineshield-player]:fullscreen > video,
      [data-cineshield-player]:fullscreen > audio {
        width: 100% !important;
        height: 100% !important;
        object-fit: contain !important;
        background: #000 !important;
      }
    `;
    (document.head || document.documentElement).append(style);
  }

  function attachCineShieldPlayer(media) {
    if (players.has(media) || !media.parentElement) return players.get(media);
    installPlayerStyles();

    const container = media.parentElement;
    const computed = getComputedStyle(container);
    if (computed.position === "static") container.style.position = "relative";
    container.style.setProperty("z-index", "2147483645", "important");
    container.style.setProperty("isolation", "isolate", "important");
    container.dataset.cineshieldPlayer = "true";
    media.controls = false;
    if (window !== top) window.parent.postMessage({ source: "cineshield-play", type: "promote-player" }, "*");

    const host = document.createElement("div");
    host.dataset.cineshieldUi = "true";
    host.style.cssText = "position:absolute;inset:0;z-index:2147483646;pointer-events:none;font-family:Roboto,Arial,sans-serif;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        *{box-sizing:border-box} .shell{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;pointer-events:none;color:#fff;-webkit-font-smoothing:antialiased}
        .brand{display:none}
        .center{position:absolute;inset:0;margin:auto;width:68px;height:68px;border:0;border-radius:50%;background:#0f0f0fe6;color:#fff;font-size:28px;cursor:pointer;pointer-events:auto;box-shadow:0 4px 24px #000b;opacity:0;transform:scale(.92);transition:opacity .14s,transform .14s,background .14s}
        .center:hover{background:#272727f2;transform:scale(1)}
        .bar{pointer-events:auto;margin:0;padding:34px 16px 12px;background:linear-gradient(transparent,rgba(0,0,0,.88) 42%,#0f0f0f 100%);opacity:1;transform:none}
        .shell.paused .center{opacity:1;transform:none}
        input[type=range]{-webkit-appearance:none;appearance:none;outline:0;cursor:pointer}
        .seek{width:100%;height:3px;border-radius:99px;background:linear-gradient(to right,#ff0033 0 var(--progress,0%),#ffffff66 var(--progress,0%) 100%);transition:height .1s}
        .seek:hover{height:5px}.seek::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;border-radius:50%;background:#ff0033;box-shadow:0 0 0 3px transparent}.seek:hover::-webkit-slider-thumb{box-shadow:0 0 0 3px #ff003330}
        .row{display:flex;align-items:center;gap:7px;margin-top:9px;min-height:36px}
        button{display:grid;place-items:center;height:36px;min-width:36px;padding:0 10px;border:0;border-radius:50%;background:transparent;color:#fff;font-size:16px;font-weight:600;cursor:pointer;transition:background .12s,transform .12s}button:hover{background:#ffffff1f}button:active{transform:scale(.92)}button:focus-visible{outline:2px solid #8ab4f8;outline-offset:2px}
        .time{font-size:13px;font-weight:500;font-variant-numeric:tabular-nums;color:#fff;white-space:nowrap;text-shadow:0 1px 2px #000}.grow{flex:1}
        .volume{width:78px;height:3px;border-radius:99px;background:#ffffff66;accent-color:#fff}.volume::-webkit-slider-thumb{-webkit-appearance:none;width:11px;height:11px;border-radius:50%;background:#fff}
        .picknext{width:auto;padding:0 13px;border-radius:999px;background:#ff314d;font-size:12px;font-weight:700}.picknext:hover{background:#ff4962}.cast{font-size:11px;letter-spacing:.03em}.float,.full{font-size:18px}.full{font-size:20px}
        @media(max-width:620px){.bar{padding-inline:10px}.volume{width:54px}.row{gap:3px}.time{font-size:11px}}
      </style>
      <div class="shell show paused">
        <div class="brand">CINESHIELD PLAY</div>
        <button class="center" title="Reproducir" aria-label="Reproducir">&#9654;</button>
        <div class="bar">
          <input class="seek" type="range" min="0" max="1000" value="0" aria-label="Progreso">
          <div class="row">
            <button class="toggle" title="Reproducir">▶</button>
            <span class="time">0:00 / 0:00</span>
            <button class="mute" title="Silenciar">🔊</button>
            <input class="volume" type="range" min="0" max="1" step="0.05" value="1" aria-label="Volumen">
            <span class="grow"></span>
            <button class="picknext" title="Abrir en PickNext">Ver en PickNext</button>
            <button class="cast" title="Compartir en TV" aria-label="Compartir en TV">TV</button>
            <button class="float" title="Modo flotante" aria-label="Modo flotante">&#9707;</button>
            <button class="full" title="Pantalla completa" aria-label="Pantalla completa">&#x26F6;</button>
          </div>
        </div>
      </div>`;

    container.append(host);
    const shell = root.querySelector(".shell");
    const toggle = root.querySelector(".toggle");
    const center = root.querySelector(".center");
    const seek = root.querySelector(".seek");
    const clock = root.querySelector(".time");
    const mute = root.querySelector(".mute");
    const volume = root.querySelector(".volume");
    const castButton = root.querySelector(".cast");
    for (const eventName of ["click", "dblclick", "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend"]) {
      host.addEventListener(eventName, (event) => event.stopPropagation());
    }

    const show = () => shell.classList.add("show");
    const sync = () => {
      const paused = media.paused;
      shell.classList.toggle("paused", paused);
      toggle.textContent = center.textContent = paused ? "▶" : "❚❚";
      const duration = Number.isFinite(media.duration) ? media.duration : 0;
      const progressValue = duration ? Math.round(media.currentTime / duration * 1000) : 0;
      seek.value = String(progressValue);
      seek.style.setProperty("--progress", `${progressValue / 10}%`);
      clock.textContent = `${formatTime(media.currentTime)} / ${formatTime(duration)}`;
      volume.value = String(media.muted ? 0 : media.volume);
      mute.textContent = media.muted || media.volume === 0 ? "🔇" : "🔊";
    };
    const togglePlayback = () => media.paused ? media.play().catch(() => {}) : media.pause();
    const bindPress = (element, action) => {
      element.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        action(event);
      });
      element.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.detail === 0) action(event);
      });
    };
    const stopCast = () => {
      const active = castSessions.get(media);
      if (!active) return;
      try { active.recorder?.stop(); } catch { /* Ya estaba detenido. */ }
      try { active.socket?.close(); } catch { /* Ya estaba cerrado. */ }
      if (typeof active.previousMuted === "boolean") media.muted = active.previousMuted;
      castSessions.delete(media);
      castButton.textContent = "TV";
      castButton.title = "Compartir en TV";
      chrome.runtime.sendMessage({ type: "picknext-cast-status", state: "stopped" }).catch(() => {});
    };
    const startCast = async () => {
      if (castSessions.has(media)) return stopCast();
      castButton.textContent = "Buscando…";
      castButton.title = "Buscando Samsung TV";
      chrome.runtime.sendMessage({ type: "picknext-cast-status", state: "searching" }).catch(() => {});
      try {
        const session = await chrome.runtime.sendMessage({ type: "bridge-session", target: "tv" });
        if (!session?.ok) throw new Error(session?.error || "No se pudo iniciar PickNext Cast");
        if (!session.selected) throw new Error("No se encontró una Samsung TV en la red");
        const capture = media.captureStream || media.mozCaptureStream;
        if (!capture) throw new Error("Chrome no permite capturar esta fuente");
        const stream = capture.call(media);
        const mimeTypes = ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"];
        const mimeType = mimeTypes.find((value) => MediaRecorder.isTypeSupported(value));
        if (!mimeType) throw new Error("No hay un codificador compatible en Chrome");
        const socket = new WebSocket(session.ingestUrl);
        socket.binaryType = "arraybuffer";
        const recorder = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: 12_000_000,
          audioBitsPerSecond: 192_000
        });
        castSessions.set(media, { socket, recorder });
        recorder.addEventListener("dataavailable", (event) => {
          if (event.data.size && socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 24_000_000) socket.send(event.data);
        });
        socket.addEventListener("open", () => {
          recorder.start(1000);
          castButton.textContent = "Buffer…";
          castButton.title = `Preparando ${session.selected}`;
          chrome.runtime.sendMessage({ type: "picknext-cast-status", state: "buffering", device: session.selected }).catch(() => {});
        });
        socket.addEventListener("message", (event) => {
          try {
            const status = JSON.parse(event.data);
            if (status.type === "ready") {
              castButton.textContent = "TV ✓";
              castButton.title = `${status.device}: 1080p · buffer ${status.bufferSeconds}s`;
              chrome.runtime.sendMessage({ type: "picknext-cast-status", state: "ready", device: status.device, bufferSeconds: status.bufferSeconds }).catch(() => {});
            }
            if (status.type === "cast-error") throw new Error(status.message);
          } catch (error) {
            if (error instanceof SyntaxError) return;
            castButton.textContent = "Error TV";
            castButton.title = error.message;
            chrome.runtime.sendMessage({ type: "picknext-cast-status", state: "error", error: error.message }).catch(() => {});
          }
        });
        socket.addEventListener("close", () => {
          if (castSessions.get(media)?.socket === socket) stopCast();
        });
        socket.addEventListener("error", () => {
          castButton.textContent = "Sin puente";
          castButton.title = "No se pudo iniciar PickNext Cast";
          chrome.runtime.sendMessage({ type: "picknext-cast-status", state: "error", error: "No se pudo iniciar PickNext Cast" }).catch(() => {});
        });
      } catch (error) {
        castButton.textContent = "Sin TV";
        castButton.title = error.message;
        chrome.runtime.sendMessage({ type: "picknext-cast-status", state: "error", error: error.message }).catch(() => {});
      }
    };
    const openCapturedPlayer = async (requestedContentId = null) => {
      if (castSessions.has(media)) stopCast();
      const baseTime = Number(media.currentTime) || 0;
      const previousMuted = media.muted;
      try {
        const session = await chrome.runtime.sendMessage({ type: "bridge-session", target: "browser" });
        if (!session?.ok) throw new Error(session?.error || "No se pudo iniciar PickNext Cast");
        const capture = media.captureStream || media.mozCaptureStream;
        if (!capture) throw new Error("Chrome no permite capturar esta fuente");
        await media.play();
        const stream = capture.call(media);
        const mimeType = ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"]
          .find((value) => MediaRecorder.isTypeSupported(value));
        if (!mimeType) throw new Error("No hay un codificador compatible en Chrome");
        const socket = new WebSocket(session.ingestUrl);
        const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 192_000 });
        castSessions.set(media, { socket, recorder, previousMuted, target: "browser" });
        media.muted = true;
        recorder.addEventListener("dataavailable", (event) => {
          if (event.data.size && socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 24_000_000) socket.send(event.data);
        });
        socket.addEventListener("open", () => recorder.start(1000));
        socket.addEventListener("message", (event) => {
          const status = JSON.parse(event.data);
          if (status.type !== "ready") return;
          chrome.runtime.sendMessage({
            type: "open-captured-player",
            media: {
              ...snapshot(media),
              contentId: requestedContentId || snapshot(media).contentId,
              imdbId: /^tt\d{7,10}$/i.test(requestedContentId || "") ? requestedContentId : snapshot(media).imdbId,
              src: status.localUrl || status.url,
              baseTime
            }
          }).catch(() => {});
        });
        socket.addEventListener("close", () => {
          if (castSessions.get(media)?.socket === socket) stopCast();
        });
      } catch (error) {
        media.muted = previousMuted;
        chrome.runtime.sendMessage({ type: "capture-error", error: error.message }).catch(() => {});
      }
    };

    bindPress(toggle, togglePlayback);
    bindPress(center, togglePlayback);
    seek.addEventListener("input", () => {
      if (Number.isFinite(media.duration)) media.currentTime = Number(seek.value) / 1000 * media.duration;
    });
    bindPress(mute, () => { media.muted = !media.muted; sync(); });
    volume.addEventListener("input", () => { media.muted = false; media.volume = Number(volume.value); sync(); });
    bindPress(root.querySelector(".full"), () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else container.requestFullscreen?.().catch(() => media.requestFullscreen?.().catch(() => {}));
    });
    bindPress(castButton, startCast);
    bindPress(root.querySelector(".picknext"), async () => {
      const current = snapshot(media);
      await chrome.runtime.sendMessage({ type: "open-player", media: current });
    });
    bindPress(root.querySelector(".float"), () => {
      if (window !== top) window.parent.postMessage({ source: "cineshield-play", type: "toggle-floating" }, "*");
    });
    media.addEventListener("play", () => { sync(); show(); });
    media.addEventListener("pause", () => { sync(); show(); });
    media.addEventListener("timeupdate", sync);
    media.addEventListener("durationchange", sync);
    media.addEventListener("volumechange", sync);
    sync();

    const api = {
      show,
      focus: () => { media.scrollIntoView({ behavior: "smooth", block: "center" }); show(); },
      openCapturedPlayer,
      startCast,
      stopCapture: stopCast
    };
    players.set(media, api);
    return api;
  }

  function imdbFrom(value = "") {
    return value.match(/\btt\d{7,10}\b/i)?.[0]?.toLowerCase() || null;
  }

  function detectImdb() {
    const direct = imdbFrom(location.href);
    if (direct) return direct;
    const canonical = document.querySelector("link[rel='canonical']")?.href || "";
    const meta = [...document.querySelectorAll("meta[content]")]
      .map((node) => node.content).find((value) => imdbFrom(value));
    const linked = [...document.querySelectorAll("a[href*='imdb.com/title/tt'], iframe[src*='tt']")]
      .map((node) => node.href || node.src).find((value) => imdbFrom(value));
    const embedded = imdbFrom(document.body?.innerText?.slice(0, 200000) || "")
      || imdbFrom(document.documentElement?.innerHTML?.slice(0, 500000) || "");
    return imdbFrom(canonical) || imdbFrom(meta || "") || imdbFrom(linked || "") || embedded;
  }

  function fallbackId() {
    const canonical = document.querySelector("link[rel='canonical']")?.href || location.href;
    return `url:${encodeURIComponent(canonical.split("#")[0])}`;
  }

  function pageMetadata() {
    let structured = {};
    for (const node of document.querySelectorAll("script[type='application/ld+json']")) {
      try {
        const parsed = JSON.parse(node.textContent);
        const candidates = Array.isArray(parsed) ? parsed : [parsed];
        structured = candidates.find((item) => /movie|tvseries|creativework/i.test(String(item?.["@type"] || ""))) || structured;
      } catch { /* Ignora bloques estructurados inválidos. */ }
    }
    const names = (value) => {
      const list = Array.isArray(value) ? value : (value ? [value] : []);
      return list.map((item) => typeof item === "string" ? item : item?.name).filter(Boolean);
    };
    const image = structured.image;
    const banner = typeof image === "string" ? image : (image?.url || image?.[0] || document.querySelector("meta[property='og:image']")?.content || "");
    const pageText = [document.title, document.querySelector("h1")?.textContent, document.body?.innerText?.slice(0, 6000)]
      .filter(Boolean).join(" ");
    const combined = pageText.match(/(?:s|t|temporada|season)\s*0?(\d{1,2})\s*(?:e|x|episodio|episode)\s*0?(\d{1,3})/i);
    const seasonMatch = combined || pageText.match(/(?:temporada|season)\s*0?(\d{1,2})/i);
    const episodeMatch = combined || pageText.match(/(?:episodio|episode)\s*0?(\d{1,3})/i);
    const seriesNode = structured.partOfSeries || structured.partOfTVSeries || {};
    const seriesUrl = seriesNode.url || seriesNode["@id"] || "";
    const structuredType = String(structured["@type"] || "");
    const rawSeasonNumber = structured.partOfSeason?.seasonNumber ?? structured.seasonNumber ?? (seasonMatch ? Number(seasonMatch[1]) : null);
    const rawEpisodeNumber = structured.episodeNumber ?? (combined ? Number(combined[2]) : (episodeMatch ? Number(episodeMatch[1]) : null));
    const episodeNumber = Number(rawEpisodeNumber) > 0 ? Number(rawEpisodeNumber) : null;
    const seasonNumber = episodeNumber != null && Number(rawSeasonNumber) > 0 ? Number(rawSeasonNumber) : null;
    const isEpisode = /tvepisode|episode/i.test(structuredType) || episodeNumber != null;
    return {
      imdbId: detectImdb(),
      title: structured.name || document.querySelector("meta[property='og:title']")?.content || document.title || "",
      description: structured.description || document.querySelector("meta[property='og:description'], meta[name='description']")?.content || "",
      banner,
      poster: banner,
      year: String(structured.datePublished || "").slice(0, 4),
      genres: Array.isArray(structured.genre) ? structured.genre : (structured.genre ? [structured.genre] : []),
      actors: names(structured.actor),
      directors: names(structured.director),
      mediaType: isEpisode ? "episode" : (/tvseries/i.test(structuredType) ? "series" : "movie"),
      seriesId: imdbFrom(seriesUrl),
      seriesTitle: seriesNode.name || "",
      seasonNumber: seasonNumber != null ? Number(seasonNumber) : null,
      episodeNumber: episodeNumber != null ? Number(episodeNumber) : null,
      episodeTitle: isEpisode ? (structured.name || document.title || "") : "",
      pageUrl: location.href
    };
  }

  function sourceOf(media) {
    return media.currentSrc || media.src || media.querySelector("source[src]")?.src || "";
  }

  function qualityOf(media) {
    if (media.tagName === "AUDIO") return "Audio";
    const height = Number(media.videoHeight) || 0;
    if (height >= 2160) return "4K";
    if (height >= 1440) return "1440p";
    if (height >= 1080) return "1080p";
    if (height >= 720) return "720p";
    if (height >= 480) return "480p";
    if (height >= 360) return "360p";
    const controls = [...document.querySelectorAll("[aria-pressed='true'], .active, [data-active='true'], [aria-selected='true']")]
      .map((node) => node.textContent?.trim()).filter(Boolean).join(" ");
    return controls.match(/\b(4k|2160p|1440p|1080p|720p|480p|360p|fhd|uhd|hd)\b/i)?.[1]?.toUpperCase() || "";
  }

  function languageOf(media) {
    const trackLanguage = media.audioTracks?.[0]?.language;
    if (trackLanguage) return trackLanguage;
    const queryLanguage = new URL(location.href).searchParams.get("lang");
    if (queryLanguage) return queryLanguage;
    const selected = [...document.querySelectorAll("[aria-pressed='true'], .active, [data-active='true'], [aria-selected='true']")]
      .map((node) => node.textContent?.trim()).filter(Boolean).join(" ");
    const detect = (text) => {
      if (/\b(latino|latina|español latino)\b/i.test(text)) return "Latino";
      if (/\b(castellano|español de españa)\b/i.test(text)) return "Castellano";
      if (/\b(subtitulado|sub español|sub esp)\b/i.test(text)) return "Subtitulado";
      if (/\b(english|inglés)\b/i.test(text)) return "Inglés";
      return "";
    };
    const selectedLanguage = detect(selected);
    if (selectedLanguage) return selectedLanguage;
    const bodyText = document.body?.innerText?.slice(0, 2500) || "";
    const bodyMatches = ["Latino", "Castellano", "Subtitulado", "Inglés"].filter((label) => detect(label) && new RegExp(label, "i").test(bodyText));
    if (bodyMatches.length === 1) return bodyMatches[0];
    return "";
  }

  function snapshot(media) {
    const imdbId = authorizedImdbId || detectImdb();
    const rect = media.getBoundingClientRect();
    return {
      ...cachedPage,
      contentId: imdbId || fallbackId(),
      imdbId,
      title: document.querySelector("meta[property='og:title']")?.content || document.title || "Contenido multimedia",
      kind: media.tagName === "AUDIO" ? "audio" : "video",
      src: sourceOf(media),
      poster: media.poster || document.querySelector("meta[property='og:image']")?.content || "",
      currentTime: Number(media.currentTime) || 0,
      duration: Number.isFinite(media.duration) ? media.duration : 0,
      visualArea: Math.max(0, Math.round(rect.width * rect.height)),
      paused: media.paused,
      quality: qualityOf(media),
      language: languageOf(media),
      pageUrl: location.href,
      frameUrl: location.href
    };
  }

  async function restore(media) {
    const item = snapshot(media);
    const progress = await chrome.runtime.sendMessage({ type: "get-progress", contentId: item.contentId });
    if (!progress || media.currentTime > 3 || progress.currentTime < 3) return;
    const safeTime = progress.duration > 0
      ? Math.min(progress.currentTime, Math.max(0, progress.duration - 3))
      : progress.currentTime;
    try { media.currentTime = safeTime; } catch { /* El servidor puede impedir seek antes de cargar. */ }
  }

  function report(media, type = "media-update") {
    chrome.runtime.sendMessage({ type, media: snapshot(media) }).catch(() => {});
  }

  function track(media) {
    if (tracked.has(media)) return;
    const duration = Number(media.duration);
    if ((!Number.isFinite(duration) && duration !== Infinity) || duration <= 0) {
      if (!pendingDuration.has(media)) {
        pendingDuration.add(media);
        media.addEventListener("loadedmetadata", () => { pendingDuration.delete(media); track(media); }, { once: true });
        media.addEventListener("durationchange", () => { if (!tracked.has(media)) track(media); }, { once: true });
      }
      return;
    }
    if (duration < 600) return;
    tracked.add(media);
    attachCineShieldPlayer(media);
    let lastReport = 0;

    const update = () => {
      const now = Date.now();
      if (now - lastReport < 2500) return;
      lastReport = now;
      report(media);
    };

    media.addEventListener("loadedmetadata", () => { restore(media); report(media, "media-register"); });
    media.addEventListener("durationchange", () => report(media, "media-register"));
    media.addEventListener("timeupdate", update);
    media.addEventListener("play", () => report(media));
    media.addEventListener("pause", () => report(media));
    media.addEventListener("ended", () => report(media));
    report(media, "media-register");
  }

  function scan() {
    scanScheduled = false;
    removeKnownMediaAds();
    if (!/^tt\d{7,10}$/i.test(authorizedImdbId || "")) return;
    const candidates = [...document.querySelectorAll("video, audio")].filter((media) => sourceOf(media));
    const score = (media) => {
      const rect = media.getBoundingClientRect();
      const area = Math.max(0, rect.width * rect.height);
      const duration = Number.isFinite(media.duration) ? media.duration : 0;
      return (media.tagName === "VIDEO" ? 1_000_000 : 0) + Math.min(area, 900_000) + Math.min(duration, 10800) * 100 + (media.paused ? 0 : 500_000);
    };
    candidates.sort((a, b) => score(b) - score(a));
    if (candidates[0]) track(candidates[0]);
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(scan);
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "title-context") {
      authorizedImdbId = /^tt\d{7,10}$/i.test(message.imdbId || "") ? message.imdbId.toLowerCase() : null;
      if (authorizedImdbId) scheduleScan();
      return;
    }
    if (message.type !== "media-command") return;
    for (const media of document.querySelectorAll("video, audio")) {
      const exactSource = message.src && sourceOf(media) === message.src;
      if (!exactSource && snapshot(media).contentId !== message.contentId) continue;
      if (message.command === "play") media.play().catch(() => {});
      if (message.command === "pause") media.pause();
      if (message.command === "restart") { media.currentTime = 0; media.play().catch(() => {}); }
      if (message.command === "focus") attachCineShieldPlayer(media)?.focus();
      if (message.command === "capture-player") attachCineShieldPlayer(media)?.openCapturedPlayer(message.contentId);
      if (message.command === "start-cast") attachCineShieldPlayer(media)?.startCast();
      if (message.command === "stop-capture") attachCineShieldPlayer(media)?.stopCapture();
    }
  });

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  function start() {
    removeKnownMediaAds();
    cachedPage = pageMetadata();
    if (window === top) {
      authorizedImdbId = /^tt\d{7,10}$/i.test(cachedPage.imdbId || "") ? cachedPage.imdbId.toLowerCase() : null;
      chrome.runtime.sendMessage({ type: "page-metadata", metadata: cachedPage }).catch(() => {});
    } else {
      const requestContext = () => chrome.runtime.sendMessage({ type: "get-title-context" })
        .then((context) => {
          authorizedImdbId = /^tt\d{7,10}$/i.test(context?.imdbId || "") ? context.imdbId.toLowerCase() : authorizedImdbId;
          if (authorizedImdbId) scheduleScan();
        }).catch(() => {});
      requestContext();
      setTimeout(requestContext, 700);
      setTimeout(requestContext, 2200);
    }
    scan();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();

(function exposePickNextTitleContext() {
  if (window !== top) return;
  function detect() {
    const values = [
      location.href,
      document.querySelector("link[rel='canonical']")?.href,
      ...[...document.querySelectorAll("meta[content]")].map((node) => node.content),
      ...[...document.querySelectorAll("a[href*='tt'], iframe[src*='tt']")].map((node) => node.href || node.src),
      document.body?.innerText?.slice(0, 200000),
      document.documentElement?.innerHTML?.slice(0, 500000)
    ].filter(Boolean).join(" ");
    const imdbId = values.match(/\btt\d{7,10}\b/i)?.[0]?.toLowerCase() || null;
    if (!imdbId) return null;
    const structuredType = [...document.querySelectorAll('script[type="application/ld+json"]')]
      .map((node) => node.textContent || "").join(" ");
    const mediaType = /TVSeries|TVEpisode|TVSeason/i.test(structuredType) ? "series" : "movie";
    return {
      imdbId,
      mediaType,
      title: document.querySelector("h1")?.textContent?.trim() || document.querySelector('meta[property="og:title"]')?.content || document.title,
      poster: document.querySelector('meta[property="og:image"]')?.content || "",
      hostname: location.hostname.replace(/^www\./, "")
    };
  }
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type !== "get-page-title-context") return;
    sendResponse(detect());
  });
})();

(function pickNextCatalogPages() {
  if (window !== top) return;
  const host = location.hostname.replace(/^www\./, "");
  if (host === "playlatinsrc.co") return;
  let candidatePromise = null;

  function pageType() {
    if (host === "themoviedb.org") return /^\/tv\//.test(location.pathname) ? "series" : "movie";
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const value = JSON.parse(script.textContent || "{}");
        const nodes = Array.isArray(value) ? value : [value];
        if (nodes.some((node) => /TVSeries|TVEpisode|TVSeason/i.test(node?.["@type"] || ""))) return "series";
      } catch { /* Un bloque JSON-LD ajeno no debe detener la detección. */ }
    }
    return "movie";
  }

  function imdbIds() {
    const ids = [];
    const add = (value) => {
      const id = String(value || "").match(/\btt\d{7,10}\b/i)?.[0]?.toLowerCase();
      if (id && !ids.includes(id)) ids.push(id);
    };
    add(location.pathname.match(/\/title\/(tt\d{7,10})/i)?.[1]);
    add(new URLSearchParams(location.search).get("playlistId"));
    add(location.href);
    add(document.querySelector("link[rel='canonical']")?.href);
    for (const meta of document.querySelectorAll("meta[content]")) add(meta.content);
    const selectors = [
      'main a[href*="/title/tt"]',
      '[data-testid*="hero"] a[href*="/title/tt"]',
      'a[href*="/title/tt"]',
      'a[href*="imdb.com/title/tt"]'
    ];
    for (const selector of selectors) {
      for (const link of document.querySelectorAll(selector)) add(link.getAttribute("href") || link.href);
    }
    const html = document.documentElement.innerHTML.slice(0, 900000);
    for (const match of html.matchAll(/\btt\d{7,10}\b/gi)) add(match[0]);
    return ids.slice(0, 12);
  }

  function title() {
    const linkedTitle = host === "imdb.com"
      ? document.querySelector('a[href*="/title/tt"] h3, a[href*="/title/tt"] [data-testid*="title"], [data-testid*="video"] a[href*="/title/tt"]')?.textContent?.trim()
      : "";
    if (linkedTitle) return linkedTitle.replace(/\s*\(\d{4}\)\s*$/, "").trim();
    return document.querySelector("h1")?.textContent?.trim()
      || document.querySelector('meta[property="og:title"]')?.content?.replace(/\s*[-|].*$/, "").trim()
      || document.title.replace(/\s*[-|].*$/, "").trim();
  }

  function releaseDate() {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const value = JSON.parse(script.textContent || "{}");
        const nodes = Array.isArray(value) ? value : [value];
        const date = nodes.map((node) => node?.datePublished || node?.releaseDate).find(Boolean);
        if (date) return String(date).slice(0, 10);
      } catch { /* Continúa con la siguiente fuente. */ }
    }
    const datetime = document.querySelector("time[datetime]")?.getAttribute("datetime");
    if (datetime) return datetime.slice(0, 10);
    const releaseText = [
      document.querySelector('[class*="release_date"], [class*="release-date"]')?.textContent,
      document.querySelector('a[href*="releaseinfo"]')?.textContent,
      document.querySelector('[data-testid*="release"]')?.textContent
    ].filter(Boolean).join(" ");
    const iso = releaseText.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const local = releaseText.match(/\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})\b/);
    if (local) return `${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}`;
    return "";
  }

  function context(forcedId = null) {
    const id = forcedId || imdbIds()[0];
    const tmdbId = host === "themoviedb.org" ? location.pathname.match(/^\/(?:movie|tv)\/(\d+)/)?.[1] : null;
    if (!id && !tmdbId) return null;
    return {
      imdbId: id || null,
      catalogId: id || tmdbId,
      mediaType: pageType(),
      title: title(),
      poster: document.querySelector('meta[property="og:image"]')?.content || ""
    };
  }

  async function availableCandidate() {
    const contexts = imdbIds().map((id) => context(id)).filter(Boolean);
    if (!contexts.length) {
      const current = context();
      if (current) contexts.push(current);
    }
    if (!contexts.length) return null;
    if (!candidatePromise) {
      candidatePromise = (async () => {
        let fallback = contexts[0] || null;
        for (const current of contexts) {
          const result = await chrome.runtime.sendMessage({ type: "check-playlatin", ...current }).catch(() => null);
          if (result?.available) return { ...current, ...result, title: current.title || result.title };
        }
        const pageTitle = title();
        const resolved = await chrome.runtime.sendMessage({ type: "resolve-imdb-title", title: pageTitle }).catch(() => []);
        for (const current of resolved || []) {
          const result = await chrome.runtime.sendMessage({ type: "check-playlatin", ...current }).catch(() => null);
          const resolvedCandidate = { ...current, ...result, poster: document.querySelector('meta[property="og:image"]')?.content || "" };
          if (!fallback) fallback = resolvedCandidate;
          if (result?.available) return resolvedCandidate;
        }
        return fallback ? { ...fallback, available: false } : null;
      })();
    }
    return candidatePromise;
  }

  function injectButton(candidate) {
    if (!candidate || document.getElementById("picknext-catalog-play")) return;
    const showListButton = host === "imdb.com" || host === "themoviedb.org" || host.endsWith("justwatch.com");
    const hostElement = document.createElement("div");
    hostElement.id = "picknext-catalog-play";
    hostElement.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483647";
    const root = hostElement.attachShadow({ mode: "open" });
    const actions = document.createElement("div");
    actions.className = "actions";
    const listButton = document.createElement("button");
    listButton.type = "button";
    listButton.className = "list";
    listButton.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.75 3.75h10.5a1 1 0 0 1 1 1v15.1l-6.25-3.7-6.25 3.7V4.75a1 1 0 0 1 1-1Z"/><path class="plus" d="M12 7v5M9.5 9.5h5"/></svg>`;
    let saved = false;
    const renderListState = () => {
      listButton.classList.toggle("saved", saved);
      listButton.setAttribute("aria-pressed", String(saved));
      listButton.setAttribute("aria-label", saved ? "Quitar de Mi lista" : "Agregar a Mi lista");
      listButton.title = saved ? "Quitar de Mi lista" : "Agregar a Mi lista";
    };
    renderListState();
    const listStateReady = chrome.runtime.sendMessage({ type: "get-favorites" }).then((items) => {
      saved = (items || []).some((item) => item.imdbId?.toLowerCase() === candidate.imdbId?.toLowerCase());
      renderListState();
    }).catch(() => {});
    const playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "play";
    const logo = document.createElement("img");
    logo.src = chrome.runtime.getURL("assets/picknext-icon.webp");
    logo.alt = "";
    const label = document.createElement("b");
    label.textContent = candidate.available ? "Reproducir en PickNext" : "Ver en PickNext";
    playButton.append(logo, label);
    const style = document.createElement("style");
    style.textContent = `.actions{display:flex;align-items:center;gap:7px}button{display:flex;align-items:center;justify-content:center;border:1px solid #ffffff22;color:#fff;box-shadow:0 7px 22px #0007;font:650 11px Inter,system-ui,sans-serif;cursor:pointer;transition:.18s}button:hover{transform:translateY(-1px)}button:active{transform:none}button:disabled{opacity:.72;cursor:wait}.play{gap:7px;border-radius:999px;padding:6px 11px 6px 7px;background:#ff314d}.play:hover{background:#ff4962}.list{width:36px;height:36px;padding:0;border-radius:11px;background:#11141c}.list:hover{border-color:#ff536b;background:#19151d}.list.saved{border-color:#ff536b;background:#ff314d}.list svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}.list.saved svg{fill:#fff;stroke:#fff}.list.saved .plus{display:none}img{display:block;width:22px;height:22px;border-radius:7px;object-fit:cover;box-shadow:0 1px 4px #0004}b{white-space:nowrap}`;
    listButton.addEventListener("click", async () => {
      await listStateReady;
      listButton.disabled = true;
      const result = saved
        ? await chrome.runtime.sendMessage({ type: "remove-favorite", contentId: candidate.imdbId.toLowerCase() }).catch(() => null)
        : await chrome.runtime.sendMessage({
            type: "save-favorite",
            media: {
              contentId: candidate.imdbId.toLowerCase(), imdbId: candidate.imdbId.toLowerCase(),
              title: candidate.title || title(), poster: candidate.poster || document.querySelector('meta[property="og:image"]')?.content || "",
              mediaType: candidate.mediaType || pageType(), pageUrl: location.href
            }
          }).catch(() => null);
      if (result?.ok) saved = !saved;
      listButton.disabled = false;
      renderListState();
    });
    playButton.addEventListener("click", async () => {
      if (!candidate.available) {
        await chrome.runtime.sendMessage({ type: "open-library", section: "calendar" }).catch(() => null);
        return;
      }
      playButton.disabled = true;
      playButton.querySelector("b").textContent = "Abriendo…";
      const result = await chrome.runtime.sendMessage({ type: "open-playlatin", ...candidate }).catch(() => null);
      if (!result?.ok) {
        playButton.disabled = false;
        playButton.querySelector("b").textContent = "No disponible";
        setTimeout(() => { playButton.querySelector("b").textContent = "Reproducir en PickNext"; }, 1800);
      }
    });
    if (showListButton) actions.append(listButton);
    actions.append(playButton);
    root.append(style, actions);
    document.documentElement.append(hostElement);
  }

  function injectReminderButton(playbackCandidate) {
    const isTitlePage = (host === "imdb.com" && /\/(?:title\/tt\d+|video\/vi\d+)/i.test(location.pathname))
      || (host === "themoviedb.org" && /^\/(?:movie|tv)\/\d+/i.test(location.pathname))
      || (host.endsWith("justwatch.com") && /\/(?:pelicula|serie|tv-show|movie)\//i.test(location.pathname))
      || (!/^(imdb\.com|themoviedb\.org)$/.test(host) && imdbIds().length > 0);
    const id = playbackCandidate?.imdbId || imdbIds()[0];
    const date = releaseDate();
    const releaseTime = date ? new Date(`${date}T23:59:59`).getTime() : 0;
    const futureRelease = releaseTime > Date.now();
    const unavailable = !playbackCandidate?.available;
    if (!isTitlePage || !id || (!futureRelease && !unavailable) || document.getElementById("picknext-reminder-button")) return;
    const reminderType = futureRelease ? "release" : "availability";
    const holder = document.createElement("div");
    holder.id = "picknext-reminder-button";
    holder.style.cssText = "position:fixed;top:54px;right:12px;z-index:2147483647";
    const root = holder.attachShadow({ mode: "open" });
    const button = document.createElement("button");
    button.type = "button";
    button.innerHTML = `<span aria-hidden="true">◷</span><b>${reminderType === "release" ? "Avisame del estreno" : "Avisame cuando esté"}</b>`;
    const style = document.createElement("style");
    style.textContent = `button{display:flex;align-items:center;gap:7px;border:1px solid #ff314d66;border-radius:999px;padding:6px 11px 6px 8px;background:#101218;color:#fff;box-shadow:0 7px 22px #0007;font:650 11px Inter,system-ui,sans-serif;cursor:pointer}button:hover{border-color:#ff314d;background:#181016}button:disabled{opacity:.72;cursor:wait}span{color:#ff536b;font-size:16px;line-height:20px}b{white-space:nowrap}`;
    button.addEventListener("click", async () => {
      button.disabled = true;
      button.querySelector("b").textContent = "Guardando…";
      const result = await chrome.runtime.sendMessage({
        type: "add-reminder",
        media: { imdbId: id, title: title(), poster: document.querySelector('meta[property="og:image"]')?.content || "", mediaType: pageType(), releaseDate: date, reminderType, pageUrl: location.href }
      }).catch(() => null);
      button.disabled = false;
      button.querySelector("b").textContent = result?.ok ? "En Quiero mirarlo" : "No se pudo guardar";
    });
    root.append(style, button);
    document.documentElement.append(holder);
  }

  async function initialize() {
    const candidate = await availableCandidate();
    injectButton(candidate);
    injectReminderButton(candidate);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type !== "get-catalog-candidate") return;
    availableCandidate().then(sendResponse);
    return true;
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
  const retry = new MutationObserver(() => {
    if (document.getElementById("picknext-catalog-play")) return retry.disconnect();
    if (context() && !candidatePromise) initialize();
  });
  retry.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => retry.disconnect(), 15000);
})();
