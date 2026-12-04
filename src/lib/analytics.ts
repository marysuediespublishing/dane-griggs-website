/**
 * Site event tracking for Dane Griggs's ordinary pages (not the landing pages,
 * which use src/lib/landing-client.ts).
 *
 * Google Analytics was removed from danegriggs.com (decision #12411, Todd,
 * 12-04: "Let's remove it"). Nothing here loads anything from Google. What is
 * left is the path the consent banner, BookCard, SearchBox and the newsletter
 * CTA have always used to reach Meta's pixel: the banner's answer goes to
 * Meta through updateConsent, and the book, search and newsletter events go to
 * Meta once the visitor has said yes. Whether Meta's script loads at all, and
 * when, is MetaPixel.astro's and meta-pixel.ts's (ruling #12109, rule 3).
 */

import { metaPixel, updateMetaConsent } from './meta-pixel';

export interface BookInteractionEvent {
  book_title: string;
  book_asin?: string;
  series?: string;
  series_order?: number;
  button_type?: 'buy' | 'kindle_unlimited' | 'view_book' | 'translation' | 'goodreads' | 'sample';
  value?: number;
  currency?: string;
  source_page?: string;
  author?: string;
  species?: string[];
  heat_level?: string;
}

export interface NewsletterEvent {
  form_location: string;
  value?: number;
  currency?: string;
}

export interface EngagementEvent {
  engagement_type: 'scroll' | 'time_on_page' | 'navigation' | 'search' | 'newsletter_error';
  value?: number;
  currency?: string;
  page_title?: string;
  search_term?: string;
}

interface StoredConsent {
  initialized?: boolean;
  analytics?: boolean;
  marketing?: boolean;
}

function storedConsent(): StoredConsent | undefined {
  return (window as unknown as { __gdprConsent?: StoredConsent }).__gdprConsent;
}

// Events go to Meta only when the visitor allowed both Analytics and Marketing,
// as they did while GA was here (CookieConsentBanner sends updateConsent the
// same pair).
const allowed = (c: StoredConsent | undefined): boolean => !!(c && c.initialized && c.analytics && c.marketing);

class Analytics {
  private consentGranted: boolean = false;

  constructor() {
    if (typeof window === 'undefined') return;

    // An answer stored on an earlier page.
    if (allowed(storedConsent())) {
      this.consentGranted = true;
      setTimeout(() => updateMetaConsent(true), 100);
    }

    window.addEventListener('gdprConsentRestored', (event: Event) => {
      const detail = (event as CustomEvent<StoredConsent>).detail;
      if (!this.consentGranted && allowed(detail)) this.updateConsent(true);
    });
  }

  /**
   * The visitor's answer on the cookie banner. Meta hears it whatever it is;
   * outside a US time zone an Allow is what loads Meta's script
   * (MetaPixel.astro). Meta's PageView for this page is sent there, once.
   */
  public updateConsent(granted: boolean): void {
    if (typeof window === 'undefined') return;
    this.consentGranted = granted;
    updateMetaConsent(granted);
  }

  /** A page view, to Meta (MetaPixel.astro already sends one per page on consent). */
  public trackPageView(title?: string): void {
    if (!this.consentGranted || typeof window === 'undefined') return;
    metaPixel.trackPageView({
      content_name: title || document.title,
      content_category: 'Book Marketing',
    });
  }

  /** Book views and buy/KU/Goodreads presses, to Meta. */
  public trackBookInteraction(action: string, data: BookInteractionEvent): void {
    if (!this.consentGranted || typeof window === 'undefined') return;

    if (action.includes('view') || action === 'view_book') {
      metaPixel.trackViewContent(data);
    } else if (action.includes('purchase') || action.includes('buy')) {
      // A purchase click is a checkout start, not a purchase.
      if (action.includes('click') || action.includes('initiate')) {
        metaPixel.trackInitiateCheckout(data);
      } else {
        metaPixel.trackPurchase(data);
      }
    } else if (action === 'kindle_unlimited_click') {
      metaPixel.trackCustomEvent('KindleUnlimitedClick', data);
    } else {
      metaPixel.trackCustomEvent(action, data);
    }
  }

  /** A newsletter sign-up, to Meta as a Lead. */
  public trackNewsletterSignup(data: NewsletterEvent): void {
    if (!this.consentGranted || typeof window === 'undefined') return;
    metaPixel.trackLead(data);
  }

  /** Engagement: only a search with its term reaches Meta; the rest went to GA alone. */
  public trackEngagement(data: EngagementEvent): void {
    if (!this.consentGranted || typeof window === 'undefined') return;
    if (data.engagement_type === 'search' && data.search_term) {
      metaPixel.trackSearch(data.search_term);
    }
  }

  /** Outbound clicks went to GA alone; kept so callers need not change. */
  public trackOutboundClick(_url: string, _linkText?: string): void {}

  /** A site search, to Meta. */
  public trackSearch(searchTerm: string, resultsCount?: number): void {
    if (!this.consentGranted || typeof window === 'undefined') return;
    metaPixel.trackSearch(searchTerm, resultsCount);
  }

  public isReady(): boolean {
    return this.consentGranted && metaPixel.isReady();
  }

  public hasConsent(): boolean {
    return this.consentGranted;
  }

  public getStatus(): {
    metaPixel: { initialized: boolean; consent: boolean; pendingEvents: number };
  } {
    return {
      metaPixel: {
        initialized: metaPixel.isReady(),
        consent: metaPixel.hasConsent(),
        pendingEvents: metaPixel.getPendingEventsCount(),
      },
    };
  }
}

export const analytics = new Analytics();

export const initializeAnalytics = () => {
  // Initialises on import.
};

export const trackBookView = (book: BookInteractionEvent) => analytics.trackBookInteraction('view_book', book);

export const trackBookPurchase = (book: BookInteractionEvent) => analytics.trackBookInteraction('book_purchase', book);

export const trackBookPurchaseClick = (book: BookInteractionEvent) =>
  analytics.trackBookInteraction('book_purchase_click', book);

export const trackKindleUnlimited = (book: BookInteractionEvent) =>
  analytics.trackBookInteraction('kindle_unlimited_click', book);

export const trackNewsletterSignup = (data: NewsletterEvent) => analytics.trackNewsletterSignup(data);

export const trackPageView = (title?: string) => analytics.trackPageView(title);

export const updateConsent = (granted: boolean) => analytics.updateConsent(granted);

export const getAnalyticsStatus = () => analytics.getStatus();

export default analytics;
