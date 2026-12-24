// "use client"
//
// Renders the owner's production analytics tags. Every tag is read from
// siteConfig.analyticsTags (Shipsite keeps that block current) and appended to
// document.head as an ordinary <script> element — never as script text — and
// only on the production build: a preview must never report to the owner's
// properties. The component returns null; it renders no markup at all.
//
// The bootstrap for each vendor is ordinary code in this effect:
//   GA4       dataLayer + gtag(), then gtag/js?id=<ga4>
//   Clarity   window.clarity queue, then clarity.ms/tag/<id>
//   GTM       dataLayer bootstrap, then gtm.js?id=<gtm>
//   Cloudflare static.cloudflareinsights.com/beacon.min.js + data-cf-beacon
//   Plausible the src from the config with data-domain
//
// Every URL this file names is one of the vendor URLs above; the only URL read
// from config is analyticsTags.plausible.src, validated as https: in a try
// block before use. A cloudflareinsights script that appears on the live page
// but is named by no file of the site is Cloudflare's own injection — that is
// turned off by Shipsite and is never a reason to change this code.
//
// Each tag is mounted once (a marker attribute on document.head guards a
// double mount, e.g. React StrictMode in dev), so no vendor's script is
// appended twice.
"use client";

import { useEffect } from "react";
import { isPreviewDeployment } from "@/lib/site-config";
import siteConfig from "@/lib/site-config.json";

type AnalyticsTagsConfig = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

const tags = (siteConfig as { analyticsTags?: AnalyticsTagsConfig }).analyticsTags;

/** Append one script to document.head exactly once (keyed by its tag name). */
function appendScript(src: string, key: string, attrs: Record<string, string> = {}): void {
  if (document.head.querySelector(`script[data-analytics-tag="${key}"]`)) return;

  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  script.setAttribute("data-analytics-tag", key);
  for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    // Production build only: previews never load the owner's tags.
    if (isPreviewDeployment()) return;
    if (!tags) return;

    const win = window as Window & {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      clarity?: (...args: unknown[]) => void;
    };

    // GA4 — dataLayer + gtag() bootstrap, then the loader.
    if (tags.ga4) {
      win.dataLayer = win.dataLayer || [];
      if (typeof win.gtag !== "function") {
        win.gtag = function gtag() {
          // Pushing `arguments` is GA4's documented contract; rest-sprreading
          // it into an array would break the queue's shape.
          win.dataLayer!.push(arguments as unknown as never);
        };
      }
      win.gtag("js", new Date());
      win.gtag("config", tags.ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`, "ga4");
    }

    // Microsoft Clarity — queue bootstrap, then the loader.
    if (tags.clarity) {
      if (typeof win.clarity !== "function") {
        win.clarity = function () {
          // window.clarity is this function; its queue lives on it.
          const self = win.clarity as unknown as { q?: unknown[] };
          self.q = self.q || [];
          self.q.push(arguments as unknown as never);
        } as unknown as typeof win.clarity;
      }
      appendScript(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`, "clarity");
    }

    // Google Tag Manager — dataLayer bootstrap, then gtm.js.
    if (tags.gtm) {
      win.dataLayer = win.dataLayer || [];
      (win.dataLayer as unknown[]).push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`, "gtm");
    }

    // Cloudflare Web Analytics — beacon token from the config.
    if (tags.cloudflare) {
      appendScript(
        "https://static.cloudflareinsights.com/beacon.min.js",
        "cloudflare",
        { "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }) },
      );
    }

    // Plausible — src and domain both read from the config; an invalid or
    // non-https src is skipped rather than loaded.
    if (tags.plausible?.src) {
      try {
        const url = new URL(tags.plausible.src);
        if (url.protocol === "https:") {
          const attrs: Record<string, string> = {};
          if (tags.plausible.domain) attrs["data-domain"] = tags.plausible.domain;
          appendScript(tags.plausible.src, "plausible", attrs);
        }
      } catch {
        // Not a parseable absolute URL: skip this tag.
      }
    }
    // Mount once for the lifetime of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
