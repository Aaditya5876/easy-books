// Translated words for printed invoices / quotations (lib/printQuotation.js).
export function invoiceLabels(t) {
  return {
    invoiceTitle: t('sales.printInvoice', { defaultValue: 'INVOICE' }),
    taxInvoiceTitle: t('sales.printTaxInvoice', { defaultValue: 'TAX INVOICE' }),
    copy: t('print.copy', { defaultValue: 'COPY' }),
    invoiceNumber: t('sales.printInvoiceNo', { defaultValue: 'Invoice #' }).replace(/:$/, ''),
    date: t('print.date', { defaultValue: 'Date' }),
    due: t('print.due', { defaultValue: 'Due' }),
    billTo: t('print.billTo', { defaultValue: 'Bill to' }),
    panVat: t('print.panVat', { defaultValue: 'PAN/VAT' }),
    description: t('quotations.printDescription', { defaultValue: 'Description' }),
    qty: t('quotations.printQty', { defaultValue: 'Qty' }),
    rate: t('quotations.printRate', { defaultValue: 'Rate' }),
    discount: t('quotations.printDiscount', { defaultValue: 'Disc.' }),
    amount: t('quotations.printAmount', { defaultValue: 'Amount' }),
    labour: t('quotations.printLabour', { defaultValue: 'Labour' }),
    subtotal: t('quotations.printSubtotal', { defaultValue: 'Subtotal' }),
    discountTotal: t('quotations.printDiscountTotal', { defaultValue: 'Discount' }),
    vat: t('quotations.printVat', { defaultValue: 'VAT (13%)' }),
    total: t('quotations.printTotal', { defaultValue: 'Total' }),
    paid: t('print.paid', { defaultValue: 'Paid' }),
    balance: t('print.balance', { defaultValue: 'Balance due' }),
    notes: t('quotations.printNotes', { defaultValue: 'Notes' }),
    terms: t('print.terms', { defaultValue: 'Terms & conditions' }),
    bank: t('print.bank', { defaultValue: 'Payment details' }),
  };
}

// Translated words for a printed quotation (Quotations → Print / PDF, Email).
export function quotationLabels(t) {
  return {
    quotationTitle: t('quotations.printTitle', { defaultValue: 'QUOTATION' }),
    quotationNumber: t('quotations.printNumber', { defaultValue: 'Quotation #' }),
    date: t('quotations.printDate', { defaultValue: 'Date' }),
    validUntil: t('quotations.validUntil', { defaultValue: 'Valid until' }),
    to: t('quotations.printTo', { defaultValue: 'To' }),
    description: t('quotations.printDescription', { defaultValue: 'Description' }),
    qty: t('quotations.printQty', { defaultValue: 'Qty' }),
    rate: t('quotations.printRate', { defaultValue: 'Rate' }),
    discount: t('quotations.printDiscount', { defaultValue: 'Disc.' }),
    amount: t('quotations.printAmount', { defaultValue: 'Amount' }),
    labour: t('quotations.printLabour', { defaultValue: 'Labour' }),
    subtotal: t('quotations.printSubtotal', { defaultValue: 'Subtotal' }),
    discountTotal: t('quotations.printDiscountTotal', { defaultValue: 'Discount' }),
    vat: t('quotations.printVat', { defaultValue: 'VAT (13%)' }),
    total: t('quotations.printTotal', { defaultValue: 'Total' }),
    notes: t('quotations.printNotes', { defaultValue: 'Notes' }),
    quotationFooter: t('quotations.printFooter', { defaultValue: 'Prices are valid until the date above. This is a quotation, not a bill.' }),
  };
}
