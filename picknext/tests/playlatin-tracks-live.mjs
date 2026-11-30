const id = process.argv[2] || "tt7526136";
const page = await (await fetch(`https://playlatinsrc.co/movie/${id}?lang=latino`)).text();
const token = page.match(/token:\s*["']([^"']+)/i)?.[1];
const response = await fetch("https://playlatinsrc.co/api/embed-links", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ type: "movie", id, token })
});
const data = await response.json();
console.log(JSON.stringify({
  keys: Object.keys(data),
  subtitles: data.subtitles || data.tracks || data.captions || null,
  sources: (data.sources || []).map((source) => ({
    keys: Object.keys(source),
    name: source.name,
    version: source.version,
    host: new URL(source.url).hostname,
    subtitles: source.subtitles || source.tracks || source.captions || null
  }))
}, null, 2));
