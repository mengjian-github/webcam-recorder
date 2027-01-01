import { Section, Closing } from "@/components/Layout";
import { Sections } from "./Sections";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import type { PageContent } from "@/lib/content";

/** The webcamera.io comparison: the short answer up top, the copy's sections in order, then the recorder. */
export default function WebcameraIoAlternativePage({ content }: { content: PageContent }) {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <Section id="top" title={content.h1} lead={content.heroText} level={1} />
        <Sections sections={content.sections} faq={content.faq} />
        <Closing
          id="try-recorder"
          title="Ready to record at your desk?"
          line="Everything runs on your device — your footage never leaves it."
          action={<a className="ss-button ss-primary" href="/">Start recording on your webcam</a>}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
