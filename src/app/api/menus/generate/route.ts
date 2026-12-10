import { NextResponse } from "next/server";
import { parseWeekStart } from "@/lib/menus/week";
import { prisma } from "@/lib/prisma";
import { requireApiHousehold } from "@/lib/auth";
import {
  generateWeeklyMeals,
  ingredientNames,
  type GeneratedMeal,
  type LibraryRecipe,
} from "@/lib/menus/openai";
import { asPrepMode, parsePrepPlan } from "@/lib/menus/prep-plan";
import { z } from "zod";
import { Prisma, type Recipe } from "@prisma/client";

/** 14 recetas + plan del domingo pueden tardar bastante en OpenAI. */
export const maxDuration = 120;

const menuInclude = {
  meals: {
    orderBy: [{ dayOfWeek: "asc" }, { mealType: "asc" }],
  },
} satisfies Prisma.WeeklyMenuInclude;

function mealRow(
  weeklyMenuId: string,
  m: GeneratedMeal,
  recipesById: Map<string, Recipe>
): Prisma.MealCreateManyInput | null {
  if (m.kind === "recipe") {
    const r = recipesById.get(m.recipeId);
    if (!r) return null;
    return {
      weeklyMenuId,
      dayOfWeek: m.dayOfWeek,
      mealType: m.mealType,
      name: r.name,
      description: r.description,
      ingredients: r.ingredients as Prisma.InputJsonValue,
      steps: r.steps,
      servings: r.servings,
      difficulty: r.difficulty,
      tags: r.tags,
      imageUrl: r.imageUrl,
      prepMins: r.prepMins,
      cookMins: r.cookMins,
      estimatedMins: r.estimatedMins,
      isFavorite: true,
      recipeId: r.id,
      usesPrep: m.usesPrep,
    };
  }
  return {
    weeklyMenuId,
    dayOfWeek: m.dayOfWeek,
    mealType: m.mealType,
    name: m.name,
    description: m.description ?? null,
    ingredients: m.ingredients as Prisma.InputJsonValue,
    steps: m.steps,
    servings: m.servings,
    difficulty: m.difficulty,
    tags: m.tags,
    prepMins: m.prepMins ?? null,
    cookMins: m.cookMins ?? null,
    estimatedMins: m.estimatedMins ?? null,
    usesPrep: m.usesPrep,
    isCheat: m.isCheat ?? false,
  };
}

/** Recetas menos usadas primero; desempata al azar para que la rotación varíe. */
function rotationOrder(recipes: Recipe[]) {
  return recipes
    .map((r) => ({ r, tie: Math.random() }))
    .sort((a, b) => {
      const at = a.r.lastUsedAt?.getTime() ?? 0;
      const bt = b.r.lastUsedAt?.getTime() ?? 0;
      if (at !== bt) return at - bt;
      if (a.r.timesUsed !== b.r.timesUsed) return a.r.timesUsed - b.r.timesUsed;
      return a.tie - b.tie;
    })
    .map((x) => x.r);
}

function toLibrary(recipes: Recipe[]): LibraryRecipe[] {
  return recipes.map((r) => ({
    id: r.id,
    name: r.name,
    estimatedMins: r.estimatedMins,
    tags: r.tags,
    mainIngredients: ingredientNames(r.ingredients),
  }));
}

export async function GET(request: Request) {
  const { ctx, error } = await requireApiHousehold();
  if (error || !ctx) return error!;

  const { searchParams } = new URL(request.url);
  const weekParam = searchParams.get("weekStart");
  const weekStart = parseWeekStart(weekParam);

  const menu = await prisma.weeklyMenu.findUnique({
    where: {
      householdId_weekStart: {
        householdId: ctx.household.id,
        weekStart,
      },
    },
    include: menuInclude,
  });

  return NextResponse.json({ menu, weekStart });
}

export async function POST(request: Request) {
  const { ctx, error } = await requireApiHousehold();
  if (error || !ctx) return error!;

  const schema = z.object({
    weekStart: z.string().optional(),
    days: z.array(z.number().int().min(0).max(6)).optional(),
    mealId: z.string().min(1).optional(),
  });
  const body = schema.safeParse(await request.json().catch(() => ({})));
  if (!body.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const weekStart = parseWeekStart(body.data.weekStart);
  const days = body.data.days;
  const mealId = body.data.mealId;

  const [prefs, allRecipes, currentMenu] = await Promise.all([
    prisma.menuPreference.findMany({
      where: { userId: { in: ctx.members.map((m) => m.userId) } },
      include: { user: { select: { name: true } } },
    }),
    prisma.recipe.findMany({ where: { householdId: ctx.household.id } }),
    prisma.weeklyMenu.findUnique({
      where: {
        householdId_weekStart: { householdId: ctx.household.id, weekStart },
      },
      include: {
        meals: {
          select: {
            id: true,
            name: true,
            dayOfWeek: true,
            recipeId: true,
            ingredients: true,
          },
        },
      },
    }),
  ]);

  const preferenceInputs =
    prefs.length > 0
      ? prefs.map((p) => ({
          name: p.user.name,
          allergies: p.allergies,
          dislikes: p.dislikes,
          goal: p.goal,
          mealsPerWeek: p.mealsPerWeek,
          extraNotes: p.extraNotes,
          weekdayMaxMins: p.weekdayMaxMins,
          weeklyBudgetEuros: p.weeklyBudgetEuros,
          equipment: p.equipment,
          prepMode: asPrepMode(p.prepMode),
          newMealsPercent: p.newMealsPercent,
        }))
      : ctx.members.map((m) => ({
          name: m.user.name,
          allergies: [] as string[],
          dislikes: [] as string[],
          goal: "equilibrado",
          mealsPerWeek: 14,
          extraNotes: null as string | null,
          weekdayMaxMins: 25,
          weeklyBudgetEuros: null as number | null,
          equipment: [] as string[],
          prepMode: "bases" as const,
          newMealsPercent: 30,
        }));

  const recipesById = new Map(allRecipes.map((r) => [r.id, r]));
  const existingPrep = parsePrepPlan(currentMenu?.prepPlan);

  /** Marca las recetas del recetario como usadas esta semana. */
  async function markUsed(tx: Prisma.TransactionClient, meals: GeneratedMeal[]) {
    const ids = meals
      .filter((m): m is Extract<GeneratedMeal, { kind: "recipe" }> => m.kind === "recipe")
      .map((m) => m.recipeId);
    if (!ids.length) return;
    await tx.recipe.updateMany({
      where: { id: { in: ids }, householdId: ctx!.household.id },
      data: { lastUsedAt: new Date(), timesUsed: { increment: 1 } },
    });
  }

  // —— Sustituir un solo plato ——
  if (mealId) {
    const existing = await prisma.meal.findFirst({
      where: {
        id: mealId,
        weeklyMenu: { householdId: ctx.household.id },
      },
      include: {
        weeklyMenu: {
          include: {
            meals: { select: { id: true, name: true, recipeId: true } },
          },
        },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: "Plato no encontrado" }, { status: 404 });
    }

    const others = existing.weeklyMenu.meals.filter((m) => m.id !== existing.id);
    const inWeek = new Set(
      [...others.map((m) => m.recipeId), existing.recipeId].filter(Boolean)
    );
    const inWeekNames = new Set(
      [...others.map((m) => m.name), existing.name].map((n) => n.toLowerCase())
    );
    const candidates = rotationOrder(
      allRecipes.filter(
        (r) => !inWeek.has(r.id) && !inWeekNames.has(r.name.toLowerCase())
      )
    ).slice(0, 8);

    let generated;
    try {
      generated = await generateWeeklyMeals({
        prefs: preferenceInputs,
        library: toLibrary(candidates),
        existingPrep: parsePrepPlan(existing.weeklyMenu.prepPlan),
        replace: {
          dayOfWeek: existing.dayOfWeek,
          mealType: existing.mealType,
          avoidName: existing.name,
          otherMealNames: others.map((m) => m.name),
        },
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Error generando plato";
      return NextResponse.json({ error: message }, { status: 502 });
    }

    const replacement = generated.meals[0];
    const row = replacement
      ? mealRow(existing.weeklyMenuId, replacement, recipesById)
      : null;
    if (!replacement || !row) {
      return NextResponse.json(
        { error: "No se pudo generar el plato" },
        { status: 502 }
      );
    }

    const menu = await prisma.$transaction(async (tx) => {
      await tx.meal.delete({ where: { id: existing.id } });
      await tx.meal.create({ data: row });
      await markUsed(tx, [replacement]);
      return tx.weeklyMenu.findUnique({
        where: { id: existing.weeklyMenuId },
        include: menuInclude,
      });
    });

    const newMeal = menu?.meals.find(
      (m) =>
        m.dayOfWeek === existing.dayOfWeek && m.mealType === existing.mealType
    );

    return NextResponse.json({
      menu,
      replacedMealId: newMeal?.id ?? null,
      needsImages: !newMeal?.imageUrl,
    });
  }

  // —— Semana o día(s) ——
  const keptMeals = days?.length
    ? (currentMenu?.meals ?? []).filter((m) => !days.includes(m.dayOfWeek))
    : [];
  const keptRecipeIds = new Set(keptMeals.map((m) => m.recipeId).filter(Boolean));
  const keptNames = new Set(keptMeals.map((m) => m.name.toLowerCase()));
  const candidates = rotationOrder(
    allRecipes.filter(
      (r) => !keptRecipeIds.has(r.id) && !keptNames.has(r.name.toLowerCase())
    )
  ).slice(0, 24);

  let result;
  try {
    result = await generateWeeklyMeals({
      prefs: preferenceInputs,
      days,
      library: toLibrary(candidates),
      existingPrep: days?.length ? existingPrep : null,
      weekIngredients: Array.from(
        new Set(keptMeals.flatMap((m) => ingredientNames(m.ingredients, 50)))
      ),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Error generando menú";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  const rows = result.meals
    .map((m) => ({ m, row: mealRow("", m, recipesById) }))
    .filter((x): x is { m: GeneratedMeal; row: Prisma.MealCreateManyInput } => x.row != null);

  const menu = await prisma.$transaction(async (tx) => {
    const weekly = await tx.weeklyMenu.upsert({
      where: {
        householdId_weekStart: {
          householdId: ctx.household.id,
          weekStart,
        },
      },
      create: {
        householdId: ctx.household.id,
        weekStart,
        prepPlan: result.prepPlan
          ? (result.prepPlan as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
      },
      // Semana completa: el plan del domingo se sustituye (o se quita si no hay batch)
      update: days?.length
        ? {}
        : {
            prepPlan: result.prepPlan
              ? (result.prepPlan as unknown as Prisma.InputJsonValue)
              : Prisma.DbNull,
          },
    });

    await tx.meal.deleteMany({
      where: days?.length
        ? { weeklyMenuId: weekly.id, dayOfWeek: { in: days } }
        : { weeklyMenuId: weekly.id },
    });

    await tx.meal.createMany({
      data: rows.map(({ row }) => ({ ...row, weeklyMenuId: weekly.id })),
    });
    await markUsed(
      tx,
      rows.map(({ m }) => m)
    );

    return tx.weeklyMenu.findUnique({
      where: { id: weekly.id },
      include: menuInclude,
    });
  });

  return NextResponse.json({
    menu,
    needsImages: menu?.meals.some((m) => !m.imageUrl) ?? false,
  });
}
