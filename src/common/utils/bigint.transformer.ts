import { ValueTransformer } from 'typeorm';

// Le driver PG renvoie les BIGINT en string : on convertit en number côté TS
export const bigintTransformer: ValueTransformer = {
  to: (value?: number) =>
    value === undefined || value === null ? value : String(value),
  from: (value?: string) =>
    value === undefined || value === null ? value : Number(value),
};
