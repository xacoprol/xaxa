export type HuchaRow = {
  kind: "IN" | "EMPTY";
  amount: number;
  createdAt: Date | string;
  depositedById: string;
  depositedByName: string;
};

/** Saldo = suma de IN posteriores al último EMPTY (por createdAt). */
export function computeHuchaBalance(rows: HuchaRow[]) {
  const sorted = [...rows].sort(
    (a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  let lastEmptyAt: number | null = null;
  for (const row of sorted) {
    if (row.kind === "EMPTY") {
      lastEmptyAt = new Date(row.createdAt).getTime();
    }
  }

  const active = sorted.filter((row) => {
    if (row.kind !== "IN") return false;
    if (lastEmptyAt == null) return true;
    return new Date(row.createdAt).getTime() > lastEmptyAt;
  });

  const balance = Math.round(
    active.reduce((s, r) => s + r.amount, 0) * 100
  ) / 100;

  const byPersonMap = new Map<string, { name: string; total: number }>();
  for (const row of active) {
    const prev = byPersonMap.get(row.depositedById);
    if (prev) prev.total += row.amount;
    else
      byPersonMap.set(row.depositedById, {
        name: row.depositedByName,
        total: row.amount,
      });
  }

  const byPerson = Array.from(byPersonMap.values())
    .map((p) => ({
      name: p.name,
      total: Math.round(p.total * 100) / 100,
    }))
    .sort((a, b) => b.total - a.total);

  return { balance, byPerson, activeCount: active.length };
}
