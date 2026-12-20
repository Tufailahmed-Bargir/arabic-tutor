"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle, Mic } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { progressActions, useProgress } from "@/features/progress/use-progress";
import { DEFAULT_HIFZ_SETTINGS, type HifzMode } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { getSurah, SURAHS } from "./quran";
import { SurahMap } from "./surah-map";

const schema = z
  .object({
    surah: z.coerce.number().int().min(1).max(114),
    from: z.coerce
      .number({ error: "Enter an ayah number." })
      .int()
      .min(1, "Ayat start at 1."),
    to: z.coerce
      .number({ error: "Enter an ayah number." })
      .int()
      .min(1, "Ayat start at 1."),
    random: z.boolean().default(false),
  })
  .superRefine((values, ctx) => {
    const ayahs = getSurah(values.surah)?.ayahs ?? 0;
    if (values.from > ayahs) {
      ctx.addIssue({
        code: "custom",
        path: ["from"],
        message: `This surah has ${ayahs} ayat.`,
      });
    }
    if (values.to > ayahs) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: `This surah has ${ayahs} ayat.`,
      });
    }
    if (values.to < values.from) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "End at or after the first ayah.",
      });
    }
  });

type FormInput = z.input<typeof schema>;
type FormOutput = z.output<typeof schema>;
export type Passage = Pick<FormOutput, "surah" | "from" | "to">;

interface SetupFormProps {
  defaultValues: Passage;
  /** Loads the passage and starts listening; resolves when the attempt is over. */
  onStart: (passage: Passage) => Promise<void>;
  disabled?: boolean;
}

const MODES: {
  id: HifzMode;
  label: string;
  description: string;
}[] = [
  {
    id: "follow",
    label: "Follow-along",
    description:
      "Text stays visible while you recite. Counts as assisted practice.",
  },
  {
    id: "hidden",
    label: "Hidden",
    description:
      "Each word appears as you recite it. A hint, Peek or Reveal ayah makes the attempt assisted.",
  },
  {
    id: "blind",
    label: "Blind test",
    description:
      "Text, feedback and alerts stay hidden until Finish. No hints or Peek.",
  },
];

const selectClass =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 h-11 w-full rounded-lg border bg-transparent px-2.5 text-base outline-none focus-visible:ring-3 disabled:opacity-50 md:text-sm";

/** Picks one ayah in the inclusive range only when the form is submitted. */
function pickRandomAyah(from: number, to: number): number {
  return from + Math.floor(Math.random() * (to - from + 1));
}

export function SetupForm({
  defaultValues,
  onStart,
  disabled,
}: SetupFormProps) {
  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: { ...defaultValues, random: false },
  });

  const progress = useProgress();
  const settings = progress?.hifzSettings ?? DEFAULT_HIFZ_SETTINGS;

  const surahId = Number(useWatch({ control, name: "surah" }));
  const surah = getSurah(surahId);
  const busy = isSubmitting || disabled;

  const surahField = register("surah", {
    onChange: (e: { target: { value: string } }) => {
      const next = getSurah(Number(e.target.value));
      setValue("from", 1);
      setValue("to", next?.ayahs ?? 1);
    },
  });

  function pickAyah(ayah: number) {
    setValue("from", ayah, { shouldValidate: true });
    setValue("to", ayah, { shouldValidate: true });
  }

  function submit(values: FormOutput) {
    if (values.random) {
      const ayah = pickRandomAyah(values.from, values.to);
      return onStart({ surah: values.surah, from: ayah, to: ayah });
    }
    return onStart({
      surah: values.surah,
      from: values.from,
      to: values.to,
    });
  }

  function setMode(mode: HifzMode) {
    progressActions.setHifzSettings({ mode });
  }

  function setPauseOnError(pauseOnError: boolean) {
    progressActions.setHifzSettings({ pauseOnError });
  }

  function setAlerts(alerts: boolean) {
    progressActions.setHifzSettings({ alerts });
  }

  const modeInfo = MODES.find((item) => item.id === settings.mode) ?? MODES[1]!;

  return (
    <div className="space-y-4">
      <section
        aria-labelledby="hifz-preferences-title"
        className="bg-card space-y-4 rounded-2xl border p-4 shadow-sm sm:p-6"
      >
        <div className="space-y-1">
          <h2 id="hifz-preferences-title" className="text-sm font-medium">
            Practice preferences
          </h2>
          <p className="text-muted-foreground text-xs">
            Saved on this device. You can also change modes before starting.
          </p>
        </div>

        <div className="space-y-1.5">
          <div
            role="group"
            aria-label="Practice mode"
            className="bg-muted grid grid-cols-3 gap-1 rounded-xl p-1"
          >
            {MODES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={settings.mode === item.id}
                disabled={busy}
                onClick={() => setMode(item.id)}
                className={cn(
                  "focus-visible:ring-ring/50 rounded-lg px-1.5 py-1.5 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:px-2 sm:text-sm",
                  settings.mode === item.id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            {modeInfo.description}
          </p>
        </div>

        {settings.mode === "blind" ? (
          <p className="bg-muted/50 text-muted-foreground rounded-xl p-2.5 text-xs">
            Blind test: per-word feedback, alerts and pause-on-error are off
            until Finish. Your saved alert preferences stay as they are.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-2.5">
              <span>
                <span className="block text-xs font-medium">
                  Pause after confirmed mistake
                </span>
                <span className="text-muted-foreground block text-[11px]">
                  Stops the mic so you can retry or ask for help.
                </span>
              </span>
              <Switch
                checked={settings.pauseOnError}
                onCheckedChange={setPauseOnError}
                disabled={busy}
                aria-label="Pause after a confirmed mistake"
              />
            </label>
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-2.5">
              <span>
                <span className="block text-xs font-medium">
                  Alert on mistake
                </span>
                <span className="text-muted-foreground block text-[11px]">
                  One optional vibration and visual alert per mistake.
                </span>
              </span>
              <Switch
                checked={settings.alerts}
                onCheckedChange={setAlerts}
                disabled={busy}
                aria-label="Alert on a confirmed mistake"
              />
            </label>
          </div>
        )}
      </section>

      <form
        onSubmit={handleSubmit(submit)}
        noValidate
        className="bg-card space-y-5 rounded-2xl border p-4 shadow-sm sm:p-6"
      >
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-[1fr_auto_auto]">
          <div className="col-span-2 space-y-1.5 sm:col-span-1">
            <label htmlFor="hifz-surah" className="text-sm font-medium">
              Surah
            </label>
            <select
              id="hifz-surah"
              className={selectClass}
              disabled={busy}
              {...surahField}
            >
              {SURAHS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id}. {s.name} · {s.arabic} ({s.ayahs})
                </option>
              ))}
            </select>
          </div>
          <RangeField
            id="hifz-from"
            label="From ayah"
            error={errors.from?.message}
            disabled={busy}
            max={surah?.ayahs}
            {...register("from")}
          />
          <RangeField
            id="hifz-to"
            label="To ayah"
            error={errors.to?.message}
            disabled={busy}
            max={surah?.ayahs}
            {...register("to")}
          />
        </div>

        <div className="bg-muted/30 rounded-xl border p-2.5">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              disabled={busy}
              className="accent-primary mt-0.5 size-4 shrink-0"
              {...register("random")}
            />
            <span>
              <span className="block text-sm font-medium">
                Random single ayah in this range
              </span>
              <span className="text-muted-foreground block text-xs">
                Picks one ayah between From and To when you start, using the
                entered range as the pool.
              </span>
            </span>
          </label>
        </div>

        {surah && (
          <SurahMap surah={surah} onPick={busy ? undefined : pickAyah} />
        )}

        <p className="bg-muted/40 text-muted-foreground rounded-xl border p-3 text-xs leading-relaxed">
          Word-level checking only. The checker compares recognized Arabic words
          against the Uthmani text; it cannot grade tajweed, short vowels,
          makhraj or stopping conventions. Automatic marks are a guide, not a
          certificate.
        </p>

        <div className="flex flex-col items-center gap-2 pt-1">
          <Button
            type="submit"
            size="lg"
            className="h-12 min-w-52 px-6"
            disabled={busy}
          >
            {isSubmitting ? (
              <LoaderCircle className="animate-spin" aria-hidden />
            ) : (
              <Mic aria-hidden />
            )}
            {isSubmitting ? "Preparing…" : "Start reciting"}
          </Button>
          <p className="text-muted-foreground text-center text-xs">
            {settings.mode === "follow"
              ? "Text stays visible; this counts as assisted practice."
              : settings.mode === "hidden"
                ? "Each word stays hidden until the checker confirms it."
                : "Everything stays hidden until you finish."}
          </p>
        </div>
      </form>
    </div>
  );
}

interface RangeFieldProps extends React.ComponentProps<"input"> {
  id: string;
  label: string;
  error?: string;
}

function RangeField({
  id,
  label,
  error,
  className,
  ...props
}: RangeFieldProps) {
  return (
    <div className="space-y-1.5 sm:w-28">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cn("h-11 tabular-nums", className)}
        {...props}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
