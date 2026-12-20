import { z } from 'zod';
import { withoutDefaults, optionalEmail } from './update-schema';
import { EmployeeDocumentsField } from './attachments.schema';

export const EmployeeStatusEnum = z.enum(['ACTIVE', 'INACTIVE', 'ON_LEAVE']);
export const EmploymentTypeEnum = z.enum(['FULL_TIME', 'PART_TIME']);
// Women get the 10% income-tax rebate on salary (see income-tax.ts).
export const EmployeeGenderEnum = z.enum(['MALE', 'FEMALE', 'OTHER']);

const employeeBaseFields = {
  companyId: z.string().uuid(),
  // Workflow job this record belongs to (must be the same company's task).
  taskId: z.string().uuid().optional().nullable(),
  name: z.string().min(1),
  // Optional: left blank, the server gives the next free EMP-0001-style number.
  employeeId: z.string().trim().max(40).optional(),
  department: z.string().optional(),
  designation: z.string().optional(),
  phone: z.string().optional(),
  email: optionalEmail(), // blank = no email
  address: z.string().optional(),
  // Nepal PAN: 9 digits (blank = none).
  panNumber: z.string().trim().regex(/^(\d{9})?$/, 'PAN must be 9 digits').optional().nullable(),
  gender: EmployeeGenderEnum.optional().nullable(),
  dateOfJoining: z.string().optional().nullable(),
  // Last day worked (left / leaving); salary that month is for the days up to it.
  lastWorkingDate: z.string().optional().nullable(),
  // In SSF? null = follow the company's payroll setting.
  ssfEnrolled: z.boolean().optional().nullable(),
  basicSalary: z.number().nonnegative().default(0),
  allowances: z.record(z.string(), z.number()).optional(),
  bankName: z.string().optional(),
  bankAccount: z.string().optional(),
  status: EmployeeStatusEnum.default('ACTIVE'),
  employmentType: EmploymentTypeEnum.default('FULL_TIME'),
  // Required for PART_TIME (enforced by the .refine() below) — their own
  // expected hours/day, used by attendance-based salary deduction instead of
  // the company's standard working hours.
  contractedHoursPerDay: z.number().positive().max(24).optional(),
  // Citizenship, PAN, CV, appointment letter, contract…: private, kept on the
  // employee only. On edit: missing = unchanged, [] = remove all.
  documents: EmployeeDocumentsField.optional(),
};

// PART_TIME without contractedHoursPerDay would leave attendance-based salary
// deduction with no basis to compute their shortfall — reject it here instead
// of silently falling back to the full-time standard (wrong for a part-timer).
const requiresContractedHoursForPartTime = (data: { employmentType?: string; contractedHoursPerDay?: number; dateOfJoining?: string | null; lastWorkingDate?: string | null }, ctx: z.RefinementCtx) => {
  if (data.dateOfJoining && data.lastWorkingDate && data.lastWorkingDate.slice(0, 10) < data.dateOfJoining.slice(0, 10)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Last working day can't be before the joining date", path: ['lastWorkingDate'] });
  }
  if (data.employmentType === 'PART_TIME' && data.contractedHoursPerDay == null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'contractedHoursPerDay is required when employmentType is PART_TIME',
      path: ['contractedHoursPerDay'],
    });
  }
};

export const CreateEmployeeSchema = z.object(employeeBaseFields).superRefine(requiresContractedHoursForPartTime);

// Without defaults: editing a phone number used to reset salary to 0.
export const UpdateEmployeeSchema = z
  .object(withoutDefaults(employeeBaseFields))
  .omit({ companyId: true })
  .partial()
  .superRefine(requiresContractedHoursForPartTime);

export type CreateEmployeeDTO = z.infer<typeof CreateEmployeeSchema>;
export type UpdateEmployeeDTO = z.infer<typeof UpdateEmployeeSchema>;
