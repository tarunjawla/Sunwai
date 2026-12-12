/** What staff can choose from. Keep in sync with DEPARTMENT_KEYS in backend/src/assistant/departments.ts. */
export const DEPARTMENTS = {
  nhai: "NHAI (national highways)",
  pwd: "PWD (main roads)",
  water: "Water department",
  electricity: "Electricity company",
  municipal: "Nagar Nigam",
  undecided: "Not decided",
} as const;

export type DepartmentKey = keyof typeof DEPARTMENTS;
export const DEPARTMENT_KEYS = Object.keys(DEPARTMENTS) as DepartmentKey[];
