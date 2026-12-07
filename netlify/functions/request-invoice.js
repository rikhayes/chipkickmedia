/* ChipKickMedia — request-invoice.js (Netlify export)
 *
 * The Support sheet's "Request Invoice" form posts here — never
 * directly from the app to a mailto, and never from the browser to
 * a mail API. This function validates the request, enforces one
 * request per email per hour, and emails it to Heat Street
 * Productions at info@heatstreet.com.au with the Melbourne
 * date/time. No payment is taken, no payment details are collected,
 * and the requester's email is never stored — only a SHA-256 hash
 * of it is kept in Blobs (store "chipkickmedia", key
 * "invoice-rate.json"), purely for the rate limit.
 *
 * Spam protection: a honeypot field ("website") that only bots
 * fill — a filled honeypot is silently accepted and nothing is
 * sent. No CAPTCHA.
 *
 * Sending uses the Gmail API from the ChipKickMedia Gmail mailbox,
 * with OAuth credentials read from Netlify env vars (never in
 * code): GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN.
 * Without them the function answers 503 rather than pretending.
 */
import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

const TO = "info@heatstreet.com.au";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOUR_MS = 3600 * 1000;

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

async function sendViaGmail({ email, amount, message, melbourneWhen }) {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  const refreshToken = process.env.GMAIL_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) return false;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!tokenRes.ok) return false;
  const { access_token: accessToken } = await tokenRes.json();
  if (!accessToken) return false;
  const raw = [
    `To: ${TO}`,
    "Subject: ChipKickMedia — Support invoice request",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    "A supporter has asked for an invoice via the ChipKickMedia Support sheet.",
    "",
    `From (supporter's email): ${email}`,
    `Amount they want to support with: ${amount}`,
    `Message: ${message}`,
    `Requested: ${melbourneWhen} (Melbourne time)`,
    "",
    "They have not paid anything in the app. Reply to the supporter's email with an invoice; payment is by PayID to info@heatstreet.com.au using the invoice number as the PayID reference.",
  ].join("\r\n");
  const encoded = Buffer.from(raw, "utf8").toString("base64url");
  const sendRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ raw: encoded }),
  });
  return sendRes.ok;
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid request" });
  }
  /* Honeypot tripped: pretend success, send nothing, record nothing. */
  if (typeof body?.website === "string" && body.website.trim() !== "") {
    return json(200, { ok: true });
  }
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return json(400, { error: "Please enter a valid email address." });
  }
  const amount =
    typeof body?.amount === "string" && body.amount.trim() ? body.amount.trim().slice(0, 60) : "(not given)";
  const message =
    typeof body?.message === "string" && body.message.trim() ? body.message.trim().slice(0, 1000) : "(none)";

  /* One request per email per hour — hashed, never the address. */
  const emailHash = createHash("sha256").update(email).digest("hex");
  const store = getStore("chipkickmedia");
  const rate = (await store.get("invoice-rate.json", { type: "json" }).catch(() => null)) ?? {};
  const now = Date.now();
  const recent = (rate[emailHash] ?? []).filter((t) => now - t < HOUR_MS);
  if (recent.length > 0) {
    return json(429, {
      error: "You've already sent an invoice request in the last hour — please wait a bit before sending another.",
    });
  }
  rate[emailHash] = [...recent, now];
  await store.setJSON("invoice-rate.json", rate).catch(() => {});

  const melbourneWhen = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Melbourne",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date());

  const sent = await sendViaGmail({ email, amount, message, melbourneWhen }).catch(() => false);
  if (!sent) return json(503, { error: "Email is not available right now — please try again later." });
  return json(200, { ok: true });
};
