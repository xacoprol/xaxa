export type HuchaRow = {
  kind: "IN" | "EMPTY";
  amount: number;
  createdAt: Date | string;
  depositedById: string;
  depositedByName: string;
  isJoint?: boolean;
};

export type HuchaMember = { id: string; name: string };

/**
 * Saldo = suma de IN posteriores al último EMPTY (por createdAt).
 * Los ingresos conjuntos se reparten a partes iguales entre los miembros.
 */
export function computeHuchaBalance(
  rows: HuchaRow[],
  members: HuchaMember[] = []
) {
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
  const add = (id: string, name: string, amount: number) => {
    const prev = byPersonMap.get(id);
    if (prev) prev.total += amount;
    else byPersonMap.set(id, { name, total: amount });
  };
  for (const row of active) {
    if (row.isJoint && members.length > 0) {
      const share = row.amount / members.length;
      for (const m of members) add(m.id, m.name, share);
    } else {
      add(row.depositedById, row.depositedByName, row.amount);
    }
  }

  const byPerson = Array.from(byPersonMap.values())
    .map((p) => ({
      name: p.name,
      total: Math.round(p.total * 100) / 100,
    }))
    .sort((a, b) => b.total - a.total);

  return { balance, byPerson, activeCount: active.length };
}
