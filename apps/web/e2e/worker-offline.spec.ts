import { expect, test, type Page } from '@playwright/test';
import { goOffline, goOnline } from './helpers/offline';

async function seedOfflineWorkerAndWaitForSw(page: Page, pin = '4829') {
  await page.goto('/login');
  await page.waitForFunction(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active || !navigator.serviceWorker.controller) return false;
    return await new Promise<boolean>((resolve) => {
      const req = indexedDB.open('swasthsetu_worker_db');
      req.onsuccess = () => {
        const ready =
          req.result.objectStoreNames.contains('session') &&
          req.result.objectStoreNames.contains('facilities');
        req.result.close();
        resolve(ready);
      };
      req.onerror = () => resolve(false);
    });
  });

  await page.evaluate(async (rawPin) => {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(rawPin), 'PBKDF2', false, [
      'deriveBits',
    ]);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
      keyMaterial,
      256,
    );
    const toB64 = (arr: Uint8Array) => {
      let s = '';
      for (const b of arr) s += String.fromCharCode(b);
      return btoa(s);
    };

    const req = indexedDB.open('swasthsetu_worker_db');
    await new Promise<void>((resolve, reject) => {
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open error'));
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['session'], 'readwrite');
        tx.objectStore('session').put({
          id: 'active',
          user_id: 'worker-demo-1',
          role: 'worker',
          name: 'Kavita Demo',
          lang_pref: 'en',
          device_id: 'dev-e2e-1',
          cached_refresh_token: 'cached-tok',
          pin_salt_b64: toB64(salt),
          pin_hash_b64: toB64(new Uint8Array(bits)),
          pin_attempts: 0,
          pin_locked: false,
          activated_at: new Date().toISOString(),
          last_online_auth_at: new Date().toISOString(),
          offline_max_days: 7,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
  }, pin);
}

test('SC-01 offline worker PIN unlock, intake -> RED emergency screen, reload, GPS fallback, 360px & 3 languages @offline', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await seedOfflineWorkerAndWaitForSw(page, '4829');

  // Force geolocation denied/error so village fallback must be used cleanly
  await context.clearPermissions();

  // Disable network and reload /login from Service Worker cache!
  await goOffline(context);
  await page.reload();
  await expect(page.getByTestId('offline-pin-card')).toBeVisible();

  await page.getByLabel(/worker PIN/i).fill('4829');
  await page.getByTestId('offline-pin-submit').click();
  await expect(page.getByTestId('start-new-visit-btn')).toBeVisible();

  // Register patient offline -> Consent -> Intake -> Chest pain danger sign + SpO2 89 -> RED Emergency
  await page.getByTestId('start-new-visit-btn').click();
  await page.getByLabel(/Full name/i).fill('Sunita E2E');
  await page.getByLabel(/^Age$/i).fill('54');
  await page.getByTestId('reg-submit-btn').click();

  await page.getByTestId('consent-choice-agree').click();
  await page.getByTestId('symptom-btn-chest_pain').click();
  await page.getByRole('button', { name: /Next/i }).click();

  await page.getByTestId('ds-chest_pain-yes').click();
  await page.getByRole('button', { name: /Next/i }).click();

  await page.getByLabel(/Oxygen level/i).fill('89');
  await page.getByTestId('avpu-alert').click();
  await expect(page.getByTestId('provisional-triage-banner')).toBeVisible();
  await page.getByRole('button', { name: /Next/i }).click();

  await page.getByRole('button', { name: /Submit/i }).click();
  await expect(page.getByTestId('triage-band-RED')).toBeVisible();
  const firedAttr = await page
    .locator('[data-fired-rule-ids]')
    .getAttribute('data-fired-rule-ids');
  expect(firedAttr).toContain('adult_hard_red_spo2_le_91');
  expect(firedAttr).toContain('chest_pain');
  await page.getByTestId('open-emergency-btn').click();

  // Verify Emergency Screen content: 108/112, 24x7 emergency PHC, unavailable greyed CHC + stale chip, nearest PHC
  await expect(page.getByTestId('emergency-call-108')).toBeVisible();
  await expect(page.getByTestId('emergency-call-112')).toBeVisible();
  await expect(page.getByTestId('emergency-facility-fac-phc-02')).toBeVisible();
  await expect(page.getByTestId('facility-stale-fac-phc-02')).toBeVisible();
  await expect(page.getByTestId('emergency-facility-fac-chc-02')).toHaveAttribute('data-available', 'false');
  await expect(page.getByTestId('facility-unavailable-fac-chc-02')).toBeVisible();
  await expect(page.getByTestId('emergency-nearest-phc')).toBeVisible();

  // Check 360px viewport zero horizontal overflow in EN and Telugu!
  for (const langBtn of ['lang-btn-hi', 'lang-btn-te', 'lang-btn-en'] as const) {
    await page.getByTestId(langBtn).click();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  }

  // Reload while STILL offline -> unlock PIN again -> verify patient & outbox pending persisted!
  await page.reload();
  await expect(page.getByTestId('offline-pin-card')).toBeVisible();
  await page.getByLabel(/worker PIN/i).fill('4829');
  await page.getByTestId('offline-pin-submit').click();
  await expect(page.getByRole('banner').getByTestId('status-chip-pending')).toBeVisible();
  await expect(page.getByTestId('open-sync-center-btn')).toBeVisible();

  await goOnline(context);
  await page.getByTestId('open-sync-center-btn').click();
  await expect(page.getByTestId('sync-outbox-list')).toBeVisible();
  await expect(page.getByTestId('sync-outbox-list').getByTestId('status-chip-pending').first()).toHaveText(
    'Waiting to send',
  );
  await expect(page.getByTestId('sync-outbox-list').getByTestId('status-chip-synced')).toHaveCount(0);
});

test('Keyboard-only manual emergency (no patient) & empty facility cache shows 108/112 only @offline', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 17.2245, longitude: 79.1322 });
  await seedOfflineWorkerAndWaitForSw(page, '4829');

  // Empty cached facilities intentionally while keeping bundle_seeded=true
  await page.evaluate(async () => {
    const req = indexedDB.open('swasthsetu_worker_db');
    await new Promise<void>((resolve, reject) => {
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open error'));
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['facilities', 'villages', 'meta'], 'readwrite');
        tx.objectStore('facilities').clear();
        tx.objectStore('villages').clear();
        tx.objectStore('meta').put({ key: 'bundle_seeded', value: true });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
  });

  await goOffline(context);
  await page.reload();
  await page.getByLabel(/worker PIN/i).fill('4829');
  await page.getByTestId('offline-pin-submit').click();
  await expect(page.getByTestId('header-emergency-btn')).toBeVisible();

  // Keyboard activation of persistent Emergency button with no patient registered
  await page.getByTestId('header-emergency-btn').focus();
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('emergency-screen')).toBeVisible();
  await expect(page.getByTestId('emergency-no-cached-facilities')).toBeVisible();
  await expect(page.getByTestId('emergency-call-108')).toBeVisible();
  await expect(page.getByTestId('emergency-call-112')).toBeVisible();

  await page.getByTestId('emergency-return-home-btn').click();
  await goOnline(context);
  await page.getByTestId('open-sync-center-btn').click();
  await expect(page.getByTestId('sync-outbox-list')).toBeVisible();
  await expect(page.getByTestId('sync-outbox-list').getByTestId('status-chip-pending').first()).toHaveText(
    'Waiting to send',
  );
  await expect(page.getByTestId('sync-outbox-list').getByTestId('status-chip-synced')).toHaveCount(0);
});
