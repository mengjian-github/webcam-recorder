import { Section, Closing } from "@/components/Layout";
import { Sections } from "./Sections";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import type { PageContent } from "@/lib/content";

/**
 * The comparison page: why phone and webcam videos look different, where each
 * one wins, how to choose, and what to check first. Content only — its words
 * come from content/webcam-vs-phone-camera-recording.json, rendered as written.
 */
export default function WebcamVsPhonePage({ content }: { content: PageContent }) {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <Section id="top" title={content.h1} lead={content.heroText} />
        <Sections sections={content.sections} faq={content.faq} />
        <Closing
          id="record-on-your-webcam"
          title="Record a video now"
          line="Your camera, your browser, your file — nothing is uploaded anywhere. Before a paid plan or cancellation question, the refund policy explains what happens."
          action={<a className="ss-button ss-primary" href="/refund/">Read the refund policy</a>}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
