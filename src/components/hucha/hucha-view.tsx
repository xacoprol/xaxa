"use client";

import {
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency, formatDate } from "@/lib/utils";
import { computeHuchaBalance } from "@/lib/hucha/balance";
import { cn } from "@/lib/utils";

type Member = { userId: string; name: string };

type Deposit = {
  id: string;
  kind: "IN" | "EMPTY";
  amount: number;
  date: string | Date;
  note: string | null;
  createdAt: string | Date;
  depositedBy: { id: string; name: string };
  isJoint?: boolean;
};

type Spark = { id: number; sx: string; sy: string };

function parseEuro(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!cleaned) return null;
  const n = Number.parseFloat(cleaned);
  if (Number.isNaN(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

function sanitizeEuroTyping(raw: string): string {
  const s = raw.replace(/[^\d.,]/g, "");
  const sep = s.search(/[.,]/);
  if (sep === -1) return s;
  const head = s.slice(0, sep + 1).replace(/\./g, ",");
  const tail = s.slice(sep + 1).replace(/[.,]/g, "");
  return head + tail;
}

function useCountUp(target: number, durationMs = 520) {
  const [value, setValue] = useState(target);
  const fromRef = useRef(target);

  useEffect(() => {
    const from = fromRef.current;
    if (from === target) {
      setValue(target);
      return;
    }
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      fromRef.current = target;
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(from + (target - from) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);

  return value;
}

export function HuchaView({
  initialDeposits,
  members,
  currentUserId,
}: {
  initialDeposits: Deposit[];
  members: Member[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [deposits, setDeposits] = useState(initialDeposits);
  useEffect(() => {
    setDeposits(initialDeposits);
  }, [initialDeposits]);
  const [amountInput, setAmountInput] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [depositedById, setDepositedById] = useState(currentUserId);
  const [isJoint, setIsJoint] = useState(false);
  const jointLabel = members.map((m) => m.name).join(" y ");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [emptying, setEmptying] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [hit, setHit] = useState(false);
  const [coin, setCoin] = useState(false);
  const [sparks, setSparks] = useState<Spark[]>([]);
  const [flashLabel, setFlashLabel] = useState<string | null>(null);
  const sparkId = useRef(0);

  const { balance, byPerson } = useMemo(
    () =>
      computeHuchaBalance(
        deposits.map((d) => ({
          kind: d.kind,
          amount: d.amount,
          createdAt: d.createdAt,
          depositedById: d.depositedBy.id,
          depositedByName: d.depositedBy.name,
          isJoint: d.isJoint,
        })),
        members.map((m) => ({ id: m.userId, name: m.name }))
      ),
    [deposits, members]
  );

  /** Conceptos ya usados (más recientes / frecuentes primero). */
  const conceptSuggestions = useMemo(() => {
    const counts = new Map<string, { label: string; count: number; last: number }>();
    for (const d of deposits) {
      if (d.kind !== "IN" || !d.note?.trim()) continue;
      const label = d.note.trim();
      const key = label
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
      const prev = counts.get(key);
      const last = new Date(d.createdAt).getTime();
      if (prev) {
        prev.count += 1;
        prev.last = Math.max(prev.last, last);
      } else {
        counts.set(key, { label, count: 1, last });
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || b.last - a.last)
      .slice(0, 12)
      .map((c) => c.label);
  }, [deposits]);

  const filteredConcepts = useMemo(() => {
    const q = note.trim().toLowerCase();
    if (!q) return conceptSuggestions;
    return conceptSuggestions.filter(
      (c) =>
        c.toLowerCase().includes(q) &&
        c.toLowerCase() !== q
    );
  }, [conceptSuggestions, note]);

  const displayBalance = useCountUp(balance);

  function closeForm() {
    setShowForm(false);
    setError(null);
  }

  function playDepositAnim(amount: number) {
    setCoin(true);
    setFlashLabel(`+${formatCurrency(amount)}`);
    window.setTimeout(() => {
      setHit(true);
      const burst: Spark[] = Array.from({ length: 8 }, () => {
        sparkId.current += 1;
        const angle = Math.random() * Math.PI * 2;
        const dist = 28 + Math.random() * 36;
        return {
          id: sparkId.current,
          sx: `${Math.cos(angle) * dist}px`,
          sy: `${Math.sin(angle) * dist}px`,
        };
      });
      setSparks(burst);
    }, 380);
    window.setTimeout(() => setCoin(false), 720);
    window.setTimeout(() => setHit(false), 950);
    window.setTimeout(() => setSparks([]), 1000);
    window.setTimeout(() => setFlashLabel(null), 1400);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const amount = parseEuro(amountInput);
    if (amount == null) {
      setError("Introduce un importe válido");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/hucha", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          date,
          note: note.trim() || null,
          depositedById: isJoint ? currentUserId : depositedById,
          isJoint,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "No se pudo guardar");
        return;
      }
      playDepositAnim(amount);
      setDeposits((prev) => [data.deposit, ...prev]);
      setAmountInput("");
      setNote("");
      setDate(new Date().toISOString().slice(0, 10));
      setDepositedById(currentUserId);
      setIsJoint(false);
      setShowForm(false);
      router.refresh();
    } catch {
      setError("No se pudo guardar");
    } finally {
      setLoading(false);
    }
  }

  async function emptyHucha() {
    setEmptying(true);
    setError(null);
    try {
      const res = await fetch("/api/hucha/empty", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "No se pudo vaciar");
        return;
      }
      setDeposits((prev) => [data.deposit, ...prev]);
      setConfirmEmpty(false);
      setFlashLabel("¡Abierta!");
      window.setTimeout(() => setFlashLabel(null), 1200);
      router.refresh();
    } catch {
      setError("No se pudo vaciar");
    } finally {
      setEmptying(false);
    }
  }

  async function removeDeposit(id: string) {
    if (!confirm("¿Borrar este ingreso?")) return;
    const res = await fetch(`/api/hucha/${id}`, { method: "DELETE" });
    if (!res.ok) return;
    setDeposits((prev) => prev.filter((d) => d.id !== id));
    router.refresh();
  }

  return (
    <div className="-mx-4 -mt-1 space-y-0 sm:mx-0">
      {/* Hero orgánico */}
      <section className="hucha-sky relative overflow-hidden px-4 pb-8 pt-2 sm:rounded-3xl sm:px-6 sm:pt-4">
        <div
          className="pointer-events-none absolute -left-8 top-10 h-24 w-36 rounded-[100%] bg-white/50 blur-[1px]"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute right-2 top-6 h-16 w-28 rounded-[100%] bg-white/40"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute bottom-4 left-1/3 h-12 w-40 rounded-[100%] bg-white/35"
          aria-hidden
        />

        <header className="relative z-10 flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-800/70">
              Bloque de casa
            </p>
            <h1 className="font-display mt-0.5 text-4xl font-semibold tracking-tight text-stone-900">
              Hucha
            </h1>
          </div>
          {balance > 0 && (
            <button
              type="button"
              onClick={() => setConfirmEmpty(true)}
              className="rounded-full border border-amber-200/80 bg-white/70 px-3 py-1.5 text-xs font-medium text-amber-900 backdrop-blur-sm transition hover:bg-white"
            >
              Vaciar
            </button>
          )}
        </header>

        <div className="relative z-10 mt-6 flex flex-col items-center">
          <div className="relative">
            {coin && (
              <div
                className="hucha-coin left-1/2 top-0"
                style={{ left: "50%" }}
                aria-hidden
              >
                €
              </div>
            )}
            {sparks.map((s) => (
              <span
                key={s.id}
                className="hucha-spark left-1/2 top-1/2"
                style={
                  {
                    "--sx": s.sx,
                    "--sy": s.sy,
                  } as CSSProperties
                }
                aria-hidden
              />
            ))}
            <div
              className={cn(
                "relative mx-auto h-40 w-40 sm:h-44 sm:w-44",
                hit ? "hucha-block-hit" : "hucha-block-idle"
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/hucha/block.jpg"
                alt="Bloque de interrogación de la hucha"
                width={200}
                height={200}
                className="h-full w-full select-none rounded-2xl object-cover object-center drop-shadow-[0_18px_32px_rgba(180,100,0,0.32)]"
                draggable={false}
              />
            </div>
          </div>

          <div className="relative mt-5 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-900/55">
              Dentro hay
            </p>
            <p className="font-display mt-1 text-5xl font-semibold tabular-nums tracking-tight text-stone-900">
              {formatCurrency(displayBalance)}
            </p>
            {flashLabel && (
              <p className="hucha-pop absolute inset-x-0 -top-7 text-center text-lg font-bold text-amber-700">
                {flashLabel}
              </p>
            )}
          </div>

          {byPerson.length > 0 && (
            <ul className="mt-4 flex flex-wrap justify-center gap-2">
              {byPerson.map((p) => (
                <li
                  key={p.name}
                  className="rounded-full border border-amber-200/70 bg-white/65 px-3 py-1 text-xs font-medium text-stone-700 backdrop-blur-sm"
                >
                  {p.name}{" "}
                  <span className="text-amber-800">{formatCurrency(p.total)}</span>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-amber-500 px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(232,163,23,0.4)] transition hover:bg-amber-600 active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            Meter dinero
          </button>
        </div>
      </section>

      <div className="space-y-5 px-4 pt-5 sm:px-0">
        <section className="space-y-3 pb-[env(safe-area-inset-bottom)]">
          <h2 className="font-display text-lg font-semibold text-stone-800">
            Movimientos
          </h2>
          {deposits.length === 0 ? (
            <p className="rounded-[1.35rem] border border-dashed border-amber-200/80 bg-amber-50/40 px-4 py-10 text-center text-sm text-stone-500">
              El bloque está vacío… por ahora.
              <br />
              <span className="text-amber-800/80">
                Cuando metáis algo, ¡salta la moneda!
              </span>
            </p>
          ) : (
            <ul className="space-y-2">
              {deposits.map((d, i) => {
                const isEmpty = d.kind === "EMPTY";
                return (
                  <li
                    key={d.id}
                    className={cn(
                      "hucha-row-in flex items-center gap-3 rounded-2xl border px-3.5 py-3",
                      isEmpty
                        ? "border-stone-200/80 bg-stone-50/90"
                        : "border-amber-100/80 bg-white/90 shadow-sm"
                    )}
                    style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
                  >
                    {isEmpty ? (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-stone-200 text-sm font-bold text-stone-600">
                        ∅
                      </div>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src="/hucha/block.jpg"
                        alt=""
                        width={40}
                        height={40}
                        className="h-10 w-10 shrink-0 rounded-lg object-cover shadow-sm"
                        draggable={false}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-stone-900">
                        {isEmpty
                          ? "Hucha abierta"
                          : d.note?.trim()
                            ? d.note.trim()
                            : `+ ${formatCurrency(d.amount)}`}
                      </p>
                      <p className="truncate text-xs text-stone-400">
                        {!isEmpty && (
                          <>
                            <span className="font-medium text-amber-800/80">
                              {formatCurrency(d.amount)}
                            </span>
                            {" · "}
                          </>
                        )}
                        {formatDate(d.date)}
                        {" · "}
                        {!isEmpty && d.isJoint ? jointLabel : d.depositedBy.name}
                        {isEmpty ? ` · ${formatCurrency(d.amount)}` : ""}
                      </p>
                    </div>
                    {!isEmpty && (
                      <button
                        type="button"
                        onClick={() => void removeDeposit(d.id)}
                        className="rounded-lg p-2 text-stone-300 hover:bg-stone-100 hover:text-red-600"
                        aria-label="Borrar ingreso"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Sheet móvil: meter dinero */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/45 sm:items-center sm:p-4"
          onClick={() => !loading && closeForm()}
        >
          <form
            onSubmit={onSubmit}
            className="hucha-pop flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[1.75rem] bg-white shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
              <div>
                <h3 className="font-display text-xl font-semibold text-stone-900">
                  Meter dinero
                </h3>
                <p className="text-sm text-stone-500">Apunta lo que entra en el bloque</p>
              </div>
              <button
                type="button"
                className="rounded-full p-2 text-stone-400 hover:bg-stone-100"
                onClick={closeForm}
                disabled={loading}
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-5 overflow-y-auto px-5 py-5">
              <div className="space-y-2">
                <label
                  htmlFor="amount"
                  className="block text-sm font-medium text-stone-700"
                >
                  Importe
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-semibold text-amber-700/70">
                    €
                  </span>
                  <input
                    id="amount"
                    inputMode="decimal"
                    autoComplete="off"
                    autoFocus
                    placeholder="0,00"
                    value={amountInput}
                    onChange={(e) =>
                      setAmountInput(sanitizeEuroTyping(e.target.value))
                    }
                    required
                    className="h-16 w-full rounded-2xl border border-amber-200/80 bg-amber-50/40 pl-12 pr-4 text-3xl font-semibold tabular-nums text-stone-900 outline-none placeholder:text-stone-300 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium text-stone-700">Quién</p>
                <div className="flex flex-wrap gap-2">
                  {members.map((m) => {
                    const active = !isJoint && depositedById === m.userId;
                    return (
                      <button
                        key={m.userId}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setIsJoint(false);
                          setDepositedById(m.userId);
                        }}
                        className={cn(
                          "min-h-11 rounded-full px-4 text-sm font-semibold transition",
                          active
                            ? "bg-navy text-white shadow-sm"
                            : "bg-stone-100 text-stone-600 active:bg-stone-200"
                        )}
                      >
                        {m.name}
                      </button>
                    );
                  })}
                  {members.length > 1 && (
                    <button
                      type="button"
                      aria-pressed={isJoint}
                      onClick={() => setIsJoint(true)}
                      className={cn(
                        "min-h-11 rounded-full px-4 text-sm font-semibold transition",
                        isJoint
                          ? "bg-navy text-white shadow-sm"
                          : "bg-stone-100 text-stone-600 active:bg-stone-200"
                      )}
                    >
                      {members.length === 2 ? "Los dos" : "Todos"}
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="concept"
                  className="block text-sm font-medium text-stone-700"
                >
                  Concepto
                </label>
                <input
                  id="concept"
                  type="text"
                  enterKeyHint="done"
                  autoComplete="off"
                  placeholder="Guardería, joyas, monedas…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base text-stone-900 outline-none placeholder:text-stone-400 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
                />
                {filteredConcepts.length > 0 && (
                  <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {filteredConcepts.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNote(c)}
                        className={cn(
                          "shrink-0 rounded-full border px-3.5 py-2 text-sm font-medium transition",
                          note.trim().toLowerCase() === c.toLowerCase()
                            ? "border-amber-400 bg-amber-100 text-amber-950"
                            : "border-stone-200 bg-stone-50 text-stone-700 active:bg-amber-50"
                        )}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}
                {conceptSuggestions.length === 0 && (
                  <p className="text-xs text-stone-400">
                    La próxima vez saldrán aquí los conceptos que vayáis usando.
                  </p>
                )}
              </div>

              <Input
                id="date"
                label="Fecha"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />

              {error && (
                <p className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">
                  {error}
                </p>
              )}
            </div>

            <div className="flex gap-2 border-t border-stone-100 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <Button
                type="button"
                variant="secondary"
                className="h-12 flex-1"
                onClick={closeForm}
                disabled={loading}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="amber"
                className="h-12 flex-[1.4]"
                loading={loading}
              >
                ¡Dentro!
              </Button>
            </div>
          </form>
        </div>
      )}

      {confirmEmpty && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/45 sm:items-center sm:p-4"
          onClick={() => !emptying && setConfirmEmpty(false)}
        >
          <div
            className="hucha-pop w-full max-w-md rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-semibold text-stone-900">
                  ¿Abrir la hucha?
                </h3>
                <p className="mt-1 text-sm text-stone-500">
                  Saldrá {formatCurrency(balance)} y el contador vuelve a cero.
                  El historial se queda.
                </p>
              </div>
              <button
                type="button"
                className="rounded-full p-2 text-stone-400 hover:bg-stone-100"
                onClick={() => setConfirmEmpty(false)}
                disabled={emptying}
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {error && (
              <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <div className="mt-5 flex gap-2 pb-[env(safe-area-inset-bottom)]">
              <Button
                variant="secondary"
                className="flex-1"
                disabled={emptying}
                onClick={() => setConfirmEmpty(false)}
              >
                Cancelar
              </Button>
              <Button
                variant="amber"
                className="flex-1"
                loading={emptying}
                onClick={() => void emptyHucha()}
              >
                Abrir
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
