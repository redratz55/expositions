import type { APIRoute } from 'astro';
import { proofs } from '../lib/data';
import { sitemapPaths, sitemapXml } from '../lib/seo';

export const GET: APIRoute = async ({ site }) =>
  new Response(sitemapXml(site ?? new URL('https://expositions.dev'), sitemapPaths(await proofs())), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
