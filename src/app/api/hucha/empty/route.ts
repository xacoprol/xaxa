import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiHousehold } from "@/lib/auth";
import { computeHuchaBalance } from "@/lib/hucha/balance";

export const dynamic = "force-dynamic";

export async function POST() {
  const { ctx, error } = await requireApiHousehold();
  if (error || !ctx) return error!;

  const deposits = await prisma.huchaDeposit.findMany({
    where: { householdId: ctx.household.id },
    include: {
      depositedBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  const { balance } = computeHuchaBalance(
    deposits.map((d) => ({
      kind: d.kind as "IN" | "EMPTY",
      amount: Number(d.amount),
      createdAt: d.createdAt,
      depositedById: d.depositedById,
      depositedByName: d.depositedBy.name,
    }))
  );

  if (balance <= 0) {
    return NextResponse.json(
      { error: "La hucha ya está vacía" },
      { status: 400 }
    );
  }

  const emptied = await prisma.huchaDeposit.create({
    data: {
      householdId: ctx.household.id,
      kind: "EMPTY",
      amount: balance,
      date: new Date(),
      note: "Hucha vaciada",
      depositedById: ctx.user.id,
    },
    include: {
      depositedBy: { select: { id: true, name: true } },
    },
  });

  return NextResponse.json({
    deposit: {
      id: emptied.id,
      kind: emptied.kind,
      amount: Number(emptied.amount),
      date: emptied.date,
      note: emptied.note,
      createdAt: emptied.createdAt,
      depositedBy: emptied.depositedBy,
    },
    balance: 0,
  });
}
