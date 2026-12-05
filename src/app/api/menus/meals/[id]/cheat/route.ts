import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiHousehold } from "@/lib/auth";

type Params = { params: { id: string } };

/** Marca / desmarca un plato como día trampa (no entra en la compra). */
export async function PATCH(_req: Request, { params }: Params) {
  const { ctx, error } = await requireApiHousehold();
  if (error || !ctx) return error!;

  const meal = await prisma.meal.findFirst({
    where: {
      id: params.id,
      weeklyMenu: { householdId: ctx.household.id },
    },
  });

  if (!meal) {
    return NextResponse.json({ error: "No encontrado" }, { status: 404 });
  }

  const next = !meal.isCheat;
  const updated = await prisma.meal.update({
    where: { id: meal.id },
    data: {
      isCheat: next,
      tags: next
        ? Array.from(new Set([...(meal.tags ?? []), "trampa"]))
        : (meal.tags ?? []).filter((t) => !/trampa/i.test(t)),
    },
  });

  return NextResponse.json({
    meal: {
      id: updated.id,
      isCheat: updated.isCheat,
      tags: updated.tags,
    },
  });
}
