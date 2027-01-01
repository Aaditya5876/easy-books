import LegalDocument from '../components/legal/LegalDocument';

// DRAFT for review by a Nepal-qualified lawyer (Individual Privacy Act 2075
// and Privacy Regulation 2077). Section 6 matches the app's support access.
const LAST_UPDATED = '20 December 2026 (draft)';

const SECTIONS = [
  { title: '1. Who this covers', body: '(a) People who use OneBook for a Client (admins, staff, teachers); (b) people whose data a Client enters (students, parents, employees, customers, vendors); (c) visitors to our websites.' },
  { title: '2. Our two roles', body: 'For data a Client enters (1b), the Client decides what is collected and why, and we process it for the Client. For account and billing data (1a and our contract with the Client), we decide and we are responsible.' },
  { title: '3. What we collect ourselves', body: 'Name, email, phone, role, sign-in times, IP address and device information (for security), and billing records for subscriptions.' },
  { title: '4. Why', body: 'To run and secure the Service, give support, send service messages (sign-in codes, password resets, invoices), bill, and meet legal duties. Not for advertising, and never sold.' },
  { title: '5. Where data is stored', body: 'On cloud servers run by our providers: Vercel (hosting and file storage), Neon (database, region [Database region]), Sparrow SMS (text messages), Google (email sending; Gemini for AI suggestions), eSewa and Khalti (online payments). Some store data outside Nepal. We choose providers with strong security and contracts that keep data confidential.' },
  { title: '6. Who can see data', body: 'The Client\'s own users, by their role. GeoInfosys staff only when the Client allows Support Access in Settings → Security, in a logged emergency, or when lawfully ordered; every access is recorded and shown to the Client. Authorities only when lawfully required.' },
  { title: '7. Security', body: 'Encrypted connections (HTTPS), hashed passwords, role-based access, separation between Clients, staff access only with permission and always logged, and regular backups.' },
  { title: '8. How long data is kept', body: 'While the Client\'s account is active, then as in clause 13 of the Terms. Security and access logs are kept for [2 years]. Records the law requires (for example tax records) are kept for the legal period.' },
  { title: '9. Your rights', body: 'Under the Individual Privacy Act 2075 you may ask to see, correct or delete your personal data. For data a school or business entered about you, ask that organization first; we help them. For your own account data, write to [Privacy email]. We reply within [30] days.' },
  { title: '10. Children', body: 'Student data is entered by the school, which is responsible for any guardian consent needed. Portal access for students and parents is set up by the school.' },
  { title: '11. Data breach', body: 'If a breach affects Client Data we tell the affected Client without undue delay, with what we know and what we are doing, and help them inform others where required.' },
  { title: '12. Changes', body: 'We post updates here and email Clients about material changes.' },
  { title: '13. Contact', body: '[Privacy email], [Address].' },
];

export default function Privacy() {
  return <LegalDocument title="Privacy Policy" lastUpdated={LAST_UPDATED} sections={SECTIONS} other={{ to: '/terms', label: 'Terms and Conditions →' }} />;
}
