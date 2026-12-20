import { describe, it, expect } from 'vitest';
import { featureTier, lockedMessage } from './planFeatures';

const t = (key, opts) => (opts?.defaultValue ?? key).replace(/{{(\w+)}}/g, (_, k) => opts[k]);

describe('plan features on screen', () => {
  it('names the package a feature comes in', () => {
    expect(featureTier('FEATURE_RETURNS')).toBe('Standard');
    expect(featureTier('FEATURE_EMAIL_PDF', 'SCHOOL')).toBe('Standard');
    expect(featureTier('FEATURE_IMPORT_EXPORT')).toBe('Premium');
    expect(featureTier('FEATURE_ONLINE_FEES', 'SCHOOL')).toBe('Standard');
  });

  it('explains a locked feature in plain words', () => {
    expect(lockedMessage(t, 'FEATURE_RETURNS')).toBe('Returns is in the Standard plan. Ask GeoInfosys to upgrade your plan or add it.');
  });
});
