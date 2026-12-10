import { requireHousehold } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { MenusView } from "@/components/menus/menus-view";
import { asPrepMode, parsePrepPlan } from "@/lib/menus/prep-plan";
import { currentWeekStart, nextWeekStart } from "@/lib/menus/week";

export default async function MenusPage({
  searchParams,
}: {
  searchParams: { week?: string };
}) {
  const { household, user } = await requireHousehold();
  const isNextWeek = searchParams.week === "next";
  const weekStart = isNextWeek ? nextWeekStart() : currentWeekStart();

  const [menu, preference, nextWeekMeals] = await Promise.all([
    prisma.weeklyMenu.findUnique({
      where: {
        householdId_weekStart: {
          householdId: household.id,
          weekStart,
        },
      },
      select: {
        prepPlan: true,
        meals: {
          orderBy: [{ dayOfWeek: "asc" }, { mealType: "asc" }],
          // Lista ligera: detalle (ingredientes/pasos) se carga al abrir
          select: {
            id: true,
            dayOfWeek: true,
            mealType: true,
            name: true,
            description: true,
            servings: true,
            difficulty: true,
            tags: true,
            imageUrl: true,
            prepMins: true,
            cookMins: true,
            estimatedMins: true,
            isFavorite: true,
            isCheat: true,
            recipeId: true,
            usesPrep: true,
          },
        },
      },
    }),
    prisma.menuPreference.findUnique({
      where: { userId: user.id },
      select: {
        allergies: true,
        dislikes: true,
        goal: true,
        mealsPerWeek: true,
        extraNotes: true,
        weekdayMaxMins: true,
        weeklyBudgetEuros: true,
        equipment: true,
        prepMode: true,
        newMealsPercent: true,
      },
    }),
    // ¿Hay ya menú para la semana que viene? (aviso del fin de semana)
    isNextWeek
      ? Promise.resolve(0)
      : prisma.meal.count({
          where: {
            weeklyMenu: { householdId: household.id, weekStart: nextWeekStart() },
          },
        }),
  ]);

  return (
    <MenusView
      weekStartIso={weekStart.toISOString()}
      isNextWeek={isNextWeek}
      nextWeekReady={isNextWeek || nextWeekMeals > 0}
      prepPlan={parsePrepPlan(menu?.prepPlan)}
      preferenceInitial={
        preference
          ? {
              allergies: preference.allergies,
              dislikes: preference.dislikes,
              goal: preference.goal,
              mealsPerWeek: preference.mealsPerWeek,
              extraNotes: preference.extraNotes,
              weekdayMaxMins: preference.weekdayMaxMins,
              weeklyBudgetEuros: preference.weeklyBudgetEuros,
              equipment: preference.equipment,
              prepMode: asPrepMode(preference.prepMode),
              newMealsPercent: preference.newMealsPercent,
            }
          : null
      }
      meals={(menu?.meals ?? []).map((m) => ({
        id: m.id,
        dayOfWeek: m.dayOfWeek,
        mealType: m.mealType,
        name: m.name,
        description: m.description,
        ingredients: [],
        steps: [],
        servings: m.servings,
        difficulty: m.difficulty,
        tags: m.tags,
        imageUrl: m.imageUrl,
        prepMins: m.prepMins,
        cookMins: m.cookMins,
        estimatedMins: m.estimatedMins,
        isFavorite: m.isFavorite,
        isCheat: m.isCheat,
        recipeId: m.recipeId,
        usesPrep: m.usesPrep,
        detailLoaded: false,
      }))}
    />
  );
}
