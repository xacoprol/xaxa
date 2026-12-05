import { NextResponse } from "next/server";
import { requireApiHousehold } from "@/lib/auth";
import { sendPushToUsers } from "@/lib/push";

/** Envía una notificación de prueba a los dispositivos del usuario. */
export async function POST() {
  const { ctx, error } = await requireApiHousehold();
  if (error || !ctx) return error!;

  try {
    const result = await sendPushToUsers([ctx.user.id], {
      title: "Recordatorio activado",
      body: "Así te avisaremos el domingo a las 18:00 para preparar la semana.",
      url: "/menus?tab=preparar",
      tag: "test",
    });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Error enviando" },
      { status: 500 }
    );
  }
}
