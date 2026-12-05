"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

type State =
  | "loading"
  | "unsupported"
  | "needs-install"
  | "denied"
  | "off"
  | "on";

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

/** Interruptor del recordatorio del domingo a las 18:00 (Web Push). */
export function PushReminder({ className }: { className?: string }) {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const supported =
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        "Notification" in window;
      if (!supported) {
        const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
        setState(isIos && !isStandalone() ? "needs-install" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        setState("denied");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  async function enable() {
    setBusy(true);
    setMessage(null);
    try {
      const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!key) throw new Error("Falta configurar las notificaciones");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(key),
        }));
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      if (!res.ok) throw new Error("No se pudo guardar");
      setState("on");
      // Prueba inmediata para que se vea que funciona
      await fetch("/api/push/test", { method: "POST" });
      setMessage("Listo. Te acaba de llegar una notificación de prueba.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo activar");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  const on = state === "on";
  const hint =
    state === "needs-install"
      ? "En iPhone, primero añade la app a la pantalla de inicio (Safari → Compartir → Añadir a pantalla de inicio) y ábrela desde ahí."
      : state === "denied"
        ? "Las notificaciones están bloqueadas para esta app. Actívalas en los ajustes del teléfono."
        : state === "unsupported"
          ? "Este navegador no permite notificaciones."
          : on
            ? "Te avisaremos cada domingo a las 18:00 en este dispositivo."
            : "Un aviso cada domingo a las 18:00 para preparar la semana.";

  return (
    <div className={cn("rounded-3xl bg-white p-4 shadow-soft", className)}>
      <div className="flex items-center gap-3">
        <span
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
            on ? "bg-amber-500 text-white" : "bg-stone-100 text-stone-500"
          )}
        >
          {on ? <Bell className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-stone-900">
            Recordatorio del domingo
          </p>
          <p className="text-xs text-stone-500">{hint}</p>
        </div>
        {(state === "on" || state === "off") && (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            disabled={busy}
            onClick={() => void (on ? disable() : enable())}
            className={cn(
              "relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-60",
              on ? "bg-amber-500" : "bg-stone-300"
            )}
          >
            {busy ? (
              <Loader2 className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 animate-spin text-white" />
            ) : (
              <span
                className={cn(
                  "absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all",
                  on ? "left-[1.375rem]" : "left-0.5"
                )}
              />
            )}
          </button>
        )}
        {state === "loading" && (
          <Loader2 className="h-5 w-5 animate-spin text-stone-300" />
        )}
      </div>
      {message && <p className="mt-2 text-xs text-teal-700">{message}</p>}
    </div>
  );
}
