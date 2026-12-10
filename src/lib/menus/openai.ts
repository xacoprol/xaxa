import OpenAI from "openai";
import { z } from "zod";
import { aggregateQuantities } from "@/lib/menus/aggregate-quantities";
import { canonicalizeIngredientName } from "@/lib/menus/canonicalize-ingredient";
import type { PrepDish, PrepMode, PrepPlan } from "@/lib/menus/prep-plan";

type MealTypeName = "DESAYUNO" | "COMIDA" | "CENA";

const ingredientSchema = z.union([
  z.string(),
  z.object({
    name: z.string(),
    quantity: z.union([z.string(), z.number()]).optional().nullable(),
    unit: z.string().optional().nullable(),
  }),
]);

/** Plato tal y como lo devuelve el modelo: o referencia al recetario o receta nueva. */
const rawMealSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  mealType: z.enum(["DESAYUNO", "COMIDA", "CENA"]),
  recipeRef: z.string().optional().nullable(),
  name: z.string().min(2),
  description: z.string().optional().nullable(),
  ingredients: z.array(ingredientSchema).optional().nullable(),
  steps: z.array(z.string()).optional().nullable(),
  servings: z.number().int().positive().optional().nullable(),
  difficulty: z.enum(["FACIL", "MEDIA", "ELABORADA"]).optional().nullable(),
  tags: z.array(z.string()).optional().nullable(),
  prepMins: z.number().int().nonnegative().optional().nullable(),
  cookMins: z.number().int().nonnegative().optional().nullable(),
  estimatedMins: z.number().int().positive().optional().nullable(),
  usesPrep: z.array(z.string()).optional().nullable(),
});

const prepPlanSchema = z.object({
  totalMins: z.number().int().positive(),
  bases: z
    .array(
      z.object({
        name: z.string().min(2),
        howTo: z.string().optional().nullable(),
        keepsDays: z.number().int().positive().optional().nullable(),
        ingredients: z.array(ingredientSchema).optional().nullable(),
      })
    )
    .optional()
    .nullable(),
  dishes: z
    .array(
      z.object({
        dayOfWeek: z.number().int().min(0).max(6),
        mealType: z.enum(["DESAYUNO", "COMIDA", "CENA"]),
        storage: z.string().optional().nullable(),
        reheat: z.string().optional().nullable(),
      })
    )
    .optional()
    .nullable(),
  steps: z.array(z.string()).min(1),
});

const responseSchema = z.object({
  meals: z.array(rawMealSchema),
  prepPlan: prepPlanSchema.optional().nullable(),
});

export type { PrepPlan };

/** Plato nuevo inventado por la IA. */
export type GeneratedNewMeal = {
  kind: "new";
  dayOfWeek: number;
  mealType: MealTypeName;
  name: string;
  description?: string;
  ingredients: unknown[];
  steps: string[];
  servings: number;
  difficulty: "FACIL" | "MEDIA" | "ELABORADA";
  tags: string[];
  prepMins?: number;
  cookMins?: number;
  estimatedMins?: number;
  usesPrep: string[];
  isCheat?: boolean;
};

/** Plato sacado del recetario del hogar (se rellena con la receta guardada). */
export type GeneratedRecipeMeal = {
  kind: "recipe";
  dayOfWeek: number;
  mealType: MealTypeName;
  recipeId: string;
  usesPrep: string[];
};

export type GeneratedMeal = GeneratedNewMeal | GeneratedRecipeMeal;

export type PreferenceInput = {
  name: string;
  allergies: string[];
  dislikes: string[];
  goal: string | null;
  mealsPerWeek: number;
  extraNotes: string | null;
  weekdayMaxMins: number;
  /** Tope de compra semanal en €; null = sin límite */
  weeklyBudgetEuros: number | null;
  equipment: string[];
  prepMode: PrepMode;
  newMealsPercent: number;
};

/** Receta del recetario que se ofrece al modelo para rotar. */
export type LibraryRecipe = {
  id: string;
  name: string;
  estimatedMins: number | null;
  tags: string[];
  mainIngredients: string[];
};

export type MealSlotReplace = {
  dayOfWeek: number;
  mealType: MealTypeName;
  avoidName?: string;
  otherMealNames?: string[];
};

export type GenerateOptions = {
  prefs: PreferenceInput[];
  /** Solo estos días (regenerar día). Sin valor = semana completa. */
  days?: number[];
  /** Sustituir un único plato. */
  replace?: MealSlotReplace;
  /** Candidatas del recetario (ya ordenadas: menos usadas primero). */
  library: LibraryRecipe[];
  /** Preparación del domingo ya existente (regenerar día / plato). */
  existingPrep?: PrepPlan | null;
  /** Ingredientes que ya usan los otros platos de la semana. */
  weekIngredients?: string[];
};

export type GenerateResult = {
  meals: GeneratedMeal[];
  /** Solo se devuelve al generar la semana completa con batch cooking. */
  prepPlan: PrepPlan | null;
};

/** Básicos de despensa que no cuentan para el límite de ingredientes. */
const PANTRY_BASICS = [
  "aceite de oliva",
  "sal",
  "pimienta",
  "ajo",
  "vinagre",
  "especias secas",
];

export type HouseholdRules = {
  weekdayMaxMins: number;
  weekendMaxMins: number;
  equipment: string[];
  prepMode: PrepMode;
  newMealsPercent: number;
  mealsPerWeek: number;
  /** Tope de compra semanal (€); null = sin límite */
  weeklyBudgetEuros: number | null;
};

/** Junta las preferencias de los miembros en unas reglas comunes para el hogar. */
export function combineRules(prefs: PreferenceInput[]): HouseholdRules {
  if (prefs.length === 0) {
    return {
      weekdayMaxMins: 25,
      weekendMaxMins: 45,
      equipment: [],
      prepMode: "bases",
      newMealsPercent: 30,
      mealsPerWeek: 14,
      weeklyBudgetEuros: null,
    };
  }
  const weekdayMaxMins = Math.max(
    10,
    Math.min(...prefs.map((p) => p.weekdayMaxMins))
  );
  const equipment = Array.from(
    new Set(prefs.flatMap((p) => p.equipment.map((e) => e.trim())).filter(Boolean))
  );
  const budgets = prefs
    .map((p) => p.weeklyBudgetEuros)
    .filter((n): n is number => n != null && n > 0);
  return {
    weekdayMaxMins,
    weekendMaxMins: weekdayMaxMins + 20,
    equipment,
    // Si alguien quiere cocinar el domingo, manda la opción con más preparación
    prepMode: prefs.some((p) => p.prepMode === "todo")
      ? "todo"
      : prefs.some((p) => p.prepMode === "bases")
        ? "bases"
        : "ninguna",
    newMealsPercent: Math.round(
      prefs.reduce((s, p) => s + p.newMealsPercent, 0) / prefs.length
    ),
    mealsPerWeek: Math.round(
      prefs.reduce((s, p) => s + p.mealsPerWeek, 0) / prefs.length
    ),
    // El tope más bajo manda (el más restrictivo del hogar)
    weeklyBudgetEuros: budgets.length ? Math.min(...budgets) : null,
  };
}

/** Qué tipos de comida y qué días cubre el hogar. */
export function resolveSlots(
  mealsPerWeek: number,
  days?: number[]
): { types: MealTypeName[]; days: number[] } {
  let types: MealTypeName[];
  let allowedDays = [0, 1, 2, 3, 4, 5, 6];
  if (mealsPerWeek >= 18) {
    types = ["DESAYUNO", "COMIDA", "CENA"];
  } else if (mealsPerWeek <= 11) {
    types = ["COMIDA", "CENA"];
    allowedDays = [0, 1, 2, 3, 4];
  } else {
    types = ["COMIDA", "CENA"];
  }
  const target = days?.length
    ? days.filter((d) => allowedDays.includes(d))
    : allowedDays;
  return { types, days: target.length ? target : allowedDays };
}

/** Nº de platos que deben salir del recetario. */
export function reuseCountFor(
  slotCount: number,
  newMealsPercent: number,
  available: number
) {
  const wanted = Math.round(slotCount * (1 - newMealsPercent / 100));
  return Math.max(0, Math.min(wanted, available));
}

const DAY_NAMES = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

function buildPrompt(opts: GenerateOptions, rules: HouseholdRules, reuseCount: number) {
  const { prefs, replace, library, existingPrep, weekIngredients } = opts;

  const prefsBlock = prefs
    .map(
      (p) =>
        `- ${p.name}: alergias=[${p.allergies.join(", ") || "ninguna"}], no gusta=[${
          p.dislikes.join(", ") || "—"
        }], objetivo=${p.goal || "equilibrado"}, notas=${p.extraNotes || "—"}`
    )
    .join("\n");

  const slots = resolveSlots(rules.mealsPerWeek, opts.days);
  const slotCount = replace ? 1 : slots.days.length * slots.types.length;
  const fullWeek = !replace && !opts.days?.length;
  const wantPrep = fullWeek && rules.prepMode === "bases";
  const wantAllSunday = fullWeek && rules.prepMode === "todo";
  const sundayDays = slots.days.filter((d) => d <= 4);
  const ingredientBudget = Math.round(
    rules.weeklyBudgetEuros != null && rules.weeklyBudgetEuros <= 50
      ? 8 + slotCount * 0.85
      : 10 + slotCount * 1.1
  );

  const scope = replace
    ? `Genera EXACTAMENTE 1 plato: dayOfWeek=${replace.dayOfWeek} (${DAY_NAMES[replace.dayOfWeek]}), mealType="${replace.mealType}".`
    : `Genera ${slotCount} platos: días ${slots.days
        .map((d) => `${d}=${DAY_NAMES[d]}`)
        .join(", ")}; en cada día los tipos ${slots.types.join(", ")}. Un plato por hueco, sin huecos vacíos.`;

  const libraryBlock = library.length
    ? `Recetario del hogar (platos que ya les gustan y saben hacer):\n${library
        .map(
          (r, i) =>
            `R${i + 1}: ${r.name}${r.estimatedMins ? ` (${r.estimatedMins} min)` : ""}${
              r.mainIngredients.length ? ` — ${r.mainIngredients.join(", ")}` : ""
            }`
        )
        .join("\n")}`
    : "";

  const libraryRule = replace
    ? library.length
      ? `- Si alguna receta del recetario encaja en este hueco y es distinta del plato a sustituir, úsala poniendo "recipeRef": "R<n>" (solo dayOfWeek, mealType, recipeRef y name). Si ninguna encaja, inventa una receta nueva.`
      : ""
    : reuseCount > 0
      ? `- Usa EXACTAMENTE ${reuseCount} recetas del recetario (cada una como mucho una vez), indicando "recipeRef": "R<n>". Para esas solo escribe dayOfWeek, mealType, recipeRef y name (sin ingredientes ni pasos). Colócalas donde encajen por tiempo (las más largas en fin de semana). El resto (${slotCount - reuseCount}) son recetas nuevas.`
      : `- Todas las recetas son nuevas (no hay recetario todavía).`;

  const equipmentRule = rules.equipment.length
    ? `- Aparatos disponibles: ${rules.equipment.join(", ")}, además de fuego/vitro con sartén y cazo. No uses ningún otro aparato.`
    : "";

  const prepRule = wantAllSunday
    ? `- TODO SE COCINA EL DOMINGO: los platos de lunes a viernes (días ${sundayDays.join(", ")}) se cocinan TODOS el domingo antes de la semana, en una sesión de 2–3 horas, y se guardan en táperes. Elige platos que aguanten bien hechos y recalentados: guisos, legumbres, al horno, cremas, albóndigas, currys, arroces y pastas tipo ensalada, pescado al horno. Evita fritos, huevos a la plancha y ensaladas de hoja ya aliñadas (aliño aparte).
- Para ahorrar tiempo puedes repetir hasta 2 platos cocinando ración doble (en días no seguidos).
- En esos platos: "steps" es la receta completa (para cocinarla el domingo), "prepMins"/"cookMins" el tiempo real de cocinarla y "estimatedMins" SOLO lo que se tarda en recalentar o terminar ese día (≤ 10).
- Devuelve "prepPlan" con "mode": "todo", "totalMins" de la sesión completa, "dishes" con un elemento por cada plato de lunes a viernes { dayOfWeek, mealType, storage: "nevera" | "congelador", reheat: "1 frase de cómo recalentarlo o terminarlo" } (lunes a miércoles en nevera; jueves y viernes en congelador si el plato congela bien) y "steps": la sesión del domingo en orden eficiente (primero lo que va al horno o tarda más, varias cosas en paralelo, al final enfriar, envasar y etiquetar). Cada paso empieza indicando el plato o platos entre corchetes, p.ej. "[Lentejas] Sofríe…".
- Sábado y domingo se cocina en el momento.`
    : wantPrep
    ? `- PREPARACIÓN DEL DOMINGO: diseña "prepPlan" para hacer el domingo antes de la semana en 60–100 min. 3–5 bases que aguanten en nevera hasta el jueves (o se congelen): p.ej. legumbre o cereal cocido, proteína al horno/airfryer, verduras asadas, una salsa o aliño, una crema. "steps" en orden y aprovechando tiempos (mientras se hace el horno, cuece el arroz…).
- Cada base lleva sus "ingredients" con la cantidad TOTAL para todos los platos que la usan.
- De lunes a jueves, la mayoría de platos nuevos deben salir de esas bases: indica en "usesPrep" el nombre EXACTO de las bases que usa, y escribe los pasos partiendo de la base ya hecha ("Calienta 2 raciones del pollo asado del domingo…"). En esos platos estimatedMins es solo el montaje y sus "ingredients" son SOLO lo que se añade (no repitas lo que ya va en la base).`
    : existingPrep?.bases.length
      ? `- Esta semana ya hay preparadas estas bases: ${existingPrep.bases
          .map((b) => `«${b.name}»`)
          .join(", ")}. Si el plato es de lunes a jueves, aprovéchalas cuando tenga sentido indicándolo en "usesPrep" con el nombre exacto. No devuelvas prepPlan.`
      : `- No devuelvas prepPlan.`;

  const ingredientRule = fullWeek
    ? `- Como mucho ${ingredientBudget} ingredientes distintos en toda la semana (sin contar ${PANTRY_BASICS.join(", ")}). Reutiliza ingredientes entre platos: un pollo para dos platos, una bolsa de espinacas para tres, la misma lata de garbanzos en dos recetas.`
    : weekIngredients?.length
      ? `- Prioriza ingredientes que ya se compran esta semana: ${weekIngredients.slice(0, 40).join(", ")}. Añade como mucho 3 ingredientes nuevos.`
      : "";

  const avoidBlock = replace
    ? [
        replace.avoidName
          ? `NO repitas «${replace.avoidName}» ni una variante casi idéntica; propón algo claramente distinto.`
          : "",
        replace.otherMealNames?.length
          ? `Ya están en la semana (no los repitas): ${replace.otherMealNames.join(", ")}.`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  return `Planificas la comida de un hogar español con MUY poco tiempo, que suele acabar pidiendo comida o tirando de hamburguesa y patatas congeladas. Objetivo: que cocinar en casa sea más fácil que pedir, y que se coma sano y rico.

Miembros:
${prefsBlock}

${scope}
${libraryBlock}
${avoidBlock}

Responde ÚNICAMENTE con JSON válido (sin markdown):
{
  "meals": [
    {
      "dayOfWeek": 0,
      "mealType": ${slots.types.map((t) => `"${t}"`).join(" | ")},
      "recipeRef": "R1 (solo si es del recetario; si no, omítelo)",
      "name": "nombre del plato",
      "description": "1–2 frases: qué es y por qué apetece",
      "ingredients": [{ "name": "pechuga de pollo", "quantity": "300", "unit": "g" }],
      "steps": ["paso concreto 1", "paso 2", "paso 3"],
      "servings": 2,
      "difficulty": "FACIL" | "MEDIA",
      "tags": ["airfryer", "rápido"],
      "prepMins": 5,
      "cookMins": 10,
      "estimatedMins": 15,
      "usesPrep": ["nombre exacto de la base"]
    }
  ]${wantAllSunday ? `,
  "prepPlan": {
    "mode": "todo",
    "totalMins": 150,
    "dishes": [{ "dayOfWeek": 0, "mealType": "COMIDA", "storage": "nevera", "reheat": "3 min al microondas tapado" }],
    "steps": ["[Pollo al horno] Precalienta el horno…", "[Lentejas] Mientras, sofríe…"]
  }` : wantPrep ? `,
  "prepPlan": {
    "totalMins": 90,
    "bases": [{ "name": "Pollo asado desmigado", "howTo": "1 frase", "keepsDays": 4, "ingredients": [{ "name": "muslo de pollo", "quantity": "1", "unit": "kg" }] }],
    "steps": ["paso 1", "paso 2"]
  }` : ""}
}

Reglas estrictas:
- Evita alergias y alimentos que no gustan.
${wantAllSunday ? `- Sábado y domingo ≤ ${rules.weekendMaxMins} min por plato.` : `- De lunes a viernes cada plato ≤ ${rules.weekdayMaxMins} min en total (estimatedMins). Sábado y domingo ≤ ${rules.weekendMaxMins} min.`}
${equipmentRule}
${libraryRule}
${prepRule}
${ingredientRule}
- Ingredientes del supermercado español normal. Nombres en singular, genéricos y escritos siempre igual en toda la semana ("tomate", "pechuga de pollo", "garbanzos cocidos (bote)").
- Unifica variantes: no digas "arroz integral" y "arroz integral cocido" a la vez — usa siempre "arroz integral" (en seco). Si ya hay una base de arroz del domingo, en el plato no lo vuelvas a listar.
- Legumbres de guarnición o bowls: compra en BOTE ya cocidas — nombra "garbanzos cocidos (bote)", "lentejas cocidas (bote)", "alubias cocidas (bote)". Solo usa lentejas/garbanzos en seco si el plato principal ES un guiso de legumbre (p.ej. "lentejas estofadas" como plato del día).
- Incluye al menos un plato principal de lentejas o guiso de legumbre en la semana (comida o cena), además de las guarniciones en bote.
${
  rules.weeklyBudgetEuros != null
    ? `- PRESUPUESTO DE COMPRA: la lista de la semana debe poder hacerse por unos ${rules.weeklyBudgetEuros} € o menos (Mercadona/Lidl/Dia, 2 personas; sin contar el día trampa). Prioriza huevo, pollo, pavo, atún/sardinas en lata, pescado congelado barato, legumbres en bote, pasta, arroz, verdura de temporada y congelada. Evita solomillo, salmón fresco, marisco, frutos secos a granel, quesos premium y ultraprocesados caros. Reutiliza ingredientes con más fuerza (un pollo rinde 2–3 platos). Si usas el recetario, elige las recetas más económicas.`
    : ""
}
${
  !opts.replace && fullWeek
    ? `- DÍA TRAMPA: exactamente UNA cena de la semana (mejor viernes o sábado) con name exacto "Día trampa", tags ["trampa"], ingredients: [], steps: ["Libre: pedid o cocinad lo que os apetezca."], estimatedMins: 0. No pongas ingredientes de compra en ese hueco.`
    : ""
}
- Sano sin ser de dieta: verdura en casi todas las comidas, legumbre 2–3 veces por semana, pescado 2 veces, proteína magra, cereal integral cuando encaje. Valen versiones caseras y sanas de comida rápida (hamburguesa casera con ensalada, wraps, bowls, pizza sobre tortilla).
- Cenas más ligeras que las comidas.
- Recetas nuevas: 3–6 pasos cortos y accionables, dificultad FACIL o MEDIA (nunca ELABORADA), raciones 2.
- Variedad: no repitas el mismo plato en la semana${wantAllSunday ? " (salvo las raciones dobles permitidas)" : ""}.
${slots.types.includes("DESAYUNO") ? "- DESAYUNO: ≤ 10 min o preparado la noche antes.\n" : ""}- Solo usa estos mealType: ${slots.types.join(", ")}.`;
}

function extractJson(text: string) {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fence ? fence[1].trim() : trimmed;
  return JSON.parse(raw);
}

function parseRef(ref: string | null | undefined, library: LibraryRecipe[]) {
  if (!ref) return null;
  const m = ref.match(/R\s*(\d+)/i);
  if (!m) return null;
  return library[Number(m[1]) - 1] ?? null;
}

export async function generateWeeklyMeals(
  opts: GenerateOptions
): Promise<GenerateResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("Falta OPENAI_API_KEY");
  }

  const rules = combineRules(opts.prefs);
  const slots = resolveSlots(rules.mealsPerWeek, opts.days);
  const slotCount = opts.replace ? 1 : slots.days.length * slots.types.length;
  const reuseCount = opts.replace
    ? 0
    : reuseCountFor(slotCount, rules.newMealsPercent, opts.library.length);

  const openai = new OpenAI({ apiKey });
  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.7,
    max_tokens: 14000,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "Respondes solo JSON válido según el esquema pedido. Cocina casera, rápida y sana, en español de España.",
      },
      { role: "user", content: buildPrompt(opts, rules, reuseCount) },
    ],
  });

  const content = completion.choices[0]?.message?.content;
  if (!content) throw new Error("Respuesta vacía de OpenAI");

  const parsed = responseSchema.safeParse(extractJson(content));
  if (!parsed.success) {
    throw new Error("No se pudo parsear el menú generado");
  }

  const allowedTypes = new Set(slots.types);
  const allowedDays = new Set(opts.replace ? [opts.replace.dayOfWeek] : slots.days);
  const raw = parsed.data.prepPlan;
  const isFullWeek = !opts.replace && !opts.days?.length;
  let prepPlan: PrepPlan | null = null;
  if (raw && isFullWeek && rules.prepMode === "todo") {
    const dishes: PrepDish[] = (raw.dishes ?? [])
      .filter((d) => d.dayOfWeek <= 4 && allowedTypes.has(d.mealType))
      .map((d) => ({
        dayOfWeek: d.dayOfWeek,
        mealType: d.mealType,
        storage: d.storage === "congelador" ? "congelador" : "nevera",
        reheat: d.reheat?.trim() || null,
      }));
    prepPlan = {
      mode: "todo",
      totalMins: raw.totalMins,
      bases: [],
      dishes,
      steps: raw.steps,
    };
  } else if (raw?.bases?.length && isFullWeek && rules.prepMode === "bases") {
    prepPlan = {
      mode: "bases",
      totalMins: raw.totalMins,
      bases: raw.bases.map((b) => ({
        name: b.name.trim(),
        howTo: b.howTo?.trim() || null,
        keepsDays: b.keepsDays ?? null,
        ingredients: b.ingredients ?? [],
      })),
      steps: raw.steps,
    };
  }
  const baseNames = new Set(
    (prepPlan ?? opts.existingPrep)?.bases.map((b) => b.name.toLowerCase()) ?? []
  );

  const seenSlots = new Set<string>();
  const usedRecipes = new Set<string>();
  const meals: GeneratedMeal[] = [];

  for (const m of parsed.data.meals) {
    const dayOfWeek = opts.replace ? opts.replace.dayOfWeek : m.dayOfWeek;
    const mealType = opts.replace ? opts.replace.mealType : m.mealType;
    if (!opts.replace && (!allowedDays.has(dayOfWeek) || !allowedTypes.has(mealType))) {
      continue;
    }
    const slotKey = `${dayOfWeek}-${mealType}`;
    if (seenSlots.has(slotKey)) continue;

    // Solo bases que existan de verdad (nombre exacto, sin mayúsculas)
    const usesPrep = (m.usesPrep ?? []).filter((n) =>
      baseNames.has(n.trim().toLowerCase())
    );

    const fromLibrary = parseRef(m.recipeRef, opts.library);
    if (fromLibrary && !usedRecipes.has(fromLibrary.id)) {
      usedRecipes.add(fromLibrary.id);
      seenSlots.add(slotKey);
      meals.push({
        kind: "recipe",
        dayOfWeek,
        mealType,
        recipeId: fromLibrary.id,
        usesPrep,
      });
    } else {
      const tags = m.tags ?? [];
      const isCheat =
        tags.some((t) => /trampa/i.test(t)) ||
        /^d[ií]a\s+trampa$/i.test(m.name.trim());
      const ingredients = isCheat ? [] : (m.ingredients ?? []);
      const steps = (m.steps ?? []).filter((s) => s.trim());
      if (!isCheat && (ingredients.length === 0 || steps.length < 2)) continue;
      const prep = m.prepMins ?? undefined;
      const cook = m.cookMins ?? undefined;
      seenSlots.add(slotKey);
      meals.push({
        kind: "new",
        dayOfWeek,
        mealType,
        name: isCheat ? "Día trampa" : m.name,
        description: isCheat
          ? "Libre: pedid o cocinad lo que os apetezca."
          : m.description ?? undefined,
        ingredients,
        steps: isCheat
          ? steps.length
            ? steps
            : ["Libre: pedid o cocinad lo que os apetezca."]
          : steps,
        servings: m.servings ?? 2,
        difficulty: m.difficulty === "ELABORADA" ? "MEDIA" : (m.difficulty ?? "FACIL"),
        tags: isCheat
          ? Array.from(new Set([...tags, "trampa"]))
          : tags,
        prepMins: isCheat ? undefined : prep,
        cookMins: isCheat ? undefined : cook,
        estimatedMins: isCheat
          ? 0
          : m.estimatedMins ??
            (prep != null || cook != null ? (prep ?? 0) + (cook ?? 0) : undefined),
        usesPrep: isCheat ? [] : usesPrep,
        isCheat,
      });
    }
    if (opts.replace) break;
  }

  if (meals.length === 0) {
    throw new Error(
      opts.replace ? "No se generó el plato sustituto" : "No se generó ningún plato"
    );
  }

  return { meals, prepPlan };
}

/** Nombres de ingrediente de una receta guardada (para dar contexto al modelo). */
export function ingredientNames(ingredients: unknown, max = 4): string[] {
  if (!Array.isArray(ingredients)) return [];
  const out: string[] = [];
  for (const item of ingredients) {
    const name =
      typeof item === "string"
        ? item
        : item && typeof item === "object" && "name" in item
          ? String((item as { name: unknown }).name)
          : "";
    if (name.trim()) out.push(name.trim());
    if (out.length >= max) break;
  }
  return out;
}

export type ShoppingItem = {
  name: string;
  quantities: string[];
  /** Summed display, e.g. "400 g" or "0.4 kg" */
  totalQty: string | null;
  count: number;
};

export function buildShoppingList(
  ingredientsLists: unknown[]
): ShoppingItem[] {
  const map = new Map<string, ShoppingItem>();

  for (const list of ingredientsLists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      let name: string;
      let qty: string | null = null;

      if (typeof item === "string") {
        name = item.trim();
      } else if (item && typeof item === "object" && "name" in item) {
        const obj = item as {
          name: string;
          quantity?: string | number;
          unit?: string;
        };
        name = String(obj.name).trim();
        if (obj.quantity != null) {
          qty = `${obj.quantity}${obj.unit ? ` ${obj.unit}` : ""}`.trim();
        }
      } else {
        continue;
      }

      if (!name) continue;
      const displayName = canonicalizeIngredientName(name);
      const key = displayName.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        if (qty) existing.quantities.push(qty);
      } else {
        map.set(key, {
          name: displayName,
          quantities: qty ? [qty] : [],
          totalQty: null,
          count: 1,
        });
      }
    }
  }

  return Array.from(map.values())
    .map((item) => ({
      ...item,
      totalQty: aggregateQuantities(item.quantities),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}
