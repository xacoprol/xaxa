import webpush from "web-push";
import { prisma } from "@/lib/prisma";

export type PushPayload = {
  title: string;
  body: string;
  /** Ruta a abrir al tocar la notificación */
  url: string;
  tag?: string;
};

let configured = false;

function configure() {
  if (configured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "https://xx.xacoprol.com",
    publicKey,
    privateKey
  );
  configured = true;
  return true;
}

/**
 * Envía una notificación a todos los dispositivos de esos usuarios.
 * Borra las suscripciones caducadas (404/410).
 */
export async function sendPushToUsers(userIds: string[], payload: PushPayload) {
  if (!configure()) throw new Error("Faltan las claves VAPID");
  const subs = await prisma.pushSubscription.findMany({
    where: { userId: { in: userIds } },
  });

  let sent = 0;
  const expired: string[] = [];
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { TTL: 60 * 60 * 6 }
        );
        sent += 1;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) expired.push(sub.id);
        else console.error("[push] error", status, (e as Error).message);
      }
    })
  );

  if (expired.length) {
    await prisma.pushSubscription.deleteMany({ where: { id: { in: expired } } });
  }
  return { devices: subs.length, sent, expired: expired.length };
}
