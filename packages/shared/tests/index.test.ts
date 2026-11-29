import { describe, expect, it } from 'vitest';
import { SHARED_PACKAGE_VERSION } from '../src/index.js';

describe('shared package', () => {
  it('exports package version', () => {
    expect(SHARED_PACKAGE_VERSION).toBe('0.1.0');
  });
});
