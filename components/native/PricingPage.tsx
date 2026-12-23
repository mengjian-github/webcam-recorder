import { Plans, PlanCard, Section, Closing, Faq } from "@/components/Layout";
import { Sections, ContentSection } from "./Sections";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import type { PageContent, PageSection } from "@/lib/content";

const planPrice: Record<string, { price: string; period?: string }> = {
  Free: { price: "$0", period: "forever" },
  "Pro (monthly)": { price: "$6", period: "/ month" },
  "Pro (yearly)": { price: "$48", period: "/ year" },
};

function PlanCards({ items }: { items: NonNullable<PageSection["items"]> }) {
  return (
    <Plans periods={{ month: "Monthly", year: "Yearly", label: "Billing period" }} defaultPeriod="month">
      {items.map((item, i) => {
        const price = planPrice[item.title] ?? { price: "" };
        const monthly = item.title.includes("monthly");
        const yearly = item.title.includes("yearly");
        const isPaid = monthly || yearly;
        const planId = yearly ? "pro-annual" : "pro";
        return (
          <PlanCard
            key={item.title}
            name={item.title}
            price={price.price}
            period={price.period}
            featured={monthly}
            billing={yearly ? "year" : isPaid ? "month" : undefined}
            features={item.body.split(/(?<=[.!?])\s+/).filter(Boolean).map((s, j) => <span key={j}>{s}</span>)}
            action={
              isPaid ? (
                <a
                  className="ss-button ss-primary"
                  href={`/api/pay/checkout?plan=${planId}`}
                  data-shipsite-checkout
                  data-product={planId}
                  data-shipsite-cta
                  data-shipsite-moment="page"
                  data-shipsite-offer={planId}
                >
                  Get {yearly ? "Pro yearly" : "Pro"}
                </a>
              ) : (
                <a className="ss-button" href="/">Record now — free</a>
              )
            }
          />
        );
      })}
    </Plans>
  );
}

export default function PricingPage({ content }: { content: PageContent }) {
  const plans = content.sections.find((s) => s.id === "plans");
  const rest = content.sections.filter((s) => s.id !== "plans");
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <Section id="plans" title={content.h1} lead={content.heroText}>
          {plans ? <PlanCards items={plans.items ?? []} /> : null}
        </Section>
        <Sections sections={rest.filter((s) => s.id !== "faq")} />
        {rest.find((s) => s.id === "faq") ? (
          <Section id="faq" title="Billing questions" lead={rest.find((s) => s.id === "faq")?.body} band>
            {content.faq?.length ? <Faq items={content.faq.map((q) => ({ question: q.question, answer: q.answer }))} /> : null}
          </Section>
        ) : null}
        <Closing
          id="try-free-first"
          title="Not sure yet? Record first"
          line="Recording and downloading a watermark-free video are free — Pro only matters once you cut a take."
          action={<a className="ss-button ss-primary" href="/">Record a video now</a>}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}

export { ContentSection };
