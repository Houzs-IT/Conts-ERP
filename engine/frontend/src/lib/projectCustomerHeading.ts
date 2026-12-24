export function projectCustomerHeading(project: string | null | undefined, customer: string | null | undefined): string {
  const p = project?.trim();
  const c = customer?.trim();
  if (p) return c ? `${p} - ${c}` : p;
  return c ? `No project - ${c}` : 'No project, no customer';
}

export const PROJECT_GROUP_KEY = 'projectGroup';
export const PROJECT_GROUP = { key: PROJECT_GROUP_KEY } as const;
