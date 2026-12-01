-- Petty cash vouchers had no screen and did the same as Transactions → Expense
-- paid by Cash, so the feature is removed. Its ledger entries (if any) stay in
-- the books as they are. The table is dropped only when it is empty, so no
-- voucher is ever lost.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "petty_cash_vouchers") THEN
    DROP TABLE "petty_cash_vouchers";
  ELSE
    RAISE NOTICE 'petty_cash_vouchers has rows; table kept';
  END IF;
END $$;
