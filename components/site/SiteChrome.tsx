"use client";

// The site's header and footer, one per page. These are the only header and footer the chrome carries; they render
// from the platform's Header, Brand, Container and Footer so every page shares one look. The header carries the
// visitor's account area at its right end (Sign in with Google, then the account menu).

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { Brand, Container, Footer, Header, HEADER_LINKS_MAX } from "@/components/Layout";
import { AccountArea } from "@/components/AccountArea";
import type { SiteConfig } from "@/lib/site-config";

const PLAN_NAMES: Record<string, string> = {
  free: "Free",
  pro: "Pro (monthly)",
  "pro-annual": "Pro (yearly)",
};
const planName = (id: string) => PLAN_NAMES[id] ?? id;

/** One visible header strip: the brand at the start (its logo painted as an img), then config.nav, then the account area. */
export function SiteHeader({ config, currentPath, action }: {
  config: SiteConfig;
  /** The path the visitor is on. Defaults to the pathname, so aria-current never depends on the page passing it. */
  currentPath?: string;
  /** The page's own header action (a tool link), when it has one. */
  action?: ReactNode;
}) {
  const pathname = usePathname();
  const here = currentPath ?? pathname ?? "/";
  const logo = config.brandLogo
    ? <img className="brand-logo" src={config.brandLogo} alt="" width={32} height={32} />
    : undefined;
  const isCurrent = (href: string): boolean => {
    const base = href.split("#")[0].split("?")[0].replace(/\/$/, "") || "/";
    return here === base || (base !== "/" && (here.startsWith(base)));
  };
  const links = (config.nav ?? []).slice(0, HEADER_LINKS_MAX).map((link) => {
    const current = isCurrent(link.href);
    return (
      <a
        key={link.href}
        href={link.href}
        className={current ? "active" : undefined}
        {...(current ? { "aria-current": "page" as const } : {})}
      >
        {link.label}
      </a>
    );
  });
  return (
    <>
      <a className="skip-link" href="#main">Skip to main content</a>
      <Header
        brand={<Brand name={config.brandName} logo={logo} href="/" />}
        links={<>{links}</>}
        actions={
          <>
            {action}
            <AccountArea planName={planName} />
          </>
        }
      />
    </>
  );
}

/** The site's footer: one column per config.footerGroups group, so every legal route stays linkable, then the note. */
export function SiteFooter({ config, note }: { config: SiteConfig; note?: ReactNode }) {
  const groups = config.footerGroups ?? [];
  return (
    <Footer
      smallprint={
        <>
          {config.footerNote ? <p>{config.footerNote}</p> : null}
          {note}
        </>
      }
    >
      <div className="ss-footer-brand">
        <Brand name={config.brandName} href="/" />
      </div>
      {groups.map((group) => (
        <div className="ss-footer-column" key={group.title}>
          <h2>{group.title}</h2>
          <ul>
            {group.links.map((link) => (
              <li key={link.href}>
                <a href={link.href}>{link.label}</a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Footer>
  );
}

/** The site's page shell: the header, the page, the footer, in one place. */
export function SiteChrome({
  config,
  currentPath,
  headerAction,
  note,
  children,
}: {
  config: SiteConfig;
  currentPath?: string;
  headerAction?: ReactNode;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <SiteHeader config={config} currentPath={currentPath} action={headerAction} />
      {children}
      <SiteFooter config={config} note={note} />
    </>
  );
}

export { Container };
