import LegalDocument from '../components/legal/LegalDocument';

// DRAFT for review by a Nepal-qualified lawyer (Individual Privacy Act 2075,
// Electronic Transactions Act 2063, Consumer Protection Act 2075, Income Tax
// Act 2058). Clause 6 matches how the app works: support access is off unless
// the client allows it (Settings → Security), emergencies are logged and told.
const LAST_UPDATED = '20 December 2026 (draft)';

const SECTIONS = [
  { title: '1. Who we are', body: 'OneBook and One Book School Manager (the "Service") are provided by [Legal entity name], registration no. [Registration no.], PAN [PAN], [Address], Nepal ("GeoInfosys", "we"). These Terms are an agreement between us and the business or school that registers (the "Client").' },
  { title: '2. Accepting these Terms', body: 'By registering or using the Service, the Client accepts these Terms and the Privacy Policy. The person accepting confirms they have authority to bind the Client.' },
  { title: '3. The Service', body: 'The Service provides accounting, inventory and business management, and for schools, school management and a parent/student portal. Modules depend on the plan chosen. We may improve or change features; we give [Notice period] notice before removing a feature the Client pays for.' },
  { title: '4. Accounts', body: 'The Client controls its user accounts and roles, is responsible for keeping passwords safe and for what its users do, and must tell us promptly about any unauthorized use.' },
  { title: '5. Client data belongs to the Client', body: 'All records, documents and files the Client or its users enter ("Client Data") belong to the Client. We claim no ownership. We use Client Data only to provide, secure, back up and support the Service, and as the law requires. We do not sell Client Data or use it for advertising.' },
  {
    title: '6. Our staff and Client Data',
    body: [
      'Our staff cannot open Client Data in the Service unless: (a) the Client\'s administrator allows Support Access in Settings → Security, for the time and level (view only, or view and fix) the Client chooses; or (b) there is an emergency — a service outage, urgent data repair or security incident when the Client cannot be reached — limited to 2 hours, with a written reason, and the Client\'s administrators are notified immediately; or (c) a court or authority lawfully orders it, and where the law allows we tell the Client first.',
      'When we set up a new account for the Client, Support Access is on for the first 7 days so we can help with setup. The Client can turn it off at any time.',
      'Every access is recorded with the reason given and shown to the Client\'s administrators in Settings → Security. Our staff are bound by written confidentiality duties.',
    ],
  },
  { title: '7. The Client\'s responsibilities for personal data', body: 'The Client decides what personal data it enters (students, parents, employees, customers) and is responsible for having a lawful basis and any consent needed under the Individual Privacy Act 2075, and for answering requests from those people. We help as described in the Privacy Policy.' },
  { title: '8. Fees', body: 'Plans, setup charges and SMS credits are as quoted or shown in the Service. Fees are paid in advance for the plan period and are non-refundable except where the law requires or we agree in writing. If payment is late we may limit the Service after notice; Client Data is not deleted for late payment during the period in clause 13.' },
  { title: '9. Acceptable use', body: 'The Client must not try to access another client\'s data, bypass security, upload unlawful content or malware, use SMS or email features for spam, or resell the Service without our written agreement.' },
  { title: '10. Third-party services', body: 'Some features use other providers: SMS, email, online payments (eSewa, Khalti) and AI text suggestions. Their availability depends on those providers. Payments are processed by the payment provider; we do not store card or wallet credentials.' },
  { title: '11. AI features', body: 'AI features (for example notices, report-card comments and fee reminders) send only the text needed for that request to the AI provider. The Client must review AI suggestions before use; AI output can be wrong.' },
  { title: '12. Availability and backups', body: 'We aim for continuous availability and keep regular backups, but do not promise the Service will be uninterrupted or error-free. Planned maintenance is announced where practical.' },
  { title: '13. Ending the agreement', body: 'The Client may stop at the end of any paid period. We may end the agreement for serious breach after notice. After it ends the Client has [60] days to export its data; after that we delete Client Data, except records the law requires us or the Client to keep, which are kept securely only for that purpose.' },
  { title: '14. Liability', body: 'Nothing limits liability that the law does not allow to be limited. Otherwise we are not liable for indirect losses or loss of profit, and our total liability is limited to the fees the Client paid in the 12 months before the claim. The Client remains responsible for checking its tax filings and financial statements.' },
  { title: '15. Changes to these Terms', body: 'We give [Notice period] notice of material changes by email or in the Service. Continued use after that date means acceptance.' },
  { title: '16. Law and disputes', body: 'These Terms are governed by the laws of Nepal. The parties will first try to settle disputes by discussion; otherwise [the courts of Kathmandu / arbitration under the Arbitration Act 2055].' },
  { title: '17. Contact', body: '[Support email], [Address].' },
];

export default function Terms() {
  return <LegalDocument title="Terms of Service" lastUpdated={LAST_UPDATED} sections={SECTIONS} other={{ to: '/privacy', label: 'Privacy Policy →' }} />;
}
