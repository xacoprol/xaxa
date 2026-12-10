import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiHousehold } from "@/lib/auth";
import { computeHuchaBalance } from "@/lib/hucha/balance";

export const dynamic = "force-dynamic";

export async function GET() {
  const { ctx, error } = await requireApiHousehold();
  if (error || !ctx) return error!;

  const deposits = await prisma.huchaDeposit.findMany({
    where: { householdId: ctx.household.id },
    include: {
      depositedBy: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: "desc" }],
  });

  const rows = deposits.map((d) => ({
    kind: d.kind as "IN" | "EMPTY",
    amount: Number(d.amount),
    createdAt: d.createdAt,
    depositedById: d.depositedById,
    depositedByName: d.depositedBy.name,
    isJoint: d.isJoint,
  }));

  const { balance, byPerson } = computeHuchaBalance(
    rows,
    ctx.members.map((m) => ({ id: m.userId, name: m.user.name }))
  );

  return NextResponse.json({
    balance,
    byPerson,
    deposits: deposits.map((d) => ({
      id: d.id,
      kind: d.kind,
      amount: Number(d.amount),
      date: d.date,
      note: d.note,
      createdAt: d.createdAt,
      depositedBy: d.depositedBy,
      isJoint: d.isJoint,
    })),
  });
}

export async function POST(request: Request) {
  const { ctx, error } = await requireApiHousehold();
  if (error || !ctx) return error!;

  const schema = z.object({
    amount: z.number().positive(),
    date: z.string().min(1),
    note: z.string().optional().nullable(),
    depositedById: z.string().uuid().optional(),
    isJoint: z.boolean().optional(),
  });

  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const depositedById = parsed.data.depositedById ?? ctx.user.id;
  const member = await prisma.householdMember.findFirst({
    where: {
      householdId: ctx.household.id,
      userId: depositedById,
    },
  });
  if (!member) {
    return NextResponse.json(
      { error: "La persona no pertenece al hogar" },
      { status: 400 }
    );
  }

  const deposit = await prisma.huchaDeposit.create({
    data: {
      householdId: ctx.household.id,
      kind: "IN",
      amount: parsed.data.amount,
      date: new Date(parsed.data.date),
      note: parsed.data.note?.trim() || null,
      depositedById,
      isJoint: parsed.data.isJoint ?? false,
    },
    include: {
      depositedBy: { select: { id: true, name: true } },
    },
  });

  return NextResponse.json(
    {
      deposit: {
        id: deposit.id,
        kind: deposit.kind,
        amount: Number(deposit.amount),
        date: deposit.date,
        note: deposit.note,
        createdAt: deposit.createdAt,
        depositedBy: deposit.depositedBy,
        isJoint: deposit.isJoint,
      },
    },
    { status: 201 }
  );
}
