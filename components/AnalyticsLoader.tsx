"use client";

import { useEffect } from "react";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string } | null;
};

/**
 * Mounts the owner's analytics tags once per rendered body. Renders nothing;
 * on a production build only, a useEffect reads siteConfig.analyticsTags and
 * appends each vendor's script to document.head. The vendors' bootstraps are
 * ordinary code, never script text. The analytics ids here are public
 * identifiers, not secrets.
 */
export function AnalyticsLoader({ tags }: { tags: AnalyticsTags | null | undefined }) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (!tags) return;

    // Vendor tags load after the page is interactive (load + idle) so they
    // never compete with hydration, the recorder controls or LCP.
    let cancelled = false;
    const timers: number[] = [];
    const schedule = (fn: () => void) => {
      const idle = (
        window as unknown as {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback;
      const run = () => {
        if (!cancelled) fn();
      };
      if (typeof idle === "function") idle(run, { timeout: 4000 });
      else timers.push(window.setTimeout(run, 1800));
    };
    const start = () => {
    const head = document.head;
    const added = (script: HTMLScriptElement) => {
      script.async = true;
      head.appendChild(script);
    };

    // GA4: dataLayer + gtag stub, config, then the gtag loader.
    if (typeof tags.ga4 === "string" && tags.ga4) {
      const w = window as unknown as {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
      };
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag(...args: unknown[]) {
        w.dataLayer!.push(args);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      const s = document.createElement("script");
      s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`;
      added(s);
    }

    // Microsoft Clarity: the clarity stub, then the tag loader.
    if (typeof tags.clarity === "string" && tags.clarity) {
      const w = window as unknown as {
        clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
      };
      w.clarity =
        w.clarity ||
        function (...args: unknown[]) {
          (w.clarity!.q = w.clarity!.q || []).push(args);
        };
      const s = document.createElement("script");
      s.src = `https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`;
      added(s);
    }

    // Google Tag Manager: the gtm.js dataLayer event, then the container.
    if (typeof tags.gtm === "string" && tags.gtm) {
      const w = window as unknown as { dataLayer?: Record<string, unknown>[] };
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      const s = document.createElement("script");
      s.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`;
      added(s);
    }

    // Cloudflare Web Analytics: the beacon with its token attribute.
    if (typeof tags.cloudflare === "string" && tags.cloudflare) {
      const s = document.createElement("script");
      s.src = "https://static.cloudflareinsights.com/beacon.min.js";
      s.setAttribute("data-cf-beacon", JSON.stringify({ token: tags.cloudflare }));
      added(s);
    }

    // Plausible: the configured src (read from config, never written) with
    // its data-domain; an invalid URL is skipped, never thrown.
    if (tags.plausible && typeof tags.plausible.src === "string") {
      try {
        const url = new URL(tags.plausible.src);
        if (url.protocol === "https:") {
          const s = document.createElement("script");
          s.src = url.href;
          s.defer = true;
          if (typeof tags.plausible.domain === "string" && tags.plausible.domain) {
            s.setAttribute("data-domain", tags.plausible.domain);
          }
          head.appendChild(s);
        }
      } catch {
        // An unparseable configured address simply loads nothing.
      }
    }
    };
    if (document.readyState === "complete") schedule(start);
    else window.addEventListener("load", () => schedule(start), { once: true });
    return () => {
      cancelled = true;
      timers.forEach((id) => clearTimeout(id));
    };
  }, [tags]);

  return null;
}
