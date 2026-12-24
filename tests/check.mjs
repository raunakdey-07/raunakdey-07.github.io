#!/usr/bin/env node
// Dependency-free checks for the portfolio. Run: node tests/check.mjs
// Reads files only; exits 1 if any check fails.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const html = read("index.html");
const css = read("css/main.css");
const js = read("js/main.js");
const headEnd = html.indexOf("</head>");
const head = html.slice(0, headEnd);

// Document structure and metadata
check("doctype and lang", /^<!DOCTYPE html>\s*<html lang="en">/i.test(html));
check("head closes before body opens", headEnd > 0 && headEnd < html.indexOf("<body"));
for (const [label, re] of [
  ["title", /<title>[^<]+<\/title>/],
  ["meta description", /<meta name="description" content="[^"]{50,}"/],
  ["canonical link", /<link rel="canonical" href="https:\/\/raunak-dey\.vercel\.app\/"/],
  ["og:title", /<meta property="og:title"/],
  ["og:description", /<meta property="og:description"/],
  ["viewport", /<meta name="viewport"/],
]) check(`${label} is in <head>`, re.test(head));
check("JSON-LD parses", (() => {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  try {
    const graph = JSON.parse(m[1])["@graph"] || [];
    const site = graph.find((n) => n["@type"] === "WebSite");
    const person = graph.find((n) => n["@type"] === "Person");
    return Boolean(site && site.name === "Raunak Dey" && site.url && person && person.name === "Raunak Dey");
  } catch { return false; }
})());

// Ids and in-page references
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
check("ids are unique", dupes.length === 0, dupes.join(", "));
const refs = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
const missingRefs = [...new Set(refs.filter((r) => !ids.includes(r)))];
check("every #reference has a target", missingRefs.length === 0, missingRefs.join(", "));
for (const id of ["cal", "cal-scroll", "readout", "asof", "f-days", "f-streak", "f-both", "copy", "copy-l", "email"])
  check(`script target #${id} exists`, ids.includes(id));

// Package versions that scripts/sync_versions.py keeps in step with PyPI
const pypi = [...html.matchAll(/<span data-pypi="([\w.-]+)">([^<]*)<\/span>/g)];
check("a PyPI version is marked for syncing", pypi.length > 0);
for (const [, pkg, text] of pypi) check(`data-pypi="${pkg}" holds a version like v1.2.3`, /^v\d+(\.\d+)+\S*$/.test(text), text);

// Medal dots are decoration; the words beside them are what gets read
for (const [, dots, words] of html.matchAll(/<div class="medals">([\s\S]*?)<span class="meta">([^<]*)<\/span>/g)) {
  const drawn = [["gold", "g"], ["silver", "s"], ["bronze", "b"]]
    .map(([name, c]) => [name, dots.split(`class="m ${c}"`).length - 1]).filter(([, n]) => n)
    .map(([name, n]) => `${n} ${name}`).join(", ");
  check(`medal dots match "${words}"`, drawn === words.replace(/ notebook medals$/, ""), drawn);
}

// Local files
const local = [...html.matchAll(/\s(?:href|src)="([^"]+)"/g)].map((m) => m[1])
  .filter((u) => !/^(https?:|mailto:|#|data:)/.test(u));
const missingFiles = [...new Set(local.filter((u) => !existsSync(join(ROOT, decodeURIComponent(u.split(/[?#]/)[0])))))];
check("every local link and asset exists", missingFiles.length === 0, missingFiles.join(", "));

// External links and hosts
const blank = [...html.matchAll(/<a [^>]*target="_blank"[^>]*>/g)].map((m) => m[0]);
check("new-tab links carry rel=noopener noreferrer", blank.every((a) => /rel="noopener noreferrer"/.test(a)));
const external = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https?:\/\/[^"/]+)/g)].map((m) => m[1]);
const allowed = ["https://fonts.googleapis.com", "https://fonts.gstatic.com", "https://raunak-dey.vercel.app"];
const strays = [...new Set(external.filter((h) => !allowed.includes(h)))];
check("no third-party scripts or stylesheets beyond Google Fonts", strays.length === 0, strays.join(", "));

// CSS
const depth = [...css].reduce((d, ch) => (d < 0 ? d : d + (ch === "{") - (ch === "}")), 0);
check("CSS braces balance", depth === 0);
const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const used = [...new Set([...css.matchAll(/var\((--[\w-]+)/g), ...html.matchAll(/var\((--[\w-]+)/g), ...js.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))];
const inline = new Set([...html.matchAll(/style="[^"]*?(--[\w-]+)\s*:/g)].map((m) => m[1]));
const undefinedVars = used.filter((v) => !defined.has(v) && !inline.has(v));
check("every CSS variable used is defined", undefinedVars.length === 0, undefinedVars.join(", "));

// Quiet text has to stay readable: WCAG AA asks for 4.5:1 at this size
const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const tokens = (name) => [...css.matchAll(new RegExp(`--${name}:(#[0-9A-Fa-f]{6})`, "g"))].map((m) => m[1]);
["light", "dark"].forEach((theme, i) => {
  const [a, b] = [lum(tokens("ink-3")[i]), lum(tokens("paper")[i])].sort((x, y) => y - x);
  const ratio = (a + 0.05) / (b + 0.05);
  check(`meta text has 4.5:1 contrast in the ${theme} theme`, ratio >= 4.5, ratio.toFixed(2));
});

// JavaScript
check("js/main.js parses", (() => { try { new vm.Script(js, { filename: "js/main.js" }); return true; } catch (e) { console.log(e.message); return false; } })());

// Activity data
let data = null;
try { data = JSON.parse(read("assets/activity.json")); } catch { /* reported below */ }
check("assets/activity.json is valid JSON", data !== null);
if (data) {
  for (const src of ["github", "kaggle"]) {
    const entries = Object.entries(data[src] || {});
    check(`activity.${src} has entries`, entries.length > 0);
    const bad = entries.filter(([d, c]) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isInteger(c) || c < 1);
    check(`activity.${src} uses YYYY-MM-DD keys and positive integer counts`, bad.length === 0, bad.slice(0, 3).join("; "));
    check(`activity.updated.${src} is a date`, /^\d{4}-\d{2}-\d{2}$/.test((data.updated || {})[src] || ""));
  }
}

console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
