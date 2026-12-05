import type { Prisma } from "@prisma/client";

/** Cómo cocina el hogar: cada día, bases el domingo o todos los platos el domingo. */
export type PrepMode = "ninguna" | "bases" | "todo";

export function asPrepMode(raw: string | null | undefined): PrepMode {
  return raw === "ninguna" || raw === "todo" ? raw : "bases";
}

/** Plato que se deja cocinado el domingo (modo "todo"). */
export type PrepDish = {
  dayOfWeek: number;
  mealType: "DESAYUNO" | "COMIDA" | "CENA";
  /** Dónde se guarda hasta el día de comerlo */
  storage: "nevera" | "congelador";
  /** Cómo terminarlo o recalentarlo ese día */
  reheat: string | null;
};

/** Preparación del domingo: bases para montar platos o la semana entera cocinada. */
export type PrepPlan = {
  /** "bases" (por defecto en planes antiguos) o "todo" */
  mode?: "bases" | "todo";
  totalMins: number;
  bases: {
    name: string;
    howTo: string | null;
    keepsDays: number | null;
    /** Ingredientes de la base para toda la semana (van a la lista de la compra) */
    ingredients?: unknown[];
  }[];
  /** Modo "todo": qué platos se dejan hechos y cómo se guardan */
  dishes?: PrepDish[];
  steps: string[];
};

/** Lee el JSON guardado en WeeklyMenu.prepPlan (null si no hay o es inválido). */
export function parsePrepPlan(
  value: Prisma.JsonValue | null | undefined
): PrepPlan | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Partial<PrepPlan>;
  if (!Array.isArray(v.steps)) return null;
  return {
    ...(value as unknown as PrepPlan),
    bases: Array.isArray(v.bases) ? v.bases : [],
  };
}
