import { BadRequestException } from '@nestjs/common';
import { adToBs } from '@easy-books/shared';

// Bill numbers restart at 0001 every fiscal year (Shrawan 1), each series on
// its own: sales invoices, purchases, credit notes, debit notes. Each series
// keeps the year it last counted in — one shared marker used to let only the
// first series used in a new year restart (the rest carried on).
export type NumberSeries = 'invoice' | 'purchase' | 'creditNote' | 'debitNote';

export function currentFiscalYearLabel(now = new Date()) {
  const [y, m] = adToBs(now).split('-').map((v) => parseInt(v, 10));
  const fyStart = m >= 4 ? y : y - 1;
  return `${fyStart}-${String(fyStart + 1).slice(-2)}`;
}

export async function nextDocumentNumber(prisma: any, companyId: string, series: NumberSeries) {
  const fy = currentFiscalYearLabel();
  const seqField = `${series}Sequence`;
  const fyField = `${series}SequenceFy`;
  const updated = await prisma.$transaction(async (tx: any) => {
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { [fyField]: true } });
    if (!company) throw new BadRequestException('Company not found');
    const reset = company[fyField] !== fy;
    return tx.company.update({
      where: { id: companyId },
      data: { [seqField]: reset ? 1 : { increment: 1 }, [fyField]: fy },
      select: { abbreviation: true, [seqField]: true },
    });
  }, { isolationLevel: 'Serializable' });
  return { fy, seq: String(updated[seqField]).padStart(4, '0'), abbreviation: (updated.abbreviation as string | null)?.trim().toUpperCase() || null };
}
