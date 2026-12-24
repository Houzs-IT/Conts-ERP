import { z } from 'zod';

export const MALAYSIAN_BANKS = [
  'Maybank', 'CIMB Bank', 'Public Bank', 'RHB Bank', 'Hong Leong Bank', 'AmBank', 'Bank Islam', 'OCBC Bank', 'UOB Bank',
  'HSBC Bank', 'Affin Bank', 'Alliance Bank', 'Bank Simpanan Nasional', 'Bank Rakyat', 'Agrobank', 'MBSB Bank',
  'Standard Chartered', 'Citibank',
] as const;

export const PAYMENT_METHODS = ['transfer', 'cash'] as const;
export const PAY_BASES = ['monthly', 'daily'] as const;
export const TAX_RESIDENCIES = ['resident', 'non_resident'] as const;
export const TAX_CATEGORIES = ['single', 'married_spouse_not_working', 'married_spouse_working'] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export type PayBasis = (typeof PAY_BASES)[number];
export type TaxResidency = (typeof TAX_RESIDENCIES)[number];
export type TaxCategory = (typeof TAX_CATEGORIES)[number];
export type Bank = (typeof MALAYSIAN_BANKS)[number];
export const EMPLOYEE_STATUSES = ['active', 'resigned', 'test'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
export const EMPLOYEE_STATUS_LABEL: Record<EmployeeStatus, string> = { active: 'Active', resigned: 'Resigned', test: 'Test account' };
export const isEmployeeStatus = (value: string): value is EmployeeStatus => EMPLOYEE_STATUSES.some(status => status === value);

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = { transfer: 'Bank transfer', cash: 'Cash' };
export const PAY_BASIS_LABEL: Record<PayBasis, string> = { monthly: 'Monthly salary', daily: 'Daily rate' };
export const TAX_RESIDENCY_LABEL: Record<TaxResidency, string> = { resident: 'Resident', non_resident: 'Non-resident' };
export const TAX_CATEGORY_LABEL: Record<TaxCategory, string> = {
  single: 'Single', married_spouse_not_working: 'Married, spouse not working', married_spouse_working: 'Married, spouse working',
};

export const POSITIONS = ['employee', 'leader'] as const;
export type Position = (typeof POSITIONS)[number];
export const POSITION_LABEL: Record<Position, string> = { employee: 'Employee', leader: 'Leader' };

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date.');
const text = (max: number) => z.string().trim().max(max).transform(v => v || null).nullable();
const sen = z.int().min(0).max(100_000_000);

export const employeeInput = z.object({
  position: z.enum(POSITIONS),
  nationality: text(40),
  joinDate: day.nullable(),
  status: z.enum(EMPLOYEE_STATUSES),
  resignedAt: day.nullable(),
  payBasis: z.enum(PAY_BASES),
  basicSalarySen: sen,
  dailyRateSen: sen,
  workingDaysPerMonth: z.int().min(1).max(31),
  workingHoursPerDay: z.number().gt(0).max(24),
  otMultiplier: z.number().min(1).max(5),
  leaderAllowanceSen: sen,
  efficiencyAllowanceSen: sen,
  efficiencyThresholdPct: z.number().min(0).max(200),
  paymentMethod: z.enum(PAYMENT_METHODS),
  bankName: z.enum(MALAYSIAN_BANKS).nullable(),
  bankAccount: z.string().trim().regex(/^[0-9 -]{0,30}$/, 'Digits only.').transform(v => v.replace(/\D/g, '') || null).nullable(),
  epfEnabled: z.boolean(),
  socsoEnabled: z.boolean(),
  eisEnabled: z.boolean(),
  pcbEnabled: z.boolean(),
  taxResidency: z.enum(TAX_RESIDENCIES).nullable(),
  taxCategory: z.enum(TAX_CATEGORIES).nullable(),
  taxChildReliefSen: sen.nullable(),
  annualLeaveDays: z.int().min(0).max(60).nullable(),
  medicalLeaveDays: z.int().min(0).max(60).nullable(),
}).refine(e => e.status !== 'resigned' || !!e.resignedAt, { path: ['resignedAt'], message: 'Give the last working day.' });
export type EmployeeInput = z.infer<typeof employeeInput>;

export interface Employee extends EmployeeInput {
  id: string | null;
  cleanerId: string | null;
  technicianId: string | null;
  renovatorId: string | null;
  brandId: number | null;
  brandName: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  employeeId: string | null;
  isActive: boolean;
  cleanerActive: boolean;
  technicianActive: boolean;
  userId: string | null;
}

export const EMPLOYEE_DEFAULTS: EmployeeInput = {
  position: 'employee', nationality: null, joinDate: null, status: 'active', resignedAt: null,
  payBasis: 'monthly', basicSalarySen: 0, dailyRateSen: 0, workingDaysPerMonth: 26, workingHoursPerDay: 8, otMultiplier: 1.5,
  leaderAllowanceSen: 0, efficiencyAllowanceSen: 0, efficiencyThresholdPct: 100,
  paymentMethod: 'transfer', bankName: null, bankAccount: null,
  epfEnabled: false, socsoEnabled: false, eisEnabled: false, pcbEnabled: false,
  taxResidency: null, taxCategory: null, taxChildReliefSen: null, annualLeaveDays: null, medicalLeaveDays: null,
};

export const DEPARTMENTS = ['cleaning', 'maintenance', 'renovation'] as const;
export type Department = (typeof DEPARTMENTS)[number];
export const RENOVATION_LABEL = 'Renovation';
export const DEPARTMENT_LABEL: Record<Department, string> = { cleaning: 'Cleaning', maintenance: 'Maintenance', renovation: RENOVATION_LABEL };

export const departmentOf = (person: Pick<Employee, 'cleanerId' | 'renovatorId'>): Department =>
  person.renovatorId ? 'renovation' : person.cleanerId ? 'cleaning' : 'maintenance';
export const renovationPersonInput = z.object({
  name: z.string().trim().min(1, 'Enter their name.').max(120),
  phone: text(40),
  brandId: z.int({ error: 'Pick The Conts or Dream Crafter.' }).positive('Pick The Conts or Dream Crafter.'),
});
export type RenovationPersonInput = z.infer<typeof renovationPersonInput>;
export interface RenovationBrand { id: number; name: string }
