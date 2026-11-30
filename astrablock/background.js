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

const AGGRESSIVE_HOSTS = new Set([
  "repelishd.hair",
  "playlatinsrc.co",
  "dr0pstream.com",
  "dropload.io",
  "supervideo.tv",
  "doodstream.com",
  "mixdrop.co"
]);

const SAFE_PLAYER_HOSTS = new Set([
  "playlatinsrc.co",
  "dr0pstream.com",
  "dropload.io",
  "supervideo.tv",
  "doodstream.com",
  "mixdrop.co"
]);

const AD_HOST_PARTS = [
  "doubleclick", "googlesyndication", "googleadservices", "adservice", "popads",
  "popcash", "propellerads", "adsterra", "onclicka", "exoclick", "trafficjunky",
  "juicyads", "hilltopads", "clickadu", "revcontent", "taboola", "outbrain"
];

function hostname(url = "") {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

function matchesDomain(host, domains) {
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function isAggressive(host) {
  return matchesDomain(host, [...AGGRESSIVE_HOSTS]);
}

function isSuspicious(url = "") {
  if (!url || url === "about:blank") return true;
  const host = hostname(url);
  return AD_HOST_PARTS.some((part) => host.includes(part));
}

async function settings() {
  return chrome.storage.local.get(DEFAULTS);
}

async function isAllowed(host) {
  const { allowedSites } = await settings();
  return matchesDomain(host, allowedSites);
}

async function incrementStat(kind, amount = 1) {
  const key = `stats:${kind}`;
  const data = await chrome.storage.local.get({ [key]: 0, "stats:total": 0 });
  const total = data["stats:total"] + amount;
  await chrome.storage.local.set({ [key]: data[key] + amount, "stats:total": total });
  await chrome.action.setBadgeText({ text: total ? (total > 9999 ? "9k+" : String(total)) : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#7c3aed" });
}

async function applyRulesetState(enabled) {
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: enabled ? ["ad_rules"] : [],
    disableRulesetIds: enabled ? [] : ["ad_rules"]
  });
}

async function rebuildSiteExceptions() {
  const { enabled, allowedSites } = await settings();
  const current = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = current.map((rule) => rule.id);
  const addRules = [];

  if (enabled) {
    allowedSites.slice(0, 100).forEach((domain, index) => {
      addRules.push({
        id: 10000 + index,
        priority: 10000,
        action: { type: "allowAllRequests" },
        condition: { initiatorDomains: [domain], resourceTypes: ["main_frame", "sub_frame"] }
      });
    });
  }

  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
}

async function initialize() {
  const current = await chrome.storage.local.get(DEFAULTS);
  await chrome.storage.local.set(current);
  await applyRulesetState(current.enabled);
  await rebuildSiteExceptions();
  await chrome.action.setBadgeText({
    text: current["stats:total"] ? (current["stats:total"] > 9999 ? "9k+" : String(current["stats:total"])) : ""
  });
  await chrome.action.setBadgeBackgroundColor({ color: "#7c3aed" });
}

chrome.runtime.onInstalled.addListener(initialize);
chrome.runtime.onStartup.addListener(initialize);

chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, tabId, url }) => {
  const config = await settings();
  if (!config.enabled || !config.blockPopups) return;

  try {
    const source = await chrome.tabs.get(sourceTabId);
    const sourceHost = hostname(source.url);
    const targetHost = hostname(url);
    if (!sourceHost || await isAllowed(sourceHost)) return;

    const aggressivePopup = isAggressive(sourceHost)
      && (!targetHost || !matchesDomain(targetHost, [...SAFE_PLAYER_HOSTS, sourceHost]));
    if (aggressivePopup || isSuspicious(url)) {
      await chrome.tabs.remove(tabId);
      await incrementStat("popups");
    }
  } catch {
    // La pestaña ya fue cerrada o dejó de existir.
  }
});

if (chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(() => incrementStat("network"));
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "cosmetic-block") {
    incrementStat("cosmetic", Math.max(1, Number(message.count) || 1));
    return;
  }

  if (message.type === "get-settings") {
    settings().then(sendResponse);
    return true;
  }

  if (message.type === "update-settings") {
    (async () => {
      await chrome.storage.local.set(message.changes || {});
      const config = await settings();
      await applyRulesetState(config.enabled);
      await rebuildSiteExceptions();
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: "settings-changed" })));
      sendResponse(config);
    })();
    return true;
  }

  if (message.type === "reset-stats") {
    (async () => {
      await chrome.storage.local.set({
        "stats:total": 0,
        "stats:network": 0,
        "stats:popups": 0,
        "stats:cosmetic": 0
      });
      await chrome.action.setBadgeText({ text: "" });
      sendResponse({ ok: true });
    })();
    return true;
  }
});

chrome.runtime.onMessageExternal.addListener((message, _sender, sendResponse) => {
  if (message.type === "get-settings") {
    settings().then(sendResponse);
    return true;
  }
  if (message.type === "update-settings") {
    (async () => {
      await chrome.storage.local.set(message.changes || {});
      const config = await settings();
      await applyRulesetState(config.enabled);
      await rebuildSiteExceptions();
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: "settings-changed" })));
      sendResponse(config);
    })();
    return true;
  }
});
