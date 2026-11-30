import assert from "node:assert/strict";

const location = process.argv.find((arg) => /^https?:\/\//i.test(arg)) || "http://192.168.0.54:9197/dmr";
const description = await fetch(location);
assert.equal(description.ok, true, `DescripciÃ³n Samsung: ${description.status}`);
const xml = await description.text();

function value(block, tag) {
  return block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1]?.trim() || "";
}

const services = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)].map((match) => match[1]);
const av = services.find((service) => /AVTransport:1/i.test(service));
const connection = services.find((service) => /ConnectionManager:1/i.test(service));
assert.ok(av && connection, "La TV no anunciÃ³ los servicios DLNA esperados");
const avUrl = new URL(value(av, "controlURL"), location).href;
const connectionUrl = new URL(value(connection, "controlURL"), location).href;

async function soap(url, service, action, body = "") {
  const envelope = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:${service}:1">${body}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": 'text/xml; charset="utf-8"', SOAPAction: `"urn:schemas-upnp-org:service:${service}:1#${action}"` },
    body: envelope,
    signal: AbortSignal.timeout(8000)
  });
  const text = await response.text();
  assert.equal(response.ok, true, `${action}: ${response.status} ${text}`);
  return text;
}

if (process.argv.includes("--play")) {
  await soap(avUrl, "AVTransport", "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
const seekIndex = process.argv.indexOf("--seek");
if (seekIndex >= 0) {
  const seconds = Math.max(0, Number(process.argv[seekIndex + 1]) || 0);
  const unit = process.argv[seekIndex + 2] || "REL_TIME";
  const target = /BYTE/i.test(unit)
    ? `+${Math.floor(seconds)}`
    : `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds % 3600 / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  await soap(avUrl, "AVTransport", "Seek", `<InstanceID>0</InstanceID><Unit>${unit}</Unit><Target>${target}</Target>`);
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const protocolsXml = await soap(connectionUrl, "ConnectionManager", "GetProtocolInfo");
const transportXml = await soap(avUrl, "AVTransport", "GetTransportInfo", "<InstanceID>0</InstanceID>");
const positionXml = await soap(avUrl, "AVTransport", "GetPositionInfo", "<InstanceID>0</InstanceID>");
const actionsXml = await soap(avUrl, "AVTransport", "GetCurrentTransportActions", "<InstanceID>0</InstanceID>");
const mediaXml = await soap(avUrl, "AVTransport", "GetMediaInfo", "<InstanceID>0</InstanceID>");
const byteXml = await soap(avUrl, "AVTransport", "X_DLNA_GetBytePositionInfo", "<InstanceID>0</InstanceID>").catch(() => "");
const sink = value(protocolsXml, "Sink");
console.log(JSON.stringify({
  name: value(xml, "friendlyName"),
  manufacturer: value(xml, "manufacturer"),
  state: value(transportXml, "CurrentTransportState"),
  status: value(transportXml, "CurrentTransportStatus"),
  track: value(positionXml, "TrackURI"),
  relativeTime: value(positionXml, "RelTime"),
  actions: value(actionsXml, "Actions"),
  mediaDuration: value(mediaXml, "MediaDuration"),
  mediaUri: value(mediaXml, "CurrentURI"),
  trackSize: value(byteXml, "TrackSize"),
  relativeByte: value(byteXml, "RelByte"),
  absoluteByte: value(byteXml, "AbsByte"),
  protocols: sink.split(",").filter((item) => /video|mpeg|mp4|avi|mkv|mpegurl/i.test(item))
}, null, 2));

