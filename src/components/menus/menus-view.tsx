"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CalendarPlus,
  Check,
  ChefHat,
  ChevronRight,
  Clock,
  Cookie,
  Heart,
  ImagePlus,
  Loader2,
  LogOut,
  Receipt,
  RefreshCw,
  Snowflake,
  Sparkles,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { PreferencesForm } from "@/components/menus/preferences-form";
import { DAY_LABELS, mondayBasedDayIndex } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { estimateLineCost } from "@/lib/menus/aggregate-quantities";
import type { PrepDish, PrepMode, PrepPlan } from "@/lib/menus/prep-plan";
import { PushReminder } from "@/components/menus/push-reminder";

type Difficulty = "FACIL" | "MEDIA" | "ELABORADA";

type MenusTab = "menu" | "preparar" | "compra" | "recetas" | "ajustes";

function parseTab(raw: string | null): MenusTab {
  return raw === "preparar" ||
    raw === "compra" ||
    raw === "recetas" ||
    raw === "ajustes"
    ? raw
    : "menu";
}

/** URL de /menus manteniendo pestaña y semana. */
function menusHref(tab: MenusTab, nextWeek: boolean) {
  const params = new URLSearchParams();
  if (tab !== "menu") params.set("tab", tab);
  if (nextWeek) params.set("week", "next");
  const q = params.toString();
  return q ? `/menus?${q}` : "/menus";
}

const DAY_LETTERS = ["L", "M", "X", "J", "V", "S", "D"];

type Meal = {
  id: string;
  dayOfWeek: number;
  mealType: "DESAYUNO" | "COMIDA" | "CENA";
  name: string;
  description?: string | null;
  ingredients: unknown;
  steps: string[];
  servings?: number;
  difficulty?: Difficulty;
  tags?: string[];
  imageUrl?: string | null;
  prepMins?: number | null;
  cookMins?: number | null;
  estimatedMins: number | null;
  isFavorite: boolean;
  /** Día trampa: libre, no entra en la compra */
  isCheat?: boolean;
  /** Plato que sale del recetario (rotación de favoritos) */
  recipeId?: string | null;
  /** Bases de la preparación del domingo que usa */
  usesPrep?: string[];
  /** false = falta cargar ingredientes/pasos */
  detailLoaded?: boolean;
};

type Recipe = {
  id: string;
  name: string;
  description: string | null;
  ingredients: unknown;
  steps: string[];
  servings: number;
  difficulty: Difficulty;
  tags: string[];
  imageUrl: string | null;
  prepMins: number | null;
  cookMins: number | null;
  estimatedMins: number | null;
};

type ShoppingItem = {
  name: string;
  nameKey?: string;
  quantities: string[];
  totalQty?: string | null;
  count: number;
  /** Precio de catálogo (€/kg, €/l o €/ud) */
  unitPrice: number | null;
  priceUnit?: "kg" | "l" | "ud";
  /** Estimación prorrateada para la cantidad de esta semana */
  lineEstimate?: number | null;
  source: "saved" | "default" | null;
};

type DetailItem =
  | ({ kind: "meal" } & Meal)
  | ({ kind: "recipe" } & Recipe);

const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  FACIL: "Fácil",
  MEDIA: "Media",
  ELABORADA: "Elaborada",
};

function checkedKey(weekStartIso: string) {
  return `xaxa:shopping-checked:${weekStartIso}`;
}

function loadChecked(weekStartIso: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(checkedKey(weekStartIso));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((x) => typeof x === "string")
        : []
    );
  } catch {
    return new Set();
  }
}

function saveChecked(weekStartIso: string, checked: Set<string>) {
  localStorage.setItem(
    checkedKey(weekStartIso),
    JSON.stringify(Array.from(checked))
  );
}

function formatIngredient(ing: unknown): string {
  if (typeof ing === "string") return ing;
  if (ing && typeof ing === "object" && "name" in ing) {
    const o = ing as { name: string; quantity?: string | number; unit?: string };
    const qty =
      o.quantity != null
        ? ` — ${o.quantity}${o.unit ? ` ${o.unit}` : ""}`
        : "";
    return `${o.name}${qty}`;
  }
  return String(ing);
}

/** Convierte cualquier imagen (incl. HEIC en Safari) a JPEG para Vision. */
async function imageFileToJpeg(file: File): Promise<File> {
  const type = (file.type || "").toLowerCase();
  if (
    type === "image/jpeg" ||
    type === "image/jpg" ||
    type === "image/png" ||
    type === "image/webp"
  ) {
    if (file.size <= 4 * 1024 * 1024) return file;
  }

  const bitmap = await createImageBitmap(file);
  const maxSide = 2000;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("No se pudo procesar la imagen");
  }
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("No se pudo convertir a JPG"))),
      "image/jpeg",
      0.88
    );
  });

  const base = file.name.replace(/\.[^.]+$/, "") || "ticket";
  return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
}

function formatPriceInput(n: number): string {
  return n.toLocaleString("es-ES", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
    useGrouping: false,
  });
}

/** Acepta "4,50" / "4.50" / "4," mientras se escribe. */
function parsePriceInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (cleaned === "" || cleaned === ".") return null;
  if (!/^\d*\.?\d*$/.test(cleaned)) return null;
  const n = Number.parseFloat(cleaned);
  if (Number.isNaN(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

function sanitizePriceTyping(raw: string): string {
  // Solo dígitos y una coma o punto decimal
  const s = raw.replace(/[^\d.,]/g, "");
  const sep = s.search(/[.,]/);
  if (sep === -1) return s;
  const head = s.slice(0, sep + 1).replace(/\./g, ",");
  const tail = s.slice(sep + 1).replace(/[.,]/g, "");
  return head + tail;
}

type TicketReviewItem = {
  name: string;
  suggestedPrice: number;
  priceInput: string;
  priceUnit: "kg" | "l" | "ud";
  ticketNote: string | null;
  selected: boolean;
};

type TicketReview = {
  store: string | null;
  date: string | null;
  totalPaid: number | null;
  items: TicketReviewItem[];
};

type PreferenceInitial = {
  allergies: string[];
  dislikes: string[];
  goal: string | null;
  mealsPerWeek: number;
  extraNotes: string | null;
  weekdayMaxMins: number;
  weeklyBudgetEuros: number | null;
  equipment: string[];
  prepMode: PrepMode;
  newMealsPercent: number;
};

export function MenusView({
  weekStartIso,
  isNextWeek,
  nextWeekReady,
  meals: initialMeals,
  prepPlan: initialPrepPlan,
  preferenceInitial,
}: {
  weekStartIso: string;
  /** Se está viendo la semana que viene (?week=next) */
  isNextWeek: boolean;
  /** Ya existe menú para la semana que viene */
  nextWeekReady: boolean;
  prepPlan: PrepPlan | null;
  meals: Meal[];
  preferenceInitial: PreferenceInitial | null;
}) {
  const router = useRouter();
  const [weekPending, startWeekTransition] = useTransition();
  const [meals, setMeals] = useState<Meal[]>(initialMeals);
  const [prepPlan, setPrepPlan] = useState<PrepPlan | null>(initialPrepPlan);
  const [generating, setGenerating] = useState(false);
  const [imaging, setImaging] = useState(false);
  const [regenDay, setRegenDay] = useState<number | null>(null);
  const [shopping, setShopping] = useState<ShoppingItem[] | null>(null);
  const [shoppingLoading, setShoppingLoading] = useState(false);
  const shoppingWeekRef = useRef<string | null>(null);
  const shoppingFetchIdRef = useRef(0);
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<DetailItem | null>(null);
  const [savingPrice, setSavingPrice] = useState<string | null>(null);
  const searchParams = useSearchParams();
  const tab = parseTab(searchParams.get("tab"));
  const [editPrices, setEditPrices] = useState(false);
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [loadingRecipes, setLoadingRecipes] = useState(false);
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState<Meal | null>(null);
  const [regenMealId, setRegenMealId] = useState<string | null>(null);
  const [photoLoadingId, setPhotoLoadingId] = useState<string | null>(null);
  const [ticketReview, setTicketReview] = useState<TicketReview | null>(null);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [ticketSaving, setTicketSaving] = useState(false);
  const ticketInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMeals(initialMeals);
  }, [initialMeals]);

  useEffect(() => {
    setPrepPlan(initialPrepPlan);
  }, [initialPrepPlan]);

  useEffect(() => {
    setChecked(loadChecked(weekStartIso));
    setShopping(null);
    shoppingWeekRef.current = null;
  }, [weekStartIso]);

  const fillImages = useCallback(
    async (mealIds?: string[]) => {
      setImaging(true);
      let guard = 0;
      try {
        while (guard < 14) {
          guard += 1;
          const res = await fetch("/api/menus/images", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mealIds,
              limit: 2,
            }),
          });
          const data = await res.json();
          if (!res.ok) break;

          if (Array.isArray(data.updated) && data.updated.length) {
            setMeals((prev) =>
              prev.map((m) => {
                const hit = data.updated.find(
                  (u: { id: string; imageUrl: string }) => u.id === m.id
                );
                return hit ? { ...m, imageUrl: hit.imageUrl } : m;
              })
            );
          }

          if (data.done) break;
          if (!data.updated?.length) break;
        }
      } finally {
        setImaging(false);
      }
    },
    []
  );

  useEffect(() => {
    const missing = meals.filter((m) => !m.imageUrl).map((m) => m.id);
    if (missing.length && !imaging && !generating) {
      void fillImages(missing);
    }
    // Solo al montar / cambiar semana con huecos
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStartIso]);

  const shoppingTotals = useMemo(() => {
    if (!shopping) return { estimatedTotal: 0, pricedCount: 0, done: 0 };
    const priced = shopping.filter((i) => i.lineEstimate != null);
    const estimatedTotal =
      Math.round(priced.reduce((s, i) => s + (i.lineEstimate ?? 0), 0) * 100) /
      100;
    const done = shopping.filter((i) => checked.has(i.name)).length;
    return { estimatedTotal, pricedCount: priced.length, done };
  }, [shopping, checked]);

  const orderedShopping = useMemo(() => {
    if (!shopping) return [];
    return [...shopping].sort((a, b) => {
      const aDone = checked.has(a.name) ? 1 : 0;
      const bDone = checked.has(b.name) ? 1 : 0;
      return aDone - bDone;
    });
  }, [shopping, checked]);


  const realToday = mondayBasedDayIndex(new Date());
  /** -1 si se está viendo la semana que viene */
  const todayDay = isNextWeek ? -1 : realToday;
  const isWeekend = realToday >= 5;
  const [selectedDay, setSelectedDay] = useState(isNextWeek ? 0 : realToday);
  useEffect(() => {
    setSelectedDay(isNextWeek ? 0 : mondayBasedDayIndex(new Date()));
  }, [weekStartIso, isNextWeek]);

  /** Platos que se dejan hechos el domingo (modo "todo"), por día y tipo. */
  const prepDishes = useMemo(() => {
    const map = new Map<string, PrepDish>();
    for (const d of prepPlan?.dishes ?? []) {
      map.set(`${d.dayOfWeek}-${d.mealType}`, d);
    }
    return map;
  }, [prepPlan]);

  /** Lo que hay que sacar del congelador hoy para mañana. */
  const thawTonight = useMemo(() => {
    const tomorrow = selectedDay + 1;
    if (tomorrow > 6) return [];
    return meals.filter(
      (m) =>
        m.dayOfWeek === tomorrow &&
        prepDishes.get(`${m.dayOfWeek}-${m.mealType}`)?.storage === "congelador"
    );
  }, [meals, prepDishes, selectedDay]);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  // Fechas de la semana (para la tira de días)
  const dayDates = useMemo(() => {
    const start = new Date(weekStartIso);
    return Array.from({ length: 7 }, (_, d) =>
      new Date(start.getTime() + d * 86_400_000).getUTCDate()
    );
  }, [weekStartIso]);

  function onSwipeStart(e: React.TouchEvent) {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  }

  function onSwipeEnd(e: React.TouchEvent) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    setSelectedDay((d) => (dx < 0 ? Math.min(6, d + 1) : Math.max(0, d - 1)));
  }

  const showBreakfast = useMemo(
    () =>
      (preferenceInitial?.mealsPerWeek ?? 0) >= 18 ||
      meals.some((m) => m.mealType === "DESAYUNO"),
    [meals, preferenceInitial?.mealsPerWeek]
  );
  async function generate(days?: number[]) {
    setError(null);
    if (days) setRegenDay(days[0]);
    else setGenerating(true);

    const res = await fetch("/api/menus/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weekStart: weekStartIso, days }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Error al generar");
      setGenerating(false);
      setRegenDay(null);
      return;
    }

    const nextMeals = ((data.menu?.meals ?? []) as Meal[]).map((m) => ({
      ...m,
      detailLoaded: true,
    }));
    setMeals(nextMeals);
    setPrepPlan((data.menu?.prepPlan as PrepPlan | null) ?? null);
    setGenerating(false);
    setRegenDay(null);

    const ids = days
      ? nextMeals.filter((m) => days.includes(m.dayOfWeek)).map((m) => m.id)
      : nextMeals.map((m) => m.id);
    void fillImages(ids);
  }

  async function replaceMeal(meal: Meal) {
    setError(null);
    setRegenMealId(meal.id);
    setConfirmReplace(null);

    const res = await fetch("/api/menus/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weekStart: weekStartIso, mealId: meal.id }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Error al sustituir el plato");
      setRegenMealId(null);
      return;
    }

    const nextMeals = ((data.menu?.meals ?? []) as Meal[]).map((m) => ({
      ...m,
      detailLoaded: true,
    }));
    setMeals(nextMeals);
    setRegenMealId(null);

    const replacement = nextMeals.find(
      (m) =>
        m.dayOfWeek === meal.dayOfWeek && m.mealType === meal.mealType
    );
    if (replacement) {
      setSelected({ kind: "meal", ...replacement });
    } else {
      setSelected(null);
    }

    if (replacement) void fillImages([replacement.id]);
  }

  async function openMeal(meal: Meal) {
    if (meal.detailLoaded !== false && (meal.steps?.length ?? 0) > 0) {
      setSelected({ kind: "meal", ...meal });
      return;
    }

    setSelected({ kind: "meal", ...meal });
    try {
      const res = await fetch(`/api/menus/meals/${meal.id}`);
      const data = await res.json();
      if (!res.ok || !data.meal) return;
      const full = { ...data.meal, detailLoaded: true } as Meal;
      setMeals((prev) => prev.map((m) => (m.id === full.id ? { ...m, ...full } : m)));
      setSelected((prev) =>
        prev?.kind === "meal" && prev.id === full.id
          ? { kind: "meal", ...full }
          : prev
      );
    } catch {
      // Se queda con lo que haya en tarjeta
    }
  }

  async function toggleFavorite(id: string) {
    const res = await fetch(`/api/menus/meals/${id}/favorite`, {
      method: "PATCH",
    });
    if (!res.ok) return;
    const data = await res.json();
    setMeals((prev) =>
      prev.map((m) =>
        m.id === id ? { ...m, isFavorite: data.meal.isFavorite } : m
      )
    );
    if (selected?.kind === "meal" && selected.id === id) {
      setSelected({ ...selected, isFavorite: data.meal.isFavorite });
    }
    if (tab === "recetas") void loadRecipes();
  }

  async function toggleCheat(id: string) {
    const res = await fetch(`/api/menus/meals/${id}/cheat`, {
      method: "PATCH",
    });
    if (!res.ok) return;
    const data = await res.json();
    const patch = {
      isCheat: data.meal.isCheat as boolean,
      tags: data.meal.tags as string[] | undefined,
    };
    setMeals((prev) =>
      prev.map((m) => (m.id === id ? { ...m, ...patch } : m))
    );
    if (selected?.kind === "meal" && selected.id === id) {
      setSelected({ ...selected, ...patch });
    }
    void loadShopping({ silent: true });
  }

  async function loadShopping(opts?: { silent?: boolean }) {
    const fetchId = ++shoppingFetchIdRef.current;
    if (!opts?.silent) setShoppingLoading(true);
    try {
      const res = await fetch(
        `/api/menus/shopping-list?weekStart=${weekStartIso}`
      );
      const data = await res.json();
      if (fetchId !== shoppingFetchIdRef.current) return;
      if (!res.ok) return;
      setChecked(loadChecked(weekStartIso));
      setShopping(data.items ?? []);
      shoppingWeekRef.current = weekStartIso;
    } finally {
      if (fetchId === shoppingFetchIdRef.current) {
        setShoppingLoading(false);
      }
    }
  }

  // Al entrar en Compra: recarga (en silencio si ya hay lista en caché)
  useEffect(() => {
    if (tab !== "compra" || !meals.length) return;
    const hasCache =
      shopping != null && shoppingWeekRef.current === weekStartIso;
    if (!hasCache) setChecked(loadChecked(weekStartIso));
    void loadShopping({ silent: hasCache });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, weekStartIso]);

  // Al entrar en Recetas: carga el recetario
  useEffect(() => {
    if (tab === "recetas") void loadRecipes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Precarga en idle para que al abrir suela estar lista
  useEffect(() => {
    if (!meals.length) return;
    if (shoppingWeekRef.current === weekStartIso && shopping != null) return;
    const run = () => void loadShopping({ silent: true });
    const ric = (
      window as Window & {
        requestIdleCallback?: (
          cb: () => void,
          opts?: { timeout: number }
        ) => number;
        cancelIdleCallback?: (id: number) => void;
      }
    ).requestIdleCallback;
    if (ric) {
      const id = ric(run, { timeout: 1200 });
      return () =>
        (
          window as Window & { cancelIdleCallback?: (id: number) => void }
        ).cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(run, 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStartIso, meals.length]);

  function toggleChecked(name: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      saveChecked(weekStartIso, next);
      return next;
    });
  }

  function resetChecked() {
    const next = new Set<string>();
    setChecked(next);
    saveChecked(weekStartIso, next);
  }

  async function savePrice(
    name: string,
    unitPrice: number,
    priceUnit: "kg" | "l" | "ud" = "ud"
  ) {
    setSavingPrice(name);
    const res = await fetch("/api/menus/ingredient-prices", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, unitPrice, priceUnit }),
    });
    setSavingPrice(null);
    if (!res.ok) return;

    setShopping((prev) =>
      prev
        ? prev.map((item) => {
            if (item.name !== name) return item;
            return {
              ...item,
              unitPrice,
              priceUnit,
              source: "saved" as const,
              lineEstimate: estimateLineCost({
                quantities: item.quantities,
                totalQty: item.totalQty ?? null,
                unitPrice,
                priceUnit,
                name: item.name,
              }),
            };
          })
        : prev
    );
  }

  async function loadRecipes() {
    setLoadingRecipes(true);
    const res = await fetch("/api/menus/recipes");
    const data = await res.json();
    setRecipes(data.recipes ?? []);
    setLoadingRecipes(false);
  }

  async function generatePhoto(mealId: string) {
    setPhotoLoadingId(mealId);
    setError(null);
    try {
      const res = await fetch("/api/menus/images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealIds: [mealId],
          limit: 1,
          force: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "No se pudo generar la foto");
        return;
      }
      const hit = data.updated?.[0] as
        | { id: string; imageUrl: string }
        | undefined;
      if (hit) {
        setMeals((prev) =>
          prev.map((m) =>
            m.id === hit.id ? { ...m, imageUrl: hit.imageUrl } : m
          )
        );
        setSelected((prev) =>
          prev && prev.kind === "meal" && prev.id === hit.id
            ? { ...prev, imageUrl: hit.imageUrl }
            : prev
        );
      } else {
        setError("No se pudo generar la foto. Inténtalo de nuevo.");
      }
    } finally {
      setPhotoLoadingId(null);
    }
  }

  async function onTicketFile(file: File | null) {
    if (!file) return;
    setTicketLoading(true);
    setError(null);
    try {
      let upload = file;
      try {
        upload = await imageFileToJpeg(file);
      } catch {
        // Si no se puede convertir (HEIC en algunos navegadores), subimos original
        upload = file;
      }
      const form = new FormData();
      form.append("file", upload);
      const res = await fetch("/api/menus/ticket-prices", {
        method: "POST",
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "No se pudo leer el ticket");
        return;
      }
      const items = (data.ticket?.items ?? []) as {
        name: string;
        suggestedPrice: number;
        priceUnit?: "kg" | "l" | "ud";
        ticketNote?: string | null;
      }[];
      if (!items.length) {
        setError("No encontré productos con precio en el ticket");
        return;
      }
      setTicketReview({
        store: data.ticket.store ?? null,
        date: data.ticket.date ?? null,
        totalPaid: data.ticket.totalPaid ?? null,
        items: items.map((i) => ({
          name: i.name,
          suggestedPrice: i.suggestedPrice,
          priceInput: formatPriceInput(i.suggestedPrice),
          priceUnit:
            i.priceUnit === "kg" || i.priceUnit === "l" ? i.priceUnit : "ud",
          ticketNote: i.ticketNote ?? null,
          selected: true,
        })),
      });
    } catch {
      setError("No se pudo leer el ticket. Prueba con otra foto más nítida.");
    } finally {
      setTicketLoading(false);
      if (ticketInputRef.current) ticketInputRef.current.value = "";
    }
  }

  async function saveTicketPrices() {
    if (!ticketReview) return;
    const items = ticketReview.items
      .filter((i) => i.selected && i.name.trim().length >= 2)
      .map((i) => {
        const parsed = parsePriceInput(i.priceInput);
        return {
          name: i.name.trim(),
          unitPrice: parsed ?? i.suggestedPrice,
          priceUnit: i.priceUnit,
        };
      })
      .filter((i) => i.unitPrice > 0);
    if (!items.length) {
      setError("Selecciona al menos un producto");
      return;
    }
    setTicketSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/menus/ticket-prices", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "No se pudieron guardar los precios");
        return;
      }

      // Actualiza lista abierta si coincide el nombre
      setShopping((prev) => {
        if (!prev) return prev;
        const map = new Map(
          items.map((i) => [
            i.name.toLowerCase(),
            { unitPrice: i.unitPrice, priceUnit: i.priceUnit },
          ])
        );
        return prev.map((row) => {
          const hit = map.get(row.name.toLowerCase());
          if (!hit) return row;
          return {
            ...row,
            unitPrice: hit.unitPrice,
            priceUnit: hit.priceUnit,
            source: "saved" as const,
            lineEstimate: estimateLineCost({
              quantities: row.quantities,
              totalQty: row.totalQty ?? null,
              unitPrice: hit.unitPrice,
              priceUnit: hit.priceUnit,
              name: row.name,
            }),
          };
        });
      });

      setTicketReview(null);
    } finally {
      setTicketSaving(false);
    }
  }

  async function removeRecipe(id: string) {
    await fetch(`/api/menus/recipes?id=${id}`, { method: "DELETE" });
    setRecipes((prev) => (prev ? prev.filter((r) => r.id !== id) : prev));
    if (selected?.kind === "recipe" && selected.id === id) setSelected(null);
  }

  function setTab(next: MenusTab) {
    window.history.pushState(null, "", menusHref(next, isNextWeek));
    window.scrollTo({ top: 0 });
  }

  /** Cambia entre esta semana y la que viene (carga del servidor). */
  function goWeek(next: boolean, nextTab: MenusTab = tab) {
    startWeekTransition(() => {
      router.push(menusHref(nextTab, next));
    });
  }

  async function signOut() {
    try {
      sessionStorage.removeItem("xaxa-me");
    } catch {
      // ignore
    }
    await createClient().auth.signOut();
    window.location.href = "/login";
  }

  const dayMeals = (
    [
      showBreakfast ? { label: "Desayuno", type: "DESAYUNO" as const } : null,
      { label: "Comida", type: "COMIDA" as const },
      { label: "Cena", type: "CENA" as const },
    ].filter(Boolean) as { label: string; type: Meal["mealType"] }[]
  ).map((slot) => ({
    ...slot,
    meal: meals.find(
      (m) => m.dayOfWeek === selectedDay && m.mealType === slot.type
    ),
  }));

  return (
    <div className="space-y-5">
      {error && (
        <p className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">
          {error}
        </p>
      )}

      {/* ———————————— MENÚ ———————————— */}
      {tab === "menu" && (
        <div onTouchStart={onSwipeStart} onTouchEnd={onSwipeEnd}>
          {meals.length === 0 && !generating ? (
            <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-5 px-4 text-center">
              <WeekSwitch
                isNextWeek={isNextWeek}
                pending={weekPending}
                onChange={(next) => goWeek(next)}
              />
              <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-100 text-amber-700">
                <UtensilsCrossed className="h-8 w-8" />
              </span>
              <div className="space-y-1.5">
                <h1 className="font-display text-2xl font-semibold text-stone-900">
                  {isNextWeek
                    ? "Aún no hay menú para la semana que viene"
                    : "Aún no hay menú esta semana"}
                </h1>
                <p className="text-sm text-stone-500">
                  En un minuto tendréis comidas y cenas de toda la semana y la
                  lista de la compra hecha.
                </p>
              </div>
              <Button
                variant="amber"
                className="h-12 w-full max-w-xs text-base"
                onClick={() => void generate()}
              >
                <Sparkles className="h-5 w-5" />
                {isNextWeek ? "Crear menú de la próxima semana" : "Crear menú de la semana"}
              </Button>
              <button
                type="button"
                onClick={() => setTab("ajustes")}
                className="text-sm font-medium text-stone-500 underline underline-offset-4"
              >
                Antes, ajustar preferencias
              </button>
            </div>
          ) : (
            <>
              <div className="sticky top-0 z-30 -mx-4 -mt-[calc(env(safe-area-inset-top)+1.5rem)] bg-[#eef5f2]/95 px-4 pb-3.5 pt-[calc(env(safe-area-inset-top)+2.25rem)] backdrop-blur-xl md:top-14 md:mt-0 md:pt-3">
                <WeekSwitch
                  isNextWeek={isNextWeek}
                  pending={weekPending}
                  onChange={(next) => goWeek(next)}
                  className="mb-3"
                />
                <div className="grid grid-cols-7 gap-1">
                  {DAY_LETTERS.map((label, d) => {
                    const active = d === selectedDay;
                    const isToday = d === todayDay;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setSelectedDay(d)}
                        aria-pressed={active}
                        aria-label={DAY_LABELS[d]}
                        className={cn(
                          "flex flex-col items-center rounded-2xl py-1.5 transition",
                          active
                            ? "bg-navy text-white shadow-sm"
                            : isToday
                              ? "bg-amber-50 text-amber-800 ring-1 ring-amber-300"
                              : "text-stone-500 active:bg-white/70"
                        )}
                      >
                        <span className="text-[11px] font-medium uppercase">
                          {label}
                        </span>
                        <span className="text-base font-semibold leading-tight">
                          {dayDates[d]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-1 flex items-baseline justify-between gap-3">
                <h1 className="font-display text-2xl font-semibold text-stone-900">
                  {selectedDay === todayDay ? "Hoy" : DAY_LABELS[selectedDay]}
                  <span className="ml-2 text-base font-normal text-stone-400">
                    {selectedDay === todayDay
                      ? DAY_LABELS[selectedDay].toLowerCase()
                      : dayDates[selectedDay]}
                  </span>
                </h1>
                {imaging && (
                  <span className="text-xs text-stone-400">Cargando fotos…</span>
                )}
              </div>

              {!isNextWeek && isWeekend && !nextWeekReady && !generating && (
                <button
                  type="button"
                  onClick={() => goWeek(true)}
                  className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-navy px-4 py-3 text-left text-white shadow-soft"
                >
                  <CalendarPlus className="h-5 w-5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">
                      Toca planificar la semana que viene
                    </span>
                    <span className="block text-xs text-white/70">
                      Crea el menú y haced la compra antes del domingo
                    </span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0" />
                </button>
              )}

              {thawTonight.length > 0 && !generating && (
                <p className="mt-3 flex gap-2 rounded-2xl bg-sky-50 px-4 py-3 text-sm text-sky-900">
                  <Snowflake className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {selectedDay === todayDay ? "Esta noche" : "La noche antes"},
                    saca del congelador:{" "}
                    <strong>{thawTonight.map((m) => m.name).join(" y ")}</strong>
                  </span>
                </p>
              )}

              {generating ? (
                <div className="mt-6 flex flex-col items-center gap-3 rounded-3xl bg-white/80 px-6 py-12 text-center shadow-soft">
                  <Loader2 className="h-8 w-8 animate-spin text-amber-600" />
                  <p className="font-medium text-stone-900">
                    Preparando vuestro menú…
                  </p>
                  <p className="text-sm text-stone-500">
                    Suele tardar un minuto. No cierres la app.
                  </p>
                </div>
              ) : (
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  {dayMeals.map((slot) => (
                    <DayMealRow
                      key={slot.type}
                      label={slot.label}
                      meal={slot.meal}
                      prepDish={prepDishes.get(`${selectedDay}-${slot.type}`)}
                      loading={!!slot.meal && regenMealId === slot.meal.id}
                      onOpen={openMeal}
                      onFavorite={toggleFavorite}
                      onCheat={toggleCheat}
                    />
                  ))}
                </div>
              )}

              {prepPlan && !generating && (
                <button
                  type="button"
                  onClick={() => setTab("preparar")}
                  className="mt-4 flex w-full items-center gap-3 rounded-2xl border border-teal-200/70 bg-teal-50/70 px-4 py-3 text-left"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-600 text-white">
                    <ChefHat className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-stone-900">
                      {prepPlan.mode === "todo"
                        ? "Batch cooking · toda la semana"
                        : "Batch cooking · bases del domingo"}
                    </span>
                    <span className="block text-xs text-stone-600">
                      {prepPlan.totalMins} min · ver pasos en Preparar
                    </span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-stone-400" />
                </button>
              )}

              {!generating && (
                <div className="mt-8 space-y-2.5 pb-2">
                  <button
                    type="button"
                    disabled={regenDay === selectedDay || regenMealId != null}
                    onClick={() => void generate([selectedDay])}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-2xl border border-stone-200/90 bg-white/80 px-4 py-3.5 text-left transition",
                      "hover:border-stone-300 hover:bg-white active:scale-[0.99]",
                      "disabled:pointer-events-none disabled:opacity-50"
                    )}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-stone-600">
                      <RefreshCw
                        className={cn(
                          "h-4 w-4",
                          regenDay === selectedDay && "animate-spin"
                        )}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-stone-900">
                        Cambiar este día
                      </span>
                      <span className="block text-xs text-stone-500">
                        Nuevos platos solo para {DAY_LABELS[selectedDay].toLowerCase()}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={regenDay != null || regenMealId != null}
                    onClick={() => setConfirmGenerate(true)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-2xl border border-amber-200/80 bg-amber-50/80 px-4 py-3.5 text-left transition",
                      "hover:border-amber-300 hover:bg-amber-50 active:scale-[0.99]",
                      "disabled:pointer-events-none disabled:opacity-50"
                    )}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-amber-950">
                        Menú nuevo de la semana
                      </span>
                      <span className="block text-xs text-amber-900/65">
                        Regenera todos los días de golpe
                      </span>
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ———————————— PREPARAR ———————————— */}
      {tab === "preparar" && (
        <PrepTab
          plan={prepPlan}
          meals={meals}
          weekStartIso={weekStartIso}
          isNextWeek={isNextWeek}
          isWeekend={isWeekend}
          prepMode={preferenceInitial?.prepMode ?? "bases"}
          weekPending={weekPending}
          onOpenMeal={openMeal}
          onGoWeek={(next) => goWeek(next, "preparar")}
          onGoMenu={() => setTab("menu")}
          onGoSettings={() => setTab("ajustes")}
        />
      )}

      {/* ———————————— COMPRA ———————————— */}
      {tab === "compra" && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-semibold text-stone-900">
                Lista de la compra
              </h1>
              <p className="text-sm text-stone-500">
                {shopping && shopping.length > 0
                  ? `${shoppingTotals.done} de ${shopping.length} en el carro`
                  : "Para todo el menú de la semana"}
              </p>
              {preferenceInitial?.weeklyBudgetEuros != null &&
                shopping &&
                shoppingTotals.pricedCount > 0 && (
                  <p
                    className={cn(
                      "mt-1 text-sm font-medium",
                      shoppingTotals.estimatedTotal >
                        preferenceInitial.weeklyBudgetEuros
                        ? "text-rose-700"
                        : "text-teal-800"
                    )}
                  >
                    Estimado{" "}
                    {shoppingTotals.estimatedTotal.toLocaleString("es-ES", {
                      style: "currency",
                      currency: "EUR",
                      maximumFractionDigits: 0,
                    })}{" "}
                    / {preferenceInitial.weeklyBudgetEuros} €
                    {shoppingTotals.estimatedTotal >
                    preferenceInitial.weeklyBudgetEuros
                      ? " · por encima del tope"
                      : ""}
                  </p>
                )}
            </div>
            {shopping && shopping.length > 0 && (
              <div className="flex shrink-0 gap-1">
                <button
                  type="button"
                  onClick={() => ticketInputRef.current?.click()}
                  disabled={ticketLoading}
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-stone-600 shadow-soft disabled:opacity-50"
                  aria-label="Subir ticket para precios"
                  title="Subir ticket para precios"
                >
                  {ticketLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Receipt className="h-4 w-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setEditPrices((v) => !v)}
                  aria-pressed={editPrices}
                  className={cn(
                    "flex h-10 items-center rounded-xl px-3 text-xs font-medium shadow-soft",
                    editPrices ? "bg-navy text-white" : "bg-white text-stone-600"
                  )}
                >
                  €
                </button>
              </div>
            )}
          </div>

          {shopping && shopping.length > 0 && (
            <div className="sticky top-[calc(env(safe-area-inset-top)+1.5rem)] z-20 h-1.5 overflow-hidden rounded-full bg-stone-200/80 md:top-16">
              <div
                className="h-full rounded-full bg-teal transition-all"
                style={{
                  width: `${(shoppingTotals.done / shopping.length) * 100}%`,
                }}
              />
            </div>
          )}

          {!meals.length ? (
            <EmptyHint
              text="Cuando tengáis menú, aquí aparecerá todo lo que hay que comprar."
              action="Ir al menú"
              onAction={() => setTab("menu")}
            />
          ) : shoppingLoading && !shopping ? (
            <ShoppingListSkeleton />
          ) : shopping ? (
            <>
              <ShoppingPanel
                shopping={shopping}
                orderedShopping={orderedShopping}
                shoppingTotals={shoppingTotals}
                checked={checked}
                savingPrice={savingPrice}
                editPrices={editPrices}
                onToggle={toggleChecked}
                onSavePrice={savePrice}
                setShopping={setShopping}
              />
              {shoppingTotals.done > 0 && (
                <button
                  type="button"
                  onClick={resetChecked}
                  className="mx-auto block text-sm text-stone-500 underline underline-offset-4"
                >
                  Desmarcar todo
                </button>
              )}
            </>
          ) : (
            <EmptyHint
              text="No se pudo cargar la lista."
              action="Reintentar"
              onAction={() => void loadShopping()}
            />
          )}
        </div>
      )}

      {/* ———————————— RECETAS ———————————— */}
      {tab === "recetas" && (
        <div className="space-y-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-stone-900">
              Vuestro recetario
            </h1>
            <p className="text-sm text-stone-500">
              Los platos con <Heart className="inline h-3.5 w-3.5 fill-amber-500 text-amber-500" /> se
              repiten en los próximos menús.
            </p>
          </div>
          {loadingRecipes && !recipes && (
            <p className="text-sm text-stone-400">Cargando recetas…</p>
          )}
          {recipes && recipes.length === 0 && (
            <EmptyHint
              text="Aún no hay recetas. Toca el corazón en los platos que os gusten y aparecerán aquí."
              action="Ir al menú"
              onAction={() => setTab("menu")}
            />
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {(recipes ?? []).map((recipe) => (
              <button
                key={recipe.id}
                type="button"
                onClick={() => setSelected({ kind: "recipe", ...recipe })}
                className="overflow-hidden rounded-2xl bg-white text-left shadow-soft active:scale-[0.98]"
              >
                <MealPhoto
                  src={recipe.imageUrl}
                  alt={recipe.name}
                  className="aspect-square w-full"
                />
                <div className="p-2.5">
                  <p className="line-clamp-2 text-sm font-medium leading-snug text-stone-900">
                    {recipe.name}
                  </p>
                  {recipe.estimatedMins != null && (
                    <p className="mt-0.5 text-xs text-stone-500">
                      {recipe.estimatedMins} min
                    </p>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ———————————— AJUSTES ———————————— */}
      {tab === "ajustes" && (
        <div className="space-y-6">
          <div>
            <h1 className="font-display text-2xl font-semibold text-stone-900">
              Ajustes
            </h1>
            <p className="text-sm text-stone-500">
              Cómo queréis que sean los menús · se combina con el resto del hogar
            </p>
          </div>
          <div className="rounded-3xl bg-white p-4 shadow-soft sm:p-6">
            <PreferencesForm initial={preferenceInitial} />
          </div>
          <PushReminder />
          <div className="divide-y divide-stone-100 overflow-hidden rounded-3xl bg-white shadow-soft">
            <a
              href="/configuracion"
              className="flex items-center justify-between px-4 py-4 text-sm font-medium text-stone-800"
            >
              Hogar e invitaciones
              <ChevronRight className="h-4 w-4 text-stone-400" />
            </a>
            <button
              type="button"
              onClick={() => void signOut()}
              className="flex w-full items-center justify-between px-4 py-4 text-left text-sm font-medium text-red-600"
            >
              Cerrar sesión
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <input
        ref={ticketInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void onTicketFile(e.target.files?.[0] ?? null)}
      />

      {ticketReview && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-stone-900/45 sm:items-center sm:p-4"
          onClick={() => !ticketSaving && setTicketReview(null)}
        >
          <div
            className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-stone-100 px-5 py-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-stone-900">
                  Precios del ticket
                </h2>
                <p className="text-sm text-stone-500">
                  {ticketReview.store ?? "Supermercado"}
                  {ticketReview.date ? ` · ${ticketReview.date}` : ""}
                  {ticketReview.totalPaid != null
                    ? ` · total ${ticketReview.totalPaid.toLocaleString("es-ES", {
                        style: "currency",
                        currency: "EUR",
                      })}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTicketReview(null)}
                className="rounded-full p-2 text-stone-500 hover:bg-stone-100"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto px-5 py-4">
              <p className="mb-3 text-xs text-stone-500">
                Revisa y corrige si hace falta. Al peso se guarda{" "}
                <span className="font-medium text-stone-700">€/kg</span>, en
                líquidos <span className="font-medium text-stone-700">€/l</span>{" "}
                — no el total de la línea.
              </p>
              <ul className="space-y-2">
                {ticketReview.items.map((item, idx) => (
                  <li
                    key={`ticket-item-${idx}`}
                    className="rounded-xl border border-stone-100 bg-stone-50/80 px-3 py-2.5"
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setTicketReview((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  items: prev.items.map((row, i) =>
                                    i === idx
                                      ? { ...row, selected: !row.selected }
                                      : row
                                  ),
                                }
                              : prev
                          )
                        }
                        className={cn(
                          "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border-2",
                          item.selected
                            ? "border-teal bg-teal text-white"
                            : "border-stone-300 bg-white text-transparent"
                        )}
                        aria-pressed={item.selected}
                      >
                        <Check className="h-4 w-4" strokeWidth={3} />
                      </button>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <input
                          type="text"
                          className="h-9 w-full rounded-lg border border-stone-200 bg-white px-2.5 text-sm font-medium text-stone-900"
                          value={item.name}
                          onChange={(e) => {
                            const name = e.target.value;
                            setTicketReview((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    items: prev.items.map((row, i) =>
                                      i === idx ? { ...row, name } : row
                                    ),
                                  }
                                : prev
                            );
                          }}
                        />
                        {item.ticketNote && (
                          <p className="text-[11px] text-stone-400">
                            {item.ticketNote}
                          </p>
                        )}
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            className="h-9 w-24 rounded-lg border border-stone-200 bg-white px-2 text-right text-sm"
                            value={item.priceInput}
                            onChange={(e) => {
                              const priceInput = sanitizePriceTyping(
                                e.target.value
                              );
                              const parsed = parsePriceInput(priceInput);
                              setTicketReview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      items: prev.items.map((row, i) =>
                                        i === idx
                                          ? {
                                              ...row,
                                              priceInput,
                                              suggestedPrice:
                                                parsed ?? row.suggestedPrice,
                                            }
                                          : row
                                      ),
                                    }
                                  : prev
                              );
                            }}
                            onBlur={() => {
                              const parsed = parsePriceInput(item.priceInput);
                              if (parsed == null) return;
                              setTicketReview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      items: prev.items.map((row, i) =>
                                        i === idx
                                          ? {
                                              ...row,
                                              suggestedPrice: parsed,
                                              priceInput:
                                                formatPriceInput(parsed),
                                            }
                                          : row
                                      ),
                                    }
                                  : prev
                              );
                            }}
                          />
                          <select
                            className="h-9 rounded-lg border border-stone-200 bg-white px-2 text-xs font-medium text-stone-600"
                            value={item.priceUnit}
                            onChange={(e) => {
                              const priceUnit = e.target.value as
                                | "kg"
                                | "l"
                                | "ud";
                              setTicketReview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      items: prev.items.map((row, i) =>
                                        i === idx ? { ...row, priceUnit } : row
                                      ),
                                    }
                                  : prev
                              );
                            }}
                          >
                            <option value="kg">€/kg</option>
                            <option value="l">€/l</option>
                            <option value="ud">€/ud</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex gap-2 border-t border-stone-100 px-5 py-4">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={() => setTicketReview(null)}
                disabled={ticketSaving}
              >
                Cancelar
              </Button>
              <Button
                variant="amber"
                className="flex-1"
                loading={ticketSaving}
                onClick={() => void saveTicketPrices()}
              >
                Guardar precios
              </Button>
            </div>
          </div>
        </div>
      )}

      {selected && (
        <RecipeSheet
          item={selected}
          prepDish={
            selected.kind === "meal"
              ? prepDishes.get(`${selected.dayOfWeek}-${selected.mealType}`)
              : undefined
          }
          onClose={() => setSelected(null)}
          onFavorite={
            selected.kind === "meal"
              ? () => toggleFavorite(selected.id)
              : undefined
          }
          onCheat={
            selected.kind === "meal"
              ? () => toggleCheat(selected.id)
              : undefined
          }
          onRemoveRecipe={
            selected.kind === "recipe"
              ? () => removeRecipe(selected.id)
              : undefined
          }
          onReplace={
            selected.kind === "meal"
              ? () => setConfirmReplace(selected)
              : undefined
          }
          replaceLoading={
            selected.kind === "meal" && regenMealId === selected.id
          }
          onGeneratePhoto={
            selected.kind === "meal"
              ? () => generatePhoto(selected.id)
              : undefined
          }
          photoLoading={
            selected.kind === "meal" && photoLoadingId === selected.id
          }
        />
      )}

      {confirmGenerate && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-stone-900/45 p-4 sm:items-center"
          onClick={() => setConfirmGenerate(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-xl font-semibold text-stone-900">
              ¿Generar menú nuevo?
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-stone-600">
              Se sobrescribirá el menú de esta semana (comidas, cenas y fotos).
              Los favoritos de la biblioteca no se pierden.
            </p>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="secondary"
                onClick={() => setConfirmGenerate(false)}
              >
                Cancelar
              </Button>
              <Button
                variant="amber"
                loading={generating}
                onClick={() => {
                  setConfirmGenerate(false);
                  setTab("menu");
                  void generate();
                }}
              >
                <Sparkles className="h-4 w-4" />
                Sí, generar
              </Button>
            </div>
          </div>
        </div>
      )}

      {confirmReplace && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-stone-900/45 p-4 sm:items-center"
          onClick={() => !regenMealId && setConfirmReplace(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-xl font-semibold text-stone-900">
              ¿Sustituir este plato?
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-stone-600">
              Se sustituirá «{confirmReplace.name}» por otro nuevo (incluida la
              foto). El resto del menú no cambia.
            </p>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="secondary"
                disabled={!!regenMealId}
                onClick={() => setConfirmReplace(null)}
              >
                Cancelar
              </Button>
              <Button
                variant="amber"
                loading={regenMealId === confirmReplace.id}
                onClick={() => void replaceMeal(confirmReplace)}
              >
                <RefreshCw className="h-4 w-4" />
                Sí, sustituir
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MealPhoto({
  src,
  alt,
  className,
  onGenerate,
  generating,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  onGenerate?: () => void;
  generating?: boolean;
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden bg-gradient-to-br from-amber-100 via-stone-100 to-teal-50",
        className
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          className="h-full w-full object-cover"
          loading="lazy"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3">
          <span className="text-xs font-medium uppercase tracking-wider text-amber-700/50">
            Sin foto
          </span>
          {onGenerate && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onGenerate();
              }}
              disabled={generating}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-xs font-medium text-amber-900 shadow-sm ring-1 ring-amber-200/80 transition hover:bg-white disabled:opacity-60"
            >
              <ImagePlus
                className={cn("h-3.5 w-3.5", generating && "animate-pulse")}
              />
              {generating ? "Generando…" : "Generar foto"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function WeekSwitch({
  isNextWeek,
  pending,
  onChange,
  className,
}: {
  isNextWeek: boolean;
  pending?: boolean;
  onChange: (nextWeek: boolean) => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid w-full max-w-[17.5rem] grid-cols-2 rounded-full bg-white/75 p-1 text-sm font-semibold shadow-[0_1px_0_rgba(16,32,56,0.04)] ring-1 ring-stone-200/80",
        pending && "pointer-events-none opacity-55",
        className
      )}
    >
      {[
        { next: false, label: "Esta semana" },
        { next: true, label: "Próxima" },
      ].map((opt) => (
        <button
          key={opt.label}
          type="button"
          disabled={pending}
          onClick={() => opt.next !== isNextWeek && onChange(opt.next)}
          aria-pressed={opt.next === isNextWeek}
          className={cn(
            "rounded-full px-2 py-2 transition",
            opt.next === isNextWeek
              ? "bg-navy text-white shadow-sm"
              : "text-stone-500 active:bg-stone-100/80"
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

const SHORT_DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const MEAL_TYPE_SHORT: Record<Meal["mealType"], string> = {
  DESAYUNO: "desayuno",
  COMIDA: "comida",
  CENA: "cena",
};

function loadPrepDone(weekStartIso: string): Set<number> {
  try {
    const raw = localStorage.getItem(`xaxa-prep-${weekStartIso.slice(0, 10)}`);
    return new Set(raw ? (JSON.parse(raw) as number[]) : []);
  } catch {
    return new Set();
  }
}

function PrepTab({
  plan,
  meals,
  weekStartIso,
  isNextWeek,
  isWeekend,
  prepMode,
  weekPending,
  onOpenMeal,
  onGoWeek,
  onGoMenu,
  onGoSettings,
}: {
  plan: PrepPlan | null;
  meals: Meal[];
  weekStartIso: string;
  isNextWeek: boolean;
  isWeekend: boolean;
  prepMode: PrepMode;
  weekPending: boolean;
  onOpenMeal: (m: Meal) => void;
  onGoWeek: (next: boolean) => void;
  onGoMenu: () => void;
  onGoSettings: () => void;
}) {
  const [done, setDone] = useState<Set<number>>(() => new Set());
  useEffect(() => {
    setDone(loadPrepDone(weekStartIso));
  }, [weekStartIso]);

  function toggleStep(i: number) {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      try {
        localStorage.setItem(
          `xaxa-prep-${weekStartIso.slice(0, 10)}`,
          JSON.stringify(Array.from(next))
        );
      } catch {
        // ignore
      }
      return next;
    });
  }

  // Para qué platos sirve cada base (modo "bases")
  const usage = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const m of [...meals].sort(
      (a, b) => a.dayOfWeek - b.dayOfWeek || a.mealType.localeCompare(b.mealType)
    )) {
      for (const base of m.usesPrep ?? []) {
        const key = base.toLowerCase();
        const list = map.get(key) ?? [];
        list.push(`${SHORT_DAYS[m.dayOfWeek]} ${MEAL_TYPE_SHORT[m.mealType]}`);
        map.set(key, list);
      }
    }
    return map;
  }, [meals]);

  const dishes = useMemo(
    () =>
      (plan?.dishes ?? [])
        .map((d) => ({
          ...d,
          meal: meals.find(
            (m) => m.dayOfWeek === d.dayOfWeek && m.mealType === d.mealType
          ),
        }))
        .sort(
          (a, b) =>
            a.dayOfWeek - b.dayOfWeek || a.mealType.localeCompare(b.mealType)
        ),
    [plan, meals]
  );

  const effectiveMode: PrepMode = plan?.mode ?? prepMode;
  const batchLabel =
    effectiveMode === "todo"
      ? "Batch cooking · toda la semana el domingo"
      : effectiveMode === "bases"
        ? "Batch cooking · bases el domingo"
        : "Sin batch cooking · cocináis cada día";
  const batchHint =
    effectiveMode === "todo"
      ? "Cocináis casi todo el domingo; entre semana recalentáis el táper."
      : effectiveMode === "bases"
        ? "El domingo hacéis bases; entre semana solo montáis el plato."
        : "No hay sesión de domingo. Cambiadlo en Ajustes si queréis batch cooking.";

  const header = (
    <div className="space-y-3">
      <WeekSwitch
        isNextWeek={isNextWeek}
        pending={weekPending}
        onChange={onGoWeek}
      />
      <div>
        <p
          className={cn(
            "inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide",
            effectiveMode === "ninguna"
              ? "bg-stone-100 text-stone-600"
              : "bg-teal-50 text-teal-800"
          )}
        >
          {batchLabel}
        </p>
        <h1 className="font-display mt-1.5 text-2xl font-semibold text-stone-900">
          {plan?.mode === "todo"
            ? "Cocinar la semana"
            : plan
              ? "Preparar el domingo"
              : "Preparar"}
        </h1>
        <p className="mt-0.5 text-sm text-stone-500">
          {plan
            ? `${batchHint} · ${plan.totalMins} min · ${done.size}/${plan.steps.length} hechos`
            : batchHint}
        </p>
      </div>
      {!isNextWeek && isWeekend && (
        <button
          type="button"
          onClick={() => onGoWeek(true)}
          className="flex w-full items-center gap-3 rounded-2xl bg-navy px-4 py-3 text-left text-white"
        >
          <CalendarPlus className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1 text-sm">
            Lo de este domingo es para <strong>la semana que viene</strong>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0" />
        </button>
      )}
    </div>
  );

  if (!plan) {
    return (
      <div className="space-y-4">
        {header}
        {prepMode === "ninguna" ? (
          <EmptyHint
            text="Ahora mismo no usáis batch cooking (cocináis cada día). Si queréis bases o toda la semana el domingo, cambiadlo en Ajustes y cread el menú de nuevo."
            action="Ir a Ajustes"
            onAction={onGoSettings}
          />
        ) : (
          <EmptyHint
            text={
              meals.length
                ? "Tenéis batch cooking activado, pero este menú se generó sin plan de domingo. Cread un menú nuevo y aparecerá aquí el plan ordenado."
                : "Cuando creéis el menú, aquí saldrá el plan de batch cooking del domingo, paso a paso."
            }
            action="Ir al menú"
            onAction={onGoMenu}
          />
        )}
        <PushReminder />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      {plan.mode === "todo" && dishes.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-stone-800">
            Qué dejáis hecho ({dishes.length} táperes)
          </h2>
          <ul className="divide-y divide-stone-100 overflow-hidden rounded-3xl bg-white shadow-soft">
            {dishes.map((d) => (
              <li key={`${d.dayOfWeek}-${d.mealType}`}>
                <button
                  type="button"
                  disabled={!d.meal}
                  onClick={() => d.meal && onOpenMeal(d.meal)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left"
                >
                  <span className="w-16 shrink-0 text-xs font-medium uppercase leading-tight text-stone-400">
                    {SHORT_DAYS[d.dayOfWeek]}
                    <br />
                    {MEAL_TYPE_SHORT[d.mealType]}
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-medium text-stone-900">
                    {d.meal?.name ?? "—"}
                  </span>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                      d.storage === "congelador"
                        ? "bg-sky-50 text-sky-800"
                        : "bg-teal-50 text-teal-800"
                    )}
                  >
                    {d.storage === "congelador" && <Snowflake className="h-3 w-3" />}
                    {d.storage === "congelador" ? "Congelador" : "Nevera"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {plan.mode !== "todo" && plan.bases.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-stone-800">
            Bases para la semana
          </h2>
          <ul className="space-y-2">
            {plan.bases.map((b) => {
              const usedIn = usage.get(b.name.toLowerCase()) ?? [];
              return (
                <li key={b.name} className="rounded-2xl bg-white px-4 py-3 text-sm shadow-soft">
                  <p className="font-medium text-stone-900">
                    {b.name}
                    {b.keepsDays != null && (
                      <span className="ml-1.5 text-xs font-normal text-stone-500">
                        · aguanta {b.keepsDays} días
                      </span>
                    )}
                  </p>
                  {(b.ingredients?.length ?? 0) > 0 && (
                    <p className="mt-0.5 text-xs leading-relaxed text-stone-500">
                      {b.ingredients!.map(formatIngredient).join(" · ")}
                    </p>
                  )}
                  {usedIn.length > 0 && (
                    <p className="mt-0.5 text-xs text-teal-800">
                      Para: {usedIn.join(", ")}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-stone-800">Paso a paso</h2>
          {done.size > 0 && (
            <button
              type="button"
              onClick={() => {
                setDone(new Set());
                try {
                  localStorage.removeItem(`xaxa-prep-${weekStartIso.slice(0, 10)}`);
                } catch {
                  // ignore
                }
              }}
              className="text-xs text-stone-500 underline underline-offset-4"
            >
              Empezar de nuevo
            </button>
          )}
        </div>
        <ol className="space-y-2">
          {plan.steps.map((step, i) => {
            const isDone = done.has(i);
            const tagMatch = step.match(/^\s*\[([^\]]+)\]\s*/);
            const tag = tagMatch?.[1];
            const text = tagMatch ? step.slice(tagMatch[0].length) : step;
            return (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => toggleStep(i)}
                  aria-pressed={isDone}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-2xl bg-white px-3 py-3 text-left shadow-soft transition",
                    isDone && "opacity-50"
                  )}
                >
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-2 text-xs font-semibold",
                      isDone
                        ? "border-teal bg-teal text-white"
                        : "border-stone-300 text-stone-500"
                    )}
                  >
                    {isDone ? <Check className="h-4 w-4" strokeWidth={3} /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1 pt-0.5 text-sm leading-relaxed text-stone-700">
                    {tag && (
                      <span className="mb-0.5 block text-xs font-semibold uppercase tracking-wide text-amber-700">
                        {tag}
                      </span>
                    )}
                    <span className={cn(isDone && "line-through")}>{text}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      <PushReminder />
    </div>
  );
}

function DayMealRow({
  label,
  meal,
  prepDish,
  loading,
  onOpen,
  onFavorite,
  onCheat,
}: {
  label: string;
  meal?: Meal;
  /** Plato que se deja hecho el domingo (modo "todo") */
  prepDish?: PrepDish;
  loading?: boolean;
  onOpen: (m: Meal) => void;
  onFavorite: (id: string) => void;
  onCheat: (id: string) => void;
}) {
  if (!meal) {
    return (
      <div className="flex items-center gap-3 rounded-3xl border border-dashed border-stone-200 bg-white/50 p-3">
        <div className="h-24 w-24 shrink-0 rounded-2xl bg-stone-100" />
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
            {label}
          </p>
          <p className="text-sm text-stone-400">Sin plato</p>
        </div>
      </div>
    );
  }

  const isCheat = !!meal.isCheat;

  return (
    <div
      className={cn(
        "relative flex items-stretch gap-3 rounded-3xl bg-white p-3 shadow-soft transition active:scale-[0.99]",
        isCheat && "ring-1 ring-rose-200/80",
        loading && "opacity-60"
      )}
    >
      <button
        type="button"
        onClick={() => onOpen(meal)}
        className="flex min-w-0 flex-1 items-stretch gap-3 text-left"
      >
        <MealPhoto
          src={meal.imageUrl}
          alt={meal.name}
          className="h-24 w-24 shrink-0 rounded-2xl"
        />
        <span className="flex min-w-0 flex-1 flex-col py-0.5 pr-8">
          <span className="text-xs font-medium uppercase tracking-wide text-amber-700/80">
            {label}
          </span>
          <span className="mt-0.5 line-clamp-2 text-[17px] font-semibold leading-snug text-stone-900">
            {meal.name}
          </span>
          <span className="mt-auto flex flex-wrap items-center gap-1.5 pt-1.5 text-xs text-stone-500">
            {isCheat && (
              <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-1.5 py-0.5 text-rose-800">
                <Cookie className="h-3 w-3" />
                Trampa
              </span>
            )}
            {!isCheat && meal.estimatedMins != null && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {meal.estimatedMins} min
              </span>
            )}
            {meal.recipeId && (
              <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-amber-800">
                Recetario
              </span>
            )}
            {!isCheat &&
              (prepDish ? (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5",
                    prepDish.storage === "congelador"
                      ? "bg-sky-50 text-sky-800"
                      : "bg-teal-50 text-teal-800"
                  )}
                >
                  {prepDish.storage === "congelador" && (
                    <Snowflake className="h-3 w-3" />
                  )}
                  Táper del domingo
                </span>
              ) : (
                (meal.usesPrep?.length ?? 0) > 0 && (
                  <span className="rounded-md bg-teal-50 px-1.5 py-0.5 text-teal-800">
                    Del domingo
                  </span>
                )
              ))}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => onFavorite(meal.id)}
        className="absolute right-2 top-2 rounded-full p-2 active:bg-amber-50"
        aria-label={meal.isFavorite ? "Quitar de favoritos" : "Guardar en el recetario"}
      >
        <Heart
          className={cn(
            "h-5 w-5",
            meal.isFavorite ? "fill-amber-500 text-amber-500" : "text-stone-300"
          )}
        />
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onCheat(meal.id);
        }}
        className="absolute bottom-2 right-2 rounded-full p-2 active:bg-rose-50"
        aria-label={isCheat ? "Quitar día trampa" : "Marcar día trampa"}
        title={isCheat ? "Quitar día trampa" : "Marcar día trampa"}
      >
        <Cookie
          className={cn(
            "h-5 w-5",
            isCheat ? "fill-rose-500 text-rose-500" : "text-stone-300"
          )}
        />
      </button>
      {loading && (
        <Loader2 className="absolute bottom-3 right-10 h-4 w-4 animate-spin text-amber-600" />
      )}
    </div>
  );
}

function EmptyHint({
  text,
  action,
  onAction,
}: {
  text: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-3xl border border-dashed border-stone-200 bg-white/60 px-6 py-10 text-center">
      <p className="text-sm text-stone-500">{text}</p>
      <Button variant="secondary" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

function RecipeSheet({
  item,
  prepDish,
  onClose,
  onFavorite,
  onCheat,
  onRemoveRecipe,
  onReplace,
  replaceLoading,
  onGeneratePhoto,
  photoLoading,
}: {
  item: DetailItem;
  prepDish?: PrepDish;
  onClose: () => void;
  onFavorite?: () => void;
  onCheat?: () => void;
  onRemoveRecipe?: () => void;
  onReplace?: () => void;
  replaceLoading?: boolean;
  onGeneratePhoto?: () => void;
  photoLoading?: boolean;
}) {
  const difficulty = item.difficulty ?? "MEDIA";
  const mins = item.estimatedMins;
  const ingredients = Array.isArray(item.ingredients) ? item.ingredients : [];
  const isCheat = item.kind === "meal" && !!item.isCheat;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-stone-900/45 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative shrink-0">
          <MealPhoto
            src={item.imageUrl}
            alt={item.name}
            className="aspect-[16/10] w-full"
            onGenerate={
              !item.imageUrl && onGeneratePhoto ? onGeneratePhoto : undefined
            }
            generating={photoLoading}
          />
          <button
            type="button"
            onClick={onClose}
            className="absolute right-3 top-3 rounded-full bg-white/90 p-2 text-stone-700 shadow"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 pb-8 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-2xl font-semibold text-stone-900">
                {item.name}
              </h3>
              {item.description && (
                <p className="mt-2 text-sm leading-relaxed text-stone-600">
                  {item.description}
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-1">
              {item.kind === "meal" && onCheat && (
                <button
                  type="button"
                  onClick={onCheat}
                  className="rounded-xl p-2 hover:bg-rose-50"
                  aria-label={isCheat ? "Quitar día trampa" : "Marcar día trampa"}
                  title={isCheat ? "Quitar día trampa" : "Marcar día trampa"}
                >
                  <Cookie
                    className={cn(
                      "h-5 w-5",
                      isCheat
                        ? "fill-rose-500 text-rose-500"
                        : "text-stone-300"
                    )}
                  />
                </button>
              )}
              {item.kind === "meal" && onReplace && (
                <button
                  type="button"
                  onClick={onReplace}
                  disabled={replaceLoading}
                  className="rounded-xl p-2 text-stone-500 hover:bg-amber-50 hover:text-amber-800 disabled:opacity-50"
                  aria-label="Cambiar plato"
                  title="Cambiar plato"
                >
                  <RefreshCw
                    className={cn("h-5 w-5", replaceLoading && "animate-spin")}
                  />
                </button>
              )}
              {item.kind === "meal" && onFavorite && (
                <button
                  type="button"
                  onClick={onFavorite}
                  className="rounded-xl p-2 hover:bg-amber-50"
                >
                  <Heart
                    className={cn(
                      "h-5 w-5",
                      item.isFavorite
                        ? "fill-amber-500 text-amber-500"
                        : "text-stone-300"
                    )}
                  />
                </button>
              )}
            </div>
          </div>

          {isCheat && (
            <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-900">
              Día trampa: no entra en la lista de la compra. Marcado como lo que
              hayáis pedido o cocinado fuera del menú.
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-3 text-xs text-stone-600">
            {!isCheat && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1.5 font-medium text-amber-800">
                {DIFFICULTY_LABEL[difficulty]}
              </span>
            )}
            {isCheat && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1.5 font-medium text-rose-800">
                <Cookie className="h-3.5 w-3.5" />
                Trampa
              </span>
            )}
            {!isCheat && mins != null && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1.5">
                <Clock className="h-3.5 w-3.5" />
                {mins} min
              </span>
            )}
            {!isCheat && item.servings != null && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1.5">
                <Users className="h-3.5 w-3.5" />
                {item.servings} raciones
              </span>
            )}
          </div>

          {(item.tags?.length ?? 0) > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {item.tags!.map((t) => (
                <span
                  key={t}
                  className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] text-teal-800"
                >
                  {t}
                </span>
              ))}
            </div>
          )}

          {prepDish && (
            <div className="mt-4 rounded-xl bg-teal-50 px-3 py-2.5 text-sm text-teal-900">
              <p className="flex items-center gap-2 font-medium">
                <ChefHat className="h-4 w-4 shrink-0" />
                Se cocina el domingo · táper en{" "}
                {prepDish.storage === "congelador" ? "el congelador" : "la nevera"}
              </p>
              {prepDish.reheat && (
                <p className="mt-1 pl-6">Ese día: {prepDish.reheat}</p>
              )}
              {prepDish.storage === "congelador" && (
                <p className="mt-1 pl-6">
                  Sácalo a la nevera la noche anterior.
                </p>
              )}
            </div>
          )}

          {item.kind === "meal" && (item.usesPrep?.length ?? 0) > 0 && (
            <p className="mt-4 flex gap-2 rounded-xl bg-teal-50 px-3 py-2.5 text-sm text-teal-900">
              <ChefHat className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Usa de la preparación del domingo:{" "}
                <strong>{item.usesPrep!.join(", ")}</strong>
              </span>
            </p>
          )}

          {!isCheat && (
            <>
              <h4 className="mt-6 text-sm font-semibold text-stone-800">
                Ingredientes
              </h4>
              {ingredients.length === 0 && item.kind === "meal" ? (
                <p className="mt-2 text-sm text-stone-400">Cargando receta…</p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-sm text-stone-600">
                  {ingredients.map((ing, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-amber-500" />
                      <span>{formatIngredient(ing)}</span>
                    </li>
                  ))}
                </ul>
              )}

              <h4 className="mt-6 text-sm font-semibold text-stone-800">Pasos</h4>
              {item.steps.length === 0 && item.kind === "meal" ? (
                <p className="mt-2 text-sm text-stone-400">Cargando pasos…</p>
              ) : (
                <ol className="mt-2 space-y-3">
                  {item.steps.map((s, i) => (
                    <li key={i} className="flex gap-3 text-sm text-stone-700">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-navy text-[11px] font-semibold text-white">
                        {i + 1}
                      </span>
                      <span className="pt-0.5 leading-relaxed">{s}</span>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}

          {item.kind === "meal" && onCheat && (
            <Button
              className="mt-6 w-full"
              variant="secondary"
              onClick={onCheat}
            >
              <Cookie className="h-4 w-4" />
              {isCheat ? "Quitar día trampa" : "Marcar como día trampa"}
            </Button>
          )}

          {item.kind === "meal" && onReplace && !isCheat && (
            <Button
              className="mt-3 w-full"
              variant="secondary"
              loading={replaceLoading}
              onClick={onReplace}
            >
              <RefreshCw className="h-4 w-4" />
              Cambiar este plato
            </Button>
          )}

          {item.kind === "recipe" && onRemoveRecipe && (
            <Button
              className="mt-6 w-full"
              variant="secondary"
              onClick={onRemoveRecipe}
            >
              Quitar de favoritos
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function ShoppingListSkeleton() {
  return (
    <div className="space-y-3 pb-[env(safe-area-inset-bottom)]" aria-busy>
      <div className="flex items-center gap-2 text-sm text-stone-500">
        <Loader2 className="h-4 w-4 animate-spin text-teal" />
        Preparando productos…
      </div>
      {Array.from({ length: 8 }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 rounded-xl border border-stone-100 bg-stone-50/80 px-3 py-3"
        >
          <div className="h-11 w-11 shrink-0 animate-pulse rounded-xl bg-stone-200/80" />
          <div className="min-w-0 flex-1 space-y-2">
            <div
              className="h-3.5 animate-pulse rounded bg-stone-200/90"
              style={{ width: `${55 + (i % 3) * 12}%` }}
            />
            <div className="h-2.5 w-24 animate-pulse rounded bg-stone-100" />
          </div>
          <div className="h-8 w-16 animate-pulse rounded-lg bg-stone-100" />
        </div>
      ))}
    </div>
  );
}

function ShoppingPanel({
  shopping,
  orderedShopping,
  shoppingTotals,
  checked,
  savingPrice,
  editPrices,
  onToggle,
  onSavePrice,
  setShopping,
}: {
  shopping: ShoppingItem[];
  /** Muestra los campos para editar precios (por defecto, lista limpia) */
  editPrices: boolean;
  orderedShopping: ShoppingItem[];
  shoppingTotals: { estimatedTotal: number; pricedCount: number; done: number };
  checked: Set<string>;
  savingPrice: string | null;
  onToggle: (name: string) => void;
  onSavePrice: (
    name: string,
    unitPrice: number,
    priceUnit?: "kg" | "l" | "ud"
  ) => void;
  setShopping: React.Dispatch<React.SetStateAction<ShoppingItem[] | null>>;
}) {
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});

  if (shopping.length === 0) {
    return <p className="text-sm text-stone-500">Sin ingredientes</p>;
  }

  return (
    <div className="space-y-4 pb-[env(safe-area-inset-bottom)]">
      <ul className="space-y-2">
        {orderedShopping.map((item) => {
          const done = checked.has(item.name);
          const priceUnit = item.priceUnit ?? "ud";
          return (
            <li
              key={item.name}
              className={cn(
                "flex items-center gap-3 rounded-2xl bg-white px-3 py-2.5 text-sm text-stone-700 shadow-soft",
                done && "opacity-55"
              )}
            >
              <button
                type="button"
                onClick={() => onToggle(item.name)}
                aria-pressed={done}
                className={cn(
                  "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 transition",
                  done
                    ? "border-teal bg-teal text-white"
                    : "border-stone-300 bg-white text-transparent active:border-teal"
                )}
              >
                <Check className="h-5 w-5" strokeWidth={3} />
              </button>

              <button
                type="button"
                onClick={() => onToggle(item.name)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <p
                    className={cn(
                      "min-w-0 text-[15px] font-medium text-stone-900",
                      done && "line-through decoration-stone-400"
                    )}
                  >
                    {item.name}
                  </p>
                  <p
                    className={cn(
                      "shrink-0 text-base font-semibold tabular-nums text-teal-800",
                      done && "text-stone-400 line-through"
                    )}
                  >
                    {item.totalQty
                      ? item.totalQty
                      : item.quantities.length > 0
                        ? item.quantities.join(" + ")
                        : item.count > 1
                          ? `×${item.count}`
                          : "—"}
                  </p>
                </div>
                {item.unitPrice != null && (
                  <p className="mt-0.5 text-xs text-stone-400">
                    {item.unitPrice.toLocaleString("es-ES", {
                      style: "currency",
                      currency: "EUR",
                    })}
                    /{priceUnit}
                  </p>
                )}
              </button>

              {!editPrices && item.lineEstimate != null && (
                <p className="shrink-0 text-xs text-stone-400">
                  {item.lineEstimate.toLocaleString("es-ES", {
                    style: "currency",
                    currency: "EUR",
                  })}
                </p>
              )}

              {editPrices && (
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                <p className="text-sm font-semibold text-stone-800">
                  {item.lineEstimate != null
                    ? item.lineEstimate.toLocaleString("es-ES", {
                        style: "currency",
                        currency: "EUR",
                      })
                    : "—"}
                </p>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    title="Precio de catálogo"
                    className="h-8 w-14 rounded-lg border border-stone-200 bg-white px-1.5 text-right text-xs"
                    value={
                      priceDrafts[item.name] ??
                      (item.unitPrice != null
                        ? formatPriceInput(item.unitPrice)
                        : "")
                    }
                    placeholder="—"
                    disabled={savingPrice === item.name}
                    onChange={(e) => {
                      const priceInput = sanitizePriceTyping(e.target.value);
                      setPriceDrafts((d) => ({
                        ...d,
                        [item.name]: priceInput,
                      }));
                      const parsed =
                        priceInput === "" ? null : parsePriceInput(priceInput);
                      setShopping((prev) =>
                        prev
                          ? prev.map((row) => {
                              if (row.name !== item.name) return row;
                              const unitPrice =
                                priceInput === ""
                                  ? null
                                  : (parsed ?? row.unitPrice);
                              const pu = row.priceUnit ?? "ud";
                              return {
                                ...row,
                                unitPrice,
                                lineEstimate:
                                  unitPrice != null
                                    ? estimateLineCost({
                                        quantities: row.quantities,
                                        totalQty: row.totalQty ?? null,
                                        unitPrice,
                                        priceUnit: pu,
                                        name: row.name,
                                      })
                                    : null,
                              };
                            })
                          : prev
                      );
                    }}
                    onBlur={(e) => {
                      const parsed = parsePriceInput(e.target.value);
                      setPriceDrafts((d) => {
                        const next = { ...d };
                        delete next[item.name];
                        return next;
                      });
                      if (parsed != null && parsed >= 0) {
                        void onSavePrice(item.name, parsed, priceUnit);
                      }
                    }}
                  />
                  <select
                    className="h-8 rounded-lg border border-stone-200 bg-white px-1 text-[10px] text-stone-500"
                    value={priceUnit}
                    disabled={savingPrice === item.name}
                    onChange={(e) => {
                      const nextUnit = e.target.value as "kg" | "l" | "ud";
                      setShopping((prev) =>
                        prev
                          ? prev.map((row) => {
                              if (row.name !== item.name) return row;
                              const unitPrice = row.unitPrice;
                              return {
                                ...row,
                                priceUnit: nextUnit,
                                lineEstimate:
                                  unitPrice != null
                                    ? estimateLineCost({
                                        quantities: row.quantities,
                                        totalQty: row.totalQty ?? null,
                                        unitPrice,
                                        priceUnit: nextUnit,
                                        name: row.name,
                                      })
                                    : null,
                              };
                            })
                          : prev
                      );
                      if (item.unitPrice != null) {
                        void onSavePrice(item.name, item.unitPrice, nextUnit);
                      }
                    }}
                  >
                    <option value="kg">/kg</option>
                    <option value="l">/l</option>
                    <option value="ud">/ud</option>
                  </select>
                </div>
              </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-amber-700/80">
            Total estimado
          </p>
          <p className="text-xs text-stone-400">
            {shoppingTotals.pricedCount}/{shopping.length} con precio · según
            cantidad de la semana
          </p>
        </div>
        <p className="font-display text-2xl font-semibold text-navy">
          {shoppingTotals.estimatedTotal.toLocaleString("es-ES", {
            style: "currency",
            currency: "EUR",
          })}
        </p>
      </div>
    </div>
  );
}
