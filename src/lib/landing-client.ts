/**
 * Ad landing pages: the browser half (see landing.ts for the build-time half).
 *
 * Ruling #12109: the page counts views and presses as totals for every visitor,
 * with no cookie, no stored value and no identifier; Facebook's pixel, and
 * anything the page stores, are for a visitor outside the US only after Allow.
 *
 * - Ad Desk's count: on load a `press.landing.view` and on each button a keepalive
 *   `press.landing.ctr`, for every visitor in every time zone, whatever they
 *   answered on the consent bar. The body is the page, the button (`cta`, and
 *   `target` on a page of several doors) and the `utm_campaign` of this page's own
 *   address (what places it on its ad run). Nothing else, and never a stored value.
 * - Storage: in a US time zone, or after Allow (here, or marketing in the site's own
 *   banner), the page's utm_* and ad flag are remembered for the tab session and the
 *   Allow in localStorage. Otherwise the page stores nothing: no sessionStorage, no
 *   localStorage, no cookie. "No thanks" is not remembered; the bar asks again.
 * - The Meta pixel loads without a click in a US time zone, after "Allow" anywhere
 *   else, and not at all for a visitor who declined (marketing cookies in the site's
 *   own banner, or a "No thanks" stored before this change). Each button fires its
 *   custom pixel event (LandingClickKU / Buy / Paperback) with `market`, `source`,
 *   `campaign` and the utm_*, as before.
 * - Both send only on the production hosts (config.pixelHosts). Anywhere else the
 *   same calls are `[pixel] …` console lines: nothing loads from Meta, nothing posts.
 */
import { LANDING_EVENTS, type LandingConfig, type LandingCta } from './landing';
import { beaconLine, isPixelHost, pixelLine } from './pixel-hosts';

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[];
  push?: unknown;
  loaded?: boolean;
  version?: string;
};
type PixelWindow = Window & { fbq?: Fbq; _fbq?: Fbq };

export type Consent = 'granted' | 'denied' | 'ask' | 'none';

export const CONSENT_KEY = 'dg_marketing_consent';
export const SITE_CONSENT_KEY = 'gdpr-consent';
const AD_KEY = 'dg_landing_from_ad';
const UTM_KEY = 'dg_landing_utm';

// IANA zones for the 50 states and DC; the site is static, so the browser's time
// zone is the region signal.
const US_ZONE =
  /^(America\/(New_York|Detroit|Kentucky\/.+|Indiana\/.+|Chicago|Menominee|North_Dakota\/.+|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak)|Pacific\/Honolulu|US\/.+)$/;

export function isUsZone(zone: string): boolean {
  return US_ZONE.test(zone);
}

/** The utm_* of a page's query, in order. */
export function utmOf(params: URLSearchParams): Record<string, string> {
  const utm: Record<string, string> = {};
  params.forEach((value, key) => {
    if (key.startsWith('utm_')) utm[key] = value;
  });
  return utm;
}

/**
 * The site banner's stored choice (CookieConsentBanner): true/false for marketing,
 * or undefined when there is none, it has expired, or it can't be read.
 */
export function siteMarketingConsent(raw: string | null, now = Date.now()): boolean | undefined {
  if (!raw) return undefined;
  try {
    const stored = JSON.parse(raw) as {
      hasConsented?: boolean;
      timestamp?: number;
      expiryDays?: number;
      categories?: { marketing?: boolean };
    };
    if (!stored.hasConsented) return undefined;
    if (stored.timestamp && stored.expiryDays && now > stored.timestamp + stored.expiryDays * 86_400_000) return undefined;
    return Boolean(stored.categories?.marketing);
  } catch {
    return undefined;
  }
}

/** Whether to load the pixel now, ask first, or never. */
export function decideConsent(opts: {
  pixelId: string;
  landingChoice: string | null;
  siteMarketing: boolean | undefined;
  zone: string;
}): Consent {
  if (!opts.pixelId) return 'none';
  if (opts.landingChoice === 'denied') return 'denied';
  if (opts.landingChoice === 'granted') return 'granted';
  if (opts.siteMarketing === false) return 'denied';
  if (opts.siteMarketing === true || isUsZone(opts.zone)) return 'granted';
  return 'ask';
}

function stored(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

function store(storage: () => Storage, key: string, value: string): void {
  try {
    storage().setItem(key, value);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

/** Meta's base code, unchanged apart from types. */
function loadFbq(w: PixelWindow): Fbq {
  if (w.fbq) return w.fbq;
  const n = function (...args: unknown[]) {
    if (n.callMethod) n.callMethod(...args);
    else n.queue?.push(args);
  } as Fbq;
  w.fbq = n;
  if (!w._fbq) w._fbq = n;
  n.push = n;
  n.loaded = true;
  n.version = '2.0';
  n.queue = [];
  const script = w.document.createElement('script');
  script.async = true;
  script.src = 'https://connect.facebook.net/en_US/fbevents.js';
  const first = w.document.getElementsByTagName('script')[0];
  if (first?.parentNode) first.parentNode.insertBefore(script, first);
  else w.document.head.appendChild(script);
  return n;
}

/** Off the production hosts: an fbq that logs each call and sends nothing. */
function consoleFbq(): Fbq {
  return ((...args: unknown[]) => console.log(pixelLine(args))) as Fbq;
}

export function startLanding(config: LandingConfig, w: PixelWindow = window): void {
  const doc = w.document;
  const params = new URLSearchParams(w.location.search);
  const session = () => w.sessionStorage;
  const local = () => w.localStorage;
  const live = isPixelHost(w.location.hostname, config.pixelHosts ?? []);

  let zone = '';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    /* no zone: ask */
  }
  const consent = decideConsent({
    pixelId: config.pixelId,
    landingChoice: stored(local, CONSENT_KEY),
    siteMarketing: siteMarketingConsent(stored(local, SITE_CONSENT_KEY)),
    zone,
  });
  // Ruling #12109: outside a US time zone nothing is stored before Allow.
  let mayStore = isUsZone(zone) || consent === 'granted';

  // This page's own address: the count is made from it alone, never from storage.
  const pageUtm = utmOf(params);
  const pageFromAd = params.get('from') === 'ad' || (params.get('utm_source') ?? '').toLowerCase() === 'meta';

  // For the pixel's events: the ad visitor flag and utm_*, remembered for the tab
  // session where the page may store. Reading what an earlier page stored is fine;
  // where nothing may be stored, nothing was.
  const fromAd = pageFromAd || stored(session, AD_KEY) === '1';
  let utm = pageUtm;
  if (!Object.keys(utm).length) {
    try {
      utm = JSON.parse(stored(session, UTM_KEY) ?? '{}') ?? {};
    } catch {
      utm = {};
    }
  }
  const remember = () => {
    if (!mayStore) return;
    if (pageFromAd) store(session, AD_KEY, '1');
    if (Object.keys(pageUtm).length) store(session, UTM_KEY, JSON.stringify(pageUtm));
  };
  remember();
  const campaign = utm.utm_campaign ?? '';

  // Ad Desk's count: the page, the button, the page's own campaign. Nothing else.
  const pageCampaign = pageUtm.utm_campaign ?? '';
  const count = (metric: 'press.landing.view' | 'press.landing.ctr', button: Record<string, string> = {}) => {
    if (!config.ctrEndpoint) return;
    const body = { metric, page: config.page, ...button, ...(pageCampaign ? { utm_campaign: pageCampaign } : {}) };
    if (!live) {
      console.log(beaconLine(body));
      return;
    }
    try {
      w.fetch(config.ctrEndpoint, {
        method: 'POST',
        keepalive: true,
        // text/plain keeps this a simple request (no CORS preflight).
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(body),
      }).catch(() => {});
    } catch {
      /* a count lost; the page and the press go on regardless */
    }
  };

  const ctas = doc.querySelectorAll<HTMLAnchorElement>('[data-landing-cta]');

  let pixel: Fbq | undefined;
  const loadPixel = () => {
    if (pixel) return;
    pixel = live ? loadFbq(w) : consoleFbq();
    pixel('init', config.pixelId);
    pixel('track', 'PageView', campaign ? { campaign } : {});
  };

  count('press.landing.view');
  if (consent === 'granted') loadPixel();
  else if (consent === 'ask') {
    const bar = doc.getElementById('landing-consent');
    if (bar) {
      bar.hidden = false;
      bar.addEventListener('click', (event) => {
        const choice = (event.target as Element).closest<HTMLElement>('[data-consent]')?.dataset.consent;
        if (!choice) return;
        bar.hidden = true;
        // "No thanks" stores nothing: storing it would be storing before Allow.
        if (choice !== 'granted') return;
        mayStore = true;
        store(local, CONSENT_KEY, choice);
        remember();
        loadPixel();
      });
    }
  }

  ctas.forEach((a) => {
    a.addEventListener('click', () => {
      const cta = a.dataset.landingCta as LandingCta;
      // A page of several doors names the door clicked (`target`, as Gwen's book pages do).
      const target = a.dataset.landingTarget;
      if (pixel) {
        const detail = { page: config.page, market: config.market, cta, ...(target ? { target } : {}), source: fromAd ? 'ad' : 'organic', campaign, ...utm };
        pixel('trackCustom', LANDING_EVENTS[cta], detail);
      }
      // Counted for every visitor; the click goes on to Amazon regardless.
      count('press.landing.ctr', { cta, ...(target ? { target } : {}) });
    });
  });

  // Phone: slide the fixed bar away while the closing buttons are on screen.
  const bar = doc.getElementById('landing-cta-bar');
  const closing = doc.getElementById('landing-closing');
  if (bar && closing && 'IntersectionObserver' in w) {
    new IntersectionObserver((entries) => {
      bar.classList.toggle('translate-y-full', entries[0].isIntersecting);
    }).observe(closing);
  }
}

/** Runs the page's config, from <script type="application/json" id="landing-config">. */
export function startLandingFromPage(): void {
  const el = document.getElementById('landing-config');
  if (!el?.textContent) return;
  startLanding(JSON.parse(el.textContent) as LandingConfig);
}
