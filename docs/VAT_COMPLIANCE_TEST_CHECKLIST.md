# VAT Compliance Test Checklist

Hand-test checklist for the Nepal VAT compliance update (Finance Ordinance 2083, Finance Act 2083 and the IRD invoice notice). Tick each box as you go. If a step gives a different result, write down the bill number and what you saw.

## Before you start

- Test on your **local app** (`npm run dev`, then open http://localhost:5173) or on a staging copy.
- **Never run the SQL in section 3 on the production database.**
- Log in as an **ADMIN** of a business company (not a school).
- Use today's date unless a step says otherwise. Bills dated before 9 Dec 2026 skip the new VAT rules.

---

## 1. Settings: VAT filing and IRD approval

1. Open **Settings → Companies** and edit your company.
2. Find the box with **VAT return filing** and **IRD e-billing approval no.**

- [ ] VAT return filing offers **Monthly** and **Every four months (chaumasik)**.
- [ ] The IRD approval number and approval date save, and are still there after a page refresh.
- [ ] An approval date in the future is refused with an error.

## 2. Vendors and clients: credit terms

1. Open **Vendors → Add vendor**.
2. Open the **Payment Terms** list.

- [ ] The list includes **NET-90**, **NET-180** and **Custom (agreed days)**.
- [ ] Choosing **Custom** shows **Agreed days to pay**. A number outside 1–3650 is refused.
- [ ] **Written credit agreement date** can be filled in and saves.
- [ ] Hovering or tapping the ⓘ beside Payment Terms shows the 180-day VAT warning.
- [ ] The same fields appear in **Clients → Add client**, and the client tip talks about due dates, not VAT credit.

## 3. The 180-day VAT credit rule (input VAT)

The real deadline is 180 days away, so this test moves a bill's deadline into the past in your **local** database and then runs the nightly job by hand.

### 3a. A VAT purchase gets a deadline

1. Open **Purchase → New purchase**.
2. Pick a vendor and turn **VAT bill** on.
3. Add a line: quantity 1, price 1,000 (VAT 130).
4. Choose **Udharo / credit** (not "paid in full").

- [ ] Under the due date, an amber line says **"Pay this bill in full by \<date\> to keep NPR 130 VAT credit."** The date is the bill date + 180 days.
- [ ] Switching to **paid in full** makes that line disappear.

5. Save the bill and note its number (for example `PO-0012`).

- [ ] The Purchase list shows **"Pay by \<date\> to claim VAT (180 days)"** under the bill.

### 3b. Agreement moves the deadline

1. Edit the vendor: terms **Custom**, **240** days, agreement date **before** today.
2. Make another VAT credit purchase from this vendor.

- [ ] The amber line shows bill date + 240 days.
- [ ] With an agreement date **after** the bill date, the deadline stays at 180 days.

### 3c. Reminders (30 / 15 / 7 days)

1. In your **local** database (pgAdmin, DBeaver or `psql`), bring the deadline to 7 days from now:

   ```sql
   UPDATE purchase_orders
   SET "vatCreditDeadline" = (now() AT TIME ZONE 'Asia/Kathmandu')::date + 7,
       "vatCreditReminder" = NULL
   WHERE "orderNumber" = 'PO-0012';   -- your bill number
   ```

2. Run the nightly job (see **How to run the nightly job** below).

- [ ] The bell shows **"VAT claim deadline near: 1 unpaid bill, VAT NPR 130"**.
- [ ] The Dashboard card **VAT credit at risk** lists the bill.
- [ ] Running the nightly job again does **not** send a second reminder.

### 3d. Credit lost after the deadline

1. Move the deadline into the past:

   ```sql
   UPDATE purchase_orders
   SET "vatCreditDeadline" = (now() AT TIME ZONE 'Asia/Kathmandu')::date - 2
   WHERE "orderNumber" = 'PO-0012';
   ```

2. Run the nightly job.

- [ ] The Purchase list shows **"VAT credit lost · NPR 130"** under the bill.
- [ ] **Ledger**: a new **VAT Credit Lost** expense of NPR 130, and **VAT Receivable** goes down by 130.
- [ ] **Financial Statements → VAT Register**: a row marked **"VAT credit lost: 180-day rule"** takes 130 off purchase VAT, and VAT to pay goes up by 130. It is dated the day after the deadline.
- [ ] The bell shows **"VAT credit lost on 1 purchase bill: NPR 130"**.
- [ ] The Dashboard card shows the lost amount.
- [ ] Running the nightly job again books **nothing more**.
- [ ] Paying the bill in full afterwards does **not** bring the VAT credit back.
- [ ] **Trial Balance** is still balanced.

### 3e. Bills that must not lose the credit

- [ ] A VAT purchase **paid in full before** the deadline keeps its credit after the nightly job. Only payments dated on or before the deadline count, so move the payment back too:

   ```sql
   UPDATE payments SET "dateAd" = (now() AT TIME ZONE 'Asia/Kathmandu')::date - 3
   WHERE "purchaseOrderId" = (SELECT id FROM purchase_orders WHERE "orderNumber" = 'PO-0013');
   UPDATE purchase_orders SET "vatCreditDeadline" = (now() AT TIME ZONE 'Asia/Kathmandu')::date - 2
   WHERE "orderNumber" = 'PO-0013';
   ```

   A bill paid today with its deadline moved into the past **does** lose the credit, because it was paid late.
- [ ] A **part-paid** VAT purchase past its deadline **does** lose the credit.
- [ ] A **cancelled** bill is never reversed.

### How to run the nightly job

1. Add a line to `backend/.env`: `CRON_SECRET=local-test` and restart the backend.
2. Run:

   ```bash
   curl -H "Authorization: Bearer local-test" http://localhost:3000/api/v1/cron/nightly-automation
   ```

3. It answers `{"ok":true}`. Refresh the app.

## 4. Part payment warning (Transactions)

1. Make a fresh VAT credit purchase of NPR 1,130 (section 3a).
2. Open **Transactions → Purchase account**, choose the vendor and tick the bill.
3. Choose **Part** and enter 500.

- [ ] An amber line warns that the bill is still not paid in full and shows its VAT deadline, with an ⓘ tip.
- [ ] Choosing **Full** makes the warning disappear.

## 5. Bills can't be deleted or changed (Rs 5 lakh rule)

1. Open a sales bill (no payments yet) from the Sales list.

- [ ] There is no **Delete**; there is **Cancel bill**, with an ⓘ tip beside it.
- [ ] Cancelling asks for a **reason**; without one it doesn't cancel.
- [ ] After cancelling, the bill stays in the list with a red **Cancelled** badge.
- [ ] **Ledger**: the original entries are still there, plus reversing entries dated today. The net is zero.
- [ ] **VAT Register**: the bill stays in its own period marked **"Cancelled later"**, and a minus row marked **"Cancellation: \<reason\>"** appears on today's date.
- [ ] A bill with a payment has no **Cancel bill** button (use a credit note instead).
- [ ] A saved bill's date, party, PAN and amounts can't be changed anywhere (the server refuses it too).
- [ ] **Settings → Recycle bin** has no permanent delete for bills.
- [ ] Repeat the first three checks for a **purchase** bill.

## 6. "Keep VAT" on returns (credit and debit notes)

1. Make a VAT credit sale with a due date **in the past** (or no due date).
2. Open it and choose **Return / credit note**.

- [ ] A **Keep the VAT on the bill** checkbox is shown, with a "confirm with your accountant" note.
- [ ] With it ticked, only the amount before VAT comes off, and the VAT stays owed on the bill.
- [ ] **VAT Register**: that return's row is marked **"VAT kept on bill"**.
- [ ] On a bill whose due date is still in the future, the checkbox is not offered.
- [ ] On a purchase whose VAT credit was already lost (section 3d), a debit note has the box **ticked and greyed out**.

## 7. VAT-free (exempt) items

1. Open **Inventory → Add item**, tick **VAT exempt**, and save (for example "Rice").
2. Make a VAT sale with Rice and one taxable item, plus some labour.

- [ ] Rice's line shows **VAT-free** ticked; the taxable line doesn't.
- [ ] VAT is 13% of the taxable line + labour only.
- [ ] The summary shows a **VAT-free items** amount.
- [ ] **VAT Register**: the bill's taxable and exempt amounts are split correctly.
- [ ] Returning the Rice takes off **no VAT**; returning the taxable item takes off 13%.
- [ ] Bulk import (Inventory → Import) accepts a **VAT Exempt (Yes/No)** column.
- [ ] The ⓘ beside **VAT-free** on a bill line explains when to use it.

## 8. Printed invoice (IRD invoice notice)

1. Give a stock item an **HS code** (for example 0902.30) in Inventory.
2. Make a VAT sale with it, paid in cash, and choose **Save & Print**.

- [ ] The total is printed **in words** ("Rupees … Only").
- [ ] **Payment: Cash** is printed.
- [ ] A **QR code** is printed beside it.
- [ ] The line shows **HS 0902.30**.
- [ ] The **IRD approval no.** from Settings is printed under the company details.
- [ ] VAT-free lines are marked **(VAT exempt)**, and the totals show **Taxable amount** and **VAT-exempt amount**.
- [ ] Print the same bill again from the list: it now says **COPY OF ORIGINAL — 1**. A third print says **— 2**.
- [ ] Print a **cancelled** bill: a large **CANCELLED** mark is shown.
- [ ] Scan the QR with a phone: it shows seller PAN, buyer PAN, bill number, BS date, total and VAT.

## 9. Four-monthly VAT periods

1. In Settings, set **VAT return filing** to **Every four months**.
2. Open **Financial Statements → VAT Register**.

- [ ] The period opens on **Four months (VAT)**.
- [ ] The list offers Shrawan–Kartik, Mangsir–Falgun and Chaitra–Ashadh (only periods already started).
- [ ] Totals for a four-month period equal the sum of its months.
- [ ] Set filing back to **Monthly**: the VAT tab no longer switches to four months by itself.

## 10. IRD approval reminder

1. In Settings, clear the **IRD approval number**.
2. Start a new sale and turn **VAT bill** on.

- [ ] A yellow note says IRD approval is not recorded, with a link to Settings.
- [ ] The sale can still be saved (billing is never blocked).
- [ ] With the number filled in, the note is gone.

## 11. ⓘ help tips (hover on desktop, tap on mobile)

- [ ] **Vendor form → Payment Terms**: 180-day VAT credit warning.
- [ ] **Client form → Payment Terms**: due dates, reminders, credit limit.
- [ ] **Vendor/Client → Written credit agreement date**: agreement must be signed on or before the bill.
- [ ] **Vendor/Client → Opening Balance**: what it means and when it is posted.
- [ ] **Bill → Cancel bill**: bills can't be deleted; cancelling reverses entries today.
- [ ] **Purchase → TDS**: kept back at payment; deposit within 25 days after month end.
- [ ] **Sales → TDS**: customer deposits it; claim it with their certificate.
- [ ] **Bill line → VAT-free**: only for goods/services exempt by law.
- [ ] **Transactions → part payment**: part payment doesn't protect the VAT credit.
- [ ] **Settings → Close fiscal year**: moves profit/loss to equity and locks the year. (Shown only once a past fiscal year is still open.)
- [ ] **Fixed Assets → Run depreciation**: what is posted; running again adds only the days since.
- [ ] Switch the language to **नेपाली**: every tip shows in Nepali.
- [ ] On a phone, tapping ⓘ opens the tip and tapping elsewhere closes it.

## 12. Exported services (server only for now)

The export screen is still hidden in Sales, so this can't be tested from the app yet. The automated tests cover it: an export billed in NPR charges 13% on services and labour, and goods stay at 0%.

- [ ] Re-test here once exports are switched on in the Sales screen.

---

## After testing

- [ ] **Trial Balance** is balanced.
- [ ] Every failed check is written down with the bill number and a screenshot.
