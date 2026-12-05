import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Tarea diaria (Vercel Cron, ver vercel.json): hace consultas reales a Supabase
 * y a Neon para que el plan gratuito no pause los proyectos por inactividad.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Falta configuración de Supabase" }, { status: 500 });
  }

  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const result: Record<string, number | string> = {};

  // Auth y Storage leen de la base de datos de Supabase → cuenta como actividad
  const [auth, storage] = await Promise.all([
    fetch(`${url}/auth/v1/admin/users?per_page=1`, { headers, cache: "no-store" }),
    fetch(`${url}/storage/v1/bucket`, { headers, cache: "no-store" }),
  ]);
  result.supabaseAuth = auth.status;
  result.supabaseStorage = storage.status;

  try {
    result.neonUsers = await prisma.user.count();
  } catch (e) {
    result.neon = e instanceof Error ? e.message : "error";
  }

  const ok = auth.ok && storage.ok && typeof result.neonUsers === "number";
  if (!ok) console.error("[cron/keepalive]", result);
  return NextResponse.json({ ok, ...result }, { status: ok ? 200 : 502 });
}
