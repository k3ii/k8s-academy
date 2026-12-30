// Checks every internal link and #anchor in dist/. Exits 1 if any is broken.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, posix } from "node:path";

const DIST = new URL("../dist/", import.meta.url).pathname;
const BASE = "/k8s-academy/";
const files = [];
const walk = (d) => readdirSync(d).forEach((f) => {
  const p = join(d, f);
  if (statSync(p).isDirectory()) { if (f !== "pagefind" && f !== "_astro") walk(p); } else if (f.endsWith(".html")) files.push(p);
});
walk(DIST);

const ids = new Map();
const idsOf = (file) => {
  if (!ids.has(file)) ids.set(file, new Set([...readFileSync(file, "utf8").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
  return ids.get(file);
};
const target = (path) => {
  const p = join(DIST, path.slice(BASE.length));
  if (existsSync(join(p, "index.html"))) return join(p, "index.html");
  if (existsSync(p) && statSync(p).isFile()) return p;
};

// Links that are broken on purpose: quoted from an upstream page to show its defect.
const IGNORE = new Set(["/k8s-academy/blogwalk/2022/09-crd-validation-rules-beta/ #validation-ratcheting"]);
const bad = [];
for (const file of files) {
  if (file.endsWith("404.html")) continue;
  const page = BASE + file.slice(DIST.length).replace(/index\.html$/, "");
  const html = readFileSync(file, "utf8").replace(/<pre[\s\S]*?<\/pre>/g, "");
  for (const [, raw] of html.matchAll(/\shref="([^"]+)"/g)) {
    const href = raw.replace(/&amp;/g, "&");
    if (/^(https?:|mailto:|data:)/.test(href) || /^(…|\.\.\.|%E2%80%A6)$/.test(href)) continue; // quoted placeholders
    if (IGNORE.has(page + " " + href)) continue;
    const [path, hash] = href.split("#");
    const abs = path ? posix.resolve(posix.dirname(page + "x"), path) + (path.endsWith("/") ? "/" : "") : page;
    if (!abs.startsWith(BASE)) { bad.push([page, href, "outside the site"]); continue; }
    const t = target(abs);
    if (!t) { bad.push([page, href, "no such page"]); continue; }
    if (hash && t.endsWith(".html") && !idsOf(t).has(decodeURIComponent(hash))) bad.push([page, href, "no such anchor"]);
  }
}
for (const [p, h, why] of bad) console.log(`${why.padEnd(16)} ${p}  ->  ${h}`);
console.log(`check-links: ${files.length} pages, ${bad.length} broken`);
process.exit(bad.length ? 1 : 0);
