import { NextResponse } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { EmailOtpType } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { canRegisterNewUser } from "@/lib/app-config";

export const runtime = "nodejs";

function siteOrigin(request: Request) {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto") ?? "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  return url.origin;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  // token_hash no depende del navegador donde se pidió el enlace (a diferencia de PKCE)
  const tokenHash = searchParams.get("token_hash");
  const next = searchParams.get("next") ?? "/onboarding";
  const type = searchParams.get("type");
  const origin = siteOrigin(request);

  if (!code && !tokenHash) {
    const isRecoveryLink =
      next === "/reset-password" || type === "recovery" || type === "invite";
    return NextResponse.redirect(
      `${origin}${isRecoveryLink ? "/reset-password?error=link" : "/login?error=auth"}`
    );
  }

  const allowedNext = new Set(["/onboarding", "/menus", "/reset-password"]);
  const isRecovery =
    next === "/reset-password" ||
    type === "recovery" ||
    type === "invite";
  const safeNext = isRecovery
    ? "/reset-password"
    : allowedNext.has(next)
      ? next
      : "/onboarding";

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    console.error("[auth/callback] Missing Supabase env");
    return NextResponse.redirect(`${origin}/login?error=config`);
  }

  try {
    const cookieStore = cookies();
    const pendingCookies: {
      name: string;
      value: string;
      options: CookieOptions;
    }[] = [];

    const supabase = createServerClient(supabaseUrl, anonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
            pendingCookies.push({ name, value, options });
          });
        },
      },
    });

    const { data, error } = tokenHash
      ? await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: (type ?? "recovery") as EmailOtpType,
        })
      : await supabase.auth.exchangeCodeForSession(code!);
    if (error || !data.user) {
      console.error(
        "[auth/callback] exchange failed:",
        tokenHash ? "token_hash" : "code",
        error?.code,
        error?.message
      );
      // PKCE sin verifier: el enlace se abrió en otro navegador/app distinto
      const reason =
        !tokenHash && /code verifier|code_verifier/i.test(error?.message ?? "")
          ? "&reason=browser"
          : "";
      return NextResponse.redirect(
        `${origin}${
          isRecovery
            ? `/reset-password?error=link${reason}`
            : "/login?error=auth"
        }`
      );
    }

    let destination = safeNext;

    if (!isRecovery) {
      try {
        const existing = await prisma.user.findUnique({
          where: { id: data.user.id },
        });

        if (!existing) {
          const gate = await canRegisterNewUser();
          if (gate.allowed) {
            await prisma.user.create({
              data: {
                id: data.user.id,
                email: data.user.email!,
                name:
                  data.user.user_metadata?.name ??
                  data.user.email!.split("@")[0],
              },
            });
          }
        }

        const membership = await prisma.householdMember.findFirst({
          where: { userId: data.user.id },
        });

        destination = membership ? "/menus" : safeNext;
      } catch (dbError) {
        console.error("[auth/callback] db error:", dbError);
        destination = safeNext === "/onboarding" ? "/onboarding" : safeNext;
      }
    }

    const response = NextResponse.redirect(`${origin}${destination}`);
    // Imprescindible: las cookies de sesión deben ir en el 302
    pendingCookies.forEach(({ name, value, options }) => {
      response.cookies.set(name, value, options);
    });
    if (isRecovery) {
      response.cookies.set("xaxa-password-recovery", "1", {
        path: "/",
        maxAge: 60 * 30,
        sameSite: "lax",
        httpOnly: false,
      });
    }
    return response;
  } catch (error) {
    console.error("[auth/callback] unexpected:", error);
    return NextResponse.redirect(`${origin}/login?error=auth`);
  }
}
