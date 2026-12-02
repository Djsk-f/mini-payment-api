import { QueryFailedError } from 'typeorm';

// 23505 = unique_violation (PostgreSQL)
export function isUniqueViolation(err: unknown): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const e = err as QueryFailedError & {
    code?: string;
    driverError?: { code?: string };
  };
  return e.code === '23505' || e.driverError?.code === '23505';
}
