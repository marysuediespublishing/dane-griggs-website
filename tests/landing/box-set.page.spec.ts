// The Bride Program box-set landing page, as built (dist/), in a browser.
import { test, expect, type Page } from '@playwright/test';
import { BOX_SET_PATH, CTR_ENDPOINT, ORIGIN, browserStore, pixelCalls, serveDist, type ConfigEdit, type Served } from './harness';

const URL_ = `${ORIGIN}${BOX_SET_PATH}`;
// Book 1's paperback, ISBN-10 1090344376 (ISBN 9781090344373), from Book 1's paperbackAsin.
const PRINT = 'https://www.amazon.com/dp/1090344376';
// site-config attributionTags.US.the-bride-program-box-set (Desk's import, de70ad7). Book 1 has no print tag yet.
const KU_TAG = 'https://www.amazon.com/dp/B0B2M4RGCS?maas=maas_adg_3F91A019135483A3CEB6AC54EEF39FAA_afap_abs&ref_=aa_maas&tag=maas';
const KINDLE_TAG = 'https://www.amazon.com/dp/B0B2M4RGCS?maas=maas_adg_EE79A1F0E61FC2AB6B4C507B25EE46E5_afap_abs&ref_=aa_maas&tag=maas';
const HREF = { ku: KU_TAG, buy: KINDLE_TAG, paperback: PRINT } as const;
// The Press endpoint on.
const withEndpoint: ConfigEdit = (config) => ({ ...config, ctrEndpoint: CTR_ENDPOINT });

// The phone layout shows the closing set; desktop the sidebar.
const where = (page: Page) => ((page.viewportSize()?.width ?? 1280) >= 1024 ? 'side' : 'closing');

test.describe('renders static', () => {
  test.use({ javaScriptEnabled: false, timezoneId: 'America/New_York' });

  test('the whole page and working links with no script at all', async ({ page, context }) => {
    const served = await serveDist(context);
    await page.goto(URL_);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Bride Program Box Set');
    await expect(page.getByTestId('landing-hook')).toContainText('snake-like alien husbands');
    await expect(page.getByTestId('landing-books').locator('li')).toHaveCount(9);
    await expect(page.getByTestId('landing-reviews').locator('figure')).toHaveCount(4);
    for (const cta of ['ku', 'buy'] as const) {
      await expect(page.getByTestId(`landing-cta-${cta}-${where(page)}`)).toHaveAttribute('href', HREF[cta]);
    }
    await expect(page.getByTestId(`landing-cta-paperback-${where(page)}`)).toHaveAttribute('href', PRINT);
    // Kindle+ (Kindle Unlimited until 2026-10-22), in the words of Gwen's English landing pages.
    await expect(page.getByTestId(`landing-cta-ku-${where(page)}`)).toHaveText('Read free with Kindle+');
    await expect(page.locator('body')).toContainText('Free for Kindle+ members');
    await expect(page.locator('body')).not.toContainText('Kindle Unlimited');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Free for Kindle\+ members\.$/);
    await expect(page.getByTestId('landing-consent')).toBeHidden();
    expect(served.pixelRequested()).toBe(false);
  });

  test('unlinked and unindexed: no site nav, noindex', async ({ page, context }) => {
    await serveDist(context);
    await page.goto(URL_);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
    await expect(page.getByTestId('site-header')).toHaveCount(0);
    const hrefs = await page.locator('header a, footer a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    expect(hrefs).toEqual(['/', '/privacy-policy', '/cookie-policy']);
  });
});

test.describe('US visitor', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('pixel loads on Dane’s dataset with PageView carrying the campaign', async ({ page, context }) => {
    const served = await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_source=meta&utm_campaign=x`);
    await expect.poll(() => pixelCalls(page)).toContainEqual(['init', '2527209327539510']);
    expect(await pixelCalls(page)).toContainEqual(['track', 'PageView', { campaign: 'x' }]);
    expect(served.pixelRequested()).toBe(true);
    await expect(page.getByTestId('landing-consent')).toBeHidden();
  });

  test('each button fires its event and the CTR beacon', async ({ page, context }) => {
    const served = await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_source=meta&utm_campaign=x`);
    await expect.poll(() => pixelCalls(page)).toContainEqual(['init', '2527209327539510']);
    const events = { ku: 'LandingClickKU', buy: 'LandingClickBuy', paperback: 'LandingClickPaperback' } as const;
    for (const [cta, event] of Object.entries(events)) {
      await page.getByTestId(`landing-cta-${cta}-${where(page)}`).click();
      const detail = { page: 'bride-program-box-set', market: 'US', cta, source: 'ad', campaign: 'x', utm_source: 'meta', utm_campaign: 'x' };
      expect(await pixelCalls(page)).toContainEqual(['trackCustom', event, detail]);
      // The count: the page, the button, the page's campaign. Nothing else.
      await expect.poll(() => served.beacons).toContainEqual({ metric: 'press.landing.ctr', page: 'bride-program-box-set', cta, utm_campaign: 'x' });
    }
    expect(page.url()).toContain(BOX_SET_PATH); // nothing followed
  });

  test('the phone bar fires too, and organic visitors are labelled so', async ({ page, context }) => {
    test.skip((page.viewportSize()?.width ?? 1280) >= 1024, 'the bar is the phone layout');
    await serveDist(context);
    await page.goto(URL_);
    await expect.poll(() => pixelCalls(page)).toContainEqual(['init', '2527209327539510']);
    await page.getByTestId('landing-cta-ku-bar').click();
    expect(await pixelCalls(page)).toContainEqual([
      'trackCustom',
      'LandingClickKU',
      { page: 'bride-program-box-set', market: 'US', cta: 'ku', source: 'organic', campaign: '' },
    ]);
  });
});

test.describe('tags per product and door, not per ad', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('each button takes its door\'s tag whatever the campaign; the untagged paperback is the bare /dp link and listed as missing', async ({ page, context }) => {
    await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_campaign=x`);
    for (const set of ['side', 'closing', 'bar']) {
      for (const cta of ['ku', 'buy', 'paperback'] as const) {
        if (set === 'bar' && cta === 'paperback') continue;
        await expect(page.getByTestId(`landing-cta-${cta}-${set}`)).toHaveAttribute('href', HREF[cta]);
      }
    }
    const config = JSON.parse((await page.locator('#landing-config').textContent()) ?? '{}');
    expect(config.missingTags).toEqual([{ product: 'the-bride-program', door: 'print', href: PRINT }]);
    expect(config).not.toHaveProperty('campaignLinks');
  });

  test('the utm_* are remembered for the tab session and ride every click unchanged', async ({ page, context }) => {
    await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_source=meta&utm_medium=paid&utm_campaign=x&utm_content=ad-b`);
    await page.goto(URL_);
    await expect.poll(() => pixelCalls(page)).toContainEqual(['init', '2527209327539510']);
    await page.getByTestId(`landing-cta-buy-${where(page)}`).click();
    expect(await pixelCalls(page)).toContainEqual([
      'trackCustom',
      'LandingClickBuy',
      { page: 'bride-program-box-set', market: 'US', cta: 'buy', source: 'ad', campaign: 'x', utm_source: 'meta', utm_medium: 'paid', utm_campaign: 'x', utm_content: 'ad-b' },
    ]);
  });
});

// Ruling #12109: views and presses are counted for every visitor, as totals, from the page's
// own address alone; outside a US time zone nothing is stored and nothing goes to Facebook
// before Allow. Each test says what is counted, what is stored and what goes to Facebook.
const VIEW = { metric: 'press.landing.view', page: 'bride-program-box-set', utm_campaign: 'x' };
const press = (cta: string) => ({ metric: 'press.landing.ctr', page: 'bride-program-box-set', cta, utm_campaign: 'x' });
const toFacebook = (served: Served) => served.sent.filter((u) => !u.startsWith(CTR_ENDPOINT));
const NOTHING_STORED = { cookies: [], session: {}, local: {} };

test.describe('visitor outside a US time zone', () => {
  test.use({ timezoneId: 'Europe/London' });

  test('no answer: the view and each press are counted; nothing stored; nothing to Facebook', async ({ page, context }) => {
    const served = await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_source=meta&utm_campaign=x&utm_content=ad-b`);
    await expect(page.getByTestId('landing-consent')).toBeVisible();
    await expect.poll(() => served.beacons).toEqual([VIEW]);
    expect(await browserStore(page)).toEqual(NOTHING_STORED);

    await page.getByTestId(`landing-cta-ku-${where(page)}`).click();
    await page.getByTestId(`landing-cta-buy-${where(page)}`).click();
    await expect.poll(() => served.beacons).toEqual([VIEW, press('ku'), press('buy')]);
    expect(await browserStore(page)).toEqual(NOTHING_STORED);
    expect(await pixelCalls(page)).toEqual([]);
    expect(served.pixelRequested()).toBe(false);
    expect(toFacebook(served)).toEqual([]);
    expect(page.url()).toContain(BOX_SET_PATH); // nothing followed
  });

  test('No thanks: still counted; nothing stored, not even the answer; nothing to Facebook', async ({ page, context }) => {
    const served = await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_source=meta&utm_campaign=x`);
    await page.getByTestId('landing-consent-deny').click();
    await expect(page.getByTestId('landing-consent')).toBeHidden();
    await page.getByTestId(`landing-cta-ku-${where(page)}`).click();
    await expect.poll(() => served.beacons).toEqual([VIEW, press('ku')]);
    expect(await browserStore(page)).toEqual(NOTHING_STORED);

    // The answer isn't kept, so the bar asks again; the next view is counted all the same.
    await page.reload();
    await expect(page.getByTestId('landing-consent')).toBeVisible();
    await expect.poll(() => served.beacons).toEqual([VIEW, press('ku'), VIEW]);
    expect(await browserStore(page)).toEqual(NOTHING_STORED);
    expect(await pixelCalls(page)).toEqual([]);
    expect(served.pixelRequested()).toBe(false);
    expect(toFacebook(served)).toEqual([]);
  });

  test('Allow: counted as before; the press goes to Facebook; the page stores what it stores today', async ({ page, context }) => {
    const served = await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_source=meta&utm_campaign=x`);
    await expect.poll(() => served.beacons).toEqual([VIEW]);
    expect(await browserStore(page)).toEqual(NOTHING_STORED);

    await page.getByTestId('landing-consent-allow').click();
    await expect(page.getByTestId('landing-consent')).toBeHidden();
    await expect.poll(() => pixelCalls(page)).toContainEqual(['init', '2527209327539510']);
    expect(served.pixelRequested()).toBe(true);
    expect(await browserStore(page)).toEqual({
      cookies: [],
      session: { dg_landing_from_ad: '1', dg_landing_utm: JSON.stringify({ utm_source: 'meta', utm_campaign: 'x' }) },
      local: { dg_marketing_consent: 'granted' },
    });

    await page.getByTestId(`landing-cta-buy-${where(page)}`).click();
    expect(await pixelCalls(page)).toContainEqual([
      'trackCustom',
      'LandingClickBuy',
      { page: 'bride-program-box-set', market: 'US', cta: 'buy', source: 'ad', campaign: 'x', utm_source: 'meta', utm_campaign: 'x' },
    ]);
    await expect.poll(() => served.beacons).toEqual([VIEW, press('buy')]);

    // Allow is kept: the next load is not asked, and the pixel loads unasked.
    await page.reload();
    await expect(page.getByTestId('landing-consent')).toBeHidden();
    await expect.poll(() => pixelCalls(page)).toContainEqual(['init', '2527209327539510']);
    await expect.poll(() => served.beacons).toEqual([VIEW, press('buy'), VIEW]);
  });
});

test.describe('visitor in a US time zone', () => {
  test.use({ timezoneId: 'America/Chicago' });

  test('no change: the pixel unasked, the press to Facebook, the tab keeps the utm_* as before; view and press counted', async ({ page, context }) => {
    const served = await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_source=meta&utm_campaign=x`);
    await expect(page.getByTestId('landing-consent')).toBeHidden();
    await expect.poll(() => pixelCalls(page)).toContainEqual(['init', '2527209327539510']);
    expect(served.pixelRequested()).toBe(true);
    expect(await browserStore(page)).toEqual({
      cookies: [],
      session: { dg_landing_from_ad: '1', dg_landing_utm: JSON.stringify({ utm_source: 'meta', utm_campaign: 'x' }) },
      local: {},
    });
    await page.getByTestId(`landing-cta-ku-${where(page)}`).click();
    expect(await pixelCalls(page)).toContainEqual(['trackCustom', 'LandingClickKU', expect.objectContaining({ cta: 'ku', campaign: 'x' })]);
    await expect.poll(() => served.beacons).toEqual([VIEW, press('ku')]);
  });

  test('the count takes its campaign from the page\'s own address, never from what the tab stored', async ({ page, context }) => {
    const served = await serveDist(context, withEndpoint);
    await page.goto(`${URL_}?utm_source=meta&utm_campaign=x`);
    await page.goto(URL_);
    await expect.poll(() => pixelCalls(page)).toContainEqual(['init', '2527209327539510']);
    await page.getByTestId(`landing-cta-ku-${where(page)}`).click();
    // The pixel event still carries the tab's remembered campaign, as before.
    expect(await pixelCalls(page)).toContainEqual(['trackCustom', 'LandingClickKU', expect.objectContaining({ campaign: 'x', utm_campaign: 'x' })]);
    await expect
      .poll(() => served.beacons)
      .toEqual([VIEW, { metric: 'press.landing.view', page: 'bride-program-box-set' }, { metric: 'press.landing.ctr', page: 'bride-program-box-set', cta: 'ku' }]);
  });
});
