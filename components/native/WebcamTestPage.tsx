import { HeroTool, Closing } from "@/components/Layout";
import { Sections } from "./Sections";
import WebcamTestTool from "./tools/WebcamTestTool";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent } from "@/lib/content";

export default function WebcamTestPage({ content }: { content: PageContent }) {
  const t = uiStringsFor("en");
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <HeroTool title={content.h1} intro={content.heroText}>
          <WebcamTestTool t={t} />
        </HeroTool>
        <Sections sections={content.sections} faq={content.faq} />
        <Closing
          id="try-webcam-test"
          title="Check another camera"
          line="Switch cameras from the same page — no install, no account."
          action={<a className="ss-button ss-primary" href="#webcam-test">Run the webcam test again</a>}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
