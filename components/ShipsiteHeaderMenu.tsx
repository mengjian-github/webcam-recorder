"use client";

// Platform-owned. Keep the native disclosure usable before hydration and without JS.
import { useEffect, useRef, type ReactNode } from "react";

export function ShipsiteHeaderMenu({ className, children }: {
  className: "ss-header-menu" | "ss-header-group";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const doc = menu.ownerDocument;
    const win = doc.defaultView;
    function dismiss(event: Event) {
      if (menu?.open && !event.composedPath().includes(menu)) menu.open = false;
    }
    // A disclosure left open across a navigation (Back, or a page restored from
    // the cache) floats over the page and swallows the next tap. Reset it,
    // without moving focus.
    function reset() {
      if (menu?.open) menu.open = false;
    }
    // A container query can swap the two menus without resizing the window.
    // Forget the open state of the one that left the layout, without moving focus.
    const visibility = new ResizeObserver(() => {
      if (menu.open && !menu.getClientRects().length) menu.open = false;
    });
    visibility.observe(menu);
    doc.addEventListener("pointerdown", dismiss, true);
    doc.addEventListener("focusin", dismiss, true);
    win?.addEventListener("pageshow", reset);
    win?.addEventListener("popstate", reset);
    return () => {
      visibility.disconnect();
      doc.removeEventListener("pointerdown", dismiss, true);
      doc.removeEventListener("focusin", dismiss, true);
      win?.removeEventListener("pageshow", reset);
      win?.removeEventListener("popstate", reset);
    };
  }, []);
  return (
    <details ref={ref} className={className} onClick={(event) => {
      // A destination in the menu is a real link: its click is never intercepted
      // or prevented. Close the disclosure only after the browser has run the
      // link's own navigation — taking the tapped anchor out of the layout
      // during the click can cancel that navigation on touch browsers (the
      // dead "Recorder" tap, 2026-12-30).
      const menu = event.currentTarget;
      if (!menu.open || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      const link = target?.closest("a[href]");
      if (!link || !menu.contains(link)) return;
      menu.ownerDocument.defaultView?.setTimeout(() => { menu.open = false; }, 0);
    }} onKeyDown={(event) => {
      const menu = event.currentTarget;
      if (event.key !== "Escape" || event.defaultPrevented || !menu.open) return;
      event.preventDefault();
      menu.open = false;
      menu.querySelector("summary")?.focus({ preventScroll: true });
    }}>
      {children}
    </details>
  );
}
