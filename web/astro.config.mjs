import { defineConfig } from "astro/config";
import { unified } from "@astrojs/markdown-remark";
import rehypeMkdocsIds from "./src/lib/rehype-mkdocs-ids.mjs";

export default defineConfig({
  site: "https://k3ii.github.io",
  base: "/k8s-academy",
  trailingSlash: "always",
  markdown: {
    processor: unified({ rehypePlugins: [rehypeMkdocsIds] }),
    shikiConfig: { themes: { light: "github-light", dark: "github-dark-dimmed" }, defaultColor: false },
  },
});
