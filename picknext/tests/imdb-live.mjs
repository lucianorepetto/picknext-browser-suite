const response = await fetch("https://v2.sg.media-imdb.com/suggestion/x/tt7526136.json");
const data = await response.json();
const item = data.d?.find((entry) => entry.id === "tt7526136");
console.log(JSON.stringify({ status: response.status, found: Boolean(item), title: item?.l || "" }));
if (!response.ok || !item) process.exitCode = 1;
