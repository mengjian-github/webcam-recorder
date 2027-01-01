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

const tierIdOf = (title: string): string | null => {
  if (title.includes("monthly")) return "pro";
  if (title.includes("yearly")) return "pro-annual";
  return null;
};

function PlanCards({ items }: { items: NonNullable<PageSection["items"]> }) {
  return (
    <Plans periods={{ month: "Monthly", year: "Yearly", label: "Billing period" }} defaultPeriod="month">
      {items.map((item) => {
        const price = planPrice[item.title] ?? { price: "" };
        const monthly = item.title.includes("monthly");
        const yearly = item.title.includes("yearly");
        const tierId = tierIdOf(item.title);
        return (
          <PlanCard
            key={item.title}
            name={item.title}
            price={price.price}
            period={price.period}
            featured={monthly}
            billing={yearly ? "year" : monthly ? "month" : undefined}
            features={[item.body]}
            action={
              tierId ? (
                <a
                  className="ss-button ss-primary"
                  href={`/api/pay/checkout?plan=${tierId}`}
                  data-shipsite-checkout="true"
                  data-product={tierId}
                  data-shipsite-cta="true"
                  data-shipsite-moment="page"
                  data-shipsite-offer={monthly ? "pro" : "pro-annual"}
                  rel="nofollow"
                >
                  {monthly ? "Upgrade to Pro — $6/month" : "Upgrade to Pro — $48/year"}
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
        <Section id="plans" level={1} title={content.h1} lead={content.heroText}>
          {plans ? (
            <>
              <div role="group" aria-labelledby="plans-group-title">
                <h2 id="plans-group-title" className="sr-only">{plans.title}</h2>
                <PlanCards items={plans.items ?? []} />
              </div>
              <p style={{ margin: 0 }}>
                <a
                  className="ss-button"
                  href="/api/auth/google/start?returnTo=/pricing/"
                  data-shipsite-restore-purchase="true"
                >
                  Bought as a guest? Sign in with your checkout email to restore your purchase
                </a>
              </p>
            </>
          ) : null}
        </Section>
        <Sections sections={rest.filter((s) => s.id !== "faq")} />
        {rest.find((s) => s.id === "faq") ? (
          <Section id="faq" title="Billing questions" lead={rest.find((s) => s.id === "faq")?.body} band>
            {content.faq?.length ? <Faq items={content.faq.map((q) => ({ question: q.question, answer: q.answer }))} /> : null}
            <p style={{ margin: 0 }}>
              <a className="ss-button" href="/api/pay/portal" data-shipsite-billing-portal="true" rel="nofollow">
                Manage or cancel your subscription
              </a>
            </p>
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
