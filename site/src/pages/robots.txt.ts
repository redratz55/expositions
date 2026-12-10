import type { APIRoute } from 'astro';
import { robotsTxt } from '../lib/seo';

export const GET: APIRoute = ({ site }) =>
  new Response(robotsTxt(site ?? new URL('https://expositions.dev')), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
