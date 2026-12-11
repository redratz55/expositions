declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    ADMIN_TOKEN: string;
    CONTENT_BASE_URL: string;
    GITHUB_CLIENT_ID: string;
    GITHUB_CLIENT_SECRET: string;
    SITE_ORIGIN: string;
    TEST_MIGRATIONS: import('cloudflare:test').D1Migration[];
  }
}

/** Vite's raw imports (a source file as text), for the points firewall test. */
declare module '*?raw' {
  const text: string;
  export default text;
}
