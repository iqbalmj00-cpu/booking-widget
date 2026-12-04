/**
 * attribution.ts — Source resolution, first-touch UTM attribution persistence,
 * canonical consent URL helper, and guarded GA4 analytics helper.
 *
 * No contact/PII fields are ever stored here or sent to analytics.
 */

export type BookingAttribution = {
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
    utm_content?: string;
    gclid?: string;
    landing_path?: string;
    referrer?: string;
};

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const ATTRIBUTION_STORAGE_PREFIX = "syjBookingAttribution";
const GBP_SOURCES = new Set(["google_maps", "gbp"]);

function cleanValue(value: string | null | undefined, maxLen = 250): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function isGoogleMapsAttribution(params: {
    utm_source?: string | null;
    utm_campaign?: string | null;
    utm_content?: string | null;
}): boolean {
    const source = (params.utm_source || "").trim().toLowerCase();
    const campaign = (params.utm_campaign || "").trim().toLowerCase();
    const content = (params.utm_content || "").trim().toLowerCase();
    return campaign === "gbp_schedule" || content === "schedule_button" || GBP_SOURCES.has(source);
}

/**
 * Resolve booking source with precedence:
 * 1. Explicit data-booking-source / data-source attribute
 * 2. utm_source=phone_agent -> "phone_agent_sms"
 * 3. GBP Schedule UTMs (utm_campaign=gbp_schedule, utm_content=schedule_button,
 *    or utm_source=google_maps|gbp) from URL or persisted first-touch attribution -> "google_maps"
 * 4. Fallback -> "WIDGET"
 */
export function resolveBookingSourceFromValues(options: {
    explicitSource?: string | null;
    search?: string;
    persistedAttribution?: BookingAttribution | null;
}): string {
    const explicit = cleanValue(options.explicitSource, 100);
    if (explicit) return explicit;

    const params = new URLSearchParams(options.search || "");
    const utmSource = cleanValue(params.get("utm_source"), 100);
    const utmCampaign = cleanValue(params.get("utm_campaign"), 100);
    const utmContent = cleanValue(params.get("utm_content"), 100);

    if (utmSource?.toLowerCase() === "phone_agent") return "phone_agent_sms";

    if (isGoogleMapsAttribution({ utm_source: utmSource, utm_campaign: utmCampaign, utm_content: utmContent })) {
        return "google_maps";
    }

    if (options.persistedAttribution) {
        if (options.persistedAttribution.utm_source?.toLowerCase() === "phone_agent") {
            return "phone_agent_sms";
        }
        if (isGoogleMapsAttribution(options.persistedAttribution)) {
            return "google_maps";
        }
    }

    return "WIDGET";
}

export function extractAttribution(options: {
    search?: string;
    pathname?: string;
    referrer?: string;
}): BookingAttribution | null {
    const params = new URLSearchParams(options.search || "");
    const attribution: BookingAttribution = {};

    const utmSource = cleanValue(params.get("utm_source"), 120);
    const utmMedium = cleanValue(params.get("utm_medium"), 120);
    const utmCampaign = cleanValue(params.get("utm_campaign"), 120);
    const utmContent = cleanValue(params.get("utm_content"), 120);
    const gclid = cleanValue(params.get("gclid"), 180);
    const landingPath = cleanValue(options.pathname, 250);
    const referrer = cleanValue(options.referrer, 500);

    if (utmSource) attribution.utm_source = utmSource;
    if (utmMedium) attribution.utm_medium = utmMedium;
    if (utmCampaign) attribution.utm_campaign = utmCampaign;
    if (utmContent) attribution.utm_content = utmContent;
    if (gclid) attribution.gclid = gclid;
    if (landingPath) attribution.landing_path = landingPath;
    if (referrer) attribution.referrer = referrer;

    return Object.keys(attribution).length > 0 ? attribution : null;
}

function readStoredAttribution(storage: StorageLike | null, key: string): BookingAttribution | null {
    if (!storage) return null;
    try {
        const raw = storage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
        const result: BookingAttribution = {};
        for (const field of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "gclid", "landing_path", "referrer"] as const) {
            const val = cleanValue((parsed as Record<string, unknown>)[field] as string | undefined, field === "referrer" ? 500 : 250);
            if (val) result[field] = val;
        }
        return Object.keys(result).length > 0 ? result : null;
    } catch {
        return null;
    }
}

/**
 * Extract attribution from the current page and persist first-touch values in
 * sessionStorage keyed per siteToken so multi-step reloads preserve attribution.
 */
export function resolveAttribution(
    siteToken: string,
    options?: {
        search?: string;
        pathname?: string;
        referrer?: string;
        storage?: StorageLike | null;
    },
): BookingAttribution | null {
    const search = options?.search ?? (typeof window !== "undefined" ? window.location?.search || "" : "");
    const pathname = options?.pathname ?? (typeof window !== "undefined" ? window.location?.pathname || "" : "");
    const referrer = options?.referrer ?? (typeof document !== "undefined" ? document.referrer || "" : "");
    let storage: StorageLike | null = options?.storage !== undefined ? options.storage : null;
    if (options?.storage === undefined && typeof window !== "undefined") {
        try { storage = window.sessionStorage; } catch { storage = null; }
    }

    const storageKey = `${ATTRIBUTION_STORAGE_PREFIX}:${siteToken}`;
    const stored = readStoredAttribution(storage, storageKey);
    const current = extractAttribution({ search, pathname, referrer });

    // Preserve first-touch values already captured for this tenant session;
    // backfill any fields absent from the stored snapshot.
    const merged: BookingAttribution = {
        ...(current ?? {}),
        ...(stored ?? {}),
    };

    if (Object.keys(merged).length === 0) return null;

    if (storage) {
        try {
            storage.setItem(storageKey, JSON.stringify(merged));
        } catch {
            // Storage may be disabled in private browsing; return in-memory attribution.
        }
    }

    return merged;
}

/**
 * Canonical URL of the consent page with query parameters and hash stripped.
 */
export function canonicalConsentUrl(origin?: string | null, pathname?: string | null): string | undefined {
    const cleanOrigin = cleanValue(origin, 200)?.replace(/\/+$/, "");
    const cleanPath = cleanValue(pathname, 300);
    if (!cleanOrigin || !/^https?:\/\/[^/\s]+$/i.test(cleanOrigin)) return undefined;
    if (!cleanPath || !cleanPath.startsWith("/")) return undefined;
    return `${cleanOrigin}${cleanPath}`;
}

/**
 * Fire an optional GA4 event via window.gtag when present on the host page.
 * Never throws and never accepts PII.
 */
export function trackWidgetEvent(
    eventName: "booking_started" | "lead_captured" | "load_estimated" | "booking_completed",
    params: Record<string, string | number | boolean | undefined>,
): void {
    if (typeof window === "undefined") return;
    const gtag = (window as unknown as { gtag?: unknown }).gtag;
    if (typeof gtag !== "function") return;
    const cleanParams: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) cleanParams[k] = v;
    }
    try {
        (gtag as (command: string, event: string, eventParams: Record<string, string | number | boolean>) => void)(
            "event",
            eventName,
            cleanParams,
        );
    } catch {
        // Never allow analytics failures to affect booking UX.
    }
}
