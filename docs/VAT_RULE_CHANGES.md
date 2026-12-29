# Nepal VAT rule changes and how OneBook handles them

What changed in Nepal's VAT rules in 2026, what OneBook now does about each change, and what we chose not to build yet.

**Sources:** Finance Act 2083 (in force 17 July 2026), Finance Ordinance No. 21 of 2083 (in force 23 Mangsir 2083 = 9 December 2026), and IRD notices. We worked from tax-firm summaries, not the official text, so our accountant must confirm the points listed at the end.

---

## Rules OneBook now follows

| # | What changed | Source | How OneBook handles it |
|---|---|---|---|
| 1 | **180-day rule.** A buyer who doesn't pay a VAT bill in full within 180 days of the bill date loses the input VAT credit on it. Paying later doesn't bring it back. | Finance Ordinance 2083 (VAT Act s.17(9)) | Every VAT purchase bill dated on or after 9 Dec 2026 gets a "VAT claim deadline". Reminders go out 30, 15 and 7 days before it. The Dashboard has a "VAT credit at risk" card, and the Purchase list shows a countdown. If the bill isn't paid in full by the deadline, a nightly check moves the VAT to a "VAT Credit Lost" expense, once only. A part payment doesn't protect the credit; the Transactions screen warns about this. |
| 2 | **Longer credit by written agreement.** Credit longer than 180 days keeps the VAT credit only if a written agreement was signed before the purchase. | Finance Ordinance 2083 | Vendors and clients get new payment terms: NET-90, NET-180 and Custom (any number of days). For Custom, you can save the agreement date and upload the signed agreement. An agreement signed on or before the bill date moves the deadline to the agreed days. It never goes below 180. |
| 3 | **No deleting or changing bills.** Software that lets users delete or change issued bills brings a Rs 5 lakh fine. Mistakes are fixed with a credit or debit note. | Finance Ordinance 2083 | Sales and purchase bills can no longer be deleted, and their date, party, PAN or amounts can't be changed (only notes and the due date can). A mistake is fixed with **Cancel bill**: it needs a reason, the bill stays on record marked "Cancelled", stock goes back, and the ledger is reversed on the cancel date. A VAT period already filed never changes. The Recycle Bin can't remove bills. Credit and debit notes are cancelled the same way. |
| 4 | **IRD approval before the first e-bill.** Every business needs IRD approval before issuing its first electronic bill, even on approved software. | Finance Ordinance 2083 | Settings → Company has fields for the IRD e-billing approval number and date. The number prints on every bill. If it's missing, a yellow reminder shows on VAT sales; billing is never blocked. |
| 5 | **Exported services: 0% only in foreign currency.** A service sold abroad is 0% VAT only when billed in foreign currency. Billed in rupees, it is 13%. | Finance Ordinance 2083 | The server charges 13% on services and labour in an export billed in NPR; goods stay 0%. The export screen is still hidden in Sales, so this can't be used from the app until exports are switched on. |
| 6 | **New VAT-free items**, such as insurance agent services, e-libraries, fresh paneer and prescription glasses. They are billed without VAT. | Finance Act 2083 | Each stock item has a "VAT exempt" setting, which can be changed on each bill line. VAT is charged only on the taxable lines plus labour. The VAT Register shows taxable and exempt amounts separately. Returning an exempt item takes off no VAT. Printed bills mark exempt lines. Works on sales, purchases and quotations. |
| 7 | **Invoice requirements.** Bills must show seller and buyer PAN, quantity, VAT and other required details. E-invoices also need a QR code. | IRD notice of 7 Sep 2026 | Printed invoices now show the total in words, the payment method, the HS code on lines that have one, the IRD approval number, and a QR code (seller PAN, buyer PAN, bill number, BS date, total, VAT). The first print is the original; reprints say "COPY OF ORIGINAL — 1, 2…", counted by the server. A cancelled bill prints with a large "CANCELLED" mark. |
| 8 | **Four-monthly (chaumasik) VAT filing.** Smaller taxpayers (about Rs 1 crore turnover) and some sectors can apply to file VAT every 4 months instead of monthly. | Finance Ordinance 2083 | Settings → Company has "VAT return filing: Monthly / Every four months". With four-monthly, the VAT Register opens on four-month periods (Shrawan–Kartik, Mangsir–Falgun, Chaitra–Ashadh). |

### Our partner's request: "keep VAT" on late returns

When goods come back **after** the bill's credit term has ended, a **"Keep the VAT on the bill"** checkbox appears on the credit note (sales) and debit note (purchase). Ticked, only the amount before VAT comes off; the VAT stays owed on the bill. The VAT Register marks such returns "VAT kept on bill".

- **Purchases:** if the bill's VAT credit was already lost under the 180-day rule, the box is ticked and locked, so the VAT isn't taken off twice. This side follows the law.
- **Sales:** we found no rule that supports it, so the screen says "Confirm with your accountant before using this on a sale."

### Help for users

A small ⓘ tip sits beside every action that changes money or tax. Examples: payment terms, the agreement date, opening balance, Cancel bill, TDS, VAT-free, part payment, close fiscal year and run depreciation. The tips are in English and Nepali.

---

## Rules not built, and why

| Change | Decision | Why |
|---|---|---|
| **5% VAT** on ride-sharing and household electricity (first 50 units a month free) | Later | None of our clients are in these businesses. Since VAT is now set on each bill line, adding a 5% option later is small. |
| **Digital payment discount** (VAT benefit for QR, card or wallet payments, given at billing) | Later | Sources disagree on the exact rule (refund or discount, which payments count). We build it once our accountant confirms it. |
| **More than one VAT rate allowed** | Nothing separate | It only lets the government set other rates. Its real effects are the 5% rate and the VAT-free items above. |
| **Correcting a VAT return within 7 days** | Not needed | The business does this on the IRD website. OneBook's VAT Register doesn't change. |
| **CBMS live link to IRD** (businesses above Rs 20 crore turnover, planned to drop to Rs 10 crore) | Not yet | Only for large businesses, and IRD may replace it with its own system. We build it once IRD announces the final requirement, or when we get a client that size. |
| **Tax dispute settlement scheme** (pay the tax plus 1% by end of Poush 2083; interest and penalties waived) | Not needed | A one-time payment between a business and IRD. Nothing to record in software. |

---

## Still open

**Our accountant must confirm:**
- [ ] Bill locking and the 180-day rule, checked against the official ordinance text.
- [ ] The "keep VAT" option on **sales** returns.
- [ ] That TDS is not affected by "keep VAT" returns (TDS keeps following what is left to pay on the bill).
- [ ] That a credit agreement signed **on** the bill date counts.
- [ ] Booking lost VAT as an expense ("VAT Credit Lost") rather than adding it to the cost of the goods.

**For GeoInfosys:**
- [ ] Register OneBook with IRD as billing software. Without this, clients can't legally use it for electronic bills.
- [ ] Update the QR code layout once IRD publishes the official format. Ours is a placeholder that is easy to change.
- [ ] Switch exports on in Sales, then test the exported-services rule.

---

## Testing

Step-by-step tests for every change: [VAT_COMPLIANCE_TEST_CHECKLIST.md](VAT_COMPLIANCE_TEST_CHECKLIST.md).
