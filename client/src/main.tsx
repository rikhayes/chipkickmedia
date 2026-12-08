import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

/* Installed-app icon + manifest links. The icon files and
   manifest.webmanifest live in client/public/ and are copied
   verbatim into both build outputs (client/dist and
   client/dist-netlify) by the build scripts, so the installed
   app (Add to Home Screen) shows Rik's ChipKickMedia badge. The
   links are injected here rather than written statically in
   index.html because the HTML bundler resolves static <link>
   hrefs as bundle assets and would rename the files — the
   manifest's own icon paths must stay exactly as written. */
for (const [rel, href, sizes] of [
  ["icon", "./favicon-48.png", "48x48"],
  ["icon", "./favicon-32.png", "32x32"],
  ["apple-touch-icon", "./apple-touch-icon.png", "180x180"],
  ["manifest", "./manifest.webmanifest", undefined],
] as const) {
  const link = document.createElement("link");
  link.rel = rel;
  link.href = href;
  if (sizes) link.setAttribute("sizes", sizes);
  if (rel === "icon") link.type = "image/png";
  document.head.appendChild(link);
}

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// If you edit this file: keep `<QueryClientProvider client={spaceQueryClient}>`
// wrapping the app (every space shares the SDK's QueryClient), and keep
// BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div. The SDK styles select on
// `.hatch-space-root[data-hatch-space-root]` to apply mobile safe-area
// insets (notches, gesture bars, etc.), correct viewport sizing, and the
// hosting header/chrome offsets — dropping either breaks layout silently.
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={spaceQueryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
