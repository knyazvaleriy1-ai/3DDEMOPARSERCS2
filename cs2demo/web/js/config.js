// Build-time switches. `scripts/build_site.py` sets STATIC = true for the
// server-less web version (Render, GitHub Pages, Vercel): demos are parsed in
// the browser and kept in IndexedDB, map assets are static files next to the
// page. FACEIT_SERVICE is the address of the service that resolves FACEIT
// match links (scripts/faceit_server.mjs on Render); '' means the same site
// (api/faceit, as on Vercel).
export const STATIC = false;
export const FACEIT_SERVICE = '';
