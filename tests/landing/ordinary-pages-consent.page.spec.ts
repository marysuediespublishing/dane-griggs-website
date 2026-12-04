// Ordinary pages (Layout, BaseHead), not the landing pages: which hosts a visitor's
// browser contacts, by time zone and consent answer (ruling #12109, rule 3).
// Outside a US time zone nothing goes to Facebook before Allow; in a US zone the
// pixel loads at once, as before. Nothing goes to Google in any zone or after any
// answer: the fonts are served from danegriggs.com and Google Analytics was removed
// (decision #12411). Every request off danegriggs.com is answered
// here (an empty 200), so nothing leaves the machine; the hosts are recorded.
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ORIGIN, serveDist } from './harness';

const FACEBOOK = /(^|\.)(facebook\.(net|com)|fbcdn\.net)$/;
// Google Fonts, Google Analytics / Tag Manager, and any other Google host.
const GOOGLE = /(^|\.)(google|googleapis|gstatic|googletagmanager|google-analytics|doubleclick)\.[a-z.]+$/;

// No zone or answer sends Google anything, and the head hints no Google host.
test.afterEach(async ({ page }) => {
  if (page.isClosed()) return;
  expect((await hintedHosts(page)).filter((h) => GOOGLE.test(h)), 'Google host hinted').toEqual([]);
  expect(await page.evaluate(() => 'gtag' in window || 'dataLayer' in window), 'gtag on the page').toBe(false);
});

interface Recorded {
  /** Hostnames of every request the page made, origin excluded, in order, deduplicated. */
  hosts: () => string[];
}

async function record(context: BrowserContext, page: Page): Promise<Recorded> {
  // Lowest priority: anything the harness doesn't serve is answered empty, never sent.
  await context.route('**', (route) => route.fulfill({ status: 200, body: '' }));
  await serveDist(context);
  return listen(page);
}

function listen(page: Page): Recorded {
  const seen: string[] = [];
  page.on('request', (req) => {
    const { protocol, hostname } = new URL(req.url());
    if (!protocol.startsWith('http') || `${protocol}//${hostname}` === ORIGIN) return;
    if (!seen.includes(hostname)) seen.push(hostname);
  });
  return {
    hosts: () => {
      expect(seen.filter((h) => GOOGLE.test(h)), 'Google request').toEqual([]);
      return [...seen];
    },
  };
}

/** Hosts the page's head asks the browser to connect to ahead of time. */
async function hintedHosts(page: Page): Promise<string[]> {
  return page.$$eval('link[rel~="preconnect"], link[rel~="dns-prefetch"], link[rel~="preload"]', (links) =>
    links.map((l) => new URL((l as HTMLLinkElement).href).hostname),
  );
}

async function settle(page: Page) {
  // The banner appears after 1s; the analytics island loads with it.
  await expect(page.getByTestId('cookie-consent-banner')).toBeVisible();
  await page.waitForLoadState('networkidle');
}

// Layout pages carry the banner: the visitor answers on the page.
for (const path of ['/']) {
  test.describe(`${path} outside a US time zone`, () => {
    test.use({ timezoneId: 'Europe/Berlin' });

    test('no answer: nothing to Facebook', async ({ page, context }) => {
      const rec = await record(context, page);
      await page.goto(`${ORIGIN}${path}`);
      await settle(page);
      console.log(`[hosts] ${path} Europe/Berlin, no answer: ${JSON.stringify(rec.hosts())}`);
      expect(rec.hosts().filter((h) => FACEBOOK.test(h))).toEqual([]);
      expect((await hintedHosts(page)).filter((h) => FACEBOOK.test(h))).toEqual([]);
    });

    test('Decline: nothing to Facebook, on this page or the next', async ({ page, context }) => {
      const rec = await record(context, page);
      await page.goto(`${ORIGIN}${path}`);
      await settle(page);
      await page.getByTestId('reject-all-cookies-btn').click();
      await page.waitForLoadState('networkidle');
      await page.reload();
      await page.waitForLoadState('networkidle');
      console.log(`[hosts] ${path} Europe/Berlin, Decline: ${JSON.stringify(rec.hosts())}`);
      expect(rec.hosts().filter((h) => FACEBOOK.test(h))).toEqual([]);
    });

    test('Allow: Facebook loads at once, and on the next page', async ({ page, context }) => {
      const rec = await record(context, page);
      await page.goto(`${ORIGIN}${path}`);
      await settle(page);
      expect(rec.hosts()).not.toContain('connect.facebook.net');
      await page.getByTestId('accept-all-cookies-btn').click();
      await expect.poll(() => rec.hosts()).toContain('connect.facebook.net');
      const queued = await page.evaluate(() =>
        ((window as unknown as { fbq?: { queue?: ArrayLike<unknown>[] } }).fbq?.queue ?? []).map((a) => Array.from(a)),
      );
      expect(queued).toContainEqual(['consent', 'grant']);
      expect(queued).toContainEqual(['track', 'PageView']);
      console.log(`[hosts] ${path} Europe/Berlin, Allow: ${JSON.stringify(rec.hosts())}`);

      const second = await context.newPage();
      const next = listen(second);
      await second.goto(`${ORIGIN}${path}`);
      await expect.poll(() => next.hosts()).toContain('connect.facebook.net');
    });
  });

  test.describe(`${path} in a US time zone`, () => {
    test.use({ timezoneId: 'America/Chicago' });

    test('no answer: Facebook loads as before', async ({ page, context }) => {
      const rec = await record(context, page);
      await page.goto(`${ORIGIN}${path}`);
      await settle(page);
      console.log(`[hosts] ${path} America/Chicago, no answer: ${JSON.stringify(rec.hosts())}`);
      expect(rec.hosts()).toContain('connect.facebook.net');
    });

    test('Allow: Facebook hears the grant, with no Google tag to carry it', async ({ page, context }) => {
      const rec = await record(context, page);
      await page.goto(`${ORIGIN}${path}`);
      await settle(page);
      await page.getByTestId('accept-all-cookies-btn').click();
      await page.waitForLoadState('networkidle');
      console.log(`[hosts] ${path} America/Chicago, Allow: ${JSON.stringify(rec.hosts())}`);
      expect(rec.hosts()).toContain('connect.facebook.net');
      const queued = await page.evaluate(() =>
        ((window as unknown as { fbq?: { queue?: ArrayLike<unknown>[] } }).fbq?.queue ?? []).map((a) => Array.from(a)),
      );
      expect(queued).toContainEqual(['consent', 'grant']);
      expect(queued).toContainEqual(['track', 'PageView']);
    });

    test('Decline: Facebook still loads, with consent revoked, as before', async ({ page, context }) => {
      const rec = await record(context, page);
      await page.goto(`${ORIGIN}${path}`);
      await settle(page);
      await page.getByTestId('reject-all-cookies-btn').click();
      await page.reload();
      await page.waitForLoadState('networkidle');
      console.log(`[hosts] ${path} America/Chicago, Decline: ${JSON.stringify(rec.hosts())}`);
      expect(rec.hosts()).toContain('connect.facebook.net');
      const queued = await page.evaluate(() =>
        ((window as unknown as { fbq?: { queue?: ArrayLike<unknown>[] } }).fbq?.queue ?? []).map((a) => Array.from(a)),
      );
      expect(queued).toContainEqual(['consent', 'revoke']);
    });
  });
}

// BaseHead pages (the blog) carry no banner: they read the answer given on a
// Layout page, from localStorage.
async function storedAnswer(context: BrowserContext, marketing: boolean) {
  await context.addInitScript((m) => {
    localStorage.setItem(
      'gdpr-consent',
      JSON.stringify({ hasConsented: true, timestamp: Date.now(), expiryDays: 365, categories: { essential: true, analytics: m, marketing: m } }),
    );
  }, marketing);
}

const BLOG = '/blog/bride-program-launch/';
const answers = [
  { name: 'no answer', marketing: undefined },
  { name: 'Decline', marketing: false },
  { name: 'Allow', marketing: true },
] as const;

for (const zone of ['Europe/Berlin', 'America/Chicago']) {
  test.describe(`${BLOG} in ${zone}`, () => {
    test.use({ timezoneId: zone });
    for (const answer of answers) {
      const loads = zone === 'America/Chicago' || answer.marketing === true;
      test(`${answer.name}: Facebook ${loads ? 'loads' : 'not contacted'}`, async ({ page, context }) => {
        if (answer.marketing !== undefined) await storedAnswer(context, answer.marketing);
        const rec = await record(context, page);
        await page.goto(`${ORIGIN}${BLOG}`);
        await page.waitForLoadState('networkidle');
        console.log(`[hosts] ${BLOG} ${zone}, ${answer.name}: ${JSON.stringify(rec.hosts())}`);
        if (loads) {
          expect(rec.hosts()).toContain('connect.facebook.net');
        } else {
          expect(rec.hosts().filter((h) => FACEBOOK.test(h))).toEqual([]);
          expect((await hintedHosts(page)).filter((h) => FACEBOOK.test(h))).toEqual([]);
        }
      });
    }
  });
}

test('/ loads its fonts from danegriggs.com', async ({ page, context }) => {
  await record(context, page);
  const fonts: string[] = [];
  page.on('response', (res) => {
    if (res.url().endsWith('.woff2')) fonts.push(`${res.status()} ${res.url()}`);
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  expect(fonts.length).toBeGreaterThan(0);
  for (const f of fonts) expect(f).toMatch(/^200 https:\/\/danegriggs\.com\/fonts\/[a-z-]+\.woff2$/);
  expect(await page.evaluate(() => document.fonts.check('16px Inter'))).toBe(true);
});

// With Google Analytics gone, a book press after Allow must still reach Facebook
// (it used to go through GA's loaded tag: #12411, Owl's point 1).
for (const zone of ['Europe/Berlin', 'America/Chicago']) {
  test.describe(`/books/ in ${zone}`, () => {
    test.use({ timezoneId: zone });

    test('Allow, then a buy press: Facebook gets the book event, Google nothing', async ({ page, context }) => {
      const rec = await record(context, page);
      await page.goto(`${ORIGIN}/books/`);
      await settle(page);
      await page.getByTestId('accept-all-cookies-btn').click();
      await expect.poll(() => rec.hosts()).toContain('connect.facebook.net');
      const popup = context.waitForEvent('page');
      await page.locator('[data-testid^="featured-purchase-"]').first().click();
      await (await popup).close();
      const queued = await page.evaluate(() =>
        ((window as unknown as { fbq?: { queue?: ArrayLike<unknown>[] } }).fbq?.queue ?? []).map((a) => Array.from(a).slice(0, 2)),
      );
      expect(queued).toContainEqual(['consent', 'grant']);
      expect(
        queued.some(([m, e]) => (m === 'trackCustom' && e === 'KindleUnlimitedClick') || (m === 'track' && e === 'Purchase')),
        JSON.stringify(queued),
      ).toBe(true);
      console.log(`[hosts] /books/ ${zone}, Allow + buy press: ${JSON.stringify(rec.hosts())}`);
    });
  });
}
