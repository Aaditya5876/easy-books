// OneBook Terms and Conditions of Use, from the document GeoInfosys provided
// ("OneBook T&C", effective May 11, 2026). Keep the wording as given: change
// it only from a new version of that document. Block types: h = clause
// heading, p = paragraph, ul = bullet list, contact = label/value rows.

export const TERMS_TITLE = "Terms and Conditions of Use";
export const TERMS_EFFECTIVE = "May 11, 2026";
export const TERMS_UPDATED = "May 11, 2026";

export const TERMS_INTRO = [
  "Please read these Terms and Conditions (“Terms”, “Agreement”) carefully before accessing or using our software platform. By accessing or using our platform in any form — whether via cloud/SaaS, on-premise installation, API, or any associated service — you (“User”, “Client”, “You”) agree to be legally bound by these Terms. If you do not agree, you must immediately cease all use of the software.",
];

export const TERMS_SECTIONS = [
  {
    n: 1,
    title: "DEFINITIONS",
    blocks: [
      { t: 'p', x: "For the purpose of this Agreement, the following definitions apply:" },
      { t: 'p', x: "“Company” refers to the owner and developer of the software platform, its successors, assigns, directors, officers, employees, agents, and affiliates." },
      { t: 'p', x: "“Software” refers to the all-in-one Enterprise Resource Planning (ERP), Customer Relationship Management (CRM), Human Resource Management (HRM), and Supply Chain Management (SCM), School Management System (SMs) platform, including all modules, features, updates, upgrades, APIs, integrations, documentation, and related services." },
      { t: 'p', x: "“SaaS/Cloud Version” means the hosted, cloud-based version of the Software accessed via the internet through a web browser or application." },
      { t: 'p', x: "“On-Premise Version” means the version of the Software installed and operated on the User’s own servers, hardware, or infrastructure." },
      { t: 'p', x: "“User” means any individual, business entity, organization, or government body that registers for, accesses, or uses the Software in any capacity." },
      { t: 'p', x: "“Account” means the registered account created by a User to access the Software." },
      { t: 'p', x: "“Data” means any information, records, files, content, or materials uploaded, entered, processed, or stored within the Software by the User." },
      { t: 'p', x: "“Subscription” means a paid license to access and use the Software for a defined period." },
      { t: 'p', x: "“Intellectual Property” means all patents, trademarks, service marks, trade names, copyrights, trade secrets, software code, algorithms, databases, and any other proprietary rights." },
    ],
  },
  {
    n: 2,
    title: "ACCEPTANCE OF TERMS",
    blocks: [
      { t: 'p', x: "2.1 By registering an Account, installing the Software, clicking “I Agree,” or otherwise accessing or using the Software, You confirm that:" },
      { t: 'ul', items: [
        "You have read, understood, and agree to be bound by these Terms;",
        "You are at least 18 years of age or the age of legal majority in your jurisdiction;",
        "If acting on behalf of a business or organization, you have the legal authority to bind that entity to these Terms;",
        "Your use of the Software complies with all applicable laws and regulations in your jurisdiction.",
      ] },
      { t: 'p', x: "2.2 These Terms constitute a legally binding agreement between You and the Company. The Company reserves the right to update these Terms at any time. Continued use of the Software after any such changes constitutes Your acceptance of the revised Terms. The Company will make reasonable efforts to notify Users of material changes via email or in-app notification." },
    ],
  },
  {
    n: 3,
    title: "LICENSE GRANT AND RESTRICTIONS",
    blocks: [
      { t: 'h', x: "3.1 License Grant" },
      { t: 'p', x: "Subject to Your compliance with these Terms and timely payment of all applicable fees, the Company grants You a limited, non-exclusive, non-transferable, non-sublicensable, revocable license to:" },
      { t: 'ul', items: [
        "Access and use the SaaS/Cloud Version of the Software via a supported web browser during the active Subscription period;",
      ] },
      { t: 'ul', items: [
        "Install and use the On-Premise Version of the Software solely on hardware and servers owned or controlled by You, within the scope of Your purchased license;",
      ] },
      { t: 'ul', items: [
        "Access the Software’s features and modules as permitted by Your chosen subscription plan.",
      ] },
      { t: 'h', x: "3.2 License Restrictions" },
      { t: 'p', x: "You shall NOT, under any circumstances:" },
      { t: 'ul', items: [
        "Copy, reproduce, distribute, republish, or resell the Software or any portion thereof;",
        "Modify, translate, adapt, merge, or create derivative works based on the Software;",
        "Reverse engineer, decompile, disassemble, or attempt to derive the source code of the Software;",
        "Sublicense, sell, rent, lease, transfer, assign, or otherwise dispose of the Software or Your rights under this Agreement;",
        "Use the Software to develop a competing product or service;",
      ] },
      { t: 'ul', items: [
        "Remove, alter, or obscure any proprietary notices, labels, or branding within the Software;",
      ] },
      { t: 'ul', items: [
        "Use the Software to store, transmit, or process any unlawful, harmful, defamatory, fraudulent, or infringing content;",
      ] },
      { t: 'ul', items: [
        "Circumvent, disable, or interfere with any security features, access controls, or usage tracking mechanisms of the Software;",
      ] },
      { t: 'ul', items: [
        "Use the Software in any way that violates applicable local, national, or international laws or regulations;",
      ] },
      { t: 'ul', items: [
        "Access the Software through automated means, bots, scrapers, or scripts without prior written consent from the Company;",
      ] },
      { t: 'ul', items: [
        "Share Account credentials with unauthorized users or allow concurrent use beyond the licensed number of seats.",
      ] },
      { t: 'h', x: "3.3 On-Premise Specific Restrictions" },
      { t: 'p', x: "For Users of the On-Premise Version:" },
      { t: 'ul', items: [
        "The license is tied to the specific hardware, location, and number of users as agreed at the time of purchase;",
      ] },
      { t: 'ul', items: [
        "You may not install the Software on servers beyond those specified in your license agreement without separate written authorization;",
      ] },
      { t: 'ul', items: [
        "You are responsible for maintaining your own hardware, network infrastructure, backups, and security;",
      ] },
      { t: 'ul', items: [
        "The Company is not liable for any data loss, security breaches, or downtime arising from your on-premise infrastructure.",
      ] },
    ],
  },
  {
    n: 4,
    title: "ACCOUNT REGISTRATION AND SECURITY",
    blocks: [
      { t: 'p', x: "4.1 To use the Software, You must create an Account by providing accurate, complete, and current information. You agree to keep this information updated at all times." },
      { t: 'p', x: "4.2 You are solely responsible for maintaining the confidentiality of your Account credentials (username, password, API keys, tokens) and for all activities that occur under your Account." },
      { t: 'p', x: "4.3 You must immediately notify the Company of any unauthorized use of your Account or any suspected security breach." },
      { t: 'p', x: "4.4 The Company reserves the right to suspend or terminate Accounts that show signs of unauthorized access, abuse, or violation of these Terms." },
      { t: 'p', x: "4.5 The Company will not be liable for any loss or damage arising from your failure to safeguard your Account credentials." },
      { t: 'p', x: "4.6 You must not create multiple Accounts to circumvent usage limits, bans, or subscription restrictions." },
      { t: 'h', x: "4.7 Sole Responsibility for Username and Password Secrecy" },
      { t: 'p', x: "4.7.1 Exclusive Duty of Confidentiality: The secrecy, safekeeping, and confidentiality of your Account username, password, and any other login credentials (including but not limited to two-factor authentication codes, API keys, session tokens, and recovery codes) is your sole and exclusive responsibility at all times. The Company bears no obligation, duty, or liability whatsoever in connection with the confidentiality of your credentials." },
      { t: 'p', x: "4.7.2 Prohibited Disclosure: You must not, under any circumstances:" },
      { t: 'ul', items: [
        "Share your username or password with any other person, including colleagues, family members, or third-party service providers, unless they are explicitly authorized users under a multi-seat license;",
      ] },
      { t: 'ul', items: [
        "Write down, store, or transmit your credentials in an unsecured manner, including via unencrypted email, messaging applications, or publicly accessible documents;",
      ] },
      { t: 'ul', items: [
        "Use the same password for this Software as you use for other unrelated services or platforms;",
      ] },
      { t: 'ul', items: [
        "Allow your browser, device, or any third-party application to store your credentials in an unsecured or unencrypted manner;",
      ] },
      { t: 'ul', items: [
        "Disclose your credentials in response to any unsolicited request, including phishing emails, fake support calls, or impersonation attempts — the Company will never ask for your password under any circumstances.",
      ] },
      { t: 'p', x: "4.7.3 Full Liability for Credential Compromise: If your username or password is disclosed, stolen, guessed, or accessed by any unauthorized party — whether through your negligence, deliberate sharing, phishing, social engineering, or any other means — You shall bear full and sole responsibility for:" },
      { t: 'ul', items: [
        "Any and all actions taken within your Account by the unauthorized party;",
        "Any data accessed, modified, exported, or deleted under your Account during the period of unauthorized access;",
        "Any financial transactions, configuration changes, or communications made through your Account;",
        "Any harm caused to third parties whose data may have been accessed or compromised through your Account as a result.",
      ] },
      { t: 'p', x: "4.7.4 Obligation to Report: You must notify the Company immediately upon becoming aware or suspecting that your credentials have been compromised, disclosed, or accessed without your authorization. Prompt reporting may limit the extent of harm, but does not transfer liability for actions that occurred prior to notification." },
      { t: 'p', x: "4.7.5 No Company Liability for Credential Breach: The Company shall not be liable, under any legal theory, for any loss, damage, harm, or expense — direct, indirect, or consequential — arising from unauthorized access to your Account resulting from your failure to maintain the secrecy of your credentials. This includes but is not limited to data loss, financial loss, reputational harm, regulatory penalties, or third-party claims." },
      { t: 'p', x: "4.7.6 Password Standards: You are strongly advised to use a strong, unique password consisting of a combination of uppercase and lowercase letters, numbers, and special characters, and to change your password regularly. The Company may enforce minimum password strength requirements at its discretion and is not liable for any breach resulting from a weak or reused password chosen by You." },
    ],
  },
  {
    n: 5,
    title: "SUBSCRIPTION, PRICING, AND PAYMENT",
    blocks: [
      { t: 'h', x: "5.1 Subscription Plans" },
      { t: 'p', x: "Access to the Software is provided on a subscription basis. Available plans, pricing, and included features are published on the Company’s official website and may be updated from time to time." },
      { t: 'h', x: "5.2 Payment Terms" },
      { t: 'ul', items: [
        "All fees are due in advance of the applicable subscription period;",
        "Payments must be made through the authorized payment methods specified by the Company;",
        "All fees are exclusive of applicable taxes (including VAT, GST, or local equivalents) unless stated otherwise;",
        "You are responsible for all taxes applicable to your use of the Software in your jurisdiction.",
      ] },
      { t: 'h', x: "5.3 Renewal and Cancellation" },
      { t: 'ul', items: [
        "Subscriptions automatically renew at the end of each billing cycle unless cancelled before the renewal date;",
        "To cancel, You must provide written notice (email or in-app cancellation) before the renewal date;",
        "Cancellation takes effect at the end of the current billing period; access continues until then.",
      ] },
      { t: 'h', x: "5.4 Advance Payment Requirement" },
      { t: 'p', x: "5.4.1 All payments are strictly required in advance. Regardless of the subscription package, plan tier, billing cycle, or any other arrangement, access to the Software shall not be granted, activated, or continued until full payment for the applicable package has been received and confirmed by the Company." },
      { t: 'p', x: "5.4.2 This advance payment requirement applies universally to:" },
      { t: 'ul', items: [
        "All subscription packages, whether monthly, quarterly, annual, or any other billing period;",
      ] },
      { t: 'ul', items: [
        "All plan tiers, including starter, professional, enterprise, or any custom packages;",
        "All renewal periods — access will not be renewed until the next period’s payment has been received in full;",
      ] },
      { t: 'ul', items: [
        "Both SaaS/Cloud and On-Premise versions of the Software;",
        "Any add-on features, modules, additional user seats, or storage expansions.",
      ] },
      { t: 'p', x: "5.4.3 The Company reserves the right to immediately suspend or disable access to the Software if payment is not received prior to the commencement of any new billing period, without any obligation to provide prior notice or a grace period." },
      { t: 'h', x: "5.5 Non-Refundable Payment Policy" },
      { t: 'p', x: "5.5.1 All payments made to the Company are strictly and unconditionally non-refundable. Once payment has been made for any package, plan, add-on, or service, no refund — whether full, partial, or pro-rated — shall be issued under any circumstances, including but not limited to:" },
      { t: 'ul', items: [
        "Early cancellation of a Subscription before the end of the paid billing period;",
        "Dissatisfaction with the Software or any of its features;",
        "Failure to use the Software or underutilization of purchased features during the paid period;",
        "Change of business needs, direction, or decision not to continue using the Software;",
        "Accidental purchase or selection of the wrong package;",
        "Termination of the Account by the User during an active billing period;",
        "Disputes over features, performance, or expectations not expressly guaranteed in writing by the Company.",
      ] },
      { t: 'p', x: "5.5.2 No Exceptions Policy: The non-refundable nature of payments is absolute and non-negotiable. By completing any payment, You explicitly acknowledge and agree that You have reviewed the applicable package, its features, and its pricing, and that You are making an informed purchasing decision with full awareness that no refund will be available." },
      { t: 'p', x: "5.5.3 Termination by the Company: In the rare event that the Company terminates a User’s Account without cause and prior to the end of a paid billing period, the Company may, at its sole and absolute discretion, offer a pro-rated credit toward a future subscription. This does not constitute a right to a cash refund and shall be the User’s sole remedy in such circumstances." },
      { t: 'p', x: "5.5.4 Chargebacks and Payment Disputes: Any attempt to initiate a chargeback, payment reversal, or dispute through a bank, payment processor, or any other financial institution, in relation to a payment made for the Software, shall be considered a material breach of these Terms and shall trigger the following consequences immediately and without prior notice:" },
      { t: 'ul', items: [
        "The offending Account shall be blacklisted and fully disabled across all versions of the Software, including SaaS/Cloud and On-Premise, rendering it completely inaccessible;",
      ] },
      { t: 'ul', items: [
        "The blacklisted Account shall remain disabled and inaccessible for the entire duration of the dispute and shall only be considered for reactivation after all related payment disputes, chargebacks, legal proceedings, and any outstanding financial obligations to the Company have been fully and unconditionally resolved and settled to the Company’s satisfaction;",
        "Reactivation following resolution is not automatic and is subject to the Company’s sole discretion. The Company reserves the right to permanently deny reactivation even after settlement, particularly in cases of repeated or bad-faith disputes;",
        "The Company reserves the right to pursue full recovery of the disputed amount, along with any additional damages, chargeback fees, processing penalties, legal fees, and costs incurred as a direct or indirect result of the chargeback process;",
        "The Company further reserves the right to report the offending party to relevant credit agencies, payment processors, and financial institutions, which may affect the offending party’s ability to transact with other service providers;",
        "Any data associated with a blacklisted Account may be frozen and held inaccessible for the duration of the dispute period, and the Company bears no liability for any business disruption, data inaccessibility, or losses arising from the blacklisting.",
      ] },
      { t: 'h', x: "5.6 Price Changes" },
      { t: 'p', x: "The Company reserves the right to change subscription pricing with at least 30 days’ prior written notice. Continued use after the price change takes effect constitutes acceptance of the new pricing." },
      { t: 'h', x: "5.7 Non-Payment" },
      { t: 'p', x: "Failure to pay applicable fees may result in suspension or termination of Your Account and access to the Software. The Company reserves the right to pursue collection of outstanding amounts, including applicable interest and legal fees." },
    ],
  },
  {
    n: 6,
    title: "USER DATA AND PRIVACY",
    blocks: [
      { t: 'h', x: "6.1 Ownership of User Data" },
      { t: 'p', x: "You retain full ownership of all Data You upload, enter, or generate within the Software. The Company does not claim any ownership rights over your Data." },
      { t: 'h', x: "6.2 Data Processing" },
      { t: 'p', x: "By using the Software, You grant the Company a limited, non-exclusive license to process, store, and handle Your Data solely for the purpose of providing and improving the Software and services to You." },
      { t: 'h', x: "6.3 Data Privacy" },
      { t: 'p', x: "The Company’s collection and handling of personal data is governed by our separate Privacy Policy, which is incorporated into these Terms by reference. By using the Software, You consent to the practices described in our Privacy Policy." },
      { t: 'h', x: "6.4 Data Security" },
      { t: 'p', x: "The Company implements commercially reasonable technical and organizational measures to protect Data against unauthorized access, loss, or breach. However, no system is completely secure, and the Company cannot guarantee absolute security of Your Data. You are encouraged to maintain your own backups." },
      { t: 'h', x: "6.5 Data Retention and Deletion" },
      { t: 'ul', items: [
        "Upon termination of your Account or Subscription, the Company will retain Your Data for a period of up to 90 days, after which it may be permanently deleted;",
        "You may request export or deletion of Your Data at any time by contacting the Company, subject to applicable legal obligations;",
        "For On-Premise Users, Data management is entirely within your control and responsibility.",
      ] },
      { t: 'h', x: "6.6 GDPR, PDPA, and Other Data Regulations" },
      { t: 'p', x: "The Company is committed to compliance with applicable data protection regulations, including but not limited to:" },
      { t: 'ul', items: [
        "The European Union’s General Data Protection Regulation (GDPR);",
        "Nepal’s Privacy Act and applicable data protection laws;",
        "Other applicable regional or national data protection frameworks.",
      ] },
      { t: 'p', x: "Users located in regulated jurisdictions may have additional rights regarding their personal data, as detailed in the Privacy Policy." },
      { t: 'h', x: "6.7 Prohibited Data" },
      { t: 'p', x: "You may not use the Software to store or process:" },
      { t: 'ul', items: [
        "Classified government information without authorization;",
        "Data in violation of any applicable export control or sanctions laws;",
        "Sensitive personal data without proper legal basis and security measures as required by law.",
      ] },
    ],
  },
  {
    n: 7,
    title: "INTELLECTUAL PROPERTY RIGHTS",
    blocks: [
      { t: 'p', x: "7.1 The Software, including but not limited to its source code, object code, user interface, design, graphics, algorithms, databases, documentation, trademarks, and all related Intellectual Property, is and shall remain the exclusive property of the Company." },
      { t: 'p', x: "7.2 No rights in the Software are transferred to You except the limited license expressly granted in Section 3. These Terms do not grant You any right to use the Company’s trade names, trademarks, service marks, or logos without prior written consent." },
      { t: 'p', x: "7.3 Any feedback, suggestions, or ideas You provide regarding the Software may be used by the Company freely and without compensation or attribution to You." },
      { t: 'p', x: "7.4 Any unauthorized use, reproduction, or distribution of the Company’s Intellectual Property may result in civil and criminal penalties under applicable intellectual property laws." },
      { t: 'h', x: "7.5 Prohibited Acts and Liability for Infringement" },
      { t: 'p', x: "7.5.1 The following acts are strictly prohibited and constitute a serious violation of the Company’s Intellectual Property rights:" },
      { t: 'ul', items: [
        "Copying, cloning, or reproducing the Software or any portion of its source code, object code, algorithms, or database structure, in whole or in part, by any means;",
      ] },
      { t: 'ul', items: [
        "Cracking, bypassing, disabling, or circumventing any license key, activation mechanism, access control, copy protection, or security feature embedded in the Software;",
      ] },
      { t: 'ul', items: [
        "Decompiling, disassembling, reverse engineering, or otherwise attempting to derive the underlying source code or logic of the Software;",
      ] },
      { t: 'ul', items: [
        "Modifying, altering, tampering with, or creating derivative works based on the Software’s code, design, or architecture without prior written authorization from the Company;",
      ] },
      { t: 'ul', items: [
        "Distributing, selling, sublicensing, or sharing any cracked, modified, or unauthorized version of the Software;",
      ] },
      { t: 'ul', items: [
        "Using automated tools, scripts, exploits, or any other method to extract, scrape, or replicate proprietary data, logic, or functionality from the Software.",
      ] },
      { t: 'p', x: "7.5.2 Damages and Remunerations: Any person or entity found to have engaged in any of the acts listed in Section 7.5.1 shall be liable to the Company for:" },
      { t: 'ul', items: [
        "Actual Damages: Full compensation for all direct financial losses suffered by the Company as a result of the infringement, including but not limited to lost revenue, lost business opportunities, and costs of investigation and remediation;",
      ] },
      { t: 'ul', items: [
        "Statutory Damages: Where applicable under the laws of the relevant jurisdiction, the maximum statutory damages available for intellectual property infringement;",
      ] },
      { t: 'ul', items: [
        "Punitive Damages: Additional punitive or exemplary damages as permitted by applicable law, in recognition of the deliberate and willful nature of the infringement;",
      ] },
      { t: 'ul', items: [
        "Legal Costs and Fees: All reasonable legal fees, court costs, expert witness fees, and any other expenses incurred by the Company in enforcing its rights;",
      ] },
      { t: 'ul', items: [
        "Disgorgement of Profits: Any profits or gains made by the offender as a direct or indirect result of the unauthorized use of the Software shall be surrendered in full to the Company;",
      ] },
      { t: 'ul', items: [
        "Injunctive Relief: The Company shall be entitled to seek immediate injunctive or other equitable relief from a court of competent jurisdiction to stop the infringing activity, without the requirement to post a bond or prove actual damages.",
      ] },
      { t: 'p', x: "7.5.3 The remedies listed in Section 7.5.2 are cumulative and not exclusive. The Company reserves the right to pursue all available civil and criminal remedies simultaneously, including reporting violations to relevant law enforcement and intellectual property authorities in any applicable jurisdiction." },
      { t: 'p', x: "7.5.4 The Company’s failure to immediately act upon an infringement does not constitute a waiver of its rights. The Company may pursue claims for past infringement at any time within the limitations period permitted by applicable law." },
      { t: 'h', x: "7.6 Data Security Liability Upon Integrity Breach" },
      { t: 'p', x: "7.6.1 The Company’s security infrastructure, data protection mechanisms, and warranties of software integrity apply exclusively to authentic, licensed, and unmodified versions of the Software operating under a valid Account and Subscription. Any act that compromises the integrity of the Software — including but not limited to copying, cracking, tampering with, reverse engineering, modifying, or using an unauthorized or cracked version of the Software — immediately and irrevocably voids the Company’s data security obligations with respect to the offending party." },
      { t: 'p', x: "7.6.2 Full Assumption of Data Security Risk: Any individual, business, or organization that:" },
      { t: 'ul', items: [
        "Uses a cracked, pirated, modified, or otherwise unauthorized version of the Software;",
      ] },
      { t: 'ul', items: [
        "Attempts to bypass, disable, or circumvent any license verification, activation, or security mechanism within the Software;",
      ] },
      { t: 'ul', items: [
        "Copies, reproduces, or replicates the Software’s code or any portion thereof outside of a valid license;",
      ] },
      { t: 'ul', items: [
        "Tampers with the Software in any way that alters its original, authenticated state;",
      ] },
      { t: 'p', x: "shall assume sole and complete responsibility for the security, integrity, confidentiality, and availability of all data processed, stored, or transmitted through that version of the Software. This includes, without limitation, full responsibility for any data breaches, unauthorized access, data loss, data corruption, ransomware attacks, cyberattacks, malware infections, or any other security incident of any nature whatsoever arising from or connected to the use of such unauthorized Software." },
      { t: 'p', x: "7.6.3 Complete Indemnification of the Company: In the event of any data breach, security incident, or data loss arising from the use of a compromised or unauthorized version of the Software, the offending party shall:" },
      { t: 'ul', items: [
        "Bear full liability for any harm suffered by themselves, their clients, their employees, or any third party whose data was affected;",
      ] },
      { t: 'ul', items: [
        "Indemnify, defend, and hold harmless the Company from any and all claims, demands, regulatory actions, fines, penalties, damages, and legal costs brought by any affected party as a result of such a security incident;",
      ] },
      { t: 'ul', items: [
        "Not hold the Company responsible in any court of law, regulatory body, or arbitration proceeding for any consequence arising from the use of a tampered or unauthorized version of the Software.",
      ] },
      { t: 'p', x: "7.6.4 No Security Warranties for Unauthorized Use: The Company makes no representation, warranty, or guarantee — express or implied — regarding the security, reliability, or fitness of any cracked, modified, copied, or unauthorized version of the Software. Such versions may contain additional vulnerabilities, malicious code introduced by third parties, or broken security protocols, none of which the Company can detect, control, or be held accountable for." },
      { t: 'p', x: "7.6.5 Notice to Third Parties: The Company reserves the right to publicly disclose, to the extent permitted by law, that a data breach or security incident originated from the use of an unauthorized or tampered version of the Software, in order to protect its reputation and the interests of legitimate users." },
    ],
  },
  {
    n: 8,
    title: "CONFIDENTIALITY",
    blocks: [
      { t: 'p', x: "8.1 Both parties agree to keep confidential any non-public information disclosed by the other party in connection with this Agreement (“Confidential Information”)." },
      { t: 'p', x: "8.2 Confidential Information includes, but is not limited to: the Software’s source code and architecture, pricing structures, business strategies, customer lists, financial data, and technical documentation." },
      { t: 'p', x: "8.3 Neither party shall disclose Confidential Information to third parties without prior written consent, except as required by law or court order, in which case reasonable notice shall be provided to the other party where legally permissible." },
      { t: 'p', x: "8.4 These confidentiality obligations shall survive termination of this Agreement for a period of 5 (five) years." },
    ],
  },
  {
    n: 9,
    title: "ACCEPTABLE USE POLICY",
    blocks: [
      { t: 'p', x: "By using the Software, You agree that You will NOT use it to:" },
      { t: 'ul', items: [
        "Commit, facilitate, or promote any illegal activity;",
        "Violate the intellectual property rights of any third party;",
        "Transmit viruses, malware, ransomware, or other harmful code;",
        "Conduct phishing, fraud, or identity theft;",
        "Spam, harass, threaten, or harm any person or organization;",
        "Mine cryptocurrency or conduct unauthorized computational tasks;",
        "Circumvent any export controls, trade sanctions, or applicable regulations;",
        "Interfere with or disrupt the integrity or performance of the Software or connected systems;",
        "Attempt to gain unauthorized access to any systems, networks, or data;",
        "Use the Software in any way that could bring the Company into disrepute.",
      ] },
      { t: 'p', x: "Violation of this Acceptable Use Policy may result in immediate suspension or termination of Your Account without refund." },
    ],
  },
  {
    n: 10,
    title: "THIRD-PARTY INTEGRATIONS AND SERVICES",
    blocks: [
      { t: 'p', x: "10.1 The Software may integrate with or link to third-party services, applications, or APIs (such as payment gateways, email providers, or mapping services). These third-party services are governed by their own terms and privacy policies." },
      { t: 'p', x: "10.2 The Company is not responsible for the availability, accuracy, security, or practices of any third-party services. Your use of such services is at your own risk." },
      { t: 'p', x: "10.3 The Company does not endorse any third-party service and makes no warranties regarding their functionality or compatibility." },
      { t: 'p', x: "10.4 If a third-party service changes its API, terms, or discontinues its service, the Company will make reasonable efforts to update integrations but is not liable for any resulting disruption." },
    ],
  },
  {
    n: 11,
    title: "DISCLAIMER OF WARRANTIES",
    blocks: [
      { t: 'p', x: "11.1 THE SOFTWARE IS PROVIDED ON AN “AS IS” AND “AS AVAILABLE” BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED." },
      { t: 'p', x: "11.2 TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE COMPANY EXPRESSLY DISCLAIMS ALL WARRANTIES, INCLUDING BUT NOT LIMITED TO:" },
      { t: 'ul', items: [
        "WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT;",
      ] },
      { t: 'ul', items: [
        "WARRANTIES THAT THE SOFTWARE WILL BE UNINTERRUPTED, ERROR-FREE, OR FREE FROM SECURITY VULNERABILITIES;",
      ] },
      { t: 'ul', items: [
        "WARRANTIES REGARDING THE ACCURACY, RELIABILITY, OR COMPLETENESS OF ANY INFORMATION OR RESULTS PROVIDED BY THE SOFTWARE.",
      ] },
      { t: 'p', x: "11.3 THE COMPANY DOES NOT WARRANT THAT THE SOFTWARE WILL MEET YOUR SPECIFIC BUSINESS REQUIREMENTS OR THAT ALL DEFECTS WILL BE CORRECTED." },
      { t: 'p', x: "11.4 THIS DISCLAIMER APPLIES TO THE FULLEST EXTENT PERMITTED BY LAW. SOME JURISDICTIONS DO NOT ALLOW THE EXCLUSION OF IMPLIED WARRANTIES, SO THE ABOVE EXCLUSIONS MAY NOT APPLY TO YOU." },
    ],
  },
  {
    n: 12,
    title: "LIMITATION OF LIABILITY",
    blocks: [
      { t: 'p', x: "12.1 TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, IN NO EVENT SHALL THE COMPANY, ITS DIRECTORS, OFFICERS, EMPLOYEES, AGENTS, OR AFFILIATES BE LIABLE FOR:" },
      { t: 'ul', items: [
        "ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, PUNITIVE, OR EXEMPLARY DAMAGES;",
      ] },
      { t: 'ul', items: [
        "LOSS OF PROFITS, REVENUE, BUSINESS, GOODWILL, DATA, OR ANTICIPATED SAVINGS;",
      ] },
      { t: 'ul', items: [
        "BUSINESS INTERRUPTION OR LOSS OF BUSINESS OPPORTUNITIES;",
        "COSTS OF PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;",
      ] },
      { t: 'p', x: "ARISING OUT OF OR IN CONNECTION WITH YOUR USE OR INABILITY TO USE THE SOFTWARE, EVEN IF THE COMPANY HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGES." },
      { t: 'p', x: "12.2 IN ALL CASES, THE COMPANY’S TOTAL CUMULATIVE LIABILITY TO YOU ARISING OUT OF OR RELATED TO THESE TERMS SHALL NOT EXCEED THE TOTAL FEES ACTUALLY PAID BY YOU TO THE COMPANY IN THE 12 (TWELVE) MONTHS IMMEDIATELY PRECEDING THE EVENT GIVING RISE TO THE CLAIM." },
      { t: 'p', x: "12.3 THE LIMITATIONS IN THIS SECTION SHALL APPLY REGARDLESS OF THE FORM OF ACTION, WHETHER IN CONTRACT, TORT (INCLUDING NEGLIGENCE), STRICT LIABILITY, OR OTHERWISE." },
      { t: 'p', x: "12.4 SOME JURISDICTIONS DO NOT ALLOW THE LIMITATION OF LIABILITY FOR CERTAIN DAMAGES. IN SUCH JURISDICTIONS, THE COMPANY’S LIABILITY SHALL BE LIMITED TO THE GREATEST EXTENT PERMITTED BY APPLICABLE LAW." },
    ],
  },
  {
    n: 13,
    title: "INDEMNIFICATION",
    blocks: [
      { t: 'p', x: "You agree to defend, indemnify, and hold harmless the Company and its directors, officers, employees, agents, and affiliates from and against any and all claims, damages, losses, liabilities, costs, and expenses (including reasonable legal fees) arising out of or related to:" },
      { t: 'ul', items: [
        "Your use or misuse of the Software;",
        "Your violation of these Terms or applicable law;",
        "Your Data, including any claims that Your Data infringes the rights of a third party;",
        "Your breach of any representation or warranty made in this Agreement;",
        "Any dispute between You and a third party arising from your use of the Software.",
      ] },
    ],
  },
  {
    n: 14,
    title: "TERM AND TERMINATION",
    blocks: [
      { t: 'h', x: "14.1 Term" },
      { t: 'p', x: "This Agreement is effective from the date You first access or use the Software and continues until terminated." },
      { t: 'h', x: "14.2 Termination by You" },
      { t: 'p', x: "You may terminate this Agreement at any time by cancelling your Subscription and ceasing all use of the Software. Termination does not entitle You to a refund of prepaid fees." },
      { t: 'h', x: "14.3 Termination by the Company" },
      { t: 'p', x: "The Company may suspend or terminate Your Account and access to the Software immediately and without notice if:" },
      { t: 'ul', items: [
        "You breach any provision of these Terms;",
        "You fail to pay applicable fees;",
        "The Company reasonably suspects fraudulent, abusive, or illegal activity associated with Your Account;",
        "Required by applicable law or government order;",
        "The Company decides to discontinue the Software (with reasonable notice where practicable).",
      ] },
      { t: 'h', x: "14.4 Effect of Termination" },
      { t: 'p', x: "Upon termination:" },
      { t: 'ul', items: [
        "All licenses granted to You under these Terms immediately cease;",
        "You must cease all use of the Software and, for On-Premise Users, uninstall the Software from all systems;",
        "You may request export of Your Data within 30 days of termination, after which it may be permanently deleted;",
        "Provisions of these Terms that by their nature should survive termination shall remain in force, including but not limited to Sections 7, 8, 11, 12, 13, and 15.",
      ] },
    ],
  },
  {
    n: 15,
    title: "GOVERNING LAW AND DISPUTE RESOLUTION",
    blocks: [
      { t: 'h', x: "15.1 Governing Law" },
      { t: 'p', x: "These Terms shall be governed by and construed in accordance with the laws of Nepal, without regard to its conflict of law principles. For Users located outside Nepal, mandatory consumer protection laws of the User’s jurisdiction may also apply where required by law." },
      { t: 'h', x: "15.2 Dispute Resolution — Negotiation" },
      { t: 'p', x: "The parties agree to attempt to resolve any dispute, controversy, or claim arising out of or relating to these Terms through good-faith negotiation for a period of not less than 30 days from the date the dispute arises." },
      { t: 'h', x: "15.3 Mediation" },
      { t: 'p', x: "If negotiation fails, the parties agree to submit the dispute to non-binding mediation before a mutually agreed mediator." },
      { t: 'h', x: "15.4 Arbitration" },
      { t: 'p', x: "If mediation fails, any unresolved dispute shall be submitted to binding arbitration in Kathmandu, Nepal, conducted in the English language, in accordance with applicable arbitration rules. The arbitrator’s decision shall be final and binding." },
      { t: 'h', x: "15.5 Jurisdiction" },
      { t: 'p', x: "Notwithstanding the arbitration clause, either party may seek emergency injunctive or equitable relief in a court of competent jurisdiction in Kathmandu, Nepal, to prevent irreparable harm." },
      { t: 'h', x: "15.6 Class Action Waiver" },
      { t: 'p', x: "To the maximum extent permitted by law, You agree to resolve disputes with the Company on an individual basis only, and waive any right to bring or participate in a class action, collective action, or representative proceeding." },
    ],
  },
  {
    n: 16,
    title: "COMPLIANCE WITH LAWS AND EXPORT CONTROLS",
    blocks: [
      { t: 'p', x: "16.1 You agree to use the Software in full compliance with all applicable local, national, and international laws and regulations, including but not limited to:" },
      { t: 'ul', items: [
        "Data protection and privacy laws (GDPR, Nepal Privacy Act, etc.);",
        "Anti-money laundering and counter-terrorism financing regulations;",
        "Export control laws and trade sanctions;",
        "Employment and labor laws (relevant to HRM module usage);",
        "Tax reporting obligations (relevant to ERP/financial module usage).",
      ] },
      { t: 'p', x: "16.2 The Software may not be used in, or exported to, any country subject to international trade sanctions or embargoes without applicable government authorization." },
      { t: 'p', x: "16.3 You represent that neither You nor any of your employees or users are on any government-restricted party list." },
    ],
  },
  {
    n: 17,
    title: "FORCE MAJEURE",
    blocks: [
      { t: 'p', x: "The Company shall not be liable for any failure or delay in performance due to causes beyond its reasonable control, including but not limited to: acts of God, natural disasters, war, terrorism, civil unrest, government action, labor disputes, internet or telecommunications failures, cyberattacks, pandemics, or power outages. The Company will make reasonable efforts to resume normal operations as soon as possible." },
    ],
  },
  {
    n: 18,
    title: "UPDATES AND MODIFICATIONS TO THE SOFTWARE",
    blocks: [
      { t: 'p', x: "18.1 The Company reserves the right to update, modify, enhance, or discontinue any feature or function of the Software at any time, with or without notice." },
      { t: 'p', x: "18.2 Critical security updates may be applied automatically without prior notice." },
      { t: 'p', x: "18.3 The Company will make reasonable efforts to notify Users of significant changes to core functionality." },
      { t: 'p', x: "18.4 Continued use of the Software following any update constitutes acceptance of the updated Software." },
    ],
  },
  {
    n: 19,
    title: "SERVICE LEVEL AGREEMENT (SLA) AND UPTIME",
    blocks: [
      { t: 'h', x: "19.1 Uptime Commitment" },
      { t: 'p', x: "The Company will use commercially reasonable efforts to maintain availability of the SaaS/Cloud version of the Software. The Company targets a monthly uptime of 99% but does not guarantee uninterrupted or error-free access at all times." },
      { t: 'h', x: "19.2 Scheduled Maintenance" },
      { t: 'p', x: "The Company reserves the right to perform scheduled maintenance, updates, or infrastructure work that may result in temporary downtime. Where practicable, the Company will provide advance notice of scheduled maintenance via email or in-app notification. Scheduled maintenance periods are excluded from uptime calculations." },
      { t: 'h', x: "19.3 Unplanned Outages" },
      { t: 'p', x: "In the event of an unplanned outage or service disruption, the Company will make reasonable efforts to restore service as quickly as possible. The Company shall not be liable for any loss, damage, or expense — direct or indirect — arising from any period of downtime, service degradation, or inaccessibility of the Software, whether planned or unplanned." },
      { t: 'h', x: "19.4 No SLA for On-Premise Users" },
      { t: 'p', x: "The SLA commitments in this section apply exclusively to the SaaS/Cloud version. On-Premise Users are solely responsible for the availability, performance, and uptime of the Software within their own infrastructure. The Company bears no responsibility for downtime arising from the User’s hardware, network, power supply, or any other on-premise factor." },
      { t: 'h', x: "19.5 Sole Remedy" },
      { t: 'p', x: "In the event of significant, demonstrable downtime directly attributable to the Company’s infrastructure failures, the User’s sole remedy shall be a service credit applied to their next billing cycle, at the Company’s sole discretion. No cash compensation, refunds, or other damages shall be payable by the Company in connection with any downtime or service interruption." },
    ],
  },
  {
    n: 20,
    title: "FREE TRIAL AND DEMO TERMS",
    blocks: [
      { t: 'h', x: "20.1 Availability" },
      { t: 'p', x: "The Company may, at its sole discretion, offer free trials, demo accounts, or limited-access versions of the Software from time to time. The availability, duration, and scope of any free trial or demo are determined entirely by the Company and may be modified or withdrawn at any time without notice." },
      { t: 'h', x: "20.2 Trial Limitations" },
      { t: 'p', x: "Free trial and demo accounts may have restricted access to features, modules, storage, or user seats. The Company makes no warranties regarding the completeness or performance of the Software during a trial period." },
      { t: 'h', x: "20.3 Data at End of Trial" },
      { t: 'p', x: "Upon expiry of a free trial or demo period, the User’s access to the Software will be suspended. Any data entered during the trial period may be permanently deleted after a grace period of 15 days from the trial expiry date, unless the User upgrades to a paid subscription before that period elapses. The Company is not responsible for any data loss resulting from the expiry of a trial account." },
      { t: 'h', x: "20.4 No Automatic Conversion" },
      { t: 'p', x: "Free trials do not automatically convert to paid subscriptions. The User must actively choose and pay for a subscription plan to continue using the Software after the trial period ends." },
      { t: 'h', x: "20.5 One Trial Per Entity" },
      { t: 'p', x: "Free trials are intended for genuine evaluation purposes and are limited to one trial per individual, business, or organization. The Company reserves the right to deny or revoke a trial if it suspects abuse, including but not limited to registering multiple trial accounts to avoid paying for a subscription." },
    ],
  },
  {
    n: 21,
    title: "MULTI-USER AND TEAM ACCOUNT TERMS",
    blocks: [
      { t: 'h', x: "21.1 Account Administrator Responsibility" },
      { t: 'p', x: "Where a subscription includes multiple user seats or is registered on behalf of a business or organization, the individual or entity that registers the Account (“Account Administrator”) assumes full legal responsibility for:" },
      { t: 'ul', items: [
        "All actions, activities, and conduct of every user added to or operating under that Account;",
      ] },
      { t: 'ul', items: [
        "Ensuring that all users under the Account have read, understood, and agreed to these Terms before being granted access;",
      ] },
      { t: 'ul', items: [
        "Managing user permissions, access levels, and the addition or removal of users in a timely and appropriate manner.",
      ] },
      { t: 'h', x: "21.2 Organizational Liability" },
      { t: 'p', x: "The organization or business entity under whose Account individual users operate shall be held jointly liable for any breach of these Terms committed by any of its users. The Company may pursue the Account Administrator, the organization, or both for any damages, losses, or legal costs arising from such breaches." },
      { t: 'h', x: "21.3 User Management Obligations" },
      { t: 'p', x: "The Account Administrator must promptly revoke access for any user who leaves the organization, is terminated from employment, or is otherwise no longer authorized to use the Software. The Company shall not be liable for any unauthorized access, data misuse, or security incidents resulting from the Account Administrator’s failure to remove departed or unauthorized users in a timely manner." },
      { t: 'h', x: "21.4 Seat Limits" },
      { t: 'p', x: "The number of active users under an Account must not exceed the number of licensed seats included in the applicable subscription plan. Use beyond licensed seat limits constitutes a breach of these Terms and may result in additional charges or suspension of the Account." },
    ],
  },
  {
    n: 22,
    title: "SOFTWARE UPDATES AND VERSION DISCONTINUATION",
    blocks: [
      { t: 'h', x: "22.1 Right to Update" },
      { t: 'p', x: "The Company reserves the right to release new versions, updates, patches, and upgrades of the Software at any time. Updates may introduce new features, modify existing features, or remove features that are no longer supported." },
      { t: 'h', x: "22.2 Obligation to Update" },
      { t: 'p', x: "Users are strongly encouraged and, in certain cases, required to keep their version of the Software current. For SaaS/Cloud Users, updates are applied automatically. For On-Premise Users, failure to apply critical updates — particularly security patches — may expose their systems to vulnerabilities. The Company bears no liability for any security incidents, data breaches, or system failures arising from an On-Premise User’s failure to install available updates in a timely manner." },
      { t: 'h', x: "22.3 Version Discontinuation" },
      { t: 'p', x: "The Company reserves the right to discontinue support for older versions of the Software at any time, with reasonable prior notice where practicable. Once a version is officially discontinued:" },
      { t: 'ul', items: [
        "The Company will no longer provide bug fixes, security patches, or technical support for that version;",
      ] },
      { t: 'ul', items: [
        "Users continuing to operate a discontinued version do so entirely at their own risk;",
        "The Company shall bear no liability for any issues, vulnerabilities, or failures arising from the use of a discontinued version.",
      ] },
      { t: 'h', x: "22.4 No Liability for Incompatibilities" },
      { t: 'p', x: "The Company is not responsible for any incompatibilities, disruptions, or data issues arising from a User’s failure to upgrade to a current version, or from conflicts between the Software and third-party systems, operating systems, or hardware that arise due to version mismatches." },
    ],
  },
  {
    n: 23,
    title: "ANTI-CIRCUMVENTION OF BILLING AND IDENTITY FRAUD",
    blocks: [
      { t: 'h', x: "23.1 Prohibition on Billing Circumvention" },
      { t: 'p', x: "Users are strictly prohibited from attempting to circumvent, evade, or manipulate the Company’s billing systems or access controls by any means, including but not limited to:" },
      { t: 'ul', items: [
        "Registering a new Account after an existing Account has been suspended, blacklisted, or disabled due to non-payment, chargebacks, or policy violations;",
      ] },
      { t: 'ul', items: [
        "Using a different name, email address, business name, or identity to obtain access to the Software while a previous Account is blacklisted or under dispute;",
      ] },
      { t: 'ul', items: [
        "Using another person’s payment method, identity, or Account credentials to gain access;",
      ] },
      { t: 'ul', items: [
        "Exploiting free trials or promotional offers repeatedly to avoid paying for a subscription;",
      ] },
      { t: 'ul', items: [
        "Any other deceptive or fraudulent method intended to obtain unauthorized access to the Software.",
      ] },
      { t: 'h', x: "23.2 Detection and Consequences" },
      { t: 'p', x: "The Company reserves the right to use technical, behavioral, and financial signals to detect circumvention attempts, including IP address monitoring, device fingerprinting, payment method cross-referencing, and identity verification checks. Upon detection of any circumvention attempt:" },
      { t: 'ul', items: [
        "All associated Accounts — including the new Account and any linked Accounts — shall be immediately blacklisted and disabled;",
      ] },
      { t: 'ul', items: [
        "The Company reserves the right to pursue legal action for fraud, identity misrepresentation, and breach of contract;",
      ] },
      { t: 'ul', items: [
        "All outstanding amounts owed across all associated Accounts shall become immediately due and payable;",
      ] },
      { t: 'ul', items: [
        "The Company may report the offending party to relevant financial institutions, fraud prevention agencies, and law enforcement authorities.",
      ] },
      { t: 'h', x: "23.3 Permanent Ban" },
      { t: 'p', x: "Repeated or egregious circumvention attempts may result in a permanent ban of the individual, business entity, and any associated email addresses, payment methods, devices, or IP addresses from accessing the Software in any form, with no possibility of reinstatement." },
    ],
  },
  {
    n: 24,
    title: "PROHIBITED JURISDICTIONS AND SANCTIONS COMPLIANCE",
    blocks: [
      { t: 'h', x: "24.1 Restricted Territories" },
      { t: 'p', x: "The Software may not be accessed, used, downloaded, installed, or purchased by any individual, organization, or entity located in, operating from, or ordinarily resident in any country, territory, or region that is subject to comprehensive international trade sanctions or embargoes, including but not limited to those imposed by the United Nations, the United States Office of Foreign Assets Control (OFAC), the European Union, or any other applicable regulatory authority." },
      { t: 'h', x: "24.2 Sanctioned Parties" },
      { t: 'p', x: "You represent and warrant that You are not, and none of your authorized users are:" },
      { t: 'ul', items: [
        "Listed on any government sanctions list, including the UN Security Council Consolidated List, the OFAC Specially Designated Nationals (SDN) List, or equivalent lists in other jurisdictions;",
      ] },
      { t: 'ul', items: [
        "Owned or controlled, directly or indirectly, by any such listed party;",
        "Acting on behalf of any government, entity, or individual subject to such sanctions.",
      ] },
      { t: 'h', x: "24.3 User Responsibility" },
      { t: 'p', x: "It is the User’s sole responsibility to ensure that their use of the Software complies with all applicable trade controls, export laws, and sanctions regulations in their jurisdiction. The Company shall not be liable for any penalties, fines, or legal consequences arising from a User’s violation of applicable sanctions or export control laws." },
      { t: 'h', x: "24.4 Right to Restrict Access" },
      { t: 'p', x: "The Company reserves the right to restrict, suspend, or terminate access to the Software for any User located in a prohibited jurisdiction, or for any User suspected of violating applicable sanctions laws, at any time and without prior notice or refund." },
    ],
  },
  {
    n: 25,
    title: "EMPLOYEE AND INSIDER MISUSE",
    blocks: [
      { t: 'h', x: "25.1 Organizational Responsibility for Employee Actions" },
      { t: 'p', x: "Where the Software is used by a business or organization, that organization is fully and solely responsible for the actions of its employees, contractors, HR personnel, system administrators, and any other individuals who access the Software under the organization’s Account. The Company bears no liability for any misuse, unauthorized access, data theft, or privacy violations carried out by an organization’s own personnel using their legitimate access to the Software." },
      { t: 'h', x: "25.2 Sensitive Employee Data" },
      { t: 'p', x: "Given that the Software includes Human Resource Management (HRM) functionality, organizations may store highly sensitive employee data including personal identification information, salary details, performance records, disciplinary records, and other confidential HR data. The organization assumes full responsibility for:" },
      { t: 'ul', items: [
        "Ensuring that access to sensitive employee data within the Software is restricted to authorized personnel only;",
      ] },
      { t: 'ul', items: [
        "Complying with all applicable employment laws, labor regulations, and data protection obligations regarding the collection, storage, and processing of employee data;",
      ] },
      { t: 'ul', items: [
        "Obtaining all necessary consents from employees whose data is entered into the Software, as required by applicable law;",
      ] },
      { t: 'ul', items: [
        "Preventing unauthorized access to or misuse of employee data by any member of the organization.",
      ] },
      { t: 'h', x: "25.3 Whistleblower and Abuse Reporting" },
      { t: 'p', x: "The Company encourages reporting of any suspected misuse of the Software, including insider abuse or unauthorized access to sensitive data. Reports may be submitted to the Company’s designated contact address. The Company will treat all such reports confidentially to the extent permitted by law." },
      { t: 'h', x: "25.4 No Liability for Internal Disputes" },
      { t: 'p', x: "The Company shall not be involved in or held liable for any disputes between an organization and its employees arising from data stored, processed, or accessed through the Software, including wrongful termination claims, privacy complaints, or discrimination allegations based on HR data managed within the platform." },
    ],
  },
  {
    n: 26,
    title: "AUDIT RIGHTS FOR ON-PREMISE INSTALLATIONS",
    blocks: [
      { t: 'h', x: "26.1 Right to Audit" },
      { t: 'p', x: "The Company reserves the right to audit any On-Premise installation of the Software to verify compliance with the terms of the applicable license, including but not limited to the number of active users, the number of installed instances, and the version of the Software in use. Such audits may be conducted by the Company directly or through an authorized third-party auditor." },
      { t: 'h', x: "26.2 Audit Notice" },
      { t: 'p', x: "The Company will provide reasonable advance written notice of an intended audit, typically not less than 7 business days, except where the Company has reasonable grounds to suspect deliberate license fraud or serious non-compliance, in which case an audit may be conducted with shorter notice or immediately." },
      { t: 'h', x: "26.3 User Cooperation" },
      { t: 'p', x: "The User agrees to cooperate fully with any audit conducted under this section, including by providing reasonable access to relevant systems, records, installation logs, user lists, and other documentation necessary to verify license compliance." },
      { t: 'h', x: "26.4 Consequences of Non-Compliance" },
      { t: 'p', x: "If an audit reveals that the User is operating the Software beyond the scope of their licensed entitlement — including unauthorized installations, excess users, or use on unlicensed hardware — the User shall:" },
      { t: 'ul', items: [
        "Immediately remedy the non-compliance by reducing usage to within licensed limits or purchasing the appropriate additional licenses;",
      ] },
      { t: 'ul', items: [
        "Pay for all unlicensed usage retroactively, calculated at the standard list price for the applicable license tier;",
      ] },
      { t: 'ul', items: [
        "Reimburse the Company for all reasonable costs associated with conducting the audit;",
      ] },
      { t: 'ul', items: [
        "Be subject to additional penalties as determined by the Company, up to and including suspension or termination of the license.",
      ] },
      { t: 'h', x: "26.5 Confidentiality of Audit Findings" },
      { t: 'p', x: "The Company agrees to treat all information obtained during an audit as confidential and to use it solely for the purpose of verifying license compliance. Audit findings will not be disclosed to third parties except as required by law or legal proceedings." },
    ],
  },
  {
    n: 27,
    title: "ACCEPTABLE USE OF AI FEATURES",
    blocks: [
      { t: 'h', x: "27.1 AI-Assisted Functionality" },
      { t: 'p', x: "The Software may include or incorporate artificial intelligence, machine learning, or automated decision-support features, including but not limited to predictive analytics, smart reporting, demand forecasting, HR recommendations, financial projections, and other AI-assisted tools (collectively “AI Features”). These AI Features are provided as decision-support tools only and are not intended to replace professional human judgment." },
      { t: 'h', x: "27.2 No Guarantee of Accuracy" },
      { t: 'p', x: "The Company makes no representation, warranty, or guarantee — express or implied — regarding the accuracy, completeness, reliability, or fitness for purpose of any output, recommendation, prediction, or analysis generated by AI Features. AI outputs may be incomplete, incorrect, outdated, or unsuitable for your specific business context." },
      { t: 'h', x: "27.3 User Responsibility for AI-Based Decisions" },
      { t: 'p', x: "You acknowledge and agree that:" },
      { t: 'ul', items: [
        "All decisions made on the basis of AI Feature outputs are made at your sole discretion and risk;",
      ] },
      { t: 'ul', items: [
        "The Company shall bear no liability whatsoever for any business decisions, financial outcomes, HR actions, operational changes, or other consequences arising from your reliance on AI-generated outputs;",
      ] },
      { t: 'ul', items: [
        "You are solely responsible for independently verifying any AI-generated output before acting upon it, particularly in high-stakes contexts such as financial reporting, hiring, termination, procurement, or legal compliance;",
      ] },
      { t: 'ul', items: [
        "AI Features must not be used as the sole basis for any decision that materially affects a person’s rights, employment, finances, or legal standing.",
      ] },
      { t: 'h', x: "27.4 Data Used by AI Features" },
      { t: 'p', x: "By using AI Features, You consent to the Software processing your data to generate AI outputs. The Company will handle such data in accordance with the Privacy Policy. The" },
      { t: 'p', x: "Company does not use your proprietary business data to train external AI models without your explicit consent." },
      { t: 'h', x: "27.5 Modification or Withdrawal of AI Features" },
      { t: 'p', x: "The Company reserves the right to modify, limit, or withdraw any AI Feature at any time without notice or liability. AI Features are provided on an experimental and evolving basis and may change significantly between software versions." },
      { t: 'h', x: "27.6 User-Built AI Agents and Automated Workflows" },
      { t: 'p', x: "27.6.1 Sole Ownership of User-Built Agents and Workflows: Where the Software provides tools, interfaces, or frameworks that allow Users to design, build, configure, or deploy their own AI agents, automated workflows, robotic process automations, or similar self-directed automation systems (collectively “User Workflows”), such User Workflows are created entirely at the User’s own initiative, discretion, and risk. The Company provides the platform and tooling only — it has no control over, knowledge of, or responsibility for the logic, design, behavior, or outcomes of any User Workflow." },
      { t: 'p', x: "27.6.2 Full User Responsibility: You are solely and exclusively responsible for:" },
      { t: 'ul', items: [
        "The design, configuration, testing, and deployment of any AI agent or automated workflow you build within or connected to the Software;",
      ] },
      { t: 'ul', items: [
        "Ensuring that any User Workflow operates in accordance with applicable laws, regulations, and ethical standards, including but not limited to employment law, data protection law, financial regulations, and consumer protection rules;",
      ] },
      { t: 'ul', items: [
        "Any action taken, decision made, data processed, communication sent, or transaction executed by a User Workflow — whether intended or unintended — including actions taken autonomously by AI agents operating under your Account;",
      ] },
      { t: 'ul', items: [
        "Monitoring, auditing, and maintaining all User Workflows on an ongoing basis to ensure they continue to behave as intended and remain compliant with applicable requirements;",
      ] },
      { t: 'ul', items: [
        "Any harm, loss, damage, or liability — to yourself, your employees, your clients, or any third party — arising from the execution, malfunction, misconfiguration, or unintended behavior of any User Workflow.",
      ] },
      { t: 'p', x: "27.6.3 No Company Liability for Workflow Outcomes: The Company shall bear absolutely no liability for any outcome, consequence, or harm arising from any User Workflow, regardless of whether such outcome was caused by a flaw in the User’s design, an unexpected interaction between the User Workflow and the Software, a change in the Software’s behavior following an update, or any other cause. This includes but is not limited to automated communications sent to third parties, financial transactions executed autonomously, HR or payroll actions triggered automatically, and supply chain or procurement decisions made without human review." },
      { t: 'p', x: "27.6.4 Indemnification for Workflow-Related Claims: You agree to fully indemnify, defend, and hold harmless the Company from any and all claims, regulatory actions, fines, penalties, damages, and legal costs brought by any third party — including your own employees, clients, or regulators — arising from the behavior or outcomes of any User Workflow built or operated under your Account." },
    ],
  },
  {
    n: 28,
    title: "API USAGE TERMS",
    blocks: [
      { t: 'h', x: "28.1 API Access" },
      { t: 'p', x: "Where the Company provides access to the Software via an application programming interface (API), such access is governed by these Terms in addition to any separate API documentation or developer terms published by the Company. In the event of conflict, the API-specific terms shall prevail." },
      { t: 'h', x: "28.2 API Key Security" },
      { t: 'p', x: "API keys, access tokens, and any other credentials issued for API access are subject to the same confidentiality obligations as Account credentials under Section 4.7. You are solely responsible for the security of your API keys. The Company shall not be liable for any unauthorized access, data extraction, or misuse resulting from compromised API credentials." },
      { t: 'h', x: "28.3 Rate Limits and Fair Use" },
      { t: 'p', x: "API usage is subject to rate limits as specified in the Company’s API documentation. You must not:" },
      { t: 'ul', items: [
        "Exceed published rate limits or attempt to circumvent rate limiting mechanisms;",
        "Use the API to extract, scrape, or bulk-download data in a manner that places excessive load on the Company’s infrastructure;",
        "Use automated scripts or bots to access the API in a way that mimics or replaces normal user interaction beyond legitimate integration use cases;",
        "Resell or offer API access to third parties without prior written authorization from the Company.",
      ] },
      { t: 'h', x: "28.4 Permitted Use of API" },
      { t: 'p', x: "API access is granted solely for the purpose of integrating the Software with your own systems, automating legitimate business workflows, and building internal tools. Any use of the API to develop competing products, extract proprietary data structures, or reverse engineer the Software’s underlying logic is strictly prohibited and constitutes a breach of these Terms." },
      { t: 'h', x: "28.5 Suspension of API Access" },
      { t: 'p', x: "The Company reserves the right to suspend or revoke API access immediately and without notice if it detects abuse, excessive usage, security concerns, or any violation of these API Usage Terms." },
    ],
  },
  {
    n: 29,
    title: "NON-SOLICITATION OF COMPANY STAFF",
    blocks: [
      { t: 'h', x: "29.1 Non-Solicitation Obligation" },
      { t: 'p', x: "During the term of your Subscription and for a period of 24 (twenty-four) months following the termination or expiry of your Account for any reason, You agree not to, directly or indirectly:" },
      { t: 'ul', items: [
        "Solicit, recruit, hire, engage, or attempt to solicit or recruit any employee, contractor, consultant, developer, or representative of the Company who was involved in the provision of the Software or related services to You during your Subscription period;",
      ] },
      { t: 'ul', items: [
        "Encourage, induce, or assist any such person to leave their employment or engagement with the Company;",
      ] },
      { t: 'ul', items: [
        "Engage any such person as an employee, contractor, freelancer, advisor, or in any other capacity without prior written consent from the Company.",
      ] },
      { t: 'h', x: "29.2 Remedies for Breach" },
      { t: 'p', x: "A breach of this non-solicitation clause shall entitle the Company to seek immediate injunctive relief and claim damages, including but not limited to recruitment costs, training costs, lost productivity, and any other losses directly attributable to the solicitation. The parties acknowledge that a breach of this clause would cause irreparable harm for which monetary damages alone may be an insufficient remedy." },
      { t: 'h', x: "29.3 Scope" },
      { t: 'p', x: "This clause applies to all Users, including individual subscribers, businesses, organizations, and their respective directors, officers, employees, and agents." },
    ],
  },
  {
    n: 30,
    title: "BETA FEATURES DISCLAIMER",
    blocks: [
      { t: 'h', x: "30.1 Nature of Beta Features" },
      { t: 'p', x: "From time to time, the Company may make available certain features, modules, tools, or functionalities that are designated as “Beta,” “Preview,” “Experimental,” or similar (collectively “Beta Features”). Beta Features are provided for evaluation and testing purposes only and are not part of the generally available Software." },
      { t: 'h', x: "30.2 No Warranties for Beta Features" },
      { t: 'p', x: "Beta Features are provided strictly on an “as is” and “as available” basis, with no warranties of any kind — express or implied — including no warranty of merchantability, fitness for a particular purpose, accuracy, reliability, or non-infringement. Beta Features may contain bugs, errors, or inaccuracies and may behave in unexpected ways." },
      { t: 'h', x: "30.3 No Liability" },
      { t: 'p', x: "The Company shall bear no liability whatsoever for any loss, damage, data corruption, business disruption, or other harm arising from the use of Beta Features. You use Beta Features entirely at your own risk." },
      { t: 'h', x: "30.4 Withdrawal Without Notice" },
      { t: 'p', x: "The Company reserves the right to modify, suspend, or permanently withdraw any Beta Feature at any time and without prior notice, compensation, or liability. Beta Features may never become part of the generally available Software." },
      { t: 'h', x: "30.5 Feedback on Beta Features" },
      { t: 'p', x: "Any feedback You provide regarding Beta Features may be used by the Company freely and without obligation, compensation, or attribution to You, in accordance with Section 7.3 of these Terms." },
    ],
  },
  {
    n: 31,
    title: "COMMUNICATION AND MARKETING CONSENT",
    blocks: [
      { t: 'h', x: "31.1 Essential Communications" },
      { t: 'p', x: "By registering an Account, You consent to receiving essential communications from the Company related to your Account and use of the Software, including but not limited to: account activation and verification emails, invoices and payment receipts, subscription renewal reminders, security alerts, critical service notifications, and updates to these Terms or the Privacy Policy. These communications are non-optional and form part of the service." },
      { t: 'h', x: "31.2 Marketing Communications" },
      { t: 'p', x: "With your separate consent at the time of registration or thereafter, the Company may send You promotional communications, product updates, newsletters, feature announcements, and other marketing materials. You may opt out of marketing communications at any time by clicking the unsubscribe link in any such email or by updating your communication preferences within your Account settings. Opting out of marketing communications does not affect the delivery of essential communications under Section 31.1." },
      { t: 'h', x: "31.3 Compliance with Anti-Spam Laws" },
      { t: 'p', x: "The Company’s communications practices are designed to comply with applicable anti-spam and electronic communications laws, including the CAN-SPAM Act, GDPR email provisions, and other applicable regulations. If You believe You have received communications from the Company in violation of applicable law, please contact the Company at the address provided in Section 54." },
      { t: 'h', x: "31.4 User Communications to the Company" },
      { t: 'p', x: "Any communication You send to the Company — including support requests, feedback, legal notices, or complaints — must be in English or Nepali to be processed. The Company will make reasonable efforts to respond to legitimate communications in a timely manner but does not guarantee specific response times." },
    ],
  },
  {
    n: 32,
    title: "PROHIBITION ON REVERSE ENGINEERING THROUGH INTEGRATIONS",
    blocks: [
      { t: 'h', x: "32.1 Closing the Integration Loophole" },
      { t: 'p', x: "Notwithstanding any other provision in these Terms, access to the Software through legitimate means — including but not limited to API access, third-party integrations, webhooks, data exports, embedded widgets, or any other integration mechanism — does not grant You any right to use such access to reverse engineer, reconstruct, replicate, or derive the underlying architecture, algorithms, logic, data structures, or source code of the Software." },
      { t: 'h', x: "32.2 Prohibited Activities" },
      { t: 'p', x: "You are strictly prohibited from using integration access to:" },
      { t: 'ul', items: [
        "Map, document, or replicate the Software’s internal data models, business logic, or workflow structures for the purpose of building a competing product;",
      ] },
      { t: 'ul', items: [
        "Systematically extract data, metadata, or structural information from the Software through the API or integrations beyond what is necessary for your legitimate business use;",
      ] },
      { t: 'ul', items: [
        "Use traffic analysis, response monitoring, or behavioral observation of API interactions to infer proprietary logic or algorithms;",
      ] },
      { t: 'ul', items: [
        "Share any insights derived from such analysis with any third party, including software developers, competitors, or consultants, for the purpose of replicating the Software’s functionality.",
      ] },
      { t: 'h', x: "32.3 Consequences" },
      { t: 'p', x: "Any breach of this clause shall be treated as a serious violation of the Company’s Intellectual Property rights under Section 7 of these Terms and shall subject the offending party to all remedies and damages described therein, in addition to immediate termination and blacklisting of the Account." },
    ],
  },
  {
    n: 33,
    title: "SOCIAL MEDIA AND PUBLIC DISPARAGEMENT",
    blocks: [
      { t: 'h', x: "33.1 Prohibition on False and Defamatory Statements" },
      { t: 'p', x: "You agree that You will not make, publish, broadcast, or disseminate — on any social media platform, review website, forum, blog, news outlet, or any other public or semi-public channel — any statement about the Company or the Software that is false, misleading, defamatory, malicious, or intended to damage the reputation or business of the Company." },
      { t: 'h', x: "33.2 Permitted Honest Reviews" },
      { t: 'p', x: "Nothing in this section prohibits You from sharing honest, good-faith reviews or feedback about the Software based on your genuine experience, provided such statements are accurate, fair, and not motivated by malice or commercial interests adverse to the Company." },
      { t: 'h', x: "33.3 Takedown Request" },
      { t: 'p', x: "If the Company identifies a public statement by You that it reasonably believes violates Section 33.1, the Company reserves the right to issue a formal takedown or correction request. You agree to promptly remove or correct such statements upon receiving a substantiated request from the Company." },
      { t: 'h', x: "33.4 Remedies" },
      { t: 'p', x: "A breach of this clause may entitle the Company to seek injunctive relief to prevent further publication, as well as damages for reputational harm, lost business, and legal costs incurred in connection with the disparaging statements. The Company reserves the right to pursue such remedies in any jurisdiction where the statements were published or accessible." },
    ],
  },
  {
    n: 34,
    title: "OWNERSHIP OF CUSTOMIZATIONS AND CUSTOM DEVELOPMENT",
    blocks: [
      { t: 'h', x: "34.1 Standard Customizations" },
      { t: 'p', x: "Where the Company provides configuration, setup, or standard customization services as part of onboarding or support, all work product, code, configurations, and deliverables produced by the Company in connection with such services shall remain the exclusive intellectual property of the Company, unless explicitly agreed otherwise in a separate written agreement signed by an authorized representative of the Company." },
      { t: 'h', x: "34.2 Custom Development" },
      { t: 'p', x: "Where the Company agrees to undertake bespoke or custom development work for a User — including but not limited to custom modules, integrations, reports, workflows, or white-label adaptations — the ownership of all resulting intellectual property shall be governed by a separate written custom development agreement. In the absence of such a written agreement explicitly transferring ownership to the User, all custom development work shall remain the exclusive intellectual property of the Company." },
      { t: 'h', x: "34.3 White-Label Arrangements" },
      { t: 'p', x: "Where the Company offers white-label versions of the Software, the underlying software, code, architecture, and all core intellectual property remains exclusively owned by the Company at all times. White-label arrangements grant the User a limited license to present the Software under their own branding only, and do not transfer any ownership rights in the Software or any of its components." },
      { t: 'h', x: "34.4 User-Provided Materials" },
      { t: 'p', x: "Where a User provides materials, content, branding, or data to the Company for the purpose of customization or integration, the User represents that they own or have the right to use such materials and grants the Company a limited license to use them solely for the purpose of delivering the agreed customization. The Company shall not use User-provided materials for any other purpose." },
    ],
  },
  {
    n: 35,
    title: "DATA BACKUP DISCLAIMER",
    blocks: [
      { t: 'h', x: "35.1 Company Backup Practices" },
      { t: 'p', x: "For SaaS/Cloud Users, the Company may perform periodic automated backups of User Data as part of its infrastructure operations. However, the Company does not guarantee the frequency, completeness, accuracy, or successful restoration of any backup. Backups are performed primarily for infrastructure resilience purposes and are not a substitute for the User’s own data management practices." },
      { t: 'h', x: "35.2 User Responsibility for Backups" },
      { t: 'p', x: "You are solely responsible for maintaining your own independent and up-to-date backups of all critical business data stored within the Software. The Company strongly recommends that all Users regularly export and archive their data using the export tools available within the Software." },
      { t: 'h', x: "35.3 No Liability for Data Loss" },
      { t: 'p', x: "The Company shall bear no liability for any loss, corruption, or inaccessibility of User Data, whether arising from hardware failure, software errors, cyberattacks, accidental deletion, natural disasters, or any other cause — regardless of whether the Company maintains backups. Your sole remedy in the event of data loss attributable to the Company’s infrastructure shall be a reasonable effort by the Company to restore data from the most recent available backup, with no guarantee of success and no financial compensation payable." },
      { t: 'h', x: "35.4 On-Premise Users" },
      { t: 'p', x: "On-Premise Users are entirely responsible for their own backup infrastructure, processes, and data recovery capabilities. The Company provides no backup services whatsoever for On-Premise installations and bears no liability of any kind for data loss in an On-Premise environment." },
    ],
  },
  {
    n: 36,
    title: "THIRD-PARTY PAYMENT PROCESSOR DISCLAIMER",
    blocks: [
      { t: 'h', x: "36.1 Use of Third-Party Processors" },
      { t: 'p', x: "The Company uses third-party payment processors and financial service providers (such as but not limited to Stripe, PayPal, eSewa, Khalti, or other regional payment gateways) to facilitate the collection of subscription fees and other payments. By making a payment through the Software, You acknowledge that your payment information is transmitted to and processed by these third-party processors, not directly by the Company." },
      { t: 'h', x: "36.2 No Company Liability for Processor Failures" },
      { t: 'p', x: "The Company shall bear no liability for any payment failures, processing errors, delays, unauthorized charges, or data breaches occurring on the systems of any third-party payment processor. Your use of any payment processor is subject to that processor’s own terms of service and privacy policy, which You are responsible for reviewing and accepting independently." },
      { t: 'h', x: "36.3 Payment Data Security" },
      { t: 'p', x: "The Company does not store your full payment card details on its own servers. All sensitive payment data is handled directly by the applicable payment processor in accordance with applicable Payment Card Industry Data Security Standards (PCI-DSS). The Company is not responsible for the security practices of third-party payment processors." },
      { t: 'h', x: "36.4 Disputes with Payment Processors" },
      { t: 'p', x: "Any dispute regarding a payment transaction — including unauthorized charges, processing errors, or failed payments — must be addressed directly with the relevant payment processor, subject always to the chargeback and payment dispute provisions in Section 5.5.4 of these Terms." },
    ],
  },
  {
    n: 37,
    title: "CLASS ACTION AND GROUP COMPLAINT WAIVER",
    blocks: [
      { t: 'h', x: "37.1 Individual Proceedings Only" },
      { t: 'p', x: "To the fullest extent permitted by applicable law, You irrevocably waive any right to bring, join, or participate in any class action lawsuit, collective action, group complaint, representative proceeding, or any other form of consolidated or multi-party legal action against the Company, its directors, officers, employees, agents, or affiliates, in any court, arbitration forum, regulatory body, or other dispute resolution venue, in any jurisdiction worldwide." },
      { t: 'h', x: "37.2 Individual Arbitration" },
      { t: 'p', x: "All disputes between You and the Company must be resolved on an individual basis through the dispute resolution mechanisms set out in Section 15 of these Terms. No dispute may be consolidated with the disputes of any other User, and no arbitrator or court shall have authority to preside over a class or consolidated proceeding involving the Company without the Company’s explicit written consent." },
      { t: 'h', x: "37.3 Severability of Waiver" },
      { t: 'p', x: "If any court or arbitrator finds this class action waiver to be unenforceable in a particular jurisdiction, the affected dispute shall be severed from these Terms and resolved in that jurisdiction’s appropriate forum on an individual basis only. All other disputes shall continue to be governed by these Terms." },
      { t: 'h', x: "37.4 No Group Regulatory Complaints" },
      { t: 'p', x: "You further agree not to organize, coordinate, or participate in any group complaint, coordinated regulatory filing, or collective consumer action against the Company, except where such participation is expressly protected and cannot be waived under applicable mandatory law." },
    ],
  },
  {
    n: 38,
    title: "EDUCATIONAL INSTITUTION TERMS",
    blocks: [
      { t: 'h', x: "38.1 Applicability" },
      { t: 'p', x: "This section applies specifically to schools, colleges, universities, training institutions, and any other educational organizations (collectively “Educational Institutions”) that use the Software for administrative, academic, human resource, or operational management purposes. In the event of any conflict between this section and other provisions of these Terms, this section shall prevail with respect to Educational Institution Users." },
      { t: 'h', x: "38.2 Institution as Data Controller" },
      { t: 'p', x: "Where an Educational Institution uses the Software to store, process, or manage data relating to students, minors, staff, or other individuals, the Educational Institution acts as the data controller for all such data. The Company acts solely as a data processor, processing such data only on the instructions of the Educational Institution and in accordance with the Privacy Policy and any applicable Data Processing Agreement." },
      { t: 'h', x: "38.3 Parental and Guardian Consent" },
      { t: 'p', x: "The Educational Institution is solely and exclusively responsible for:" },
      { t: 'ul', items: [
        "Obtaining all necessary parental, guardian, or individual consents required by applicable law before entering any personal data relating to students or minors into the Software;",
      ] },
      { t: 'ul', items: [
        "Ensuring that such consents are valid, informed, freely given, and documented in accordance with the requirements of applicable data protection law in the Institution’s jurisdiction;",
      ] },
      { t: 'ul', items: [
        "Maintaining records of all consents obtained and making such records available to the Company upon request in the event of a regulatory inquiry or legal proceeding.",
      ] },
      { t: 'p', x: "The Company bears no responsibility whatsoever for the adequacy, validity, or sufficiency of consents obtained by the Educational Institution." },
      { t: 'h', x: "38.4 FERPA Compliance (USA)" },
      { t: 'p', x: "For Educational Institutions located in or subject to the laws of the United States of America, the following additional terms apply:" },
      { t: 'ul', items: [
        "The Educational Institution acknowledges that it remains the sole responsible party under the Family Educational Rights and Privacy Act (FERPA) for all student educational records stored within the Software;",
      ] },
      { t: 'ul', items: [
        "The Company, as a service provider acting under the direction of the Institution, shall be considered a “school official” with a “legitimate educational interest” for FERPA purposes only to the extent necessary to provide the Software and related services;",
      ] },
      { t: 'ul', items: [
        "The Company shall not disclose, share, or use student educational records for any purpose other than providing the contracted services, and shall not use such records for advertising or marketing purposes;",
      ] },
      { t: 'ul', items: [
        "The Educational Institution must ensure it has executed any required FERPA-compliant data processing agreements with the Company before entering student records into the Software.",
      ] },
      { t: 'h', x: "38.5 COPPA Compliance (USA)" },
      { t: 'p', x: "For Educational Institutions subject to the Children’s Online Privacy Protection Act (COPPA):" },
      { t: 'ul', items: [
        "The Software is not designed to collect personal information directly from children under the age of 13 for the Company’s own purposes;",
      ] },
      { t: 'ul', items: [
        "Where an Educational Institution enters data relating to children under 13 into the Software, the Institution acts as the operator responsible for COPPA compliance, including obtaining verifiable parental consent where required;",
      ] },
      { t: 'ul', items: [
        "The Company processes such data solely on the Institution’s behalf and does not use it for any independent commercial purpose;",
      ] },
      { t: 'ul', items: [
        "The Institution indemnifies and holds the Company harmless from any COPPA-related regulatory action, fine, or claim arising from the Institution’s failure to comply with its COPPA obligations.",
      ] },
      { t: 'h', x: "38.6 GDPR and International Children’s Data Protections" },
      { t: 'p', x: "For Educational Institutions operating in the European Union, United Kingdom, or other jurisdictions with specific protections for children’s personal data:" },
      { t: 'ul', items: [
        "The Educational Institution is responsible for ensuring compliance with all applicable age-specific data protection requirements, including GDPR Article 8 (conditions applicable to children’s consent) and equivalent provisions under applicable national law;",
      ] },
      { t: 'ul', items: [
        "The minimum age of digital consent varies by jurisdiction (ranging from 13 to 16 years within the EU). The Institution is solely responsible for determining and complying with the applicable age threshold in their jurisdiction;",
      ] },
      { t: 'ul', items: [
        "The Company will cooperate with Educational Institutions in executing appropriate Data Processing Agreements (DPAs) as required under GDPR Article 28 and equivalent provisions.",
      ] },
      { t: 'h', x: "38.7 Student Data Usage Restrictions" },
      { t: 'p', x: "The Company commits that student data entered by Educational Institutions into the Software shall:" },
      { t: 'ul', items: [
        "Not be sold, rented, or disclosed to any third party for commercial purposes;",
        "Not be used for targeted advertising or profiling of students;",
        "Not be processed for any purpose other than providing and improving the Software services contracted by the Institution;",
        "Be handled with the same or greater level of care as other sensitive personal data under the Privacy Policy.",
      ] },
      { t: 'h', x: "38.8 Institution’s Responsibility for Staff Access" },
      { t: 'p', x: "The Educational Institution is fully responsible for managing which staff members, administrators, and faculty have access to student data within the Software, and for ensuring that access is limited to those with a legitimate need. The Company bears no liability for unauthorized access to student data resulting from the Institution’s failure to manage access controls appropriately." },
      { t: 'h', x: "38.9 Regulatory Compliance Responsibility" },
      { t: 'p', x: "Compliance with all applicable educational data protection laws, student privacy regulations, and institutional data governance requirements — including but not limited to FERPA, COPPA, GDPR-K, Nepal’s Privacy Act, and any other applicable national or regional frameworks — is the sole responsibility of the Educational Institution. The Company makes no representation that the Software, as configured and used by the Institution, will automatically achieve or maintain compliance with any specific regulatory framework." },
    ],
  },
  {
    n: 39,
    title: "ACCESSIBILITY DISCLAIMER",
    blocks: [
      { t: 'h', x: "39.1 Accessibility Efforts" },
      { t: 'p', x: "The Company makes reasonable efforts to design and develop the Software with accessibility in mind, with the goal of enabling use by individuals with a range of abilities and disabilities. The Company aims to align with internationally recognized accessibility guidelines, including the Web Content Accessibility Guidelines (WCAG), where practicable." },
      { t: 'h', x: "39.2 No Guarantee of Full Compliance" },
      { t: 'p', x: "The Company does not guarantee that the Software fully complies with any specific version of WCAG, the Americans with Disabilities Act (ADA), the European Accessibility Act, or any other national or international accessibility standard or regulation. Accessibility compliance may vary across different modules, features, devices, browsers, and assistive technologies." },
      { t: 'h', x: "39.3 No Liability for Accessibility Gaps" },
      { t: 'p', x: "The Company shall not be liable for any claim, regulatory action, fine, or penalty arising from any alleged failure of the Software to meet a particular accessibility standard in any jurisdiction. Users who require specific accessibility accommodations are encouraged to contact the Company to discuss their needs, and the Company will make reasonable efforts to address legitimate accessibility concerns." },
      { t: 'h', x: "39.4 Third-Party Components" },
      { t: 'p', x: "The Software may incorporate third-party components, plugins, or integrations whose accessibility compliance is outside the Company’s direct control. The Company is not responsible for the accessibility of such third-party components." },
    ],
  },
  {
    n: 40,
    title: "RECORD RETENTION AND LEGAL HOLD",
    blocks: [
      { t: 'h', x: "40.1 Compliance with Legal Orders" },
      { t: 'p', x: "The Company shall comply with any valid and lawfully issued court order, subpoena, regulatory demand, law enforcement request, or other legal process requiring the preservation, disclosure, or production of User Data. The Company shall not be liable to You for any consequences arising from such compliance, including any disruption to your use of the Software or exposure of your Data." },
      { t: 'h', x: "40.2 Notice to Users" },
      { t: 'p', x: "Where legally permitted and practicable, the Company will make reasonable efforts to notify the affected User of any legal order requiring disclosure of their Data prior to compliance. However, the Company reserves the right to comply with legal orders without prior notice where required by law, court order, or where prior notice would obstruct an investigation or create legal risk for the Company." },
      { t: 'h', x: "40.3 Legal Hold" },
      { t: 'p', x: "In the event of actual or anticipated litigation, regulatory investigation, or legal proceeding involving a User’s Account, the Company reserves the right to place a legal hold on the relevant User Data, preserving it beyond the standard retention period set out in Section 6.5 of these Terms. Data subject to a legal hold will not be deleted until the hold is lifted by the Company’s legal counsel or as directed by a court of competent jurisdiction." },
      { t: 'h', x: "40.4 Cost of Compliance" },
      { t: 'p', x: "Where complying with a legal order requires significant effort or resources — such as forensic data extraction, legal review, or court filings — the Company reserves the right to recover reasonable costs from the User whose data is the subject of the order, to the extent permitted by applicable law." },
      { t: 'h', x: "40.5 No Liability for Mandated Disclosures" },
      { t: 'p', x: "The Company shall bear no liability to You for any harm, loss, reputational damage, or regulatory consequence arising from any disclosure of your Data made pursuant to a valid legal order. You acknowledge that the Company’s obligation to comply with the law supersedes any confidentiality or data protection obligation owed to You under these Terms." },
    ],
  },
  {
    n: 41,
    title: "LANGUAGE AND TRANSLATION DISCLAIMER",
    blocks: [
      { t: 'h', x: "41.1 Authoritative Language" },
      { t: 'p', x: "These Terms are written in the English language. The English version of these Terms shall be the sole authoritative and legally binding version. In the event of any inconsistency, ambiguity, or conflict between the English version and any translation of these Terms into any other language, the English version shall prevail in all respects." },
      { t: 'h', x: "41.2 Translations for Convenience Only" },
      { t: 'p', x: "Any translation of these Terms provided by the Company — whether into Nepali, or any other language — is provided for convenience and informational purposes only. Such translations do not create any independent legal obligations and shall not be relied upon for legal interpretation or dispute resolution purposes." },
      { t: 'h', x: "41.3 User’s Responsibility to Understand" },
      { t: 'p', x: "It is the User’s sole responsibility to ensure they have adequately understood these Terms before accepting them. If You are not proficient in English, the Company recommends that You seek independent translation or legal advice before agreeing to these Terms. The" },
      { t: 'p', x: "Company shall not be liable for any misunderstanding arising from the User’s reliance on an unofficial or inaccurate translation." },
    ],
  },
  {
    n: 42,
    title: "AMENDMENT HISTORY AND VERSION CONTROL",
    blocks: [
      { t: 'h', x: "42.1 Versioning of Terms" },
      { t: 'p', x: "The Company maintains a version history of these Terms, identified by the effective date stated at the top of each version. Each time these Terms are materially amended, the updated version will be published with a new effective date and, where practicable, a summary of the key changes made." },
      { t: 'h', x: "42.2 Access to Previous Versions" },
      { t: 'p', x: "Users may request a copy of any previous version of these Terms that was in effect during their Subscription period by submitting a written request to the Company at the contact address provided in Section 54. The Company will make reasonable efforts to provide the requested version within 10 business days." },
      { t: 'h', x: "42.3 Disputes Regarding Applicable Version" },
      { t: 'p', x: "In the event of a dispute regarding which version of these Terms governed the parties’ relationship at a particular point in time, the version published and in effect on the date the relevant event, transaction, or conduct occurred shall apply. The Company’s records of version publication dates shall be considered prima facie evidence of the applicable version unless demonstrated otherwise." },
      { t: 'h', x: "42.4 Notification of Changes" },
      { t: 'p', x: "The Company will notify Users of material amendments to these Terms via email to the registered Account email address, or via a prominent in-app notification, at least 14 days before the amended Terms take effect. Continued use of the Software after the effective date of any amendment constitutes acceptance of the updated Terms." },
    ],
  },
  {
    n: 43,
    title: "FINANCIAL DATA AND ACCOUNTING MODULE ACCURACY (ERP)",
    blocks: [
      { t: 'h', x: "43.1 Decision-Support Tool, Not Professional Advice" },
      { t: 'p', x: "The Software's ERP and accounting/financial reporting modules are provided as tools to help You record, organize, and report financial information. They are not a substitute for a qualified accountant, tax advisor, or auditor, and the Company does not provide accounting, tax, or financial advice." },
      { t: 'h', x: "43.2 User Responsibility for Data Accuracy" },
      { t: 'p', x: "All financial statements, tax filings, invoices, ledgers, and other outputs generated by the Software are only as accurate as the data You and Your users enter. You are solely responsible for verifying the accuracy, completeness, and legal sufficiency of all financial data entered into and generated by the Software before relying on it for filings, reporting, or business decisions." },
      { t: 'h', x: "43.3 No Liability for Tax or Regulatory Consequences" },
      { t: 'p', x: "The Company shall bear no liability for any tax penalty, audit finding, regulatory fine, misstated financial report, or other consequence arising from inaccurate, incomplete, or mistimed data entered by You, misconfiguration of accounting rules or tax rates by You, or Your failure to review outputs before filing or relying on them." },
      { t: 'h', x: "43.4 Currency and Exchange Rate Disclaimer" },
      { t: 'p', x: "Where the Software performs multi-currency conversion or displays exchange rates, such rates are provided for convenience only and may not reflect real-time market rates. The Company does not warrant the accuracy of any exchange rate used in a calculation and is not liable for any financial discrepancy resulting from reliance on it." },
      { t: 'h', x: "43.5 Professional Review Recommended" },
      { t: 'p', x: "The Company strongly recommends that You have a qualified accountant or tax professional review any financial statement, tax filing, or regulatory submission generated using the Software before it is relied upon or submitted to any authority." },
    ],
  },
  {
    n: 44,
    title: "CRM — USE OF COMMUNICATION TOOLS TO CONTACT YOUR CUSTOMERS",
    blocks: [
      { t: 'p', x: "AND LEADS" },
      { t: 'h', x: "44.1 Permitted Use of Communication Features" },
      { t: 'p', x: "Where the Software's CRM module provides tools to email, message, call, or otherwise contact Your own customers, leads, or contacts (“Contact Tools”), such tools are provided solely to help You communicate with people who have a legitimate business relationship with You or who have consented to be contacted by You." },
      { t: 'h', x: "44.2 User Warranties Regarding Consent" },
      { t: 'p', x: "You represent and warrant that:" },
      { t: 'ul', items: [
        "You have obtained all consents required by applicable law before using the Contact Tools to email, message, or call any individual;",
      ] },
      { t: 'ul', items: [
        "Every contact list, mailing list, or phone list You upload or use with the Contact Tools was lawfully collected and is lawfully usable for the purpose You intend;",
      ] },
      { t: 'ul', items: [
        "You will honor unsubscribe, opt-out, and do-not-call requests from Your contacts promptly.",
      ] },
      { t: 'h', x: "44.3 Compliance with Applicable Marketing and Communication Laws" },
      { t: 'p', x: "You are solely responsible for ensuring Your use of the Contact Tools complies with all applicable marketing, telemarketing, and electronic communications laws in the jurisdictions where Your contacts are located, including but not limited to the CAN-SPAM Act, GDPR, the Telephone Consumer Protection Act (TCPA), and Nepal's applicable communications regulations. The Company is not a party to, and bears no responsibility for, the content or legality of any communication You send using the Contact Tools." },
      { t: 'h', x: "44.4 Indemnification for Misuse" },
      { t: 'p', x: "You agree to indemnify, defend, and hold harmless the Company from any claim, fine, regulatory action, or damages arising from Your use of the Contact Tools to contact any person without proper consent or in violation of applicable law." },
      { t: 'h', x: "44.5 Suspension of Communication Features" },
      { t: 'p', x: "The Company reserves the right to suspend or restrict Your access to the Contact Tools immediately if it receives credible complaints of spam, unsolicited communications, or unlawful use, without liability to You." },
    ],
  },
  {
    n: 45,
    title: "SUPPLY CHAIN AND INVENTORY DATA DISCLAIMER (SCM)",
    blocks: [
      { t: 'h', x: "45.1 Dependency on User-Provided Data" },
      { t: 'p', x: "The Software's SCM module, including inventory tracking, stock level reporting, and procurement recommendations, relies entirely on data entered by You, including stock counts, supplier lead times, and reorder thresholds. The accuracy of any output is directly dependent on the accuracy and timeliness of that input data." },
      { t: 'h', x: "45.2 No Guarantee of Forecast Accuracy" },
      { t: 'p', x: "Any demand forecast, reorder suggestion, or inventory projection generated by the Software, whether AI-assisted or rule-based, is an estimate only. The Company makes no warranty, express or implied, that such forecasts or projections will be accurate or will reflect actual future demand, supply, or market conditions." },
      { t: 'h', x: "45.3 No Liability for Procurement or Inventory Decisions" },
      { t: 'p', x: "The Company shall bear no liability for any stock-out, overstock, spoilage, missed sale, supplier dispute, or other business loss arising from a procurement, purchasing, or inventory management decision made using outputs from the Software." },
      { t: 'h', x: "45.4 Third-Party Supplier and Logistics Data" },
      { t: 'p', x: "Where the Software integrates with third-party supplier, shipping, or logistics systems, the Company is not responsible for the accuracy or availability of data received from those third parties, and any disruption in such integrations is governed by Section 10 of these Terms." },
    ],
  },
  {
    n: 46,
    title: "AUTHORIZED VENDORS, RESELLERS, AND DISTRIBUTORS",
    blocks: [
      { t: 'h', x: "46.1 Authorization Required" },
      { t: 'p', x: "Only individuals or entities that have entered into a signed, written distributor, reseller, or channel partner agreement with the Company (“Authorized Vendors”) are permitted to market, sell, sublicense, implement, or otherwise represent the Software to prospective or existing Users. Any marketing, sale, or representation of the Software by a party without such a written agreement is unauthorized and does not bind the Company." },
      { t: 'h', x: "46.2 No Agency or Authority to Bind the Company" },
      { t: 'p', x: "An Authorized Vendor is an independent contractor and not an agent, partner, or employee of the Company. No Authorized Vendor has authority to make representations, warranties, price commitments, or contractual promises on the Company's behalf beyond what is expressly authorized in its written agreement with the Company." },
      { t: 'h', x: "46.3 End-User Terms Prevail" },
      { t: 'p', x: "Any User who obtains access to the Software through an Authorized Vendor remains bound by these Terms and the Company's official pricing, refund, and liability provisions, regardless of any additional or conflicting terms offered by the Authorized Vendor. In the event of a conflict between these Terms and any representation made by an Authorized Vendor, these Terms shall prevail as between the User and the Company." },
      { t: 'h', x: "46.4 Reseller Responsibility for Representations" },
      { t: 'p', x: "An Authorized Vendor is solely responsible for any misrepresentation, false claim, unauthorized discount, or unauthorized modification of these Terms that it communicates to a User. The Authorized Vendor agrees to indemnify, defend, and hold harmless the Company from any claim, loss, or damages arising from such representations." },
      { t: 'h', x: "46.5 Termination of Reseller Status" },
      { t: 'p', x: "The Company may suspend or terminate an Authorized Vendor's authorization to market or sell the Software at any time, for breach of its agreement, non-payment, reputational harm to the Company, or any other reason set out in its written agreement with the Company. Termination of an Authorized Vendor's status does not, by itself, affect the subscriptions of End-Users who were sold the Software by that Authorized Vendor prior to termination." },
      { t: 'h', x: "46.6 Confidentiality and Data Handling by Resellers" },
      { t: 'p', x: "Where an Authorized Vendor accesses User Data, demo data, or Company Confidential Information in the course of marketing, selling, or implementing the Software, the Authorized Vendor is bound by confidentiality and data-protection obligations no less protective than those imposed on the Company under Sections 6 and 8 of these Terms, and remains responsible for its own compliance with applicable data protection law." },
    ],
  },
  {
    n: 47,
    title: "ASSIGNMENT",
    blocks: [
      { t: 'p', x: "You may not assign, transfer, or delegate these Terms or any of Your rights or obligations under them, whether by operation of law or otherwise, without the Company's prior written consent. The Company may assign, transfer, or delegate these Terms, in whole or in part, without Your consent, including in connection with a merger, acquisition, corporate reorganization, or sale of all or substantially all of its assets. These Terms shall bind and benefit each party's permitted successors and assigns." },
    ],
  },
  {
    n: 48,
    title: "NOTICES",
    blocks: [
      { t: 'p', x: "Any notice required or permitted under these Terms shall be in writing and shall be deemed given: (a) to You, when sent to the email address associated with Your Account or posted as an in-app notification; and (b) to the Company, when sent to the contact address in Section 54 or such other address as the Company designates in writing. Notices are deemed received on the date sent, except that notices sent outside of a business day shall be deemed received on the next business day." },
    ],
  },
  {
    n: 49,
    title: "NO THIRD-PARTY BENEFICIARIES",
    blocks: [
      { t: 'p', x: "These Terms are entered into solely between You and the Company. Except as expressly stated otherwise in these Terms, no other person or entity, including Your employees, customers, or contacts, shall have any right to enforce any provision of these Terms, whether under any third-party beneficiary doctrine or otherwise." },
    ],
  },
  {
    n: 50,
    title: "RELATIONSHIP OF THE PARTIES",
    blocks: [
      { t: 'p', x: "Nothing in these Terms shall be construed to create a partnership, joint venture, agency, franchise, or employment relationship between You and the Company. Neither party has the authority to bind the other or to incur any obligation on the other's behalf, except as expressly authorized in these Terms or a separate written agreement." },
    ],
  },
  {
    n: 51,
    title: "SEVERABILITY",
    blocks: [
      { t: 'p', x: "If any provision of these Terms is found to be invalid, illegal, or unenforceable under applicable law, that provision shall be modified to the minimum extent necessary to make it enforceable, or severed from these Terms if modification is not possible. The remaining provisions shall continue in full force and effect." },
    ],
  },
  {
    n: 52,
    title: "WAIVER",
    blocks: [
      { t: 'p', x: "Failure by the Company to enforce any right or provision of these Terms shall not constitute a waiver of that right or provision. Any waiver must be in writing and signed by an authorized representative of the Company to be effective." },
    ],
  },
  {
    n: 53,
    title: "ENTIRE AGREEMENT",
    blocks: [
      { t: 'p', x: "These Terms, together with the Privacy Policy and any additional agreements or order forms executed between You and the Company, constitute the entire agreement between You and the Company with respect to the Software and supersede all prior negotiations, representations, warranties, and understandings." },
    ],
  },
  {
    n: 54,
    title: "CONTACT INFORMATION",
    blocks: [
      { t: 'p', x: "For questions, concerns, or notices under these Terms, please contact:" },
      { t: 'contact', rows: [
        ["Company", "Geo Infosys"],
        ["Software", "OneBook Management Systems"],
        ["Email", "info@onebook.com, info@geoinfosys.com"],
        ["Address", "Thamel, Kathmandu, Nepal"],
        ["Company Website", "www.geoinfosys.com"],
        ["Software Website", "www.onebook.com"],
      ] },
      { t: 'p', x: "By using our Software, you acknowledge that you have read, understood, and agree to be bound by these Terms and Conditions." },
    ],
  },
];
