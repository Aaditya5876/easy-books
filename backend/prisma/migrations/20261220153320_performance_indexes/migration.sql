-- CreateIndex
CREATE INDEX "attendance_companyId_idx" ON "attendance"("companyId");

-- CreateIndex
CREATE INDEX "bank_accounts_companyId_idx" ON "bank_accounts"("companyId");

-- CreateIndex
CREATE INDEX "bank_guarantees_bankAccountId_idx" ON "bank_guarantees"("bankAccountId");

-- CreateIndex
CREATE INDEX "bank_guarantees_companyId_idx" ON "bank_guarantees"("companyId");

-- CreateIndex
CREATE INDEX "book_issues_bookId_idx" ON "book_issues"("bookId");

-- CreateIndex
CREATE INDEX "book_issues_companyId_idx" ON "book_issues"("companyId");

-- CreateIndex
CREATE INDEX "book_issues_studentId_idx" ON "book_issues"("studentId");

-- CreateIndex
CREATE INDEX "books_companyId_idx" ON "books"("companyId");

-- CreateIndex
CREATE INDEX "cheques_bankAccountId_idx" ON "cheques"("bankAccountId");

-- CreateIndex
CREATE INDEX "cheques_companyId_idx" ON "cheques"("companyId");

-- CreateIndex
CREATE INDEX "clients_companyId_idx" ON "clients"("companyId");

-- CreateIndex
CREATE INDEX "clients_taskId_idx" ON "clients"("taskId");

-- CreateIndex
CREATE INDEX "credit_notes_clientId_idx" ON "credit_notes"("clientId");

-- CreateIndex
CREATE INDEX "debit_notes_vendorId_idx" ON "debit_notes"("vendorId");

-- CreateIndex
CREATE INDEX "depreciation_runs_companyId_idx" ON "depreciation_runs"("companyId");

-- CreateIndex
CREATE INDEX "employees_taskId_idx" ON "employees"("taskId");

-- CreateIndex
CREATE INDEX "exam_results_companyId_idx" ON "exam_results"("companyId");

-- CreateIndex
CREATE INDEX "exam_results_examId_idx" ON "exam_results"("examId");

-- CreateIndex
CREATE INDEX "exam_results_studentId_idx" ON "exam_results"("studentId");

-- CreateIndex
CREATE INDEX "exam_results_subjectId_idx" ON "exam_results"("subjectId");

-- CreateIndex
CREATE INDEX "exam_schedules_classId_idx" ON "exam_schedules"("classId");

-- CreateIndex
CREATE INDEX "exam_schedules_companyId_idx" ON "exam_schedules"("companyId");

-- CreateIndex
CREATE INDEX "exam_schedules_subjectId_idx" ON "exam_schedules"("subjectId");

-- CreateIndex
CREATE INDEX "fee_invoice_items_feeHeadId_idx" ON "fee_invoice_items"("feeHeadId");

-- CreateIndex
CREATE INDEX "fee_invoice_items_inventoryItemId_idx" ON "fee_invoice_items"("inventoryItemId");

-- CreateIndex
CREATE INDEX "fee_invoice_items_invoiceId_idx" ON "fee_invoice_items"("invoiceId");

-- CreateIndex
CREATE INDEX "fee_invoices_studentId_idx" ON "fee_invoices"("studentId");

-- CreateIndex
CREATE INDEX "fee_package_heads_feeHeadId_idx" ON "fee_package_heads"("feeHeadId");

-- CreateIndex
CREATE INDEX "fee_payments_bankAccountId_idx" ON "fee_payments"("bankAccountId");

-- CreateIndex
CREATE INDEX "fee_payments_invoiceId_idx" ON "fee_payments"("invoiceId");

-- CreateIndex
CREATE INDEX "fee_structures_classId_idx" ON "fee_structures"("classId");

-- CreateIndex
CREATE INDEX "fee_structures_companyId_idx" ON "fee_structures"("companyId");

-- CreateIndex
CREATE INDEX "fee_structures_feeHeadId_idx" ON "fee_structures"("feeHeadId");

-- CreateIndex
CREATE INDEX "fixed_assets_companyId_idx" ON "fixed_assets"("companyId");

-- CreateIndex
CREATE INDEX "homeworks_classId_idx" ON "homeworks"("classId");

-- CreateIndex
CREATE INDEX "homeworks_companyId_idx" ON "homeworks"("companyId");

-- CreateIndex
CREATE INDEX "homeworks_subjectId_idx" ON "homeworks"("subjectId");

-- CreateIndex
CREATE INDEX "hostel_allocations_companyId_idx" ON "hostel_allocations"("companyId");

-- CreateIndex
CREATE INDEX "hostel_allocations_roomId_idx" ON "hostel_allocations"("roomId");

-- CreateIndex
CREATE INDEX "hostel_allocations_studentId_idx" ON "hostel_allocations"("studentId");

-- CreateIndex
CREATE INDEX "inventory_adjustments_companyId_idx" ON "inventory_adjustments"("companyId");

-- CreateIndex
CREATE INDEX "inventory_adjustments_inventoryItemId_idx" ON "inventory_adjustments"("inventoryItemId");

-- CreateIndex
CREATE INDEX "inventory_items_companyId_idx" ON "inventory_items"("companyId");

-- CreateIndex
CREATE INDEX "inventory_items_vendorId_idx" ON "inventory_items"("vendorId");

-- CreateIndex
CREATE INDEX "leave_balances_leaveTypeId_idx" ON "leave_balances"("leaveTypeId");

-- CreateIndex
CREATE INDEX "leave_balances_companyId_idx" ON "leave_balances"("companyId");

-- CreateIndex
CREATE INDEX "leave_requests_employeeId_idx" ON "leave_requests"("employeeId");

-- CreateIndex
CREATE INDEX "leave_requests_leaveTypeId_idx" ON "leave_requests"("leaveTypeId");

-- CreateIndex
CREATE INDEX "leave_requests_companyId_idx" ON "leave_requests"("companyId");

-- CreateIndex
CREATE INDEX "ledger_entries_companyId_dateAd_idx" ON "ledger_entries"("companyId", "dateAd");

-- CreateIndex
CREATE INDEX "ledger_entries_accountId_dateAd_idx" ON "ledger_entries"("accountId", "dateAd");

-- CreateIndex
CREATE INDEX "memo_documents_companyId_idx" ON "memo_documents"("companyId");

-- CreateIndex
CREATE INDEX "payment_intents_companyId_idx" ON "payment_intents"("companyId");

-- CreateIndex
CREATE INDEX "payments_bankAccountId_idx" ON "payments"("bankAccountId");

-- CreateIndex
CREATE INDEX "payments_clientId_idx" ON "payments"("clientId");

-- CreateIndex
CREATE INDEX "payments_companyId_idx" ON "payments"("companyId");

-- CreateIndex
CREATE INDEX "payments_purchaseOrderId_idx" ON "payments"("purchaseOrderId");

-- CreateIndex
CREATE INDEX "payments_salesOrderId_idx" ON "payments"("salesOrderId");

-- CreateIndex
CREATE INDEX "payments_vendorId_idx" ON "payments"("vendorId");

-- CreateIndex
CREATE INDEX "payrolls_bankAccountId_idx" ON "payrolls"("bankAccountId");

-- CreateIndex
CREATE INDEX "payrolls_companyId_idx" ON "payrolls"("companyId");

-- CreateIndex
CREATE INDEX "portal_notifications_companyId_idx" ON "portal_notifications"("companyId");

-- CreateIndex
CREATE INDEX "portal_users_companyId_idx" ON "portal_users"("companyId");

-- CreateIndex
CREATE INDEX "purchase_order_items_inventoryItemId_idx" ON "purchase_order_items"("inventoryItemId");

-- CreateIndex
CREATE INDEX "purchase_order_items_purchaseOrderId_idx" ON "purchase_order_items"("purchaseOrderId");

-- CreateIndex
CREATE INDEX "purchase_orders_vendorId_idx" ON "purchase_orders"("vendorId");

-- CreateIndex
CREATE INDEX "purchase_orders_companyId_dateAd_idx" ON "purchase_orders"("companyId", "dateAd");

-- CreateIndex
CREATE INDEX "quotations_clientId_idx" ON "quotations"("clientId");

-- CreateIndex
CREATE INDEX "sales_order_items_inventoryItemId_idx" ON "sales_order_items"("inventoryItemId");

-- CreateIndex
CREATE INDEX "sales_order_items_salesOrderId_idx" ON "sales_order_items"("salesOrderId");

-- CreateIndex
CREATE INDEX "sales_orders_clientId_idx" ON "sales_orders"("clientId");

-- CreateIndex
CREATE INDEX "sales_orders_companyId_dateAd_idx" ON "sales_orders"("companyId", "dateAd");

-- CreateIndex
CREATE INDEX "school_events_companyId_idx" ON "school_events"("companyId");

-- CreateIndex
CREATE INDEX "school_notices_companyId_idx" ON "school_notices"("companyId");

-- CreateIndex
CREATE INDEX "space_charges_companyId_idx" ON "space_charges"("companyId");

-- CreateIndex
CREATE INDEX "student_attendances_academicYearId_idx" ON "student_attendances"("academicYearId");

-- CreateIndex
CREATE INDEX "student_attendances_classId_idx" ON "student_attendances"("classId");

-- CreateIndex
CREATE INDEX "student_attendances_companyId_idx" ON "student_attendances"("companyId");

-- CreateIndex
CREATE INDEX "student_scholarships_companyId_idx" ON "student_scholarships"("companyId");

-- CreateIndex
CREATE INDEX "student_scholarships_feeHeadId_idx" ON "student_scholarships"("feeHeadId");

-- CreateIndex
CREATE INDEX "student_scholarships_studentId_idx" ON "student_scholarships"("studentId");

-- CreateIndex
CREATE INDEX "student_transports_companyId_idx" ON "student_transports"("companyId");

-- CreateIndex
CREATE INDEX "student_transports_routeId_idx" ON "student_transports"("routeId");

-- CreateIndex
CREATE INDEX "student_transports_studentId_idx" ON "student_transports"("studentId");

-- CreateIndex
CREATE INDEX "students_classId_idx" ON "students"("classId");

-- CreateIndex
CREATE INDEX "students_packageId_idx" ON "students"("packageId");

-- CreateIndex
CREATE INDEX "study_materials_classId_idx" ON "study_materials"("classId");

-- CreateIndex
CREATE INDEX "study_materials_companyId_idx" ON "study_materials"("companyId");

-- CreateIndex
CREATE INDEX "study_materials_subjectId_idx" ON "study_materials"("subjectId");

-- CreateIndex
CREATE INDEX "subject_classes_classId_idx" ON "subject_classes"("classId");

-- CreateIndex
CREATE INDEX "tasks_assignedEmployeeId_idx" ON "tasks"("assignedEmployeeId");

-- CreateIndex
CREATE INDEX "timetable_entries_companyId_idx" ON "timetable_entries"("companyId");

-- CreateIndex
CREATE INDEX "timetable_entries_subjectId_idx" ON "timetable_entries"("subjectId");

-- CreateIndex
CREATE INDEX "trade_charges_companyId_idx" ON "trade_charges"("companyId");

-- CreateIndex
CREATE INDEX "transactions_bankAccountId_idx" ON "transactions"("bankAccountId");

-- CreateIndex
CREATE INDEX "transactions_creditAccountId_idx" ON "transactions"("creditAccountId");

-- CreateIndex
CREATE INDEX "transactions_debitAccountId_idx" ON "transactions"("debitAccountId");

-- CreateIndex
CREATE INDEX "transactions_partyAccountId_idx" ON "transactions"("partyAccountId");

-- CreateIndex
CREATE INDEX "transactions_companyId_dateAd_idx" ON "transactions"("companyId", "dateAd");

-- CreateIndex
CREATE INDEX "transport_routes_companyId_idx" ON "transport_routes"("companyId");

-- CreateIndex
CREATE INDEX "user_companies_companyId_idx" ON "user_companies"("companyId");

-- CreateIndex
CREATE INDEX "vendors_companyId_idx" ON "vendors"("companyId");

-- CreateIndex
CREATE INDEX "vendors_taskId_idx" ON "vendors"("taskId");
