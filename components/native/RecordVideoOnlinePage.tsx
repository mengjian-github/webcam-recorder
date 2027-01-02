import { HeroTool, Closing } from "@/components/Layout";
import { Sections } from "./Sections";
import RecorderTool, { RecordAgainAction } from "./tools/RecorderTool";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent } from "@/lib/content";

export default function RecordVideoOnlinePage({ content }: { content: PageContent }) {
  const t = uiStringsFor("en");
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <HeroTool title={content.h1} intro={content.heroText}>
          <RecorderTool t={t} />
        </HeroTool>
        <Sections sections={content.sections} faq={content.faq} />
        <Closing
          id="try-recorder"
          title="Make another recording"
          line="Everything runs on your device — your footage never leaves it."
          action={<RecordAgainAction className="ss-button ss-primary" href="#recorder" label="Record a new video" />}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
