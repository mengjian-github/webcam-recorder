// Webcam Recorder's chrome: the header and the footer every page renders.
// Look in app/globals.css; geometry from the kit (app/frame.css).

import { Brand, Container, Footer, Header, HEADER_LINKS_MAX } from "@/components/Layout";
import { SiteEvents } from "@/components/SiteEvents";
import siteConfig from "@/lib/site-config.json";

type NavLink = { label: string; href: string };

function navLinks(): NavLink[] {
  const links = (siteConfig as { nav?: NavLink[] }).nav ?? [];
  const groups = (siteConfig as { navGroups?: { label: string; items?: NavLink[] }[] }).navGroups ?? [];
  const extra: NavLink[] = [{ label: "Contact", href: "/contact/" }];
  const seen = new Set(links.map((l) => l.href));
  return [...links, ...groups.flatMap((g) => g.items ?? []).map(({ label, href }) => ({ label, href })), ...extra]
    .filter((l) => (seen.has(l.href) ? false : (seen.add(l.href), true)));
}

/** The site's header: the brand, the page links grouped close together, the
 * main action at the right end; the kit folds them into a drawer when the
 * row is narrow. `active` marks the current page's link. */
export function SiteHeader({ active }: { active?: string }) {
  const links = navLinks();
  const current = active?.replace(/\/+$/, "") || "/";
  const row = links.slice(0, HEADER_LINKS_MAX).map((l) => (
    <a key={l.href} href={l.href} aria-current={current === l.href.replace(/\/+$/, "") ? "page" : undefined}>{l.label}</a>
  ));
  const more = links.slice(HEADER_LINKS_MAX).map((l) => (
    <a key={l.href} href={l.href} aria-current={current === l.href.replace(/\/+$/, "") ? "page" : undefined}>{l.label}</a>
  ));
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Header
        brand={<Brand name="Webcam Recorder" logo="/brand/logo.svg" />}
        links={row}
        group={more.length ? { label: "More", links: more } : undefined}
        actions={<a className="ss-header-cta" href="/record-video-online/">Record now</a>}
        menuLabel="Menu"
      />
    </>
  );
}

/** The site's footer: every published page, in columns, then the small print. */
export function SiteFooter() {
  const groups = (siteConfig as unknown as { footerGroups?: { label: string; items?: NavLink[]; links?: NavLink[] }[] }).footerGroups ?? [
    {
      label: "Tools",
      items: [
        { label: "Webcam Recorder", href: "/" },
        { label: "Webcam Test", href: "/webcam-test/" },
        { label: "Microphone Test", href: "/microphone-test/" },
        { label: "Record Video Online", href: "/record-video-online/" },
      ],
    },
    {
      label: "Site",
      items: [
        { label: "Pricing", href: "/pricing/" },
        { label: "Contact", href: "/contact/" },
        { label: "Privacy Policy", href: "/privacy/" },
        { label: "Terms of Service", href: "/terms/" },
        { label: "Cookie Policy", href: "/cookies/" },
        { label: "Refund & Cancellation", href: "/refund/" },
      ],
    },
  ];
  const note = (siteConfig as { footerNote?: string }).footerNote
    ?? "Free webcam and microphone recording that never leaves your device.";
  return (
    <Footer
      smallprint={<span>{note}</span>}
    >
      {groups.map((group, index) => (
        <Container key={group.label ?? index} className="ss-footer-group">
          <h2>{group.label}</h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {(group.items ?? group.links ?? []).map((l) => (
              <li key={l.href} style={{ padding: "4px 0" }}>
                <a href={l.href}>{l.label}</a>
              </li>
            ))}
          </ul>
        </Container>
      ))}
      <SiteEvents />
    </Footer>
  );
}
