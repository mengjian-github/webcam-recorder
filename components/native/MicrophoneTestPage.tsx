import { HeroTool, Closing } from "@/components/Layout";
import { Sections } from "./Sections";
import MicTestTool from "./tools/MicTestTool";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent } from "@/lib/content";

export default function MicrophoneTestPage({ content }: { content: PageContent }) {
  const t = uiStringsFor("en");
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <HeroTool title={content.h1} intro={content.heroText}>
          <MicTestTool t={t} />
        </HeroTool>
        <Sections sections={content.sections} faq={content.faq} />
        <Closing
          id="try-mic-test"
          title="Test another microphone"
          line="Pick a different input from the same page and hear it straight away."
          action={<a className="ss-button ss-primary" href="#mic-test">Run the microphone test again</a>}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
