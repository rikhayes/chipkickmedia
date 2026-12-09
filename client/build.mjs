// Client bundle for the space.
//
// Bundling is owned by the SDK so every space produces an identical
// production-mode React bundle. See @hatch/space-sdk/build for the
// canonical Bun.build() configuration (entrypoint, outdir, NODE_ENV
// define, asset naming, tailwind plugin).

import { cp } from "node:fs/promises";
import { buildClient } from "@hatch/space-sdk/build";

await buildClient();

/* Static install files — the PWA manifest and the ChipKick
   Football app icons (client/public/) are not part of the bundle;
   copy them into the build output root so the installed app (Add
   to Home Screen) shows the ChipKick Football badge. The Netlify
   build does the same copy into client/dist-netlify
   (build-netlify.mjs), so the files survive the GitHub push and
   the Netlify deploy. */
await cp("./client/public", "./client/dist", { recursive: true });
