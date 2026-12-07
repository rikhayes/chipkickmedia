/* ChipKickMedia — Netlify export shim for "@hatch/space-sdk/fields".
 *
 * Used ONLY by the Netlify static build (client/build-netlify.mjs
 * redirects the SDK fields import here, as a plain — non-macro —
 * import). The Muse build never sees this file: its bundler
 * substitutes the real schema-derived field props for the same
 * import.
 *
 * The app spreads these props onto the Request Invoice form inputs
 * only, so the shim returns exactly that action's input limits,
 * mirroring the requestInvoice request schema in
 * server/src/actions.ts (email max 254, amount max 60, message
 * max 1000, honeypot website max 200). Any other action or field
 * resolves to an empty props object, so a spread is always safe.
 */
const FIELD_PROPS = {
  requestInvoice: {
    email: { type: "email", required: true, maxLength: 254 },
    amount: { maxLength: 60 },
    message: { maxLength: 1000 },
    website: { maxLength: 200 },
  },
};

export function actionFields() {
  return new Proxy(FIELD_PROPS, {
    get(target, action) {
      if (typeof action !== "string") return undefined;
      const fields = target[action] ?? {};
      return new Proxy(fields, {
        get(fieldsTarget, field) {
          if (typeof field !== "string") return undefined;
          return fieldsTarget[field] ?? {};
        },
      });
    },
  });
}
