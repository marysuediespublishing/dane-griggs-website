// The privacy page's "How we count visits" words (decision #12505, the DANEGRIGGS.COM
// words, approved exactly as written), each sentence held to what the built site does.
// A sentence that is about a server (what Ad Desk keeps, what a host logs) is held here to
// what the browser sends it; what the server keeps is Ad Desk's, not this repo's.
//
// Every request off danegriggs.com is answered here and recorded, so nothing leaves the machine.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { BOX_SET_PATH, ORIGIN, browserStore, serveDist } from './harness';

const WORDS = [
  'We count how many times each page is opened and how many times each button is pressed. These are totals for the day. A count carries no cookie and no identifier, nothing is stored in your browser to make it, and we do not keep your IP address or any detail of your browser with it. We cannot tell one visitor from another, and we cannot see who buys a book.',
  "Facebook. We advertise on Facebook. If your browser's clock is set to a United States time zone, Facebook's advertising pixel loads when you open any page of this site. Everywhere else, it loads only if you press Allow. Until you do, this site sends nothing to Facebook.",
  "What is stored in your browser. Your own choices, wherever you are: your answer to the cookie question may be kept so that we need not ask again, and your light or dark setting is kept if you change it. Beyond those, outside a United States time zone nothing is stored unless you press Allow. In a United States time zone, or after Allow, Facebook's pixel sets its own cookies, and a page you reached from one of our ads keeps the campaign details from the ad's link until you close the tab.",
  "Who receives your IP address. This site's pages are served by GitHub. Our counts are received by our own services, which run on Cloudflare and Vercel. Like every web host, each of them receives your IP address in order to answer your browser, and keeps its own request logs under its own privacy terms. We do not copy addresses out of those logs or join them to anything. This site loads nothing from Google.",
];

const AD_DESK = 'ad-desk.oftomorrow.press';
const SIGNALS = 'signals.oftomorrow.net';
const FACEBOOK = /(^|\.)(facebook\.(net|com)|fbcdn\.net)$/;
const GOOGLE = /(^|\.)(google|googleapis|gstatic|googletagmanager|google-analytics|doubleclick)\.[a-z.]+$/;
/** Our own services (the counts), and Facebook: the only hosts a page may contact. */
const ALLOWED = (h: string) => h === AD_DESK || h === SIGNALS || FACEBOOK.test(h);
/** The only keys a page may write without Allow, anywhere: the visitor's own choices. */
const OWN_CHOICES = ['gdpr-consent', 'dg_marketing_consent', 'theme'];
const COUNT_KEYS = ['metric', 'page', 'cta', 'target', 'utm_campaign'];
const LANDING = `${ORIGIN}${BOX_SET_PATH}?utm_source=meta&utm_campaign=x&fbclid=AbC123`;
const where = (page: Page) => ((page.viewportSize()?.width ?? 1280) >= 1024 ? 'side' : 'closing');

interface Seen {
  hosts: string[];
  counts: Record<string, unknown>[];
  countRequests: { cookie?: string }[];
}

// The real build, the real count endpoint (Ad Desk), answered here.
async function open(context: BrowserContext, page: Page): Promise<Seen> {
  const seen: Seen = { hosts: [], counts: [], countRequests: [] };
  await context.route('**', (route) => route.fulfill({ status: 200, body: '' }));
  await context.route(`https://${AD_DESK}/**`, async (route) => {
    seen.counts.push(JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>);
    seen.countRequests.push({ cookie: (await route.request().allHeaders()).cookie });
    return route.fulfill({ status: 204, body: '' });
  });
  await serveDist(context);
  page.on('request', (req) => {
    const { protocol, hostname } = new URL(req.url());
    if (!protocol.startsWith('http') || `${protocol}//${hostname}` === ORIGIN) return;
    if (!seen.hosts.includes(hostname)) seen.hosts.push(hostname);
  });
  return seen;
}

function onlyOwnChoices(store: Awaited<ReturnType<typeof browserStore>>) {
  expect(store.cookies).toEqual([]);
  expect(store.session).toEqual({});
  expect(Object.keys(store.local).filter((k) => !OWN_CHOICES.includes(k))).toEqual([]);
}

test('the privacy page carries the approved words exactly, under "How we count visits", with a fixed date', async ({ page, context }) => {
  await open(context, page);
  await page.goto(`${ORIGIN}/privacy-policy/`);
  const section = page.getByTestId('how-we-count-visits');
  await expect(section.getByRole('heading', { level: 2 })).toHaveText('How we count visits');
  for (const [i, words] of WORDS.entries()) {
    expect(await page.getByTestId(`privacy-words-${i + 1}`).evaluate((li) => li.textContent?.trim())).toBe(words);
  }
  await expect(section.locator('li')).toHaveCount(4);
  await expect(page.getByTestId('privacy-updated')).toHaveText('Last updated: December 4, 2026');
});

test.describe('outside a US time zone', () => {
  test.use({ timezoneId: 'Europe/Berlin' });

  test('1: each page opened and each button pressed is counted; a count carries no cookie or identifier, nothing is stored to make it', async ({ page, context }) => {
    const seen = await open(context, page);
    await page.goto(LANDING);
    await page.getByTestId(`landing-cta-ku-${where(page)}`).click();
    await expect.poll(() => seen.counts.map((c) => c.metric)).toEqual(['press.landing.view', 'press.landing.ctr']);
    // No identifier, no time, no browser detail: only what places the count on its ad run.
    for (const count of seen.counts) expect(Object.keys(count).filter((k) => !COUNT_KEYS.includes(k))).toEqual([]);
    expect(seen.countRequests.map((r) => r.cookie ?? '')).toEqual(['', '']);
    expect(await browserStore(page)).toEqual({ cookies: [], session: {}, local: {} });
  });

  test('1: we cannot see who buys a book — the Amazon link is the same for every visitor', async ({ browser }) => {
    const hrefs: string[][] = [];
    for (const query of ['?utm_campaign=x&fbclid=one', '?utm_campaign=y&fbclid=two']) {
      const context = await browser.newContext({ timezoneId: 'Europe/Berlin' });
      const page = await context.newPage();
      await open(context, page);
      await page.goto(`${ORIGIN}${BOX_SET_PATH}${query}`);
      await page.getByTestId(`landing-cta-ku-${where(page)}`).click();
      hrefs.push(await page.$$eval('[data-landing-cta]', (as) => as.map((a) => (a as HTMLAnchorElement).href)));
      await context.close();
    }
    expect(hrefs[0]).toEqual(hrefs[1]);
    for (const href of hrefs[0]) expect(href).not.toMatch(/fbclid|utm_|one|two/);
  });

  for (const path of ['/', BOX_SET_PATH]) {
    test(`2, 3: ${path} — no answer: nothing to Facebook and nothing stored; Allow: the pixel loads`, async ({ page, context }) => {
      const seen = await open(context, page);
      await page.goto(`${ORIGIN}${path}?utm_source=meta&utm_campaign=x`);
      const landing = path === BOX_SET_PATH;
      const allow = landing ? page.getByTestId('landing-consent-allow') : page.getByTestId('accept-all-cookies-btn');
      await expect(allow).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(seen.hosts.filter((h) => FACEBOOK.test(h))).toEqual([]);
      expect(await browserStore(page)).toEqual({ cookies: [], session: {}, local: {} });

      await allow.click();
      await expect.poll(() => seen.hosts.filter((h) => FACEBOOK.test(h))).toContain('connect.facebook.net');
      // "your answer to the cookie question may be kept"
      const store = await browserStore(page);
      expect(Object.keys(store.local)).toEqual([landing ? 'dg_marketing_consent' : 'gdpr-consent']);
    });
  }

  test("2, 3: the site banner's Essential Only keeps only the answer, and sends nothing to Facebook", async ({ page, context }) => {
    const seen = await open(context, page);
    await page.goto(`${ORIGIN}/`);
    await page.getByTestId('reject-all-cookies-btn').click();
    await page.waitForLoadState('networkidle');
    onlyOwnChoices(await browserStore(page));
    expect(seen.hosts.filter((h) => FACEBOOK.test(h))).toEqual([]);
  });

  test('3: the light or dark setting is kept only if it changes (no control on the site changes it today)', async ({ page, context }) => {
    await open(context, page);
    await page.goto(`${ORIGIN}/`);
    await page.waitForLoadState('networkidle');
    expect((await browserStore(page)).local).toEqual({});
    await page.evaluate(() => document.documentElement.classList.toggle('dark'));
    await expect.poll(async () => Object.keys((await browserStore(page)).local)).toEqual(['theme']);
  });
});

test.describe('in a US time zone', () => {
  test.use({ timezoneId: 'America/Chicago' });

  for (const path of ['/', BOX_SET_PATH]) {
    test(`2: ${path} — Facebook's pixel loads when the page opens, unasked`, async ({ page, context }) => {
      const seen = await open(context, page);
      await page.goto(`${ORIGIN}${path}`);
      await expect.poll(() => seen.hosts).toContain('connect.facebook.net');
    });
  }

  test("3: a page reached from an ad keeps the ad link's campaign details in the tab's session storage, and nothing else", async ({ page, context }) => {
    await open(context, page);
    await page.goto(LANDING);
    await page.waitForLoadState('networkidle');
    expect(await browserStore(page)).toEqual({
      cookies: [], // Facebook's own cookies are set by its script, stubbed here
      session: { dg_landing_from_ad: '1', dg_landing_utm: JSON.stringify({ utm_source: 'meta', utm_campaign: 'x' }) },
      local: {},
    });
  });
});

for (const timezoneId of ['Europe/Berlin', 'America/Chicago']) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });

    test('4: a page contacts only our own count services and Facebook, and nothing from Google', async ({ page, context }) => {
      const seen = await open(context, page);
      for (const path of ['/', BOX_SET_PATH, '/privacy-policy/', '/cookie-policy/']) {
        await page.goto(`${ORIGIN}${path}?utm_source=meta&utm_campaign=x`);
        await page.waitForLoadState('networkidle');
      }
      await page.goto(`${ORIGIN}${BOX_SET_PATH}`);
      const allow = page.getByTestId('landing-consent-allow');
      if (await allow.isVisible()) await allow.click();
      await page.getByTestId(`landing-cta-buy-${where(page)}`).click();
      await page.waitForLoadState('networkidle');
      expect(seen.hosts.filter((h) => !ALLOWED(h))).toEqual([]);
      expect(seen.hosts.filter((h) => GOOGLE.test(h))).toEqual([]);
    });
  });
}

test("4: served by GitHub (Pages' custom-domain file); counts go to our own services; no Google host anywhere in the build", () => {
  expect(readFileSync(join(process.cwd(), 'public/CNAME'), 'utf8').trim()).toBe('danegriggs.com');
  expect(readFileSync(join(process.cwd(), 'src/content/settings/site-config.md'), 'utf8')).toContain(`pressCtrEndpoint: "https://${AD_DESK}/`);
  expect(readFileSync(join(process.cwd(), 'src/layouts/Layout.astro'), 'utf8')).toContain(`https://${SIGNALS}/api/pixel`);
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else if (['.html', '.css', '.js'].includes(extname(file)) && /fonts\.googleapis|fonts\.gstatic|googletagmanager|google-analytics/.test(readFileSync(file, 'utf8')))
        hits.push(file);
    }
  };
  walk(join(process.cwd(), 'dist'));
  expect(hits).toEqual([]);
});
