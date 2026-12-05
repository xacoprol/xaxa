import type { Prisma } from "@prisma/client";

/** Preparación del domingo: bases que se cocinan una vez y se usan entre semana. */
export type PrepPlan = {
  totalMins: number;
  bases: {
    name: string;
    howTo: string | null;
    keepsDays: number | null;
    /** Ingredientes de la base para toda la semana (van a la lista de la compra) */
    ingredients?: unknown[];
  }[];
  steps: string[];
};

/** Lee el JSON guardado en WeeklyMenu.prepPlan (null si no hay o es inválido). */
export function parsePrepPlan(
  value: Prisma.JsonValue | null | undefined
): PrepPlan | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Partial<PrepPlan>;
  if (!Array.isArray(v.bases) || !Array.isArray(v.steps)) return null;
  return value as unknown as PrepPlan;
}
