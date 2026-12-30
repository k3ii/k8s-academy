// Gives headings the ids MkDocs gave them (Python-Markdown's toc slugify), so the
// `page.md#some-heading` links written against the old site still land. Astro keeps an
// id that is already set. Also adds a # link to h2/h3, like MkDocs' permalinks.
const text = (n) => (n.type === "text" ? n.value : (n.children || []).map(text).join(""));
const slugify = (s) =>
  s.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[-\s]+/g, "-");

export default function rehypeMkdocsIds() {
  return (tree) => {
    const seen = new Set();
    const visit = (node) => {
      if (node.type === "element" && /^h[1-6]$/.test(node.tagName)) {
        node.properties ||= {};
        if (!node.properties.id) {
          const base = slugify(text(node)) || "section";
          let id = base;
          for (let i = 1; seen.has(id); i++) id = `${base}_${i}`;
          node.properties.id = id;
        }
        seen.add(node.properties.id);
        if (node.tagName === "h2" || node.tagName === "h3")
          node.children.push({ type: "element", tagName: "a", properties: { className: ["hl"], href: "#" + node.properties.id, ariaHidden: "true", dataPagefindIgnore: "" }, children: [{ type: "text", value: "#" }] });
        return;
      }
      (node.children || []).forEach(visit);
    };
    visit(tree);
  };
}
