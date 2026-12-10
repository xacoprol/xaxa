"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { PrepMode } from "@/lib/menus/prep-plan";

const ALLERGY_SUGGESTIONS = [
  "lactosa",
  "gluten",
  "frutos secos",
  "huevo",
  "marisco",
  "pescado",
  "soja",
  "sésamo",
];

const DISLIKE_SUGGESTIONS = [
  "tofu",
  "hígado",
  "coles de Bruselas",
  "berenjena",
  "cilantro",
  "anchoas",
  "queso azul",
  "setas",
  "picante",
];

const GOAL_SUGGESTIONS = [
  "equilibrado",
  "ganar masa muscular",
  "perder peso",
  "más proteína",
  "bajo en carbohidratos",
  "comida rápida entre semana",
  "batch cooking",
];

const NOTE_SUGGESTIONS = [
  "Comida del mediodía para llevar en tupper",
  "Comidas para 2 personas",
  "Lo de la noche aprovecha para el mediodía siguiente",
];

/** Palabras clave por sugerencia para detectar si ya está cubierta en las notas. */
const NOTE_COVER_KEYS: Record<string, string[]> = {
  "Comida del mediodía para llevar en tupper": ["tupper", "para llevar"],
  "Comidas para 2 personas": ["2 personas", "para 2", "dos personas"],
  "Lo de la noche aprovecha para el mediodía siguiente": [
    "aprovechar para el mediodia",
    "aprovecha para el mediodia",
    "lo de la noche",
  ],
};

function normalizeNoteText(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function noteAlreadyCovered(notes: string, suggestion: string) {
  const haystack = normalizeNoteText(notes);
  if (!haystack) return false;

  const needle = normalizeNoteText(suggestion);
  if (haystack.includes(needle.slice(0, Math.min(24, needle.length)))) {
    return true;
  }

  const keys = NOTE_COVER_KEYS[suggestion] ?? [];
  // Cubierta si al menos una clave fuerte aparece, o 2+ claves cortas
  let hits = 0;
  for (const key of keys) {
    const k = normalizeNoteText(key);
    if (!k) continue;
    if (haystack.includes(k)) {
      hits += k.length >= 10 ? 2 : 1;
    }
  }
  return hits >= 2;
}

const TIME_OPTIONS = [15, 20, 25, 30, 40];

/** Presupuestos típicos de súper semanal para 2 personas (sin día trampa). */
const BUDGET_OPTIONS = [40, 50, 60, 80, 100];

const EQUIPMENT_SUGGESTIONS = [
  "airfryer",
  "horno",
  "microondas",
  "olla rápida",
  "robot de cocina",
];

const NEW_RATIO_OPTIONS = [
  { value: 10, label: "Casi todo conocido", hint: "1 de cada 10 nuevo" },
  { value: 30, label: "Equilibrado", hint: "3 de cada 10 nuevos" },
  { value: 60, label: "Probar cosas", hint: "6 de cada 10 nuevos" },
  { value: 100, label: "Todo nuevo", hint: "Ignora el recetario" },
];

const PREP_OPTIONS: { value: PrepMode; label: string; hint: string }[] = [
  {
    value: "todo",
    label: "Todo el domingo",
    hint: "2–3 h el domingo y entre semana solo recalentar el táper",
  },
  {
    value: "bases",
    label: "Bases el domingo",
    hint: "1–1,5 h el domingo y entre semana montar platos en 10–15 min",
  },
  {
    value: "ninguna",
    label: "Cada día",
    hint: "Recetas rápidas para cocinar en el momento",
  },
];

const MEALS_OPTIONS = [
  { value: 10, label: "10", hint: "Comida+cena · lun–vie" },
  { value: 14, label: "14", hint: "Comida+cena · 7 días" },
  { value: 21, label: "21", hint: "Desayuno+comida+cena" },
];

function Chip({
  label,
  active,
  onClick,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-xs font-medium transition",
        active
          ? "border-amber-500 bg-amber-50 text-amber-900"
          : "border-stone-200 bg-white text-stone-600 hover:border-amber-300 hover:bg-amber-50/50"
      )}
    >
      {label}
    </button>
  );
}

function ChipField({
  label,
  hint,
  selected,
  suggestions,
  onToggle,
  customValue,
  onCustomChange,
  customPlaceholder,
}: {
  label: string;
  hint?: string;
  selected: string[];
  suggestions: string[];
  onToggle: (value: string) => void;
  customValue: string;
  onCustomChange: (value: string) => void;
  customPlaceholder: string;
}) {
  const extras = selected.filter(
    (s) =>
      !suggestions.some((g) => g.toLowerCase() === s.toLowerCase())
  );

  return (
    <div className="space-y-2.5">
      <div>
        <p className="text-sm font-medium text-stone-800">{label}</p>
        {hint && <p className="text-xs text-stone-500">{hint}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {suggestions.map((s) => (
          <Chip
            key={s}
            label={s}
            active={selected.some((x) => x.toLowerCase() === s.toLowerCase())}
            onClick={() => onToggle(s)}
          />
        ))}
        {extras.map((s) => (
          <Chip key={s} label={s} active onClick={() => onToggle(s)} />
        ))}
      </div>
      <input
        type="text"
        value={customValue}
        onChange={(e) => onCustomChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            const raw = customValue.trim().replace(/,$/, "");
            if (raw) {
              onToggle(raw);
              onCustomChange("");
            }
          }
        }}
        placeholder={customPlaceholder}
        className="h-10 w-full rounded-lg border border-stone-200 bg-white px-3 text-sm placeholder:text-stone-400 focus:border-stone-400 focus:outline-none focus:ring-2 focus:ring-stone-900/10"
      />
    </div>
  );
}

function toggleInList(list: string[], value: string) {
  const exists = list.some((x) => x.toLowerCase() === value.toLowerCase());
  if (exists) {
    return list.filter((x) => x.toLowerCase() !== value.toLowerCase());
  }
  return [...list, value];
}

export function PreferencesForm({
  initial,
  onSaved,
}: {
  initial: {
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
  } | null;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [allergies, setAllergies] = useState<string[]>(
    initial?.allergies ?? []
  );
  const [dislikes, setDislikes] = useState<string[]>(initial?.dislikes ?? []);
  const [goals, setGoals] = useState<string[]>(() =>
    (initial?.goal ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const [mealsPerWeek, setMealsPerWeek] = useState(
    initial?.mealsPerWeek ?? 14
  );
  const [extraNotes, setExtraNotes] = useState(initial?.extraNotes ?? "");
  const [weekdayMaxMins, setWeekdayMaxMins] = useState(
    initial?.weekdayMaxMins ?? 25
  );
  const [weeklyBudgetEuros, setWeeklyBudgetEuros] = useState<number | null>(
    initial?.weeklyBudgetEuros ?? null
  );
  const [equipment, setEquipment] = useState<string[]>(
    initial?.equipment ?? []
  );
  const [equipmentCustom, setEquipmentCustom] = useState("");
  const [prepMode, setPrepMode] = useState<PrepMode>(
    initial?.prepMode ?? "bases"
  );
  const [newMealsPercent, setNewMealsPercent] = useState(
    initial?.newMealsPercent ?? 30
  );
  const [allergyCustom, setAllergyCustom] = useState("");
  const [dislikeCustom, setDislikeCustom] = useState("");
  const [goalCustom, setGoalCustom] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!initial) return;
    setAllergies(initial.allergies ?? []);
    setDislikes(initial.dislikes ?? []);
    setGoals(
      (initial.goal ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    );
    setMealsPerWeek(initial.mealsPerWeek ?? 14);
    setExtraNotes(initial.extraNotes ?? "");
    setWeekdayMaxMins(initial.weekdayMaxMins ?? 25);
    setWeeklyBudgetEuros(initial.weeklyBudgetEuros ?? null);
    setEquipment(initial.equipment ?? []);
    setPrepMode(initial.prepMode ?? "bases");
    setNewMealsPercent(initial.newMealsPercent ?? 30);
  }, [initial]);

  const noteHints = useMemo(() => {
    return NOTE_SUGGESTIONS.filter((n) => !noteAlreadyCovered(extraNotes, n));
  }, [extraNotes]);

  function appendNote(snippet: string) {
    setExtraNotes((prev) => {
      if (noteAlreadyCovered(prev, snippet)) return prev;
      const trimmed = prev.trim();
      if (!trimmed) return snippet.endsWith(".") ? snippet : `${snippet}.`;
      const sep = trimmed.endsWith(".") || trimmed.endsWith("!") ? " " : ". ";
      return `${trimmed}${sep}${snippet.endsWith(".") ? snippet : `${snippet}.`}`;
    });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    const res = await fetch("/api/menus/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        allergies,
        dislikes,
        goal: goals.length ? goals.join(", ") : null,
        mealsPerWeek,
        extraNotes: extraNotes.trim() || null,
        weekdayMaxMins,
        weeklyBudgetEuros,
        equipment,
        prepMode,
        newMealsPercent,
      }),
    });

    if (!res.ok) {
      const data = await res.json();
      setError(data.error ?? "Error al guardar");
      setLoading(false);
      return;
    }

    setMessage("Preferencias guardadas");
    setLoading(false);
    router.refresh();
    onSaved?.();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-7">
      <div className="space-y-2.5">
        <div>
          <p className="text-sm font-medium text-stone-800">
            Tiempo máximo entre semana
          </p>
          <p className="text-xs text-stone-500">
            Por plato, de lunes a viernes · el fin de semana +20 min
          </p>
        </div>
        <div className="grid grid-cols-5 gap-2">
          {TIME_OPTIONS.map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => setWeekdayMaxMins(mins)}
              className={cn(
                "rounded-xl border px-2 py-2.5 text-center transition",
                weekdayMaxMins === mins
                  ? "border-amber-500 bg-amber-50"
                  : "border-stone-200 bg-white hover:border-amber-300"
              )}
            >
              <p className="font-display text-lg font-semibold text-stone-900">
                {mins}
              </p>
              <p className="text-[11px] text-stone-500">min</p>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        <div>
          <p className="text-sm font-medium text-stone-800">
            Gasto semanal del súper
          </p>
          <p className="text-xs text-stone-500">
            Tope orientativo para la lista · al generar el menú prioriza recetas
            que encajen
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          <button
            type="button"
            onClick={() => setWeeklyBudgetEuros(null)}
            className={cn(
              "rounded-xl border px-2 py-2.5 text-center transition",
              weeklyBudgetEuros == null
                ? "border-amber-500 bg-amber-50"
                : "border-stone-200 bg-white hover:border-amber-300"
            )}
          >
            <p className="font-display text-base font-semibold text-stone-900">
              Sin tope
            </p>
          </button>
          {BUDGET_OPTIONS.map((euros) => (
            <button
              key={euros}
              type="button"
              onClick={() => setWeeklyBudgetEuros(euros)}
              className={cn(
                "rounded-xl border px-2 py-2.5 text-center transition",
                weeklyBudgetEuros === euros
                  ? "border-amber-500 bg-amber-50"
                  : "border-stone-200 bg-white hover:border-amber-300"
              )}
            >
              <p className="font-display text-lg font-semibold text-stone-900">
                {euros}
              </p>
              <p className="text-[11px] text-stone-500">€</p>
            </button>
          ))}
        </div>
      </div>

      <ChipField
        label="Aparatos que tenéis"
        hint="Además de sartén y fuego · vacío = sin límite"
        selected={equipment}
        suggestions={EQUIPMENT_SUGGESTIONS}
        onToggle={(v) => setEquipment((prev) => toggleInList(prev, v))}
        customValue={equipmentCustom}
        onCustomChange={setEquipmentCustom}
        customPlaceholder="Otro aparato…"
      />

      <div className="space-y-2.5">
        <div>
          <p className="text-sm font-medium text-stone-800">
            ¿Cuándo cocináis?
          </p>
          <p className="text-xs text-stone-500">
            Con domingo, la app os avisa a las 18:00 si activáis el recordatorio
          </p>
        </div>
        <div className="grid gap-2">
          {PREP_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setPrepMode(opt.value)}
              aria-pressed={prepMode === opt.value}
              className={cn(
                "rounded-xl border px-4 py-3 text-left transition",
                prepMode === opt.value
                  ? "border-amber-500 bg-amber-50"
                  : "border-stone-200 bg-white hover:border-amber-300"
              )}
            >
              <p className="text-sm font-medium text-stone-900">{opt.label}</p>
              <p className="text-xs text-stone-500">{opt.hint}</p>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        <div>
          <p className="text-sm font-medium text-stone-800">
            Recetario vs. platos nuevos
          </p>
          <p className="text-xs text-stone-500">
            Los platos con corazón forman vuestro recetario y se repiten por
            rotación
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {NEW_RATIO_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setNewMealsPercent(opt.value)}
              className={cn(
                "rounded-xl border px-3 py-2.5 text-left transition",
                newMealsPercent === opt.value
                  ? "border-amber-500 bg-amber-50"
                  : "border-stone-200 bg-white hover:border-amber-300"
              )}
            >
              <p className="text-sm font-medium text-stone-900">{opt.label}</p>
              <p className="text-[11px] text-stone-500">{opt.hint}</p>
            </button>
          ))}
        </div>
      </div>

      <ChipField
        label="Alergias e intolerancias"
        hint="Toca para activar · Enter para añadir otra"
        selected={allergies}
        suggestions={ALLERGY_SUGGESTIONS}
        onToggle={(v) => setAllergies((prev) => toggleInList(prev, v))}
        customValue={allergyCustom}
        onCustomChange={setAllergyCustom}
        customPlaceholder="Otra alergia…"
      />

      <ChipField
        label="No me gusta"
        hint="La IA evitará estos ingredientes"
        selected={dislikes}
        suggestions={DISLIKE_SUGGESTIONS}
        onToggle={(v) => setDislikes((prev) => toggleInList(prev, v))}
        customValue={dislikeCustom}
        onCustomChange={setDislikeCustom}
        customPlaceholder="Otro que no te guste…"
      />

      <ChipField
        label="Objetivo"
        hint="Puedes combinar varios"
        selected={goals}
        suggestions={GOAL_SUGGESTIONS}
        onToggle={(v) => setGoals((prev) => toggleInList(prev, v))}
        customValue={goalCustom}
        onCustomChange={setGoalCustom}
        customPlaceholder="Otro objetivo…"
      />

      <div className="space-y-2.5">
        <div>
          <p className="text-sm font-medium text-stone-800">
            Comidas a cubrir / semana
          </p>
          <p className="text-xs text-stone-500">
            21 incluye desayuno cada día · ahora {mealsPerWeek}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {MEALS_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setMealsPerWeek(opt.value)}
              className={cn(
                "rounded-xl border px-3 py-3 text-center transition",
                mealsPerWeek === opt.value
                  ? "border-amber-500 bg-amber-50"
                  : "border-stone-200 bg-white hover:border-amber-300"
              )}
            >
              <p className="font-display text-xl font-semibold text-stone-900">
                {opt.label}
              </p>
              <p className="text-[11px] text-stone-500">{opt.hint}</p>
            </button>
          ))}
        </div>
        <input
          type="range"
          min={7}
          max={21}
          value={mealsPerWeek}
          onChange={(e) => setMealsPerWeek(Number(e.target.value))}
          className="w-full accent-amber-600"
        />
      </div>

      <div className="space-y-2.5">
        <div>
          <p className="text-sm font-medium text-stone-800">Notas extra</p>
          <p className="text-xs text-stone-500">
            Tupper, raciones, gustos concretos…
          </p>
        </div>
        {noteHints.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {noteHints.map((n) => (
              <Chip key={n} label={`+ ${n}`} onClick={() => appendNote(n)} />
            ))}
          </div>
        )}
        <Textarea
          id="notes"
          value={extraNotes}
          onChange={(e) => setExtraNotes(e.target.value)}
          rows={5}
          placeholder="Ej.: Comida para llevar en tupper. A los dos nos encanta el pescado…"
          className="min-h-[120px]"
        />
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-700">
          {message}
        </p>
      )}
      <Button type="submit" variant="amber" loading={loading} className="w-full sm:w-auto">
        Guardar preferencias
      </Button>
    </form>
  );
}
