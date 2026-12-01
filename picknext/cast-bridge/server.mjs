import http from "node:http";
import dgram from "node:dgram";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { existsSync, createReadStream } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import ffmpegPath from "ffmpeg-static";
import { WebSocketServer } from "ws";
import castv2 from "castv2-client";
import { Bonjour } from "bonjour-service";

const { Client: CastClient, DefaultMediaReceiver } = castv2;

const PORT = 39877;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LIVE = path.join(ROOT, ".runtime", "live");
const DEVICE_CACHE = path.join(ROOT, ".runtime", "device.json");
const DEVICES_CACHE = path.join(ROOT, ".runtime", "devices.json");
const DISCOVERY_TTL = 30_000;
const sessions = new Map();
const proxySources = new Map();
const sourceDurations = new Map();
let activeEncoder = null;
let directStreamConfig = null;
let lastEncoderError = "";
let lastMediaRequest = {};
let lastDevice = null;
let activeProtocol = "dlna";
let activeGoogleClient = null;
let activeGooglePlayer = null;
let lastDevices = [];
let activeStartTime = 0;
let activeDuration = 0;
let activeRemux = false;
let activeDevice = null;
let activeAirPlaySession = "";
let lastDiscoveryAt = 0;
let discoveryPromise = null;

function isLoopback(address = "") {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function localIp() {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) if (entry.family === "IPv4" && !entry.internal) return entry.address;
  }
  return "127.0.0.1";
}

function xmlValue(xml, tag) {
  return xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1]?.trim() || "";
}

async function describe(location) {
  try {
    const response = await fetch(location, { signal: AbortSignal.timeout(2500) });
    const xml = await response.text();
    const services = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)];
    const av = services.map((match) => match[1]).find((value) => /AVTransport:1/i.test(value));
    const rendering = services.map((match) => match[1]).find((value) => /RenderingControl:1/i.test(value));
    if (!av) return null;
    return {
      location,
      name: xmlValue(xml, "friendlyName") || "Samsung TV",
      manufacturer: xmlValue(xml, "manufacturer"),
      controlUrl: new URL(xmlValue(av, "controlURL"), location).href,
      renderingControlUrl: rendering ? new URL(xmlValue(rendering, "controlURL"), location).href : ""
    };
  } catch { return null; }
}

async function discover(timeout = 2200) {
  const locations = new Set();
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  const message = Buffer.from([
    "M-SEARCH * HTTP/1.1", "HOST: 239.255.255.250:1900", 'MAN: "ssdp:discover"',
    "MX: 2", "ST: urn:schemas-upnp-org:device:MediaRenderer:1", "", ""
  ].join("\r\n"));
  socket.on("message", (data) => {
    const location = data.toString().match(/^LOCATION:\s*(.+)$/im)?.[1]?.trim();
    if (location) locations.add(location);
  });
  await new Promise((resolve) => {
    socket.bind(() => socket.send(message, 1900, "239.255.255.250"));
    setTimeout(resolve, timeout);
  });
  socket.close();
  const devices = (await Promise.all([...locations].map(describe))).filter(Boolean);
  const sorted = devices.sort((a, b) => Number(/samsung/i.test(b.manufacturer)) - Number(/samsung/i.test(a.manufacturer)));
  if (sorted[0]) {
    lastDevice = sorted[0];
    await fs.mkdir(path.dirname(DEVICE_CACHE), { recursive: true });
    await fs.writeFile(DEVICE_CACHE, JSON.stringify(lastDevice)).catch(() => {});
  }
  if (!lastDevice) {
    lastDevice = JSON.parse(await fs.readFile(DEVICE_CACHE, "utf8").catch(() => "null"));
  }
  if (!sorted.length && lastDevice?.location) {
    const refreshed = await describe(lastDevice.location);
    if (refreshed) {
      lastDevice = refreshed;
      return [refreshed];
    }
  }
  return sorted;
}

async function cachedDevice() {
  if (lastDevice?.controlUrl) return lastDevice;
  lastDevice = JSON.parse(await fs.readFile(DEVICE_CACHE, "utf8").catch(() => "null"));
  return lastDevice?.controlUrl ? lastDevice : null;
}

function dlnaDevice(device) {
  if (!device) return null;
  const host = new URL(device.location || device.controlUrl).hostname;
  return { ...device, id: `dlna:${host}`, protocol: "dlna", type: /samsung/i.test(`${device.manufacturer} ${device.name}`) ? "Samsung TV" : "Smart TV", host };
}

async function discoverGoogleCast(timeout = 1800) {
  const found = new Map();
  const bonjour = new Bonjour({}, () => {});
  const browser = bonjour.find({ type: "googlecast" }, (service) => {
    const host = (service.addresses || []).find((address) => /^\d+\.\d+\.\d+\.\d+$/.test(address));
    if (!host) return;
    const name = service.txt?.fn || service.name || "Google Cast";
    found.set(host, {
      id: `googlecast:${host}`,
      protocol: "googlecast",
      type: /android|tv/i.test(`${service.txt?.md || ""} ${name}`) ? "Android TV" : "Chromecast",
      name,
      model: service.txt?.md || "Google Cast",
      host,
      port: Number(service.port) || 8009
    });
  });
  await new Promise((resolve) => setTimeout(resolve, timeout));
  browser.stop();
  bonjour.destroy();
  return [...found.values()];
}

async function discoverAirPlay(timeout = 1400) {
  const found = new Map();
  const bonjour = new Bonjour({}, () => {});
  const browser = bonjour.find({ type: "airplay" }, (service) => {
    const host = (service.addresses || []).find((address) => /^\d+\.\d+\.\d+\.\d+$/.test(address));
    if (!host) return;
    const model = service.txt?.model || service.txt?.am || "AirPlay";
    const name = service.name || service.txt?.fn || "AirPlay TV";
    found.set(host, {
      id: `airplay:${host}`,
      protocol: "airplay",
      type: /apple/i.test(`${model} ${name}`) ? "Apple TV" : "AirPlay TV",
      name,
      model,
      host,
      port: Number(service.port) || 7000
    });
  });
  await new Promise((resolve) => setTimeout(resolve, timeout));
  browser.stop();
  bonjour.destroy();
  return [...found.values()];
}

function deviceScore(device) {
  const label = `${device.manufacturer || ""} ${device.model || ""} ${device.name || ""}`;
  if (device.protocol === "dlna" && /samsung|lg/i.test(label)) return 120;
  if (device.protocol === "googlecast") return 110;
  if (device.protocol === "airplay" && /apple/i.test(label)) return 105;
  if (device.protocol === "airplay") return 80;
  return 70;
}

function dedupeDevices(devices) {
  const byHost = new Map();
  for (const device of devices.filter(Boolean)) {
    const previous = byHost.get(device.host);
    if (!previous || deviceScore(device) > deviceScore(previous)) byHost.set(device.host, device);
  }
  return [...byHost.values()].sort((a, b) => deviceScore(b) - deviceScore(a));
}

async function loadDevicesCache() {
  if (lastDevices.length) return lastDevices;
  const cached = JSON.parse(await fs.readFile(DEVICES_CACHE, "utf8").catch(() => "[]"));
  if (Array.isArray(cached)) lastDevices = cached;
  return lastDevices;
}

async function refreshDevices() {
  const cached = dlnaDevice(await cachedDevice());
  const [dlna, googlecast, airplay] = await Promise.all([
    discover(900).catch(() => []),
    discoverGoogleCast(1000).catch(() => []),
    discoverAirPlay(1000).catch(() => [])
  ]);
  const devices = [...dlna.map(dlnaDevice), ...googlecast, ...airplay].filter(Boolean);
  if (cached && !devices.some((device) => device.id === cached.id)) devices.unshift(cached);
  lastDevices = dedupeDevices(devices);
  lastDiscoveryAt = Date.now();
  await fs.mkdir(path.dirname(DEVICES_CACHE), { recursive: true });
  await fs.writeFile(DEVICES_CACHE, JSON.stringify(lastDevices)).catch(() => {});
  return lastDevices;
}

async function discoverDevices(force = false) {
  await loadDevicesCache();
  if (!force && lastDevices.length && Date.now() - lastDiscoveryAt < DISCOVERY_TTL) return lastDevices;
  if (!force && lastDevices.length) {
    if (!discoveryPromise) discoveryPromise = refreshDevices().finally(() => { discoveryPromise = null; });
    return lastDevices;
  }
  if (!discoveryPromise) discoveryPromise = refreshDevices().finally(() => { discoveryPromise = null; });
  return discoveryPromise;
}

function escapeXml(value) {
  return value.replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[char]));
}

function unpackJavascriptPacker(html) {
  const match = [...html.matchAll(/eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('((?:\\.|[^'])*)',(\d+),(\d+),'((?:\\.|[^'])*)'\.split\('\|'\)/g)][0];
  if (!match) return "";
  const unescape = (value) => value.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\\//g, "/").replace(/\\\\/g, "\\");
  let payload = unescape(match[1]);
  const base = Number(match[2]);
  const count = Number(match[3]);
  const words = unescape(match[4]).split("|");
  for (let index = count - 1; index >= 0; index--) {
    if (words[index]) payload = payload.replace(new RegExp(`\\b${index.toString(base)}\\b`, "g"), words[index]);
  }
  return payload;
}

async function resolveFreshMixdrop(imdbId, language = "latino", mediaType = "movie", seasonNumber = 1, episodeNumber = 1) {
  if (!/^tt\d{7,10}$/i.test(imdbId || "")) return "";
  const isSeries = /series|tv|episode/i.test(mediaType || "");
  const pageUrl = `https://playlatinsrc.co/${isSeries ? "serial" : "movie"}/${imdbId}?lang=latino&_picknext=${Date.now()}`;
  const pageResponse = await fetch(pageUrl, { signal: AbortSignal.timeout(9000) });
  if (!pageResponse.ok) return "";
  const html = await pageResponse.text();
  const token = html.match(/token:\s*["']([^"']+)["']/i)?.[1];
  if (!token) return "";
  const sourceResponse = await fetch("https://playlatinsrc.co/api/embed-links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: isSeries ? "tv" : "movie", id: imdbId, token }),
    signal: AbortSignal.timeout(12000)
  });
  if (!sourceResponse.ok) return "";
  const data = await sourceResponse.json();
  const season = (data.tv?.seasons || []).find((item) => Number(item.number ?? item.season ?? item.season_number) === Number(seasonNumber));
  const episode = (season?.episodes || []).find((item) => Number(item.number ?? item.episode ?? item.episode_number) === Number(episodeNumber));
  const sources = isSeries ? (episode?.sources || []) : (data.sources || []);
  const preferred = sources.find((item) => /mixdrop|mxdrop/i.test(`${item.name} ${item.url}`) && String(item.version || "").toLowerCase() === String(language || "latino").toLowerCase())
    || sources.find((item) => /mixdrop|mxdrop/i.test(`${item.name} ${item.url}`));
  if (!preferred?.url) return "";
  const embedUrl = new URL(preferred.url);
  embedUrl.searchParams.set("_picknext", String(Date.now()));
  const embedResponse = await fetch(embedUrl, { signal: AbortSignal.timeout(10000) });
  if (!embedResponse.ok) return "";
  const unpacked = unpackJavascriptPacker(await embedResponse.text());
  const raw = unpacked.match(/MDCore\.wurl\s*=\s*["']([^"']+)/i)?.[1];
  return raw ? new URL(raw, embedUrl).href : "";
}

async function soap(device, action, body) {
  const envelope = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">${body}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(device.controlUrl, {
    method: "POST",
    headers: { "Content-Type": 'text/xml; charset="utf-8"', SOAPAction: `"urn:schemas-upnp-org:service:AVTransport:1#${action}"` },
    body: envelope,
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error(`DLNA ${action}: ${response.status}`);
  return response.text();
}

async function renderingSoap(device, action, body) {
  if (!device?.renderingControlUrl && device?.location) {
    const refreshed = await describe(device.location);
    if (refreshed) Object.assign(device, refreshed);
  }
  if (!device?.renderingControlUrl) throw new Error("Esta TV no expone control de volumen");
  const envelope = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:RenderingControl:1">${body}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(device.renderingControlUrl, {
    method: "POST",
    headers: { "Content-Type": 'text/xml; charset="utf-8"', SOAPAction: `"urn:schemas-upnp-org:service:RenderingControl:1#${action}"` },
    body: envelope,
    signal: AbortSignal.timeout(4000)
  });
  if (!response.ok) throw new Error(`Volumen de TV: ${response.status}`);
  return response.text();
}

async function getActiveVolume() {
  if (activeProtocol === "dlna" && activeDevice) {
    const xml = await renderingSoap(activeDevice, "GetVolume", "<InstanceID>0</InstanceID><Channel>Master</Channel>");
    return Number(xmlValue(xml, "CurrentVolume"));
  }
  return null;
}

async function setActiveVolume(value) {
  const volume = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  if (activeProtocol === "dlna" && activeDevice) {
    await renderingSoap(activeDevice, "SetVolume", `<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>${volume}</DesiredVolume>`);
    return volume;
  }
  if (activeProtocol === "googlecast" && activeGoogleClient) {
    await new Promise((resolve, reject) => activeGoogleClient.setVolume({ level: volume / 100 }, (error) => error ? reject(error) : resolve()));
    return volume;
  }
  if (activeProtocol === "airplay" && activeDevice) {
    await airPlayRequest(activeDevice, "/volume", { method: "POST", headers: { "Content-Type": "text/parameters" }, body: `volume: ${volume / 100}\n` });
    return volume;
  }
  throw new Error("No hay una TV reproduciendo");
}

function dlnaTime(seconds = 0) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor(value % 3600 / 60);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

function dlnaSeconds(value = "") {
  const parts = String(value).split(":").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return 0;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

async function tvProgress(device) {
  const xml = await soap(device, "GetPositionInfo", "<InstanceID>0</InstanceID>");
  return {
    currentTime: dlnaSeconds(xmlValue(xml, "RelTime")),
    duration: dlnaSeconds(xmlValue(xml, "TrackDuration"))
  };
}

async function cast(device, mediaUrl, contentType = "application/vnd.apple.mpegurl", protocolInfo = "", mediaInfo = {}) {
  const url = escapeXml(mediaUrl);
  const advertisedProtocol = protocolInfo || `http-get:*:${contentType}:*`;
  const duration = Number(mediaInfo.duration) > 0 ? ` duration="${dlnaTime(mediaInfo.duration)}.000"` : "";
  const size = Number(mediaInfo.size) > 0 ? ` size="${Math.floor(mediaInfo.size)}"` : "";
  const metadata = escapeXml(`<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>PickNext</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="${advertisedProtocol}"${duration}${size}>${mediaUrl}</res></item></DIDL-Lite>`);
  await soap(device, "Stop", "<InstanceID>0</InstanceID>").catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 80));
  await soap(device, "SetAVTransportURI", `<InstanceID>0</InstanceID><CurrentURI>${url}</CurrentURI><CurrentURIMetaData>${metadata}</CurrentURIMetaData>`);
  await soap(device, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
  const startTime = Math.max(0, Number(mediaInfo.startTime) || 0);
  if (startTime > 1) {
    let seekError = null;
    for (let attempt = 0; attempt < 7; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 900 : 600));
      try {
        await soap(device, "Seek", `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${dlnaTime(startTime)}</Target>`);
        seekError = null;
        break;
      } catch (error) {
        seekError = error;
      }
    }
    if (seekError) throw seekError;
    await soap(device, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>").catch(() => {});
  }
}

async function prepareLive() {
  if (activeEncoder && !activeEncoder.killed) activeEncoder.kill();
  activeEncoder = null;
  if (directStreamConfig?.sourceToken) proxySources.delete(directStreamConfig.sourceToken);
  directStreamConfig = null;
  await fs.rm(LIVE, { recursive: true, force: true });
  await fs.mkdir(LIVE, { recursive: true });
}

function audioGainValue(value = 100) {
  return Math.max(100, Math.min(250, Number(value) || 100));
}

function audioFilter(value = 100) {
  const gain = audioGainValue(value) / 100;
  if (gain <= 1) return "anull";
  return `volume=${gain.toFixed(2)},alimiter=limit=0.98`;
}

function outputArgs(audioGain = 100) {
  return [...transcodeArgs(audioGain),
    "-f", "hls", "-hls_time", "2", "-hls_list_size", "12", "-hls_delete_threshold", "4",
    "-hls_flags", "delete_segments+omit_endlist",
    "-hls_segment_filename", path.join(LIVE, "segment-%06d.ts"), path.join(LIVE, "index.m3u8")
  ];
}

function transcodeArgs(audioGain = 100) {
  return [
    "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast",
    "-profile:v", "main", "-level", "4.0", "-pix_fmt", "yuv420p", "-vf", "scale=min(1280\\,iw):-2",
    "-b:v", "5000k", "-maxrate", "6000k", "-bufsize", "12000k", "-g", "48", "-keyint_min", "48",
    "-sc_threshold", "0", "-force_key_frames", "expr:gte(t,n_forced*2)",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-af", audioFilter(audioGain)
  ];
}

function startEncoder(ws, session) {
  const args = [
    "-hide_banner", "-loglevel", "warning", "-fflags", "+genpts+nobuffer", "-i", "pipe:0",
    ...outputArgs(session.audioGain)
  ];
  const ffmpeg = spawn(ffmpegPath, args, { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
  activeEncoder = ffmpeg;
  ffmpeg.stderr.on("data", (chunk) => console.error(`[FFmpeg] ${String(chunk).trim()}`));
  ws.on("message", (data) => { if (!ffmpeg.stdin.destroyed) ffmpeg.stdin.write(data); });
  ws.on("close", () => ffmpeg.stdin.end());
  ffmpeg.on("exit", () => { if (ws.readyState === 1) ws.close(); });

  const playlist = path.join(LIVE, "index.m3u8");
  const timer = setInterval(async () => {
    if (!existsSync(playlist)) return;
    clearInterval(timer);
    try {
      const url = `http://${localIp()}:${PORT}/live/index.m3u8`;
      const localUrl = `http://127.0.0.1:${PORT}/live/index.m3u8`;
      if (session.device) await cast(session.device, url);
      ws.send(JSON.stringify({ type: "ready", url, localUrl, device: session.device?.name || null, bufferSeconds: 24 }));
    } catch (error) {
      ws.send(JSON.stringify({ type: "cast-error", message: error.message }));
    }
  }, 500);
  ffmpeg.on("exit", () => clearInterval(timer));
}

async function waitForPlaylist(ffmpeg, timeout = 25000) {
  const playlist = path.join(LIVE, "index.m3u8");
  const startedAt = Date.now();
  while (!existsSync(playlist)) {
    if (ffmpeg.exitCode != null) throw new Error("El codificador se detuvo antes de crear el buffer");
    if (Date.now() - startedAt > timeout) throw new Error("El buffer de video tardó demasiado");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return playlist;
}

async function waitForHlsBuffer(ffmpeg, minimumSegments = 3, timeout = 30000) {
  const startedAt = Date.now();
  while (true) {
    if (ffmpeg.exitCode != null) throw new Error("El codificador se detuvo antes de crear el buffer");
    const files = await fs.readdir(LIVE).catch(() => []);
    if (files.filter((name) => name.endsWith(".ts")).length >= minimumSegments && files.includes("index.m3u8")) return;
    if (Date.now() - startedAt > timeout) throw new Error("El buffer de video tardó demasiado");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function prepareSource(mediaUrl, startTime = 0, duration = 0, audioGain = 100) {
  await prepareLive();
  const sourceToken = randomBytes(24).toString("hex");
  proxySources.set(sourceToken, mediaUrl);
  sourceDurations.set(sourceToken, Number(duration) || 0);
  const proxyUrl = `http://127.0.0.1:${PORT}/source/${sourceToken}`;
  directStreamConfig = { proxyUrl, sourceToken, startTime: Math.max(0, Number(startTime) || 0), audioGain: audioGainValue(audioGain) };
  const url = `http://${localIp()}:${PORT}/media/${sourceToken}.mp4`;
  const probe = await fetch(mediaUrl, {
    headers: { Referer: "https://mxdrop.to/", Origin: "https://mxdrop.to", Range: "bytes=0-0" },
    signal: AbortSignal.timeout(3500)
  });
  if (!probe.ok) {
    await probe.body?.cancel();
    throw new Error(`La fuente remota rechazó el video (${probe.status})`);
  }
  const size = Number(probe.headers.get("content-range")?.match(/\/(\d+)$/)?.[1] || probe.headers.get("content-length")) || 0;
  await probe.body?.cancel();
  return { url, size, sourceToken };
}

async function startSourceCast(device, mediaUrl, startTime = 0, duration = 0, audioGain = 100) {
  await closeGoogleCast();
  const { url, size } = await prepareSource(mediaUrl, startTime, duration, audioGain);
  const resumeAt = Math.max(0, Number(startTime) || 0);
  activeStartTime = resumeAt;
  activeDuration = Math.max(0, Number(duration) || 0);
  activeRemux = resumeAt > 1 || audioGainValue(audioGain) > 100;
  const castUrl = activeRemux ? `http://${localIp()}:${PORT}/live/stream.ts` : url;
  const contentType = activeRemux ? "video/mpeg" : "video/mp4";
  const protocolInfo = activeRemux
    ? "http-get:*:video/mpeg:DLNA.ORG_PN=AVC_TS_MP_HD_AAC_ISO;DLNA.ORG_OP=00;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=ED100000000000000000000000000000"
    : "http-get:*:video/mp4:DLNA.ORG_OP=11;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=ED100000000000000000000000000000";
  await cast(device, castUrl, contentType, protocolInfo, {
    duration: activeRemux ? Math.max(0, activeDuration - resumeAt) : activeDuration,
    size: activeRemux ? 0 : size
  });
  activeProtocol = "dlna";
  activeDevice = device;
  return { url: castUrl, device: device.name, bufferSeconds: 0, startTime: resumeAt };
}

async function closeGoogleCast() {
  try { activeGooglePlayer?.stop?.(() => {}); } catch {}
  try { activeGoogleClient?.close?.(); } catch {}
  activeGooglePlayer = null;
  activeGoogleClient = null;
}

async function startGoogleCast(device, mediaUrl, startTime = 0, duration = 0, title = "PickNext", audioGain = 100) {
  const prepared = await prepareSource(mediaUrl, startTime, duration, audioGain);
  const boosted = audioGainValue(audioGain) > 100;
  const url = boosted ? `http://${localIp()}:${PORT}/live/stream.ts` : prepared.url;
  await closeGoogleCast();
  const client = new CastClient();
  const player = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Google Cast no respondió")), 8000);
    client.on("error", (error) => { clearTimeout(timer); reject(error); });
    client.connect(device.host, () => {
      client.launch(DefaultMediaReceiver, (error, receiver) => {
        clearTimeout(timer);
        if (error) reject(error); else resolve(receiver);
      });
    });
  });
  await new Promise((resolve, reject) => {
    player.load({
      contentId: url,
      contentType: boosted ? "video/mp2t" : "video/mp4",
      streamType: "BUFFERED",
      metadata: { type: 0, metadataType: 0, title }
    }, { autoplay: true, currentTime: boosted ? 0 : Math.max(0, Number(startTime) || 0) }, (error) => error ? reject(error) : resolve());
  });
  activeGoogleClient = client;
  activeGooglePlayer = player;
  activeProtocol = "googlecast";
  activeDevice = device;
  activeStartTime = Math.max(0, Number(startTime) || 0);
  activeDuration = Math.max(0, Number(duration) || 0);
  activeRemux = boosted;
  return { url, device: device.name, bufferSeconds: 0 };
}

async function googleCastProgress() {
  if (!activeGooglePlayer) return { currentTime: 0, duration: 0 };
  return new Promise((resolve, reject) => activeGooglePlayer.getStatus((error, status) => error ? reject(error) : resolve({
    currentTime: (activeRemux ? activeStartTime : 0) + (Number(status?.currentTime) || 0),
    duration: Number(status?.media?.duration) || 0,
    state: status?.playerState || ""
  })));
}

async function airPlayRequest(device, pathname, options = {}) {
  const response = await fetch(`http://${device.host}:${device.port || 7000}${pathname}`, {
    ...options,
    headers: {
      "User-Agent": "MediaControl/1.0",
      "X-Apple-Session-ID": activeAirPlaySession,
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(options.timeout || 5000)
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error("La TV requiere autorizar PickNext en AirPlay");
    throw new Error(`AirPlay respondiÃ³ ${response.status}`);
  }
  return response;
}

async function startAirPlay(device, mediaUrl, startTime = 0, duration = 0, audioGain = 100) {
  const prepared = await prepareSource(mediaUrl, startTime, duration, audioGain);
  const boosted = audioGainValue(audioGain) > 100;
  const url = boosted ? `http://${localIp()}:${PORT}/live/stream.ts` : prepared.url;
  await closeGoogleCast();
  activeAirPlaySession = randomBytes(16).toString("hex");
  const total = Math.max(0, Number(duration) || 0);
  const resumeAt = Math.max(0, Number(startTime) || 0);
  const position = boosted ? 0 : (total > 0 ? Math.min(0.999, resumeAt / total) : 0);
  await airPlayRequest(device, "/play", {
    method: "POST",
    headers: { "Content-Type": "text/parameters" },
    body: `Content-Location: ${url}\nStart-Position: ${position}\n`
  });
  activeProtocol = "airplay";
  activeDevice = device;
  activeStartTime = resumeAt;
  activeDuration = total;
  activeRemux = boosted;
  return { url, device: device.name, bufferSeconds: 0, startTime: resumeAt };
}

async function airPlayProgress() {
  if (!activeDevice) return { currentTime: 0, duration: activeDuration };
  const response = await airPlayRequest(activeDevice, "/scrub", { method: "GET" });
  const value = await response.text();
  return {
    currentTime: (activeRemux ? activeStartTime : 0) + (Number(value.match(/position:\s*([\d.]+)/i)?.[1]) || 0),
    duration: Number(value.match(/duration:\s*([\d.]+)/i)?.[1]) || activeDuration,
    state: "PLAYING"
  };
}

async function jsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32768) throw new Error("Solicitud demasiado grande");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

const mime = { ".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t" };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === "/api/status") {
    if (!isLoopback(req.socket.remoteAddress)) return res.writeHead(403).end();
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({
      ok: true, version: "2.2.0", ip: localIp(), port: PORT, lastEncoderError, lastMediaRequest,
      activeProtocol, activeDevice: activeDevice ? { id: activeDevice.id, name: activeDevice.name, protocol: activeDevice.protocol } : null,
      startTime: activeStartTime, duration: activeDuration
    }));
  }
  if (url.pathname === "/api/devices") {
    if (!isLoopback(req.socket.remoteAddress)) return res.writeHead(403).end();
    res.setHeader("Content-Type", "application/json");
    try {
      return res.end(JSON.stringify({ ok: true, devices: await discoverDevices(url.searchParams.get("refresh") === "1") }));
    } catch (error) {
      res.writeHead(502);
      return res.end(JSON.stringify({ ok: false, devices: [], error: error.message }));
    }
  }
  if (url.pathname === "/api/cast-progress") {
    if (!isLoopback(req.socket.remoteAddress)) return res.writeHead(403).end();
    res.setHeader("Content-Type", "application/json");
    try {
      if (activeProtocol === "googlecast") return res.end(JSON.stringify({ ok: true, protocol: activeProtocol, ...(await googleCastProgress()) }));
      if (activeProtocol === "airplay") return res.end(JSON.stringify({ ok: true, protocol: activeProtocol, ...(await airPlayProgress()) }));
      const device = activeDevice?.protocol === "dlna" ? activeDevice : await cachedDevice();
      if (!device) throw new Error("No hay una TV vinculada");
      const progress = await tvProgress(device);
      return res.end(JSON.stringify({
        ok: true,
        protocol: activeProtocol,
        device: device.name,
        currentTime: activeRemux ? activeStartTime + progress.currentTime : progress.currentTime,
        duration: activeDuration || progress.duration
      }));
    } catch (error) {
      res.writeHead(502);
      return res.end(JSON.stringify({ ok: false, error: error.message }));
    }
  }
  if (url.pathname === "/api/volume") {
    if (!isLoopback(req.socket.remoteAddress)) return res.writeHead(403).end();
    res.setHeader("Content-Type", "application/json");
    try {
      const volume = req.method === "POST" ? await setActiveVolume((await jsonBody(req)).volume) : await getActiveVolume();
      return res.end(JSON.stringify({ ok: true, volume }));
    } catch (error) {
      res.writeHead(502);
      return res.end(JSON.stringify({ ok: false, error: error.message }));
    }
  }
  if (url.pathname === "/api/cast-source" && req.method === "POST") {
    if (!isLoopback(req.socket.remoteAddress)) return res.writeHead(403).end();
    res.setHeader("Content-Type", "application/json");
    try {
      const body = await jsonBody(req);
      const mediaUrl = new URL(body.url);
      if (mediaUrl.protocol !== "https:" || !/(?:^|\.)mxcontent\.(?:net|co)$/i.test(mediaUrl.hostname)) {
        throw new Error("Fuente de video no permitida");
      }
      let device = lastDevices.find((item) => item.id === body.deviceId);
      if (!device && /googlecast|airplay/.test(body.protocol || "")) device = (await discoverDevices()).find((item) => item.id === body.deviceId);
      if (!device) device = dlnaDevice(await cachedDevice());
      if (!device) device = dlnaDevice((await discover())[0]);
      if (!device) throw new Error("No se encontró una TV en la red");
      const startForDevice = (sourceUrl) => {
        if (device.protocol === "googlecast") return startGoogleCast(device, sourceUrl, body.startTime, body.duration, body.title || "PickNext", body.audioGain);
        if (device.protocol === "airplay") return startAirPlay(device, sourceUrl, body.startTime, body.duration, body.audioGain);
        return startSourceCast(device, sourceUrl, body.startTime, body.duration, body.audioGain);
      };
      let result;
      try {
        result = await startForDevice(mediaUrl.href);
      } catch (initialError) {
        const freshUrl = await resolveFreshMixdrop(
          body.imdbId, body.language, body.mediaType, body.seasonNumber, body.episodeNumber
        ).catch(() => "");
        if (freshUrl && freshUrl !== mediaUrl.href) {
          result = await startForDevice(freshUrl);
        } else if (device.protocol === "dlna" && /DLNA|fetch failed|ECONN/i.test(initialError.message || "")) {
          device = dlnaDevice((await discover(900))[0]);
          if (!device) throw initialError;
          result = await startForDevice(mediaUrl.href);
        } else {
          throw initialError;
        }
      }
      return res.end(JSON.stringify({ ok: true, selected: device.name, protocol: device.protocol, ...result }));
    } catch (error) {
      res.writeHead(502);
      return res.end(JSON.stringify({ ok: false, error: error.message }));
    }
  }
  if (url.pathname === "/api/stop" && req.method === "POST") {
    if (!isLoopback(req.socket.remoteAddress)) return res.writeHead(403).end();
    if (activeEncoder && !activeEncoder.killed) activeEncoder.kill();
    if (activeProtocol === "dlna") {
      const device = activeDevice?.protocol === "dlna" ? activeDevice : await cachedDevice();
      if (device) await soap(device, "Stop", "<InstanceID>0</InstanceID>").catch(() => {});
    }
    if (activeProtocol === "airplay" && activeDevice) {
      await airPlayRequest(activeDevice, "/stop", { method: "POST" }).catch(() => {});
    }
    await closeGoogleCast();
    activeEncoder = null;
    if (directStreamConfig?.sourceToken) proxySources.delete(directStreamConfig.sourceToken);
    directStreamConfig = null;
    activeProtocol = "";
    activeStartTime = 0;
    activeDuration = 0;
    activeRemux = false;
    activeDevice = null;
    activeAirPlaySession = "";
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ ok: true }));
  }
  if (url.pathname === "/api/session") {
    if (!isLoopback(req.socket.remoteAddress)) return res.writeHead(403).end();
    const target = url.searchParams.get("target") || "tv";
    const audioGain = audioGainValue(url.searchParams.get("audioGain"));
    const devices = target === "tv" ? await discover() : [];
    const token = randomBytes(24).toString("hex");
    sessions.set(token, { device: target === "tv" ? (devices[0] || null) : null, target, audioGain, createdAt: Date.now() });
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ token, ingestUrl: `ws://127.0.0.1:${PORT}/ingest?token=${token}`, devices, selected: devices[0]?.name || null }));
  }
  if (url.pathname.startsWith("/media/") && url.pathname.endsWith(".mp4")) {
    const sourceToken = url.pathname.slice(7, -4);
    const source = proxySources.get(sourceToken);
    const sourceDuration = sourceDurations.get(sourceToken) || 0;
    if (!source) return res.writeHead(404).end();
    try {
      const isHead = req.method === "HEAD";
      const controller = new AbortController();
      res.on("close", () => controller.abort());
      lastMediaRequest = {
        method: req.method,
        range: req.headers.range || "",
        timeSeek: req.headers["timeseekrange.dlna.org"] || "",
        transferMode: req.headers["transfermode.dlna.org"] || "",
        at: Date.now()
      };
      const headers = {
        Referer: "https://mxdrop.to/",
        Origin: "https://mxdrop.to",
        "Accept-Encoding": "identity"
      };
      if (isHead) headers.Range = "bytes=0-0";
      else if (req.headers.range) headers.Range = req.headers.range;
      const upstream = await fetch(source, { headers, signal: controller.signal });
      lastMediaRequest.upstreamStatus = upstream.status;
      lastMediaRequest.upstreamRange = upstream.headers.get("content-range") || "";
      lastMediaRequest.upstreamLength = upstream.headers.get("content-length") || "";
      if (!upstream.ok) {
        await upstream.body?.cancel();
        return res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": "0" }).end();
      }
      const contentRange = upstream.headers.get("content-range") || "";
      const totalLength = contentRange.match(/\/(\d+)$/)?.[1] || upstream.headers.get("content-length");
      const responseLength = isHead ? totalLength : upstream.headers.get("content-length");
      const responseHeaders = {
        "Content-Type": "video/mp4",
        "Accept-Ranges": "bytes",
        "transferMode.dlna.org": "Streaming",
        "contentFeatures.dlna.org": "DLNA.ORG_OP=11;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=ED100000000000000000000000000000"
      };
      if (sourceDuration > 0) {
        const durationText = `${sourceDuration.toFixed(3)}`;
        responseHeaders["TimeSeekRange.dlna.org"] = `npt=0.000-${durationText}/${durationText}`;
        responseHeaders["X-AvailableSeekRange"] = `1 npt=0.000-${durationText}`;
      }
      if (responseLength) responseHeaders["Content-Length"] = responseLength;
      if (!isHead && contentRange) responseHeaders["Content-Range"] = contentRange;
      res.writeHead(isHead ? 200 : (req.headers.range ? 206 : 200), responseHeaders);
      if (isHead) {
        await upstream.body?.cancel();
        return res.end();
      }
      if (!upstream.body) return res.end();
      for await (const chunk of upstream.body) {
        if (res.destroyed) break;
        if (!res.write(chunk)) {
          await new Promise((resolve) => {
            const done = () => { res.off("drain", done); res.off("close", done); resolve(); };
            res.once("drain", done);
            res.once("close", done);
          });
        }
      }
      if (!res.destroyed) return res.end();
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
      lastMediaRequest.error = error.message;
      return res.writeHead(502).end();
    }
  }
  if (url.pathname.startsWith("/source/")) {
    if (!isLoopback(req.socket.remoteAddress)) return res.writeHead(403).end();
    const source = proxySources.get(url.pathname.slice(8));
    if (!source) return res.writeHead(404).end();
    try {
      const headers = { Referer: "https://mxdrop.to/", "Accept-Encoding": "identity" };
      if (req.headers.range) headers.Range = req.headers.range;
      const upstream = await fetch(source, { method: req.method === "HEAD" ? "HEAD" : "GET", headers });
      res.writeHead(upstream.status, Object.fromEntries(
        ["content-type", "content-length", "content-range", "accept-ranges", "last-modified"]
          .map((name) => [name, upstream.headers.get(name)])
          .filter(([, value]) => value)
      ));
      if (!upstream.body || req.method === "HEAD") return res.end();
      for await (const chunk of upstream.body) {
        if (!res.write(chunk)) await new Promise((resolve) => res.once("drain", resolve));
      }
      return res.end();
    } catch {
      return res.writeHead(502).end();
    }
  }
  if (url.pathname === "/live/stream.ts") {
    if (!directStreamConfig) return res.writeHead(404).end();
    const sourceToken = directStreamConfig.sourceToken;
    const streamHeaders = {
      "Content-Type": "video/mpeg",
      "Cache-Control": "no-store",
      "Connection": "close",
      "transferMode.dlna.org": "Streaming",
      "contentFeatures.dlna.org": "DLNA.ORG_PN=AVC_TS_MP_HD_AAC_ISO;DLNA.ORG_OP=00;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=ED100000000000000000000000000000"
    };
    if (req.method === "HEAD") {
      res.writeHead(200, streamHeaders);
      return res.end();
    }
    lastMediaRequest = { method: req.method, transferMode: req.headers["transfermode.dlna.org"] || "", at: Date.now(), remux: true };
    const gain = audioGainValue(directStreamConfig.audioGain);
    const mediaArgs = gain > 100
      ? ["-map", "0:v:0", "-map", "0:a?", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-af", audioFilter(gain)]
      : ["-map", "0:v:0", "-map", "0:a?", "-c", "copy"];
    const args = [
      "-hide_banner", "-loglevel", "warning", "-ss", String(directStreamConfig.startTime),
      "-fflags", "+genpts+nobuffer", "-i", directStreamConfig.proxyUrl,
      ...mediaArgs, "-avoid_negative_ts", "make_zero",
      "-f", "mpegts", "-mpegts_flags", "+resend_headers", "-muxdelay", "0", "-muxpreload", "0", "pipe:1"
    ];
    const ffmpeg = spawn(ffmpegPath, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    activeEncoder = ffmpeg;
    lastEncoderError = "";
    res.writeHead(200, streamHeaders);
    ffmpeg.stdout.pipe(res);
    ffmpeg.stderr.on("data", (chunk) => {
      lastEncoderError = `${lastEncoderError}${String(chunk)}`.slice(-6000);
      console.error(`[FFmpeg] ${String(chunk).trim()}`);
    });
    const stop = () => { if (!ffmpeg.killed) ffmpeg.kill(); };
    res.on("close", stop);
    ffmpeg.on("exit", () => {
      if (!res.writableEnded) res.end();
    });
    return;
  }
  if (url.pathname.startsWith("/live/")) {
    const file = path.resolve(LIVE, `.${url.pathname.slice(5)}`);
    if (!file.startsWith(LIVE) || !existsSync(file)) return res.writeHead(404).end();
    res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Access-Control-Allow-Origin", "*");
    return createReadStream(file).pipe(res);
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", async (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const session = sessions.get(url.searchParams.get("token"));
  if (url.pathname !== "/ingest" || !session || !isLoopback(req.socket.remoteAddress)) return socket.destroy();
  sessions.delete(url.searchParams.get("token"));
  await prepareLive();
  wss.handleUpgrade(req, socket, head, (ws) => startEncoder(ws, session));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`PickNext Cast Bridge listo en http://127.0.0.1:${PORT}`);
  console.log(`Transmisión para TV: http://${localIp()}:${PORT}/live/index.m3u8`);
});
