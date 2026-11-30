import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const json = async (name) => JSON.parse(await readFile(resolve(root, name), "utf8"));

const manifest = await json("manifest.json");
const rules = await json("rules.json");
const background = await readFile(resolve(root, "background.js"), "utf8");
const content = await readFile(resolve(root, "content.js"), "utf8");

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, "AstraBlock");
assert.equal(manifest.version, "2.0.0");
assert.ok(manifest.host_permissions.includes("<all_urls>"));
assert.ok(rules.length >= 10);
assert.equal(new Set(rules.map((rule) => rule.id)).size, rules.length, "Cada regla debe tener un ID único");

for (const rule of rules) {
  assert.equal(rule.action.type, "block");
  assert.ok(!rule.condition.resourceTypes.includes("media"), `La regla ${rule.id} no debe bloquear media`);
  if (rule.condition.regexFilter) new RegExp(rule.condition.regexFilter);
}

assert.match(background, /SAFE_PLAYER_HOSTS/);
assert.match(content, /SAFE_TAGS/);
assert.match(content, /VIDEO/);
assert.match(content, /AUDIO/);
assert.doesNotMatch(content, /querySelectorAll\("\*"\)/, "No debe escanear indiscriminadamente todo el DOM");

console.log(`AstraBlock: ${rules.length} reglas verificadas; video y audio excluidos.`);
