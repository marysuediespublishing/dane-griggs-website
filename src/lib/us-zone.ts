/**
 * Whether the browser's time zone is one of the 50 states' or DC's: the region
 * signal for the ordinary pages (the site is static). Outside these zones the
 * sitewide Meta pixel loads only after the visitor allows marketing cookies
 * (ruling #12109, rule 3). The landing pages keep their own copy in
 * landing-client.ts; tests/landing/us-zone.unit.spec.ts holds the two equal.
 */
export const US_ZONE =
  /^(America\/(New_York|Detroit|Kentucky\/.+|Indiana\/.+|Chicago|Menominee|North_Dakota\/.+|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak)|Pacific\/Honolulu|US\/.+)$/;

export function isUsZone(zone: string): boolean {
  return US_ZONE.test(zone);
}

/** This browser's zone, or '' when it can't be read (treated as outside the US). */
export function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}
