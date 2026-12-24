// Owner analytics tags (Shipsite keeps `analyticsTags` current in
// lib/site-config.json). QA measured none of GA4, Clarity, GTM or Plausible on
// the live page because nothing on this site ever appended them.
//
// One client component, mounted in BOTH owners of the rendered document:
//   - app/layout.tsx (Next's RootLayout) — this site's Next shell;
//   - components/PageRenderer.tsx — the file that actually renders the
//     <html>/<head> of every exported route, so layout's children never reach
//     a live page here. Mounting it in both is what makes every production page
//     carry the tags.
//
// It returns null: no markup, only a production-only effect that appends each
// configured tag to document.head. Each tag is keyed with data-analytics-tag
// and skipped when that key is already present, so the two mounts (and any
// pre-existing tag on the page) never duplicate one.
//
// Every URL in this file is one of the vendor addresses named below; nothing
// else is loaded. Plausible's src comes from the config (never written here)
// and must parse as https: or the tag is skipped.
"use client";

import { useEffect } from "react";
import { siteConfig, isPreviewDeployment } from "@/lib/site-config";

type AnalyticsTagsConfig = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

const tags = (siteConfig as { analyticsTags?: AnalyticsTagsConfig }).analyticsTags;

/** One <script> in document.head, keyed so a second mount never duplicates it. */
function appendScript(key: string, src: string, attribute?: [string, string]): void {
  if (!src || document.head.querySelector(`script[data-analytics-tag="${key}"]`)) return;
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  script.setAttribute("data-analytics-tag", key);
  if (attribute) script.setAttribute(attribute[0], attribute[1]);
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    // Only the production build reports; preview and local builds stay silent.
    if (isPreviewDeployment()) return;
    if (!tags) return;

    // GA4 — gtag() bootstrap as ordinary code, then the gtag.js loader.
    if (tags.ga4) {
      const w = window as unknown as {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
      };
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() {
        // eslint-disable-next-line prefer-rest-params
        (w.dataLayer as unknown[]).push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      appendScript("ga4", `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }

    // Microsoft Clarity — queue bootstrap, then the tag loader.
    if (tags.clarity) {
      const w = window as unknown as {
        clarity?: { q?: unknown[] } & ((...args: unknown[]) => void);
      };
      w.clarity =
        w.clarity ||
        (function (this: unknown) {
          const q = ((w.clarity as { q?: unknown[] }).q = (w.clarity as { q?: unknown[] }).q || []);
          q.push(arguments as unknown as unknown[]);
        } as unknown as typeof w.clarity);
      appendScript("clarity", `https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }

    // Google Tag Manager — dataLayer bootstrap, then the container loader.
    if (tags.gtm) {
      const w = window as unknown as { dataLayer?: unknown[] };
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript("gtm", `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }

    // Cloudflare Web Analytics — beacon token only when the config carries one.
    if (tags.cloudflare) {
      appendScript("cloudflare", "https://static.cloudflareinsights.com/beacon.min.js", [
        "data-cf-beacon",
        JSON.stringify({ token: tags.cloudflare }),
      ]);
    }

    // Plausible — src read from the config, data-domain from the config, https
    // only (a non-https or unparseable src is skipped rather than loaded).
    if (tags.plausible?.src && tags.plausible.domain) {
      try {
        if (new URL(tags.plausible.src).protocol === "https:") {
          appendScript("plausible", tags.plausible.src, ["data-domain", tags.plausible.domain]);
        }
      } catch {
        // Invalid URL: skip the tag.
      }
    }
  }, []);

  return null;
}
