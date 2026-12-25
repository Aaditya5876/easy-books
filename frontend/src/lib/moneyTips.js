// The ⓘ help texts beside actions that change money or tax, in one place so
// the wording stays consistent and every text is translated (moneyTips.test.js
// checks ne.json). Shown by components/shared/InfoTip.jsx.
export const MONEY_TIPS = {
  vendorTerms: {
    key: 'tips.vendorTerms',
    text: 'Pay VAT bills from this vendor in full within 180 days of the bill date, or you lose the input VAT credit on them (VAT Act s.17(9)). Paying later does not bring it back.',
  },
  clientTerms: {
    key: 'tips.clientTerms',
    text: "Sets the due date on this client's bills. Used for due reminders, the overdue list and the credit limit check.",
  },
  creditAgreement: {
    key: 'tips.creditAgreement',
    text: 'Credit longer than 180 days keeps the VAT credit only with a written agreement signed on or before the bill date. Keep the signed copy attached here.',
  },
  openingBalance: {
    key: 'tips.openingBalance',
    text: 'What was owed before you started using OneBook (not bills entered here). It is posted to the ledger on the date this party was added, and cannot go below what has already been paid against it.',
  },
  cancelBill: {
    key: 'tips.cancelBill',
    text: "By law an issued bill can't be deleted or edited. Cancelling keeps it on record, marked CANCELLED, puts its stock back and reverses its ledger entries on today's date.",
  },
  tdsPurchase: {
    key: 'tips.tdsPurchase',
    text: 'TDS is kept back when you pay this bill, not when you enter it. Deposit it with IRD within 25 days after the month ends (TDS & Tax page).',
  },
  tdsSale: {
    key: 'tips.tdsSale',
    text: 'The customer keeps this back when paying and deposits it with IRD in your name. Claim it against your income tax with their TDS certificate.',
  },
  vatExemptLine: {
    key: 'tips.vatExemptLine',
    text: 'Only for goods or services exempt from VAT by law (VAT Act Schedule 1). A wrong tick under-charges VAT, and the business owes it to IRD.',
  },
  partPayVat: {
    key: 'tips.partPayVat',
    text: 'A part payment does not protect the VAT credit: the bill must be paid in full by its VAT claim deadline.',
  },
  closeYear: {
    key: 'tips.closeYear',
    text: 'Moves the year’s profit or loss into equity and locks every entry dated in that year. Changes then need the year reopened with your password.',
  },
  runDepreciation: {
    key: 'tips.runDepreciation',
    text: 'Posts straight-line depreciation for every active asset from its last run up to this date. Running again adds only the days since; the latest run can be undone.',
  },
};

// The translated text of a tip ('' for an unknown name).
export function tipText(t, name) {
  const tip = MONEY_TIPS[name];
  return tip ? t(tip.key, { defaultValue: tip.text }) : '';
}
