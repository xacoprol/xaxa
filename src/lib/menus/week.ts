/**
 * Semanas de menú: siempre el LUNES como fecha UTC a medianoche (columna @db.Date).
 * "Hoy" se calcula con la hora de España, así da igual si el servidor está en UTC
 * (Vercel) o en hora local (desarrollo).
 */
const TZ = "Europe/Madrid";

/** Lunes (UTC 00:00) de la semana a la que pertenece esa fecha UTC. */
export function mondayUtc(date: Date): Date {
  const day = date.getUTCDay(); // 0 = domingo
  const diff = day === 0 ? 6 : day - 1;
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - diff)
  );
}

/** Lunes de la semana actual en España. */
export function currentWeekStart(now = new Date()): Date {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now); // YYYY-MM-DD
  const [y, m, d] = ymd.split("-").map(Number);
  return mondayUtc(new Date(Date.UTC(y, m - 1, d)));
}

/** Lee ?weekStart= / body.weekStart; sin valor, la semana actual. */
export function parseWeekStart(raw?: string | null): Date {
  if (!raw) return currentWeekStart();
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? currentWeekStart() : mondayUtc(date);
}

/** Lunes de la semana siguiente a la actual. */
export function nextWeekStart(now = new Date()): Date {
  const cur = currentWeekStart(now);
  return new Date(cur.getTime() + 7 * 86_400_000);
}

/** Día de la semana en España (0 = lunes … 6 = domingo) y hora local. */
export function spainNow(now = new Date()): { day: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(wd);
  return { day: day < 0 ? 0 : day, hour };
}
