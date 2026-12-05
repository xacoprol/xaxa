import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiHousehold } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const { ctx, error } = await requireApiHousehold();
  if (error || !ctx) return error!;

  const existing = await prisma.huchaDeposit.findFirst({
    where: {
      id: params.id,
      householdId: ctx.household.id,
    },
  });

  if (!existing) {
    return NextResponse.json({ error: "No encontrado" }, { status: 404 });
  }

  if (existing.kind !== "IN") {
    return NextResponse.json(
      { error: "Solo se pueden borrar ingresos" },
      { status: 400 }
    );
  }

  await prisma.huchaDeposit.delete({
    where: { id: existing.id },
  });

  return NextResponse.json({ ok: true });
}
