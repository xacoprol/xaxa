"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  BookHeart,
  ChefHat,
  LogOut,
  PiggyBank,
  Settings,
  ShoppingCart,
  UtensilsCrossed,
} from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { BrandLogo } from "@/components/brand/logo";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";

type NavItem = {
  href: string;
  tab: string;
  label: string;
  icon: typeof UtensilsCrossed;
  /** menus = vista ?tab= en /menus; route = otra página */
  kind: "menus" | "route";
};

const nav: NavItem[] = [
  { href: "/menus", tab: "menu", label: "Menú", icon: UtensilsCrossed, kind: "menus" },
  {
    href: "/menus?tab=preparar",
    tab: "preparar",
    label: "Preparar",
    icon: ChefHat,
    kind: "menus",
  },
  {
    href: "/menus?tab=compra",
    tab: "compra",
    label: "Compra",
    icon: ShoppingCart,
    kind: "menus",
  },
  {
    href: "/menus?tab=recetas",
    tab: "recetas",
    label: "Recetas",
    icon: BookHeart,
    kind: "menus",
  },
  { href: "/hucha", tab: "hucha", label: "Hucha", icon: PiggyBank, kind: "route" },
  {
    href: "/menus?tab=ajustes",
    tab: "ajustes",
    label: "Ajustes",
    icon: Settings,
    kind: "menus",
  },
];

export type MenusTab = "menu" | "preparar" | "compra" | "recetas" | "ajustes";

const ME_KEY = "xaxa-me";

type MeInfo = { userName: string; householdName: string };

function readMeCache(): MeInfo | null {
  try {
    const raw = sessionStorage.getItem(ME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MeInfo;
    if (parsed?.userName && parsed?.householdName) return parsed;
  } catch {
    // ignore
  }
  return null;
}

function writeMeCache(info: MeInfo) {
  try {
    sessionStorage.setItem(ME_KEY, JSON.stringify(info));
  } catch {
    // ignore
  }
}

function activeTab(pathname: string, tabParam: string | null): string | null {
  if (pathname === "/hucha") return "hucha";
  if (pathname === "/configuracion") return "ajustes";
  if (pathname !== "/menus") return null;
  if (tabParam && nav.some((n) => n.kind === "menus" && n.tab === tabParam)) {
    return tabParam;
  }
  return "menu";
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [me, setMe] = useState<MeInfo | null>(null);
  const [isPending, startTransition] = useTransition();
  const currentTab = activeTab(pathname, searchParams.get("tab"));
  const [displayTab, setDisplayTab] = useState(currentTab);

  useEffect(() => {
    setDisplayTab(currentTab);
  }, [currentTab]);

  useEffect(() => {
    const cached = readMeCache();
    if (cached) setMe(cached);

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/me");
        if (!res.ok) return;
        const data = (await res.json()) as MeInfo;
        if (cancelled || !data.userName) return;
        writeMeCache(data);
        setMe(data);
      } catch {
        // shell works without names
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function warm() {
      router.prefetch("/menus");
      router.prefetch("/hucha");
    }
    warm();
    const onFocus = () => warm();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") warm();
    });
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, [router]);

  function go(item: NavItem) {
    if (displayTab === item.tab && !isPending) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setDisplayTab(item.tab);

    if (item.kind === "route") {
      startTransition(() => {
        router.push(item.href);
      });
      return;
    }

    if (pathname === "/menus") {
      const params = new URLSearchParams();
      if (item.tab !== "menu") params.set("tab", item.tab);
      if (searchParams.get("week") === "next") params.set("week", "next");
      const q = params.toString();
      window.history.pushState(null, "", q ? `/menus?${q}` : "/menus");
      window.scrollTo({ top: 0 });
      return;
    }

    startTransition(() => {
      router.push(item.href);
    });
  }

  async function signOut() {
    try {
      sessionStorage.removeItem(ME_KEY);
    } catch {
      // ignore
    }
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const householdName = me?.householdName ?? "";
  const userName = me?.userName ?? "";

  return (
    <div className="min-h-dvh bg-[radial-gradient(ellipse_at_top,_#eef7f4_0%,_#f4f7f6_45%,_#e2ebe8_100%)]">
      <header className="sticky top-0 z-40 hidden border-b border-stone-200/80 bg-white/80 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <BrandLogo href="/menus" size="sm" />
            {householdName ? (
              <span className="hidden text-xs font-medium uppercase tracking-widest text-stone-400 sm:inline">
                {householdName}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            {userName ? (
              <span className="hidden text-sm text-stone-500 sm:inline">
                {userName}
              </span>
            ) : null}
            <button
              type="button"
              onClick={signOut}
              className="rounded-lg p-2 text-stone-500 hover:bg-stone-100 hover:text-navy"
              aria-label="Cerrar sesión"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-5xl gap-8 px-4 pb-[calc(5.75rem+env(safe-area-inset-bottom))] pt-[calc(env(safe-area-inset-top)+1.5rem)] md:py-6 md:pb-8">
        <aside className="hidden w-48 shrink-0 md:block">
          <nav className="sticky top-[calc(5rem+env(safe-area-inset-top))] space-y-1">
            {nav.map((item) => {
              const active = displayTab === item.tab;
              const Icon = item.icon;
              return (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => go(item)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors",
                    active
                      ? "bg-navy text-white shadow-sm"
                      : "text-stone-600 hover:bg-white hover:text-navy"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </aside>

        <main className="relative min-w-0 flex-1">
          <div
            className={cn(
              "transition-opacity duration-150",
              isPending && "pointer-events-none select-none opacity-45"
            )}
          >
            {children}
          </div>
          {isPending && (
            <div
              className="pointer-events-none absolute inset-x-0 top-0 z-10"
              aria-hidden
            >
              <div className="h-0.5 overflow-hidden rounded-full bg-stone-200/70">
                <div className="h-full w-2/5 animate-[pulse_0.9s_ease-in-out_infinite] rounded-full bg-teal" />
              </div>
            </div>
          )}
        </main>
      </div>

      <nav
        aria-label="Secciones"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 md:hidden"
        style={{
          transform: "translateZ(0)",
          WebkitTransform: "translateZ(0)",
        }}
      >
        <div className="pointer-events-auto flex justify-center px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
          <ul
            className={cn(
              "ios-glass flex w-full max-w-[26rem] items-stretch gap-0.5 p-1.5",
              "rounded-full"
            )}
          >
            {nav.map((item) => {
              const active = displayTab === item.tab;
              const Icon = item.icon;
              return (
                <li key={item.tab} className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => go(item)}
                    onPointerEnter={() => router.prefetch(item.href.split("?")[0])}
                    onTouchStart={() => router.prefetch(item.href.split("?")[0])}
                    className={cn(
                      "flex w-full flex-col items-center gap-0.5 rounded-full px-0.5 py-2 text-[9px] font-medium transition-all duration-200 sm:text-[10px]",
                      active
                        ? "bg-white/70 text-navy shadow-[0_1px_4px_rgba(16,32,56,0.08)]"
                        : "text-stone-500/90 active:bg-white/35"
                    )}
                  >
                    <Icon
                      className={cn("h-5 w-5", active && "stroke-[2.35px]")}
                    />
                    <span className="truncate leading-none">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>
    </div>
  );
}
