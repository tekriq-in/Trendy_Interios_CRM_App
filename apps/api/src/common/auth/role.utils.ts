export function isHrRole(roleName: string | undefined): boolean {
  const normalized = roleName?.trim().toLowerCase();
  return normalized === 'hr' || normalized === 'human resources' || normalized === 'human resource';
}
