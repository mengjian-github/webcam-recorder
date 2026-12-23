// Webcam Recorder's chrome: the header and the footer every page renders.
// Look in app/globals.css; geometry from the kit (app/frame.css).

"use client";

import { usePathname } from "next/navigation";
import { Brand, Container, Footer, Header, HEADER_LINKS_MAX } from "@/components/Layout";
import { SiteEvents } from "@/components/SiteEvents";
import type { SiteConfig } from "@/lib/site-config";

type NavLink = { label: string; href: string };

function isCurrent(href: string, current: string) {
  return current === ("/" + href.replace(/^\/+|\/+$/g, "")).replace(/\/+$/, "") || (href === "/" && current === "/");
}

/** The site's header: the brand on the left, the page links grouped close
 * together, the main action at the right end; the kit folds the overflow into
 * a drawer when the row is narrow. aria-current comes from usePathname. */
export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const current = ("/" + (currentPath ?? pathname ?? "/").replace(/^\/+|\/+$/g, "")).replace(/\/+$/, "") || "/";
  const nav: NavLink[] = config.nav ?? [];
  const guideLinks: NavLink[] = (config.navGroups ?? []).flatMap((g) => g.items ?? []);
  const row = nav.slice(0, HEADER_LINKS_MAX).map((l) => (
    <a key={l.href} href={l.href} aria-current={isCurrent(l.href, current) ? "page" : undefined}>{l.label}</a>
  ));
  const more = [...nav.slice(HEADER_LINKS_MAX), ...guideLinks].map((l) => (
    <a key={l.href} href={l.href} aria-current={isCurrent(l.href, current) ? "page" : undefined}>{l.label}</a>
  ));
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Header
        brand={
          <Brand
            name="Webcam Recorder"
            logo={config.brandLogo ? <img src={config.brandLogo} alt="" width={32} height={32} className="brand-logo" /> : undefined}
          />
        }
        links={row}
        group={more.length ? { label: "Guides", links: more } : undefined}
        actions={<a className="ss-header-cta" href="/record-video-online/">Record now</a>}
        menuLabel="Menu"
      />
    </>
  );
}

/** The site's footer: every published page, in columns, then the small print. */
export function SiteFooter({ config }: { config: SiteConfig }) {
  const groups = config.footerGroups ?? [];
  const note = config.footerNote ?? "";
  return (
    <Footer smallprint={<span>{note}</span>}>
      {groups.map((group, index) => (
        <div key={group.title} className="ss-footer-group">
          <h2>{group.title}</h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {group.links.map((l) => (
              <li key={l.href} style={{ padding: "4px 0" }}>
                <a href={l.href}>{l.label}</a>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <SiteEvents />
    </Footer>
  );
}
