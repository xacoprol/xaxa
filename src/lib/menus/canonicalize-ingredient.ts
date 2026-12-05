/**
 * Unifica nombres de compra para no duplicar variantes
 * (arroz integral / cocido) y marcar legumbres de bote.
 */
export function canonicalizeIngredientName(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return trimmed;

  const lower = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  // Arroz integral (crudo o ya cocido → misma línea de compra: seco)
  if (
    /\barroz\b/.test(lower) &&
    /\bintegral\b/.test(lower) &&
    !/\b(basmati|vaporizado|blanco)\b/.test(lower)
  ) {
    return "Arroz integral";
  }

  // Garbanzos: siempre bote (guarnición)
  if (/\bgarbanzo/.test(lower)) {
    return "Garbanzos cocidos (bote)";
  }
  // Lentejas: bote solo si ya vienen cocidas; en seco se dejan para guisos
  if (/\blenteja/.test(lower)) {
    if (/\b(seco|secas)\b/.test(lower)) return "Lentejas";
    if (/\b(bote|cocid)/.test(lower)) return "Lentejas cocidas (bote)";
    return "Lentejas";
  }
  // Alubias de guarnición → bote; en seco si lo indica
  if (/\b(alubia|judia|frijol)/.test(lower)) {
    if (/\b(seco|secas)\b/.test(lower)) return "Alubias";
    return "Alubias cocidas (bote)";
  }

  // Capitalizar suave para display
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}
