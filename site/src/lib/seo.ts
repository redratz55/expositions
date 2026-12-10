// robots.txt and sitemap.xml, so search engines can find every page. Withdrawn proofs keep their page
// but are left out of the sitemap; compare pages (blind voting) are left out too.

const PAGES = ['/', '/about/', '/roadmap/', '/contributors/', '/desk/'];

export function robotsTxt(site: URL): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${new URL('/sitemap.xml', site).href}\n`;
}

export function sitemapPaths(proofs: { id: string; source: { withdrawn?: boolean } }[]): string[] {
  return [...PAGES, ...proofs.filter((p) => !p.source.withdrawn).map((p) => `/proofs/${p.id}/`)];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function sitemapXml(site: URL, paths: string[]): string {
  const urls = paths.map((p) => `  <url><loc>${esc(new URL(p, site).href)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
