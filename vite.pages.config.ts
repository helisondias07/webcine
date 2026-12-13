import base from "./vite.config";

// Static package for GitHub Pages served at the domain root.
// The default `vite build` (Render) keeps its own `build/` output and config.
// The output folder is chosen by scripts/build-pages.mjs for each run; an
// existing folder is never emptied or reused.
const outDir = process.env.WEBCINE_PAGES_OUT || "build-pages";

export default {
  ...base,
  base: "/",
  build: {
    ...base.build,
    outDir,
    emptyOutDir: false,
    sourcemap: false,
  },
};
