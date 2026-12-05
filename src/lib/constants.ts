/** Pantalla de inicio de la app (de momento solo Menús). */
export const HOME_PATH = "/menus";

/** Secciones ocultas por ahora: redirigen a HOME_PATH (el código sigue ahí). */
export const HIDDEN_SECTIONS = ["/dashboard", "/gastos", "/hipoteca"];

export const MODULE_ACCENTS = {
  expenses: {
    name: "Gastos",
    color: "teal",
    bg: "bg-teal",
    bgSoft: "bg-teal-50",
    text: "text-teal-700",
    border: "border-teal-200",
    ring: "ring-teal",
    hex: "#08a080",
  },
  menus: {
    name: "Menús",
    color: "amber",
    bg: "bg-amber-500",
    bgSoft: "bg-amber-50",
    text: "text-amber-700",
    border: "border-amber-200",
    ring: "ring-amber-500",
    hex: "#d97706",
  },
  mortgage: {
    name: "Hipoteca",
    color: "sky",
    bg: "bg-sky-500",
    bgSoft: "bg-sky-50",
    text: "text-sky-700",
    border: "border-sky-200",
    ring: "ring-sky-500",
    hex: "#3b82c4",
  },
  hucha: {
    name: "Hucha",
    color: "amber",
    bg: "bg-amber-500",
    bgSoft: "bg-amber-50",
    text: "text-amber-800",
    border: "border-amber-200",
    ring: "ring-amber-400",
    hex: "#e8a317",
  },
} as const;

export const DEFAULT_CATEGORIES = [
  { name: "Supermercado", color: "#08a080" },
  { name: "Restaurantes", color: "#d97706" },
  { name: "Transporte", color: "#3b82c4" },
  { name: "Hogar", color: "#7c3aed" },
  { name: "Ocio", color: "#db2777" },
  { name: "Salud", color: "#dc2626" },
  { name: "Otros", color: "#57534e" },
] as const;

export const DAY_LABELS = [
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
  "Domingo",
] as const;

/** Índice Mon=0…Sun=6 en hora local. */
export function mondayBasedDayIndex(date = new Date()): number {
  const js = date.getDay(); // 0=Sun
  return js === 0 ? 6 : js - 1;
}
