import { Sections, ContentSection } from "./Sections";
import { Section, Closing } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import type { PageContent } from "@/lib/content";

/** A legal page: its title, its sections in order, a way back to the recorder. */
export default function LegalPage({ content, active }: { content: PageContent; active: string }) {
  const last = content.sections[content.sections.length - 1];
  const rest = content.sections.slice(0, -1);
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <Section id="top" title={content.h1} lead={content.heroText} level={1} />
        <Sections sections={rest} faq={content.faq} />
        {last ? (
          <Section id={last.id} title={last.title} band>
            <a className="ss-button ss-primary" href="/">Open the recorder</a>
          </Section>
        ) : null}
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}

export { ContentSection };
