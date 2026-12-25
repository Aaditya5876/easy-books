import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { computeBillTotals, defaultLineType, LINE_TYPES, LineType } from '@easy-books/shared';
import { PrismaService } from '../db/psql/prisma.client';

type Db = Prisma.TransactionClient | PrismaService;

// Which bill lines are VAT-exempt (VAT Act Schedule 1). A line's own choice
// (vatExempt true / false sent with it) wins; otherwise a stock item's
// setting; a hand-typed line is taxable.
export async function lineVatExempt(
  db: Db,
  companyId: string,
  items: { inventoryItemId?: string | null; vatExempt?: unknown }[],
): Promise<boolean[]> {
  for (const i of items) {
    if (i.vatExempt !== undefined && i.vatExempt !== null && typeof i.vatExempt !== 'boolean') {
      throw new BadRequestException('VAT exempt on a line must be true or false');
    }
  }
  const ids = [...new Set(items.filter((i) => typeof i.vatExempt !== 'boolean' && i.inventoryItemId).map((i) => i.inventoryItemId!))];
  const stock = ids.length
    ? new Map((await db.inventoryItem.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, vatExempt: true } })).map((x) => [x.id, x.vatExempt]))
    : new Map<string, boolean>();
  return items.map((i) => (typeof i.vatExempt === 'boolean' ? i.vatExempt : i.inventoryItemId ? stock.get(i.inventoryItemId) ?? false : false));
}

// The bill's VAT and its split for the register. Only a VAT bill keeps the
// split (taxableAmount / exemptAmount); a non-VAT bill stores null.
export function billVat(lines: { lineTotal: number; vatExempt: boolean }[], laborCharges: number, isVat: boolean) {
  const t = computeBillTotals({ lines, laborCharges, isVat });
  return {
    vatAmount: t.vat,
    split: isVat ? { taxableAmount: t.taxable, exemptAmount: t.exempt } : { taxableAmount: null, exemptAmount: null },
  };
}

// GOODS / SERVICE per line (matters on an export billed in NPR — see
// exportLineVat in shared). Not sent: GOODS for a stock item, else SERVICE.
export function lineTypes(items: { inventoryItemId?: string | null; lineType?: unknown }[]): LineType[] {
  return items.map((i) => {
    if (i.lineType === undefined || i.lineType === null || i.lineType === '') return defaultLineType(i);
    if (typeof i.lineType !== 'string' || !(LINE_TYPES as readonly string[]).includes(i.lineType)) {
      throw new BadRequestException('Line type must be GOODS or SERVICE');
    }
    return i.lineType as LineType;
  });
}

// The stock items' HS codes, kept on the bill's lines (printed on the bill).
export async function lineHsCodes(db: Db, companyId: string, items: { inventoryItemId?: string | null }[]): Promise<(string | null)[]> {
  const ids = [...new Set(items.map((i) => i.inventoryItemId).filter((x): x is string => !!x))];
  if (!ids.length) return items.map(() => null);
  const codes = new Map((await db.inventoryItem.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, hsCode: true } })).map((x) => [x.id, x.hsCode]));
  return items.map((i) => (i.inventoryItemId ? codes.get(i.inventoryItemId) ?? null : null));
}
