// The site banner's Customize panel names only what the site has (job #12554): the
// visitor's own choices, kept in the browser, and Facebook's pixel. No Analytics
// switch and no Google: Google Analytics was removed (#12124) and the privacy page
// says "This site loads nothing from Google" (#12119).
//
// An answer stored by the old banner, with its own `analytics` field, still reads as
// it did, and nobody is asked again because of the change.
//
// The panel's picture is written to docs/mocks/cookie-panel/ (CAPTURE=1).
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ORIGIN, serveDist } from './harness';

async function open(context: BrowserContext) {
  await context.route('**', (route) => route.fulfill({ status: 200, body: '' }));
  await serveDist(context);
}

async function storeAnswer(context: BrowserContext, categories: Record<string, boolean>) {
  await context.addInitScript((c) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('gdpr-consent', JSON.stringify({ hasConsented: true, consentType: 'custom', timestamp: Date.now(), expiryDays: 365, categories: c }));
  }, categories);
}

const stored = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('gdpr-consent') ?? 'null') as { categories: Record<string, boolean> } | null)?.categories);

test.use({ timezoneId: 'Europe/Berlin' });

test('Customize shows your own choices and one Facebook switch; no Analytics, no Google', async ({ page, context }, info) => {
  await open(context);
  await page.goto(`${ORIGIN}/`);
  await page.getByTestId('customize-cookies-btn').click();
  const panel = page.getByTestId('cookie-preferences');
  await expect(panel).toBeVisible();

  await expect(panel.getByTestId('essential-section').getByRole('heading', { level: 4 })).toHaveText('Your Own Choices');
  await expect(panel.getByTestId('facebook-section').getByRole('heading', { level: 4 })).toHaveText('Facebook (Marketing Cookies)');
  await expect(panel.getByRole('checkbox')).toHaveCount(1);
  await expect(panel.getByTestId('marketing-toggle')).not.toBeChecked();
  await expect(page.getByTestId('analytics-toggle')).toHaveCount(0);

  const banner = (await page.getByTestId('cookie-consent-banner').textContent()) ?? '';
  expect(banner).not.toMatch(/google/i);
  expect(banner).not.toMatch(/analytics/i);

  if (process.env.CAPTURE) {
    await page.waitForTimeout(500); // the panel's slide-in
    await page.getByTestId('cookie-consent-banner').screenshot({ path: `docs/mocks/cookie-panel/${info.project.name.replace(/\s+/g, '-').toLowerCase()}.png` });
  }

  // The one switch writes Facebook's answer, with `analytics` equal to it.
  await panel.locator('label:has([data-testid="marketing-toggle"])').click();
  await panel.getByTestId('save-preferences-btn').click();
  await expect(panel).toBeHidden();
  expect(await stored(page)).toEqual({ essential: true, analytics: true, marketing: true });
});

test('Customize, switch left off: only your own choices, nothing to Facebook', async ({ page, context }) => {
  await open(context);
  const facebook: string[] = [];
  page.on('request', (r) => /facebook/.test(new URL(r.url()).hostname) && facebook.push(r.url()));
  await page.goto(`${ORIGIN}/`);
  await page.getByTestId('customize-cookies-btn').click();
  await page.getByTestId('save-preferences-btn').click();
  expect(await stored(page)).toEqual({ essential: true, analytics: false, marketing: false });
  await page.waitForLoadState('networkidle');
  expect(facebook).toEqual([]);
});

// Every answer the old banner could store. None is asked again; each reads as before.
const OLD_ANSWERS = [
  { analytics: true, marketing: true, pixel: true, events: true },
  { analytics: false, marketing: true, pixel: true, events: false },
  { analytics: true, marketing: false, pixel: false, events: false },
  { analytics: false, marketing: false, pixel: false, events: false },
];

for (const old of OLD_ANSWERS) {
  test(`an old answer (analytics ${old.analytics}, marketing ${old.marketing}) is not asked again and reads as before`, async ({ page, context }) => {
    await open(context);
    await storeAnswer(context, { essential: true, analytics: old.analytics, marketing: old.marketing });
    const facebook: string[] = [];
    page.on('request', (r) => /facebook/.test(new URL(r.url()).hostname) && facebook.push(r.url()));
    await page.goto(`${ORIGIN}/`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500); // past the banner's 1s delay
    await expect(page.getByTestId('cookie-consent-banner')).toHaveCount(0);

    // What every reader of the answer sees (BaseHead / Layout's inline script).
    const consent = await page.evaluate(() => (window as unknown as { __gdprConsent: Record<string, boolean> }).__gdprConsent);
    expect(consent).toMatchObject({ initialized: true, analytics: old.analytics, marketing: old.marketing });
    // analytics.ts sends book events to Facebook only with both, as before.
    expect(consent.analytics && consent.marketing).toBe(old.events);
    expect(facebook.some((u) => u.includes('connect.facebook.net'))).toBe(old.pixel);

    // Cookie Settings reopens the panel with Facebook's switch as it was.
    await page.evaluate(() => window.dispatchEvent(new Event('reopenCookieSettings')));
    const toggle = page.getByTestId('marketing-toggle');
    await expect(toggle).toHaveCount(1);
    if (old.marketing) await expect(toggle).toBeChecked();
    else await expect(toggle).not.toBeChecked();
    await expect(page.getByTestId('analytics-toggle')).toHaveCount(0);
    expect(await stored(page)).toEqual({ essential: true, analytics: old.analytics, marketing: old.marketing });
  });
}

test("the Cookie Policy describes the banner's choices as the panel shows them", async ({ page, context }) => {
  await open(context);
  await page.goto(`${ORIGIN}/cookie-policy/`);
  const options = page.getByTestId('cookie-banner-options');
  await expect(options.locator('li')).toHaveText([
    "Accept All: Allows Facebook's pixel",
    'Essential Only: Only your own choices are kept',
    "Customize: Shows your own choices, which are always kept, and one switch for Facebook's pixel",
    'On our advertising pages: Allow or No thanks',
  ]);
  expect(await options.textContent()).not.toMatch(/google|analytics/i);
});
