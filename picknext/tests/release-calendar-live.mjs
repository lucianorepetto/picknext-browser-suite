import assert from "node:assert/strict";

const response = await fetch("https://www.justwatch.com/ar/proximamente", {
  headers: { "Accept-Language": "es-AR,es;q=0.9", "User-Agent": "Mozilla/5.0" }
});
assert.equal(response.ok, true);
const html = await response.text();
const pattern = /<div\s+class=["'][^"']*title-list-grid__item[^"']*["'][^>]*data-title=["']([^"']+)["'][\s\S]*?<a[^>]+href=["']([^"']+)["'][\s\S]*?<img[^>]+src=["']([^"']+)["']/gi;
const titles = [...html.matchAll(pattern)].map((match) => ({
  title: match[0].match(/<img[^>]+alt=["']([^"']+)["']/i)?.[1] || match[1],
  href: match[2],
  poster: match[3]
}));
assert.ok(titles.length >= 5, `Sólo se detectaron ${titles.length} próximos estrenos`);
assert.ok(titles.every((item) => item.href.startsWith("/ar/") && /^https:\/\/images\.justwatch\.com\//.test(item.poster)));
assert.equal(new Set(titles.map((item) => item.title)).size, titles.length, "El calendario contiene titulos duplicados");

const suggestion = await fetch(`https://v2.sg.media-imdb.com/suggestion/x/${encodeURIComponent(titles[0].title)}.json`).then((value) => value.json());
assert.ok(Array.isArray(suggestion.d));
console.log(`Calendario: ${titles.length} estrenos de Argentina y resolución IMDb verificadas.`);
