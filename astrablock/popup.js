const DEFAULTS = {
  enabled: true,
  blockPopups: true,
  cosmeticFiltering: true,
  allowedSites: [],
  "stats:total": 0,
  "stats:network": 0,
  "stats:popups": 0,
  "stats:cosmetic": 0
};

const number = (value) => Number(value || 0).toLocaleString("es-AR");

async function activeHost() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try { return new URL(tab.url).hostname.toLowerCase(); } catch { return ""; }
}

function domainMatches(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

async function update(changes) {
  return chrome.runtime.sendMessage({ type: "update-settings", changes });
}

function renderStatus(enabled, siteProtected) {
  document.body.classList.toggle("disabled", !enabled);
  document.getElementById("statusText").textContent = enabled ? "Protección activa" : "Protección pausada";
  const siteState = document.querySelector(".site-state");
  siteState.classList.toggle("off", !enabled || !siteProtected);
  document.getElementById("siteLabel").textContent = !enabled ? "Protección pausada" : (siteProtected ? "Sitio protegido" : "Sitio permitido");
}

async function init() {
  const data = await chrome.storage.local.get(DEFAULTS);
  const host = await activeHost();
  const siteProtected = host ? !data.allowedSites.some((domain) => domainMatches(host, domain)) : false;

  document.getElementById("totalBlocked").textContent = number(data["stats:total"]);
  document.getElementById("networkBlocked").textContent = number(data["stats:network"]);
  document.getElementById("popupBlocked").textContent = number(data["stats:popups"]);
  document.getElementById("cosmeticBlocked").textContent = number(data["stats:cosmetic"]);
  document.getElementById("currentHost").textContent = host || "Página no compatible";

  for (const key of ["enabled", "blockPopups", "cosmeticFiltering"]) {
    const input = document.getElementById(key);
    input.checked = data[key];
    input.addEventListener("change", async () => {
      const next = await update({ [key]: input.checked });
      renderStatus(next.enabled, document.getElementById("siteProtection").checked);
    });
  }

  const siteInput = document.getElementById("siteProtection");
  siteInput.checked = siteProtected;
  siteInput.disabled = !host;
  siteInput.addEventListener("change", async () => {
    const fresh = await chrome.storage.local.get({ allowedSites: [] });
    const allowed = new Set(fresh.allowedSites);
    if (siteInput.checked) allowed.delete(host); else allowed.add(host);
    await update({ allowedSites: [...allowed] });
    renderStatus(document.getElementById("enabled").checked, siteInput.checked);
  });

  document.getElementById("resetStats").addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "reset-stats" });
    for (const id of ["totalBlocked", "networkBlocked", "popupBlocked", "cosmeticBlocked"]) {
      document.getElementById(id).textContent = "0";
    }
  });

  renderStatus(data.enabled, siteProtected);
}

init();
