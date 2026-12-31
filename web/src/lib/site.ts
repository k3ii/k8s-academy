import { getCollection, type CollectionEntry } from "astro:content";

export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
export const url = (p: string) => BASE + "/" + p.replace(/^\//, "");
export const REPO = "https://github.com/k3ii/k8s-academy";

export type Doc = CollectionEntry<"docs">;
export const href = (d: Doc) => url(d.data.route);
export const doneKey = (d: Doc) => (d.data.kind === "challenge" ? `lab-solved-${d.data.lab}` : `lab-done-${d.data.phase}-${d.data.order}`);

let all: Doc[] | undefined;
export async function docs() {
  return (all ??= (await getCollection("docs")).sort((a, b) => a.data.source.localeCompare(b.data.source, "en", { numeric: true })));
}

export const parentOf = (route: string) => route.replace(/[^/]+\/$/, "");
const isIndex = (d: Doc) => /(^|\/)(README|index)\.md$/.test(d.data.source);

// The pages a rail lists: a folder's children for its index page, else the page's siblings.
export async function outline(d: Doc) {
  const dir = isIndex(d) ? d.data.route : parentOf(d.data.route);
  const list = (await docs()).filter((x) => x.data.route !== dir && parentOf(x.data.route) === dir);
  const index = (await docs()).find((x) => x.data.route === dir);
  return { dir, index, list };
}

export async function labsOf(phase: string) {
  return (await docs()).filter((d) => d.data.phase === phase && (d.data.kind === "lab" || d.data.kind === "challenge")).sort((a, b) => a.data.order! - b.data.order!);
}

// Inline `code`, **bold** and links: enough for task lines.
export function md(s: string) {
  return s
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
}

export const SECTION: Record<string, string> = {
  labs: "Labs", phases: "Phase reading", strands: "Strand", research: "Research", blogwalk: "Blogwalk", home: "Home",
};
