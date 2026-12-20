import { PLAN_FEATURES, tierModules } from '@easy-books/shared';

// The package a feature first comes in ("Standard" / "Premium").
export function featureTier(key, businessType) {
  for (const [tier, label] of [['BASIC', 'Basic'], ['STANDARD', 'Standard'], ['PREMIUM', 'Premium']]) {
    if (tierModules(businessType || 'RETAIL', tier).includes(key)) return label;
  }
  return 'Premium';
}

export function featureLabel(key) {
  return PLAN_FEATURES.find((f) => f.key === key)?.label ?? key;
}

// What a locked button says when clicked.
export function lockedMessage(t, key, businessType) {
  const label = t(`settings.feature.${key}`, { defaultValue: featureLabel(key) });
  const tier = featureTier(key, businessType);
  return t('plan.lockedFeature', {
    defaultValue: '{{feature}} is in the {{tier}} plan. Ask GeoInfosys to upgrade your plan or add it.',
    feature: label, tier: t(`plan.tier${tier}`, { defaultValue: tier }),
  });
}
