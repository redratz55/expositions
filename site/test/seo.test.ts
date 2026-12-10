import { describe, expect, it } from 'vitest';
import { robotsTxt, sitemapPaths, sitemapXml } from '../src/lib/seo';

const SITE = new URL('https://expositions.dev');

describe('robots.txt', () => {
  it('allows every crawler everywhere and names the sitemap', () => {
    const t = robotsTxt(SITE);
    expect(t).toContain('User-agent: *\nAllow: /\n');
    expect(t).not.toMatch(/Disallow:\s*\//);
    expect(t).toContain('Sitemap: https://expositions.dev/sitemap.xml');
  });
});

describe('sitemap', () => {
  const proofs = [
    { id: 'a1', source: { withdrawn: false } },
    { id: 'gone', source: { withdrawn: true } },
    { id: 'b2', source: {} },
  ];

  it('lists the main pages and every proof that is not withdrawn', () => {
    expect(sitemapPaths(proofs)).toEqual(['/', '/about/', '/roadmap/', '/contributors/', '/desk/', '/proofs/a1/', '/proofs/b2/']);
  });

  it('writes absolute, escaped URLs in the sitemap protocol', () => {
    const x = sitemapXml(SITE, ['/', '/proofs/a&b/']);
    expect(x.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true);
    expect(x).toContain('<url><loc>https://expositions.dev/</loc></url>');
    expect(x).toContain('<loc>https://expositions.dev/proofs/a&amp;b/</loc>');
    expect(x.trimEnd().endsWith('</urlset>')).toBe(true);
  });
});
