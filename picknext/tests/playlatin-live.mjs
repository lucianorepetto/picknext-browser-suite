import assert from "node:assert/strict";

function unpackJavascriptPacker(html) {
  const match = [...html.matchAll(/eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('((?:\\.|[^'])*)',(\d+),(\d+),'((?:\\.|[^'])*)'\.split\('\|'\)/g)][0];
  assert.ok(match, "Mixdrop no expuso el bloque de video esperado");
  const unescapeValue = (value) => value.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\\//g, "/").replace(/\\\\/g, "\\");
  let payload = unescapeValue(match[1]);
  const base = Number(match[2]);
  const count = Number(match[3]);
  const words = unescapeValue(match[4]).split("|");
  for (let index = count - 1; index >= 0; index--) {
    if (words[index]) payload = payload.replace(new RegExp(`\\b${index.toString(base)}\\b`, "g"), words[index]);
  }
  return payload;
}

const imdbId = process.argv[2] || "tt7526136";
const language = process.argv[3] || "latino";
const pageUrl = `https://playlatinsrc.co/movie/${imdbId}?lang=${encodeURIComponent(language)}`;
const page = await fetch(pageUrl);
assert.equal(page.ok, true, `PlayLatin respondió ${page.status}`);
const html = await page.text();
const token = html.match(/token:\s*["']([^"']+)["']/i)?.[1];
assert.ok(token, "PlayLatin no entregó token");
const links = await fetch("https://playlatinsrc.co/api/embed-links", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ type: "movie", id: imdbId, token })
});
assert.equal(links.ok, true, `Fuentes respondieron ${links.status}`);
const data = await links.json();
const source = (data.sources || []).find((item) => /mixdrop|mxdrop/i.test(`${item.name} ${item.url}`) && item.version === language)
  || (data.sources || []).find((item) => /mixdrop|mxdrop/i.test(`${item.name} ${item.url}`));
assert.ok(source?.url, "No se encontró Mixdrop");
const embed = await fetch(source.url);
assert.equal(embed.ok, true, `Mixdrop respondió ${embed.status}`);
const unpacked = unpackJavascriptPacker(await embed.text());
const raw = unpacked.match(/MDCore\.wurl\s*=\s*["']([^"']+)/i)?.[1];
assert.ok(raw, "Mixdrop no entregó URL directa");
const mediaUrl = new URL(raw, source.url).href;
const probe = await fetch(mediaUrl, { headers: { Referer: "https://mxdrop.to/", Range: "bytes=0-1023" } });
assert.ok(probe.status === 200 || probe.status === 206, `Video respondió ${probe.status}`);
console.log(JSON.stringify({ ok: true, imdbId, language, source: source.name, host: new URL(mediaUrl).host, status: probe.status, mediaUrl }));
