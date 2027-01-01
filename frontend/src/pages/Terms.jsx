import LegalDocument from '../components/legal/LegalDocument';
import { TERMS_TITLE, TERMS_EFFECTIVE, TERMS_UPDATED, TERMS_INTRO, TERMS_SECTIONS } from '../components/legal/termsOfUse';

export default function Terms() {
  return (
    <LegalDocument
      title={TERMS_TITLE}
      effective={TERMS_EFFECTIVE}
      lastUpdated={TERMS_UPDATED}
      intro={TERMS_INTRO}
      sections={TERMS_SECTIONS}
      draft={false}
      showContents
      other={{ to: '/privacy', label: 'Privacy Policy →' }}
    />
  );
}
