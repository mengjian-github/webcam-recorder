import { Section, Closing } from "@/components/Layout";
import { Sections } from "./Sections";
import ContactForm from "./ContactForm";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import type { PageContent } from "@/lib/content";

export default function ContactPage({ content }: { content: PageContent }) {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <Section id="write-to-us" title={content.h1} lead={content.heroText} level={1}>
          <ContactForm />
        </Section>
        <Sections sections={content.sections} faq={content.faq} />
        <Closing
          id="back-to-recording"
          title="Recording question first?"
          line="Most answers about the recorder, the tests and the formats live on their own pages."
          action={<a className="ss-button ss-primary" href="/">Open the recorder</a>}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
