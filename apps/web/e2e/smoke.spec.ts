import { expect, test } from '@playwright/test';
import { goOffline, goOnline } from './helpers/offline';

test('renders SwasthSetu shell and handles offline transition @offline', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'SwasthSetu' })).toBeVisible();
  await expect(page.getByTestId('health-card')).toBeVisible();

  await goOffline(context);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await page.getByTestId('health-retry').click();
  await expect(page.getByTestId('health-error')).toBeVisible();
  await goOnline(context);
});
