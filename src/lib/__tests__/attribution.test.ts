/**
 * Source resolution, first-touch UTM attribution persistence, and canonical consentUrl.
 *
 * Run with: npm test
 */

import assert from "assert";
import {
    canonicalConsentUrl,
    extractAttribution,
    resolveAttribution,
    resolveBookingSourceFromValues,
} from "../attribution";

function memoryStorage() {
    const map = new Map<string, string>();
    return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => { map.set(k, v); },
    };
}

/* ── Booking source precedence ───────────────────────────────────── */

assert.strictEqual(
    resolveBookingSourceFromValues({
        explicitSource: "custom_embed",
        search: "?utm_source=google&utm_campaign=gbp_schedule",
    }),
    "custom_embed",
    "explicit data-booking-source must take precedence",
);

assert.strictEqual(
    resolveBookingSourceFromValues({ search: "?utm_source=phone_agent" }),
    "phone_agent_sms",
);

assert.strictEqual(
    resolveBookingSourceFromValues({
        search: "?utm_source=google&utm_medium=organic&utm_campaign=gbp_schedule&utm_content=schedule_button",
    }),
    "google_maps",
);

assert.strictEqual(
    resolveBookingSourceFromValues({ search: "?utm_content=schedule_button" }),
    "google_maps",
);

assert.strictEqual(
    resolveBookingSourceFromValues({ search: "?utm_source=google_maps" }),
    "google_maps",
);

assert.strictEqual(
    resolveBookingSourceFromValues({ search: "?utm_source=GBP" }),
    "google_maps",
);

assert.strictEqual(
    resolveBookingSourceFromValues({
        search: "",
        persistedAttribution: { utm_source: "google", utm_campaign: "gbp_schedule" },
    }),
    "google_maps",
    "persisted first-touch GBP attribution should preserve google_maps source across reloads",
);

assert.strictEqual(
    resolveBookingSourceFromValues({ search: "?utm_source=facebook&utm_campaign=spring" }),
    "WIDGET",
);

/* ── Attribution extraction & first-touch sessionStorage persistence ─ */

const extracted = extractAttribution({
    search: "?utm_source=google&utm_medium=organic&utm_campaign=gbp_schedule&utm_content=schedule_button&gclid=abc123",
    pathname: "/book/acme-hauling",
    referrer: "https://maps.google.com/",
});
assert.deepStrictEqual(extracted, {
    utm_source: "google",
    utm_medium: "organic",
    utm_campaign: "gbp_schedule",
    utm_content: "schedule_button",
    gclid: "abc123",
    landing_path: "/book/acme-hauling",
    referrer: "https://maps.google.com/",
});

assert.strictEqual(extractAttribution({ search: "", pathname: "", referrer: "" }), null);

const storage = memoryStorage();
const firstTouch = resolveAttribution("tok_acme", {
    search: "?utm_source=google&utm_medium=organic&utm_campaign=gbp_schedule&utm_content=schedule_button",
    pathname: "/book/acme-hauling",
    referrer: "https://www.google.com/maps",
    storage,
});
assert.deepStrictEqual(firstTouch, {
    utm_source: "google",
    utm_medium: "organic",
    utm_campaign: "gbp_schedule",
    utm_content: "schedule_button",
    landing_path: "/book/acme-hauling",
    referrer: "https://www.google.com/maps",
});

// Reloading without query params keeps first-touch attribution for the same siteToken
const afterReload = resolveAttribution("tok_acme", {
    search: "",
    pathname: "/book/acme-hauling",
    referrer: "",
    storage,
});
assert.deepStrictEqual(afterReload, firstTouch);

// Different tenant token has isolated storage
const otherTenant = resolveAttribution("tok_other", {
    search: "",
    pathname: "/book/other",
    referrer: "",
    storage,
});
assert.deepStrictEqual(otherTenant, { landing_path: "/book/other" });

// Storage errors must never throw
const brokenStorage = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
};
const fallback = resolveAttribution("tok_broken", {
    search: "?utm_campaign=gbp_schedule",
    pathname: "/book/broken",
    referrer: "",
    storage: brokenStorage,
});
assert.deepStrictEqual(fallback, { utm_campaign: "gbp_schedule", landing_path: "/book/broken" });

/* ── Canonical consentUrl strips query params & rejects invalid origins ─ */

assert.strictEqual(
    canonicalConsentUrl("https://www.scaleyourjunk.com", "/book/acme"),
    "https://www.scaleyourjunk.com/book/acme",
);
assert.strictEqual(
    canonicalConsentUrl("https://www.scaleyourjunk.com/", "/book/acme"),
    "https://www.scaleyourjunk.com/book/acme",
);
assert.strictEqual(canonicalConsentUrl(undefined, "/book/acme"), undefined);
assert.strictEqual(canonicalConsentUrl("javascript://evil", "/book/acme"), undefined);
assert.strictEqual(canonicalConsentUrl("https://www.scaleyourjunk.com", "book/acme"), undefined);

console.log("attribution: all assertions passed");
