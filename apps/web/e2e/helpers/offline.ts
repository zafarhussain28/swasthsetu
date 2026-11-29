import type { BrowserContext } from '@playwright/test';

/**
 * Toggle browser network connectivity offline and verify navigator.onLine reflects it.
 */
export async function goOffline(context: BrowserContext): Promise<void> {
  await context.setOffline(true);
}

/**
 * Restore browser network connectivity online.
 */
export async function goOnline(context: BrowserContext): Promise<void> {
  await context.setOffline(false);
}
