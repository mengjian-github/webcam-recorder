import type { ReactNode } from "react";
import type { PageSection, PageContent } from "@/lib/content";
import { Section, Points, Cards, Faq, Closing, inline } from "@/components/Layout";

/** Paragraphs of a copy string, with its markdown-style links live. */
function paragraphs(body: string): ReactNode[] {
  return body.split(/\n\n+/).map((p, i) => <p key={i}>{inline(p)}</p>);
}

export function SectionImage({ image }: { image: NonNullable<PageSection["image"]> }) {
  return (
    <figure className="ss-figure">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image.src} alt={image.alt} loading="lazy" />
      {image.caption ? <figcaption>{image.caption}</figcaption> : null}
    </figure>
  );
}

/** One content section, rendered in the order its copy lists. */
export function ContentSection({ s, band }: { s: PageSection; band?: boolean }) {
  return (
    <Section id={s.id} title={s.title} band={band}>
      {paragraphs(s.body)}
      {s.items?.length ? <Points items={s.items.map((i) => ({ title: i.title, text: i.body }))} /> : null}
      {s.steps?.length ? (
        <ol className="ss-steps">
          {s.steps.map((step, i) => (
            <li key={i}>
              <strong>{step.title}</strong>
              <p>{inline(step.body)}</p>
            </li>
          ))}
        </ol>
      ) : null}
      {s.table ? (
        <div className="ss-scroll">
          <table className="ss-table">
            {s.table.caption ? <caption>{s.table.caption}</caption> : null}
            <thead>
              <tr>{s.table.columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr>
            </thead>
            <tbody>
              {s.table.rows.map((row, i) => (
                <tr key={i}>{row.cells.map((cell, j) => <td key={j}>{inline(cell)}</td>)}</tr>
              ))}
            </tbody>
          </table>
          {s.table.lastCheckedAt ? (
            <p className="tool-note"><time dateTime={s.table.lastCheckedAt}>Checked {s.table.lastCheckedAt}</time></p>
          ) : null}
        </div>
      ) : null}
      {s.image ? <SectionImage image={s.image} /> : null}
      {s.video ? <video src={s.video.src} controls preload="none" style={{ width: "100%", borderRadius: "var(--radius)" }} /> : null}
    </Section>
  );
}

/** A page's long copy: its sections in order, then its FAQ. */
export function Sections({ sections, faq, faqTitle = "Questions people ask" }: { sections: PageSection[]; faq?: PageContent["faq"]; faqTitle?: string }) {
  const faqId = sections.some((s) => s.id === "faq") ? "faq-answers" : "faq";
  return (
    <>
      {sections.map((s, i) => (
        <ContentSection key={s.id} s={s} band={i % 2 === 1} />
      ))}
      {faq?.length ? (
        <Section id={faqId} title={faqTitle} band={sections.length % 2 === 1}>
          <Faq items={faq.map((q) => ({ question: q.question, answer: q.answer }))} />
        </Section>
      ) : null}
    </>
  );
}

export { Cards };
