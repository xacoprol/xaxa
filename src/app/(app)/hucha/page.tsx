import { requireHousehold } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { HuchaView } from "@/components/hucha/hucha-view";

export default async function HuchaPage() {
  const { household, user, members } = await requireHousehold();

  const deposits = await prisma.huchaDeposit.findMany({
    where: { householdId: household.id },
    include: {
      depositedBy: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: "desc" }],
  });

  return (
    <HuchaView
      currentUserId={user.id}
      members={members.map((m) => ({
        userId: m.userId,
        name: m.user.name,
      }))}
      initialDeposits={deposits.map((d) => ({
        id: d.id,
        kind: d.kind as "IN" | "EMPTY",
        amount: Number(d.amount),
        date: d.date.toISOString(),
        note: d.note,
        createdAt: d.createdAt.toISOString(),
        depositedBy: d.depositedBy,
        isJoint: d.isJoint,
      }))}
    />
  );
}
