// Turns the repo's Markdown into what the Astro site renders, under src/content/docs/.
// The repo's Markdown stays the source of truth (it's what you edit); the output is
// generated and git-ignored. Each page keeps the URL it had on the MkDocs site, so old
// links and relative links keep working.
//
// Authoring syntax it understands (pymdownx-style, already used across ~550 pages):
//   !!! type "Title"     -> <div class="admonition type">…</div>
//   ??? type "Title"     -> <details class="admonition type">…</details>   (???+ opens it)
//   === "Tab"            -> <div class="tabs"><section class="tab" data-label="Tab">…</section></div>
//   <div … markdown>     -> the same tag without `markdown`
//   :white_check_mark:   -> ✅ (outside code), :material-*: icons dropped
//   [x](y){ .md-button } -> <a class="button">
//   ](../x/y.md#a)       -> the page's URL; ](z.py) -> the file on GitHub
//   a phase README's lab table -> lab cards
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const out = path.resolve(here, "../src/content/docs");
const BASE = "/k8s-academy/";
const GH = "https://github.com/k3ii/k8s-academy/blob/main/";
const ROOTS = ["labs", "phases", "strands", "research", "blogwalk"];

const EMOJI = { white_check_mark: "✅", warning: "⚠️", x: "❌", bulb: "💡", fire: "🔥", tada: "🎉", "octicons-arrow-right-24": "→" };

/* ---------- which files, and their URLs ---------- */

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith(".md") ? [p] : [];
  });
}
// The home page lives in web/home.md but is read as if it sat at the repo root, so its
// links (`labs/README.md`) resolve against the repo.
const HOME = path.join(here, "../home.md");
const files = [HOME, ...ROOTS.flatMap((r) => walk(path.join(repo, r)))];
const rel = (abs) => (abs === HOME ? "index.md" : path.relative(repo, abs).split(path.sep).join("/"));

// The old MkDocs URLs: a/b.md -> a/b/, a/README.md -> a/, the home page -> "".
function route(r) {
  if (r === "index.md") return "";
  return r.replace(/(^|\/)README\.md$/, "$1").replace(/\.md$/, "/");
}

/* ---------- frontmatter ---------- */

function splitFrontmatter(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n/);
  return m ? [m[1], md.slice(m[0].length)] : ["", md];
}
// Flat `key: value` lines only; enough to read type and difficulty for lab cards.
function readFlat(fm) {
  const o = {};
  for (const [, k, v] of fm.matchAll(/^([a-z]+):\s*(.+)$/gm)) o[k] = v.replace(/^["']|["']$/g, "");
  return o;
}
const yaml = (o) => Object.entries(o).filter(([k, v]) => v !== undefined && v !== null && (v !== "" || k === "route"))
  .map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n");

/* ---------- pass 1: every page's metadata ---------- */

const LAB = /^labs\/(\d\d)\/(\d\d)-[^/]+\.md$/;
const PHASE = /^labs\/(\d\d)\/README\.md$/;
const pages = new Map();

for (const abs of files) {
  const r = rel(abs);
  const raw = fs.readFileSync(abs, "utf8");
  const [fm, body] = splitFrontmatter(raw);
  const h1 = (body.split("\n").slice(0, 15).join("\n").match(/^# (.+?)\s*$/m) || [])[1] || path.basename(r, ".md");
  const title = h1.replace(/`([^`]*)`/g, "$1");
  const flat = readFlat(fm);
  const meta = { route: route(r), source: r === "index.md" ? "web/home.md" : r, section: r === "index.md" ? "home" : r.split("/")[0], title };
  let m;
  if ((m = r.match(LAB))) {
    Object.assign(meta, { kind: flat.type === "challenge" ? "challenge" : "lab", phase: m[1], order: +m[2] });
    if (flat.difficulty) meta.difficulty = flat.difficulty;
    if (flat.lab) meta.lab = flat.lab;
  } else if ((m = r.match(PHASE))) {
    const t = title.match(/^Labs\s+[—-]\s+Phase (\d+),\s*(.+)$/);
    const topic = t ? t[2] : title;
    const cap = /^(etcd|kubelet)\b/.test(topic) ? topic : topic[0].toUpperCase() + topic.slice(1);
    Object.assign(meta, { kind: "phase", phase: m[1], title: t ? `Phase ${+t[1]} · ${cap}` : title, topic: cap });
  } else meta.kind = "page";
  pages.set(r, { meta, fm, body });
}

const doneKey = (meta) => (meta.kind === "challenge" ? `lab-solved-${meta.lab}` : `lab-done-${meta.phase}-${meta.order}`);

/* ---------- block syntax ---------- */

const ADMON = /^(\s*)(!!!|\?\?\?\+?)\s+([a-z]+)(?:\s+"([^"]*)")?\s*$/;
const TAB = /^(\s*)===\s+"([^"]*)"\s*$/;

// Lines that belong to a block opened at `indent`: blank lines, or lines indented by at
// least indent+4. Returns [body lines with that indent removed, next index].
function takeBody(lines, i, indent) {
  const body = [];
  const pad = indent + 4;
  while (i < lines.length) {
    const ln = lines[i];
    if (ln.trim() === "") { body.push(""); i++; continue; }
    if (ln.match(/^ */)[0].length < pad) break;
    body.push(ln.slice(pad));
    i++;
  }
  while (body.length && body[body.length - 1] === "") body.pop();
  return [body, i];
}

const EXPECT = /^(\s*)(?::white_check_mark:|✅)\s*\*\*(Expect[^*]*?)\*\*\s*(.*)$/;
function convertBlocks(lines) {
  const res = [];
  let fence = null;
  for (let i = 0; i < lines.length; ) {
    const ln = lines[i];
    const f = ln.match(/^\s*(```+|~~~+)/);
    if (fence) { res.push(ln); if (f && f[1][0] === fence[0] && f[1].length >= fence.length && ln.trim() === f[1]) fence = null; i++; continue; }
    if (f) { fence = f[1]; res.push(ln); i++; continue; }

    // "✅ **Expect:** …" gives away the answer, so it starts collapsed. When the paragraph
    // ends with ":" the output block after it is part of the expectation too.
    let m = ln.match(EXPECT);
    if (m) {
      const [, sp, label, first] = m;
      const para = [sp + first];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== "" && !/^\s*(```|~~~)/.test(lines[j])) para.push(lines[j++]);
      let k = j;
      while (k < lines.length && lines[k].trim() === "") k++;
      const fm = /:\s*$/.test(para.at(-1)) && lines[k]?.match(/^(\s*)(```+|~~~+)/);
      if (fm && fm[1] === sp) {
        para.push("");
        for (k++, para.push(lines[k - 1]); k < lines.length; k++) {
          para.push(lines[k]);
          if (lines[k].trim() === fm[2]) { k++; break; }
        }
        j = k;
      }
      const summary = escapeHtml(label.replace(/:$/, "")).replace(/`([^`]+)`/g, "<code>$1</code>");
      res.push(`${sp}<details class="expect">`, `${sp}<summary>${summary}</summary>`, "", ...para, "", `${sp}</details>`, "");
      i = j;
      continue;
    }

    m = ln.match(ADMON);
    if (m) {
      const [, sp, kind, type, title] = m;
      const [body, next] = takeBody(lines, i + 1, sp.length);
      const inner = convertBlocks(body).map((l) => (l ? sp + l : l));
      const label = escapeHtml(title ?? type[0].toUpperCase() + type.slice(1));
      if (kind === "!!!") {
        res.push(`${sp}<div class="admonition ${type}">`, "");
        if (title !== "") res.push(`${sp}<p class="admonition-title">${label}</p>`, "");
        res.push(...inner, "", `${sp}</div>`, "");
      } else {
        res.push(`${sp}<details class="admonition ${type}"${kind === "???+" ? " open" : ""}>`, `${sp}<summary>${label}</summary>`, "", ...inner, "", `${sp}</details>`, "");
      }
      i = next;
      continue;
    }

    m = ln.match(TAB);
    if (m) {
      const sp = m[1];
      res.push(`${sp}<div class="tabs">`, "");
      while (i < lines.length && (m = lines[i].match(TAB)) && m[1] === sp) {
        const [body, next] = takeBody(lines, i + 1, sp.length);
        const inner = convertBlocks(body).map((l) => (l ? sp + l : l));
        res.push(`${sp}<section class="tab" data-label="${escapeHtml(m[2].replace(/:[a-z0-9-]+:\s*/g, ""))}">`, "", ...inner, "", `${sp}</section>`, "");
        i = next;
        while (i < lines.length && lines[i].trim() === "" && lines[i + 1] && TAB.test(lines[i + 1])) i++;
      }
      res.push(`${sp}</div>`, "");
      continue;
    }

    res.push(ln.replace(/(<(?:div|details|section|span)\b[^>]*?)\s+markdown(?:="[^"]*")?(\s*>)/g, "$1$2"));
    i++;
  }
  return res;
}

/* ---------- inline ---------- */

// Applies fn to the parts of a line outside `code spans`.
const outsideCode = (ln, fn) => ln.split(/(`+[^`]*`+)/).map((part, i) => (i % 2 ? part : fn(part))).join("");

const EXT = /\.[a-z0-9]+\/?$/i; // has a file extension
function resolveLink(target, srcRel) {
  // Blogwalk quotes kubernetes.io posts, whose links are relative to that site.
  if (/^\/(docs|blog)\//.test(target)) return { url: "https://kubernetes.io" + target };
  if (/^([a-z]+:|#|\/)/.test(target)) return null;
  const [file, hash = ""] = target.split(/(?=#)/);
  const abs = path.posix.normalize(path.posix.join(path.posix.dirname(srcRel), file));
  const up = abs.match(/^(?:\.\.\/)+((?:issues|pull)\/\d+)$/); // GitHub-relative, from the repo view
  if (up) return { url: "https://github.com/k3ii/k8s-academy/" + up[1] + hash };
  if (file.endsWith(".md")) {
    const r = abs;
    const p = pages.get(r) || pages.get(abs);
    return p ? { url: BASE + p.meta.route + hash, page: p.meta } : { url: GH + r + hash };
  }
  if (/\.(py|sh|tsv|txt|go|ya?ml|json)$/.test(file)) return { url: GH + abs + hash };
  // A folder link goes to the folder's README/index page.
  const dir = abs.replace(/\/$/, "");
  const idx = pages.get(dir + "/README.md") || pages.get(dir + "/index.md") || (dir === "." && pages.get("index.md"));
  if (idx && !EXT.test(file)) return { url: BASE + idx.meta.route + hash, page: idx.meta };
  // A folder with no page of its own (research/ holds scripts): show it on GitHub.
  if (!EXT.test(file) && !dir.startsWith("..") && fs.existsSync(path.join(repo, dir)))
    return { url: GH.replace("/blob/", "/tree/") + dir + "/" };
  return null;
}

function inline(text, srcRel) {
  let fence = false;
  return text.split("\n").map((ln) => {
    if (/^\s*(```|~~~)/.test(ln)) { fence = !fence; return ln; }
    if (fence) return ln;
    return outsideCode(ln, (s) => s
      .replace(/:material-[a-z0-9-]+:(\{[^}]*\})?\s*/g, "")
      .replace(/:([a-z0-9_-]+):/g, (all, name) => EMOJI[name] ?? all)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)\{\s*\.md-button( \.md-button--primary)?\s*\}/g, (all, label, href, primary) => {
        const r = resolveLink(href, srcRel);
        return `<a class="button${primary ? " button--primary" : ""}" href="${r ? r.url : href}">${label.replace(/\s*→$/, "")}</a>`;
      })
      .replace(/\{\s*(\.[a-z-]+\s*)+\}/g, "")
      .replace(/\]\(([^)\s]+)\)/g, (all, target) => { const r = resolveLink(target, srcRel); return r ? `](${r.url})` : all; }));
  }).join("\n");
}

/* ---------- phase READMEs: lab tables become cards ---------- */

const ROW = /^\|\s*(\d+)\s*\|\s*\[([^\]]+)\]\(([^)\s]+)\)\s*\|\s*(.*?)\s*\|\s*$/;

// Cell text to HTML that can sit inside an <a>: code, bold, italics; links lose their href.
function cell(s) {
  return escapeHtml(s)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|\W)\*([^*]+)\*/g, "$1<i>$2</i>");
}

function labCards(md, srcRel) {
  const lines = md.split("\n");
  const res = [];
  for (let i = 0; i < lines.length; i++) {
    // A table: header, separator, then rows that all link to a lab.
    if (/^\|/.test(lines[i]) && /^\|[\s|:-]+\|\s*$/.test(lines[i + 1] || "")) {
      let j = i + 2;
      while (j < lines.length && /^\|/.test(lines[j])) j++;
      const rows = lines.slice(i + 2, j).map((l) => l.match(ROW));
      if (rows.length && rows.every(Boolean)) {
        res.push('<div class="labs">');
        for (const [, n, label, href, what] of rows) {
          const r = resolveLink(href, srcRel);
          const p = r && r.page;
          const badge = p && p.kind === "challenge" ? `<span class="badge badge--challenge">Challenge${p.difficulty ? " · " + p.difficulty : ""}</span>` : "";
          res.push(`<a class="lab" href="${r ? r.url : href}"${p && p.kind !== "page" ? ` data-key="${doneKey(p)}"` : ""}><span class="lab__n">${n}</span><span><span class="lab__t">${escapeHtml(p ? p.title : label.replace(/`/g, ""))}</span><span class="lab__w">${cell(what)}</span></span>${badge}</a>`);
        }
        res.push("</div>");
        i = j - 1;
        continue;
      }
    }
    res.push(lines[i]);
  }
  return res.join("\n");
}

/* ---------- pass 2: write ---------- */

function escapeHtml(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

fs.rmSync(out, { recursive: true, force: true });
for (const [r, { meta, fm, body }] of pages) {
  // The layout renders the title, so drop the first H1 (only near the top).
  let md = body.replace(/^((?:.*\n){0,14}?)# .*\n+/, "$1");
  md = convertBlocks(md.split("\n")).join("\n");
  if (meta.kind === "phase") md = labCards(md, r);
  md = inline(md, r).replace(/\n{3,}/g, "\n\n");
  // The source's own frontmatter (challenge fields) passes through after ours.
  const extra = fm.split("\n").filter((l) => l && !/^(title|route|source|section|kind|phase|order):/.test(l)).join("\n");
  const dest = path.join(out, (meta.route || "index").replace(/\/$/, "") + ".md");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, `---\n${yaml({ ...meta, difficulty: undefined, lab: undefined })}${extra ? "\n" + extra : ""}\n---\n\n${md.trim()}\n`);
}
console.log(`convert: ${pages.size} pages -> ${path.relative(process.cwd(), out)}`);
