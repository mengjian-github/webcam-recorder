import dynamic from "next/dynamic";
import { HeroTool, Closing, Section } from "@/components/Layout";
import { Sections } from "./Sections";
import RecorderTool from "./tools/RecorderTool";

// The trim-and-overlay editor sits below the first screen, so its code loads
// on demand and the recorder controls above the fold hydrate first.
const TrimExportTool = dynamic(() => import("./tools/TrimExportTool"), {
  loading: () => <p className="ss-hint">Loading the trim and overlay editor...</p>,
});

import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent } from "@/lib/content";

export default function HomePage({ content }: { content: PageContent }) {
  const t = uiStringsFor("en");
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <HeroTool title={content.h1} intro={content.heroText}>
          <RecorderTool t={t} />
        </HeroTool>
        <Section
          id="trim-export"
          title="Finish the take: trim it and add your brand"
          band
          aside={
            <div
              className="ss-plan"
              data-shipsite-paywall=""
              data-shipsite-moment="export"
              data-shipsite-offer="pro"
            >
              <p style={{ fontWeight: 700, margin: 0 }}>Get Pro — $6/month</p>
              <p style={{ margin: 0 }}>
                Turn a rough take into a ready-to-send clip with local trim and your own text or image brand overlay — no extra editor app
              </p>
              <p style={{ margin: 0 }}>
                Export up to 1,000 trimmed and 1,000 branded videos per month, rendered on your device
              </p>
              <a
                className="ss-button ss-primary"
                href="/api/pay/checkout?plan=pro"
                data-shipsite-cta=""
                data-shipsite-moment="export"
                data-shipsite-offer="pro"
                data-product="pro"
                rel="nofollow"
              >
                Get Pro — $6/month
              </a>
            </div>
          }
        >
          <TrimExportTool t={t} />
        </Section>
        <Sections sections={content.sections} faq={content.faq} faqTitle="Questions people ask" />
        <Closing
          id="start-recording-now"
          title="Record a video now"
          line="Your camera, your browser, your file — nothing is uploaded anywhere."
          action={<a className="ss-button ss-primary" href="#recorder">Start camera preview</a>}
        />
        <p className="ss-hint" style={{ textAlign: "center" }}>Last updated: 2026-12-25</p>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
