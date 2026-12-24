// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>.
// The page's geometry is the platform's layout kit (app/frame.css); the site's
// look is this recipe and the styles its engineer writes. Rules that fetch,
// execute or cover the page are not allowed in it.
export const recipeStyles: string = ":root{--background:#101C2E;--surface:#FFFFFF;--text:#E9F0F7;--accent:#B3261C;--secondary:#A9BDCB;--surface-alt:#EEF3F7;--line:#D6DEE6;--on-accent:#FFFFFF;--radius-panel:14px;--radius-control:9px;--font-display:\"Barlow Semi Condensed\",\"Archivo\",system-ui,sans-serif;--font-body:\"Archivo\",system-ui,-apple-system,sans-serif}\nhtml{background:var(--background)}\nbody{margin:0;background:var(--background);color:var(--text);font-family:var(--font-body);font-size:19px;line-height:1.5;-webkit-font-smoothing:antialiased}\nh1,h2,h3,.ss-button,.brand{font-family:var(--font-display);font-weight:600;letter-spacing:-0.01em}\n*:focus-visible{outline:3px solid var(--accent);outline-offset:2px}\n@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}";
