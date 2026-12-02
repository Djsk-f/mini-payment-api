// un header HTTP peut être répété : on ne garde que la première valeur
export function firstHeader(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
