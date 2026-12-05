import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendPushToUsers } from "@/lib/push";
import { asPrepMode, parsePrepPlan } from "@/lib/menus/prep-plan";
import { nextWeekStart, spainNow } from "@/lib/menus/week";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Recordatorio del domingo a las 18:00 (hora de España).
 * Vercel lo llama a las 16:00 y 17:00 UTC los domingos (horario de verano e
 * invierno); solo envía en la llamada que cae en las 18 h de España.
 * ?force=1 envía igualmente (para probar).
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const force = new URL(request.url).searchParams.get("force") === "1";
  const now = spainNow();
  if (!force && !(now.day === 6 && now.hour === 18)) {
    return NextResponse.json({ skipped: true, spain: now });
  }

  // Usuarios con algún dispositivo suscrito
  const subs = await prisma.pushSubscription.findMany({
    select: {
      userId: true,
      user: {
        select: {
          menuPreference: { select: { prepMode: true } },
          memberships: { select: { householdId: true }, take: 1 },
        },
      },
    },
  });

  const weekStart = nextWeekStart();
  const results: Record<string, unknown>[] = [];
  const seen = new Set<string>();

  for (const sub of subs) {
    if (seen.has(sub.userId)) continue;
    seen.add(sub.userId);
    const mode = asPrepMode(sub.user.menuPreference?.prepMode);
    if (mode === "ninguna") continue;
    const householdId = sub.user.memberships[0]?.householdId;
    if (!householdId) continue;

    const menu = await prisma.weeklyMenu.findUnique({
      where: { householdId_weekStart: { householdId, weekStart } },
      select: { prepPlan: true, _count: { select: { meals: true } } },
    });
    const plan = parsePrepPlan(menu?.prepPlan);

    const payload =
      menu && menu._count.meals > 0
        ? {
            title: plan?.mode === "todo" ? "Toca cocinar la semana" : "Toca preparar la semana",
            body: plan
              ? `${plan.mode === "todo" ? `${plan.dishes?.length ?? 0} táperes` : `${plan.bases.length} bases`} · unos ${plan.totalMins} min. Toca para ver los pasos en orden.`
              : "El menú de la semana ya está listo. Toca para verlo.",
            url: "/menus?tab=preparar&week=next",
            tag: "sunday-prep",
          }
        : {
            title: "Toca planificar la semana",
            body: "Aún no hay menú para la semana que viene. Créalo en un minuto.",
            url: "/menus?week=next",
            tag: "sunday-prep",
          };

    results.push({ userId: sub.userId, ...(await sendPushToUsers([sub.userId], payload)) });
  }

  return NextResponse.json({ ok: true, spain: now, results });
}
