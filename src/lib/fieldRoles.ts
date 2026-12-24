export const isFieldRole = (role: string | undefined): boolean =>
  role === 'housekeeper' || role === 'technician' || role === 'renovator';
