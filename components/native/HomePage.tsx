import { HeroTool, Closing, Section } from "@/components/Layout";
import { Sections } from "./Sections";
import RecorderTool from "./tools/RecorderTool";
import TrimExportTool from "./tools/TrimExportTool";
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
        <Section id="trim-export" title="Finish the take: trim it and add your brand" band>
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
