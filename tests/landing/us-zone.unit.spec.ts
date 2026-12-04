// The ordinary pages' US-zone list (src/lib/us-zone.ts) and the landing pages'
// (src/lib/landing-client.ts) must name the same zones.
import { test, expect } from '@playwright/test';
import { US_ZONE, isUsZone } from '../../src/lib/us-zone';
import { isUsZone as landingIsUsZone } from '../../src/lib/landing-client';

test('us-zone matches landing-client', () => {
  const zones = ['America/New_York', 'America/Chicago', 'America/Indiana/Knox', 'Pacific/Honolulu', 'US/Eastern', 'America/Adak',
    'Europe/Berlin', 'Europe/London', 'America/Toronto', 'America/Mexico_City', 'Pacific/Guam', 'America/Puerto_Rico', 'UTC', ''];
  for (const z of zones) expect(isUsZone(z), z).toBe(landingIsUsZone(z));
  expect(isUsZone('America/New_York')).toBe(true);
  expect(isUsZone('Europe/Berlin')).toBe(false);
  expect(US_ZONE.source).toContain('Pacific\\/Honolulu');
});
