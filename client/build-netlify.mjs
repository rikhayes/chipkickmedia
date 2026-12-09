// ChipKick — Netlify static client build.
//
// The Muse build (client/build.mjs, via @hatch/space-sdk/build)
// bundles the client against the real Muse SDK and its server
// actions. Netlify has no Muse runtime and the SDK package is
// not a dependency there at all (it is absent from package.json;
// its file: path exists only on the Muse machine), so this build
// bundles the SAME client entry (client/index.html) with Bun
// directly and redirects the one SDK import the client uses to
// the Netlify shim in netlify/shims/:
//   "@hatch/space-sdk/client" → space-sdk-client.js — a plain
//     TanStack QueryClient plus an action client that POSTs
//     { action, args } to /.netlify/functions/data instead of
//     calling Muse server actions.
// Output is client/dist-netlify/ — the publish directory named in
// netlify.toml. Nothing here changes the Muse build.
//
// The Unbounded header font: theme.css declares @font-face with
// src ./assets/unbounded-latin.woff2, but that woff2 is a binary
// the GitHub snapshot cannot carry, so the repo does not commit
// it. The font ships as the @fontsource-variable/unbounded npm
// package instead; when the local asset is absent (a fresh
// GitHub checkout), this build copies the package's variable
// latin woff2 — the same Unbounded variable font, weights
// 200–900 — into the expected asset path before bundling, so the
// header renders identically. When the asset is already present
// (the Muse workspace), it is left untouched.

import { cp, readFile, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import tailwindPlugin from "bun-plugin-tailwind";

const ENTRY = "./client/index.html";
const OUTDIR = "./client/dist-netlify";
const SHIM_CLIENT = join(process.cwd(), "netlify/shims/space-sdk-client.js");
const FONT_ASSET = "./client/src/assets/unbounded-latin.woff2";
const FONT_PACKAGE_FILE =
  "./node_modules/@fontsource-variable/unbounded/files/unbounded-latin-wght-normal.woff2";

const netlifySdkShims = {
  name: "netlify-sdk-shims",
  setup(build) {
    build.onResolve({ filter: /^@hatch\/space-sdk\/client$/ }, () => ({ path: SHIM_CLIENT }));
  },
};

if (typeof Bun === "undefined" || typeof Bun.build !== "function") {
  throw new Error("build-netlify.mjs must run under Bun (Netlify uses the repo's bun package manager)");
}

/* Font: materialise the Unbounded woff2 from the npm package when
   the committed asset is absent (GitHub checkout). Never overwrite
   an existing asset. */
const fontAssetExists = await stat(FONT_ASSET).then(
  () => true,
  () => false,
);
if (!fontAssetExists) {
  await cp(FONT_PACKAGE_FILE, FONT_ASSET);
  console.log("Unbounded font copied from @fontsource-variable/unbounded");
}

await rm(OUTDIR, { force: true, recursive: true });

const declared = await readFile("./space.json", "utf8")
  .then((text) => JSON.parse(text).platformVersion)
  .catch(() => undefined);

const result = await Bun.build({
  entrypoints: [ENTRY],
  outdir: OUTDIR,
  minify: true,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    __HATCH_SPACE_PLATFORM_VERSION__: JSON.stringify(
      typeof declared === "number" ? declared : 0,
    ),
  },
  naming: {
    asset: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    entry: "[name].[ext]",
  },
  plugins: [netlifySdkShims, tailwindPlugin],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  throw new Error("Netlify client build failed; see logged diagnostics");
}

/* Same asset-URL fix as the Muse bundler: Bun writes imported
   assets under assets/ but emits bare ./<name> URLs for them;
   re-prefix those to ./assets/<name> in the emitted js/css/html.
   The replacement is exact-filename only (split/join on the full
   "./<name>" string, one asset at a time) — it cannot match a
   partial filename or a different asset, and emitted asset names
   are hash-suffixed so no two outputs share a name. */
const assetFiles = result.outputs
  .filter((output) => output.kind === "asset")
  .map((output) => basename(output.path));
for (const output of result.outputs) {
  if (!/\.(js|css|html)$/.test(output.path)) continue;
  let text = await output.text();
  let changed = false;
  for (const name of assetFiles) {
    const bare = `./${name}`;
    if (text.includes(bare)) {
      text = text.split(bare).join(`./assets/${name}`);
      changed = true;
    }
  }
  if (changed) await Bun.write(output.path, text);
}

/* Static install files (client/public/) are not part of the
   bundle; copy them into the publish root. This app ships the
   PWA manifest and the ChipKick Football install icons there
   (manifest.webmanifest, icon-192.png, icon-512.png,
   icon-maskable-512.png, apple-touch-icon.png). */
await cp("./client/public", OUTDIR, { recursive: true }).catch(() => {});

console.log(`Netlify client built to ${OUTDIR} (${result.outputs.length} outputs)`);
