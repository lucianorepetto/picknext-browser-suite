(() => {
  const EXACT_AD_PHRASES = [
    "ad blocker unlimited",
    "añadir a chrome",
    "extensión recomendada",
    "saltar los anuncios de youtube",
    "bloquear anuncios"
  ];

  const AGGRESSIVE_HOSTS = [
    "repelishd.hair", "playlatinsrc.co", "dr0pstream.com", "dropload.io",
    "supervideo.tv", "doodstream.com", "mixdrop.co"
  ];

  const AD_HOST_PARTS = [
    "doubleclick", "googlesyndication", "googleadservices", "adservice", "popads",
    "popcash", "propellerads", "adsterra", "onclicka", "exoclick", "trafficjunky",
    "juicyads", "hilltopads", "clickadu", "revcontent", "taboola", "outbrain"
  ];

  const SAFE_TAGS = new Set(["VIDEO", "AUDIO", "SOURCE", "TRACK"]);
  let config = null;
  let observer = null;
  let scanQueued = false;

  const host = location.hostname.toLowerCase();
  const matchesDomain = (domain) => host === domain || host.endsWith(`.${domain}`);
  const aggressive = AGGRESSIVE_HOSTS.some(matchesDomain);

  function normalize(value = "") {
    return value.toLowerCase().replace(/\s+/g, " ").trim();
  }

  function siteAllowed() {
    return (config?.allowedSites || []).some(matchesDomain);
  }

  function hasMedia(node) {
    return SAFE_TAGS.has(node.tagName) || Boolean(node.querySelector?.("video, audio, source, track"));
  }

  function suspiciousUrl(value = "") {
    try {
      const target = new URL(value, location.href);
      return AD_HOST_PARTS.some((part) => target.hostname.includes(part));
    } catch { return false; }
  }

  function looksLikeKnownAd(node) {
    if (!(node instanceof Element) || hasMedia(node)) return false;
    const text = normalize(node.innerText || node.textContent || "");
    if (!text || text.length > 2200) return false;
    if (EXACT_AD_PHRASES.some((phrase) => text.includes(phrase))) return true;

    const iframe = node.matches("iframe") ? node : node.querySelector("iframe");
    return Boolean(iframe && suspiciousUrl(iframe.src));
  }

  function safeRemovalTarget(node) {
    let target = node;
    for (let depth = 0; depth < 4 && target.parentElement; depth += 1) {
      if (hasMedia(target)) return null;
      const style = getComputedStyle(target);
      const rect = target.getBoundingClientRect();
      const overlay = (style.position === "fixed" || style.position === "absolute")
        && rect.width >= Math.min(320, innerWidth * 0.35)
        && rect.height >= Math.min(180, innerHeight * 0.25);
      if (overlay) return target;
      target = target.parentElement;
    }
    return node;
  }

  function removeAd(node) {
    if (!looksLikeKnownAd(node)) return 0;
    const target = safeRemovalTarget(node);
    if (!target || hasMedia(target)) return 0;

    if (location.href === "about:srcdoc") {
      try {
        if (window.frameElement && !hasMedia(window.frameElement.parentElement)) {
          window.frameElement.remove();
          return 1;
        }
      } catch {
        // En marcos aislados se elimina solamente el contenido detectado.
      }
    }

    target.remove();
    document.documentElement.style.removeProperty("overflow");
    document.body?.style.removeProperty("overflow");
    return 1;
  }

  function scan(root = document) {
    if (!config?.enabled || !config.cosmeticFiltering || siteAllowed()) return;
    let count = 0;
    const selector = "iframe, aside, dialog, [role='dialog'], [class*='modal'], [class*='popup'], [id*='modal'], [id*='popup']";
    const candidates = root instanceof Element
      ? [root, ...root.querySelectorAll(selector)]
      : [...document.querySelectorAll(selector)];

    for (const candidate of candidates.slice(0, aggressive ? 140 : 70)) count += removeAd(candidate);
    if (count) chrome.runtime.sendMessage({ type: "cosmetic-block", count });
  }

  function queueScan(root) {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(() => {
      scanQueued = false;
      scan(root);
    });
  }

  function onClick(event) {
    if (!config?.enabled || !config.blockPopups || siteAllowed()) return;
    const link = event.target.closest?.("a[href]");
    if (!link || !suspiciousUrl(link.href)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    chrome.runtime.sendMessage({ type: "cosmetic-block", count: 1 });
  }

  function startObserver() {
    observer?.disconnect();
    if (!config?.enabled || !config.cosmeticFiltering || siteAllowed()) return;
    scan();
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) queueScan(node);
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  async function loadSettings() {
    try {
      config = await chrome.runtime.sendMessage({ type: "get-settings" });
      startObserver();
    } catch {
      observer?.disconnect();
    }
  }

  document.addEventListener("click", onClick, true);
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "settings-changed") loadSettings();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", loadSettings, { once: true });
  } else {
    loadSettings();
  }
})();
