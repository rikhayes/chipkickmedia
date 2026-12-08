// ChipKickMedia — Netlify static client build.
//
// The Muse build (client/build.mjs, via @hatch/space-sdk/build)
// bundles the client against the real Muse SDK and its server
// actions. Netlify has no Muse runtime and the SDK package is
// not a dependency there at all (it is absent from package.json;
// its file: path exists only on the Muse machine), so this build bundles
// the SAME client entry (client/index.html) with Bun directly and
// redirects the two SDK imports the client uses to the Netlify
// shims in netlify/shims/:
//   "@hatch/space-sdk/client" → space-sdk-client.js — a plain
//     TanStack QueryClient plus an action client that talks to
//     the Netlify functions (data.js for reads, request-invoice.js
//     for invoice requests) instead of Muse server actions.
//   "@hatch/space-sdk/fields" → space-sdk-fields.js — the Request
//     Invoice form's input limits, mirroring the server schema.
// Output is client/dist-netlify/ — the publish directory named in
// netlify.toml. Nothing here changes the Muse build.

import { cp, readFile, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import tailwindPlugin from "bun-plugin-tailwind";

const ENTRY = "./client/index.html";
const OUTDIR = "./client/dist-netlify";
const SHIM_CLIENT = join(process.cwd(), "netlify/shims/space-sdk-client.js");
const SHIM_FIELDS = join(process.cwd(), "netlify/shims/space-sdk-fields.js");

const netlifySdkShims = {
  name: "netlify-sdk-shims",
  setup(build) {
    build.onResolve({ filter: /^@hatch\/space-sdk\/client$/ }, () => ({ path: SHIM_CLIENT }));
    build.onResolve({ filter: /^@hatch\/space-sdk\/fields$/ }, () => ({ path: SHIM_FIELDS }));
  },
};

if (typeof Bun === "undefined" || typeof Bun.build !== "function") {
  throw new Error("build-netlify.mjs must run under Bun (Netlify uses the repo's bun package manager)");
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
   re-prefix those to ./assets/<name> in the emitted js/css/html. */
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

/* Static install files — the PWA manifest and the ChipKickMedia
   app icons (client/public/) are not part of the bundle; copy them
   into the publish root so the installed app (Add to Home Screen)
   shows the ChipKickMedia badge, not a generic or host icon. The
   Muse build does the same copy into client/dist (build.mjs). */
await cp("./client/public", OUTDIR, { recursive: true });

console.log(`Netlify client built to ${OUTDIR} (${result.outputs.length} outputs)`);
