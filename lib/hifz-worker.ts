import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const HIFZ_MODEL_DIR = join(homedir(), ".cache", "hifz-arabic");
export const HIFZ_MODEL_FILES = [
  "model.bin",
  "config.json",
  "tokenizer.json",
  "vocabulary.txt",
] as const;

const WORKER_SCRIPT = resolve(process.cwd(), "scripts", "hifz_worker.py");
/** Requests allowed to wait behind the one currently running. */
const MAX_PENDING = 3;
const IDLE_TIMEOUT_MS = 120_000;
const WARM_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUTS = { partial: 15_000, final: 30_000 } as const;

export type HifzRequestType = "warm" | "partial" | "final";
export type HifzWorkerErrorCode =
  "model-unavailable" | "worker-failed" | "overloaded";

export interface HifzWord {
  word: string;
  startMs: number;
  endMs: number;
  confidence: number;
}

export interface HifzWorkerResult {
  type: HifzRequestType;
  text: string;
  confidence: number;
  words: HifzWord[];
}

export interface HifzWorkerStats {
  pid: number | null;
  ready: boolean;
  active: HifzRequestType | null;
  pending: number;
  queueDepth: number;
}

export class HifzWorkerError extends Error {
  readonly code: HifzWorkerErrorCode;

  constructor(code: HifzWorkerErrorCode, message: string) {
    super(message);
    this.name = "HifzWorkerError";
    this.code = code;
  }
}

export function modelAvailable(): boolean {
  try {
    return HIFZ_MODEL_FILES.every((name) =>
      existsSync(join(HIFZ_MODEL_DIR, name)),
    );
  } catch {
    return false;
  }
}

interface ReadyWaiter {
  resolve: () => void;
  reject: (error: HifzWorkerError) => void;
}

interface Job {
  type: "partial" | "final";
  pcm: Buffer;
  resolve: (result: HifzWorkerResult) => void;
  reject: (error: HifzWorkerError) => void;
}

interface ActiveJob {
  job: Job;
  id: number;
  timer: NodeJS.Timeout;
}

type WarmState = "idle" | "warming" | "ready";

function fail(code: HifzWorkerErrorCode, message: string): HifzWorkerError {
  return new HifzWorkerError(code, message);
}

function clampConfidence(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function parseWords(value: unknown): HifzWord[] {
  if (!Array.isArray(value)) return [];
  const words: HifzWord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const word = entry as Record<string, unknown>;
    if (typeof word.word !== "string" || word.word.length === 0) continue;
    const startMs =
      typeof word.startMs === "number" && Number.isFinite(word.startMs)
        ? Math.max(0, Math.round(word.startMs))
        : 0;
    const endMs =
      typeof word.endMs === "number" && Number.isFinite(word.endMs)
        ? Math.max(startMs, Math.round(word.endMs))
        : startMs;
    words.push({
      word: word.word,
      startMs,
      endMs,
      confidence: clampConfidence(word.confidence),
    });
  }
  return words;
}

interface ParsedFrame {
  id: number | null;
  error?: { code: HifzWorkerErrorCode; message: string };
  result?: HifzWorkerResult;
}

function parseFrame(line: string): ParsedFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const frame = parsed as Record<string, unknown>;
  const id = typeof frame.id === "number" ? frame.id : null;
  if (frame.error && typeof frame.error === "object") {
    const raw = frame.error as Record<string, unknown>;
    const code: HifzWorkerErrorCode =
      raw.code === "model-unavailable" ? "model-unavailable" : "worker-failed";
    const message =
      typeof raw.message === "string" ? raw.message : "Speech worker failed";
    return { id, error: { code, message } };
  }
  const rawType = frame.type;
  const type: HifzRequestType =
    rawType === "warm" || rawType === "partial" || rawType === "final"
      ? rawType
      : "final";
  return {
    id,
    result: {
      type,
      text: typeof frame.text === "string" ? frame.text : "",
      confidence: clampConfidence(frame.confidence),
      words: parseWords(frame.words),
    },
  };
}

export class HifzWorkerManager {
  private child: ChildProcessWithoutNullStreams | null = null;
  private warmState: WarmState = "idle";
  private pendingWarmId: number | null = null;
  private warmTimer: NodeJS.Timeout | null = null;
  private readyWaiters: ReadyWaiter[] = [];
  private idleTimer: NodeJS.Timeout | null = null;
  private active: ActiveJob | null = null;
  private queue: Job[] = [];
  private nextId = 0;
  private stdoutBuffer = "";
  private stderrTail = "";
  private pumping = false;
  private closed = false;

  run(type: HifzRequestType, pcm?: Buffer): Promise<HifzWorkerResult> {
    if (this.closed) {
      return Promise.reject(
        fail("worker-failed", "Speech worker is shut down"),
      );
    }
    if (!modelAvailable()) {
      return Promise.reject(
        fail("model-unavailable", "The local speech model is not installed"),
      );
    }
    if (type === "warm") {
      return this.ensureReady().then(() => ({
        type: "warm" as const,
        text: "",
        confidence: 0,
        words: [],
      }));
    }
    if (this.queue.length >= MAX_PENDING) {
      return Promise.reject(fail("overloaded", "Speech worker queue is full"));
    }
    return new Promise<HifzWorkerResult>((resolve, reject) => {
      this.queue.push({ type, pcm: pcm ?? Buffer.alloc(0), resolve, reject });
      this.clearIdleTimer();
      void this.pump();
    });
  }

  stats(): HifzWorkerStats {
    return {
      pid: this.child?.pid ?? null,
      ready: this.warmState === "ready" && this.child !== null,
      active: this.active?.job.type ?? null,
      pending: this.queue.length,
      queueDepth: this.queue.length + (this.active ? 1 : 0),
    };
  }

  /** Synchronously release the child process and reject everything outstanding. */
  shutdown(): void {
    this.closed = true;
    this.failWorker("worker-failed", "Speech worker shut down");
  }

  private clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private clearWarmTimer() {
    if (this.warmTimer) {
      clearTimeout(this.warmTimer);
      this.warmTimer = null;
    }
  }

  private scheduleIdle() {
    this.clearIdleTimer();
    if (this.active || this.queue.length > 0 || !this.child) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.active || this.queue.length > 0) return;
      this.killChild();
    }, IDLE_TIMEOUT_MS);
    this.idleTimer.unref?.();
  }

  private ensureReady(): Promise<void> {
    this.clearIdleTimer();
    if (this.warmState === "ready" && this.child) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.readyWaiters.push({ resolve, reject });
      if (this.warmState === "idle") this.startWarm();
    });
  }

  private spawnChild(): ChildProcessWithoutNullStreams | null {
    if (this.child) return this.child;
    const python =
      process.env.HIFZ_PYTHON?.trim() ||
      (process.platform === "win32" ? "python" : "python3");
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(
        /* turbopackIgnore: true */
        python,
        ["-I", "-X", "utf8", "-u", WORKER_SCRIPT, HIFZ_MODEL_DIR],
        { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.failWorker(
        "worker-failed",
        `Speech worker could not start: ${message}`,
      );
      return null;
    }
    this.child = child;
    this.stdoutBuffer = "";
    this.stderrTail = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.onStdout(child, chunk));
    child.stderr.on("data", (chunk: string) => {
      if (this.child !== child) return;
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
    });
    child.stdin.on("error", () => {
      // EPIPE after a crash is handled by the exit listener below.
    });
    child.on("error", (error) => {
      if (this.child !== child) return;
      this.failWorker(
        "worker-failed",
        `Speech worker could not start: ${error.message}`,
      );
    });
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      const detail = this.stderrTail.trim().split("\n").at(-1);
      const status = code ?? signal ?? "unknown";
      this.failWorker(
        "worker-failed",
        `Speech worker exited (${status})${detail ? `: ${detail}` : ""}`,
      );
    });
    return child;
  }

  private startWarm() {
    const child = this.spawnChild();
    if (!child) return;
    const id = ++this.nextId;
    this.warmState = "warming";
    this.pendingWarmId = id;
    this.clearWarmTimer();
    this.warmTimer = setTimeout(() => {
      this.warmTimer = null;
      if (this.pendingWarmId !== id) return;
      this.failWorker("worker-failed", "Speech worker warm-up timed out");
    }, WARM_TIMEOUT_MS);
    this.writeFrame(child, { id, type: "warm" });
  }

  private writeFrame(child: ChildProcessWithoutNullStreams, frame: object) {
    if (!child.stdin.writable) {
      this.failWorker("worker-failed", "Speech worker input is closed");
      return;
    }
    try {
      child.stdin.write(`${JSON.stringify(frame)}\n`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.failWorker(
        "worker-failed",
        `Speech worker write failed: ${message}`,
      );
    }
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (!this.closed && !this.active && this.queue.length > 0) {
        try {
          await this.ensureReady();
        } catch {
          return;
        }
        if (this.closed || this.active) return;
        const child = this.child;
        if (!child || this.warmState !== "ready") return;
        const job = this.queue.shift();
        if (!job) return;
        this.dispatch(child, job);
        return;
      }
    } finally {
      this.pumping = false;
    }
  }

  private dispatch(child: ChildProcessWithoutNullStreams, job: Job) {
    const id = ++this.nextId;
    const timeout =
      job.type === "partial"
        ? REQUEST_TIMEOUTS.partial
        : REQUEST_TIMEOUTS.final;
    const timer = setTimeout(() => {
      if (this.active?.id !== id) return;
      this.failWorker(
        "worker-failed",
        `Speech worker ${job.type} request timed out`,
      );
    }, timeout);
    this.active = { job, id, timer };
    this.writeFrame(child, {
      id,
      type: job.type,
      pcm: job.pcm.toString("base64"),
    });
  }

  private onStdout(child: ChildProcessWithoutNullStreams, chunk: string) {
    if (this.child !== child) return;
    this.stdoutBuffer += chunk;
    if (this.stdoutBuffer.length > 2_000_000) {
      this.failWorker("worker-failed", "Speech worker produced invalid output");
      return;
    }
    for (;;) {
      const newline = this.stdoutBuffer.indexOf("\n");
      if (newline < 0) break;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (!line) continue;
      const frame = parseFrame(line);
      if (frame) this.onFrame(frame);
      if (this.child !== child) break;
    }
  }

  private onFrame(frame: ParsedFrame) {
    if (frame.id === null) return;
    if (this.pendingWarmId !== null && frame.id === this.pendingWarmId) {
      if (frame.error) {
        this.failWorker(frame.error.code, frame.error.message);
        return;
      }
      this.pendingWarmId = null;
      this.clearWarmTimer();
      this.warmState = "ready";
      const waiters = this.readyWaiters;
      this.readyWaiters = [];
      for (const waiter of waiters) waiter.resolve();
      if (this.queue.length === 0 && !this.active) this.scheduleIdle();
      void this.pump();
      return;
    }
    const active = this.active;
    if (!active || frame.id !== active.id) return; // stale or duplicate response
    clearTimeout(active.timer);
    this.active = null;
    if (frame.error) {
      const error = fail(frame.error.code, frame.error.message);
      if (error.code === "model-unavailable") {
        active.job.reject(error);
        this.failWorker("model-unavailable", frame.error.message);
        return;
      }
      active.job.reject(error);
      void this.pump();
      if (this.queue.length === 0) this.scheduleIdle();
      return;
    }
    const result = frame.result;
    if (!result) {
      active.job.reject(
        fail("worker-failed", "Speech worker returned no data"),
      );
    } else {
      active.job.resolve({ ...result, type: active.job.type });
    }
    void this.pump();
    if (this.queue.length === 0) this.scheduleIdle();
  }

  private rejectOutstanding(
    error: HifzWorkerError,
    rejectActive?: HifzWorkerError,
  ) {
    const waiters = this.readyWaiters;
    this.readyWaiters = [];
    for (const waiter of waiters) waiter.reject(error);
    if (this.active) {
      clearTimeout(this.active.timer);
      const active = this.active;
      this.active = null;
      active.job.reject(rejectActive ?? error);
    }
    const queue = this.queue;
    this.queue = [];
    for (const job of queue) job.reject(error);
  }

  private killChild() {
    this.clearWarmTimer();
    this.pendingWarmId = null;
    this.warmState = "idle";
    const child = this.child;
    this.child = null;
    this.stdoutBuffer = "";
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      // already closed
    }
    try {
      child.kill();
    } catch {
      // already gone
    }
  }

  private failWorker(code: HifzWorkerErrorCode, message: string) {
    this.clearWarmTimer();
    this.clearIdleTimer();
    const activeError = fail(code, message);
    this.rejectOutstanding(fail(code, message), activeError);
    this.killChild();
  }
}

// Next dev re-evaluates modules on HMR. Keep one worker manager per process.
const GLOBAL_KEY = "__arabic_hifz_worker_manager_v1__";
const HOOKS_KEY = "__arabic_hifz_worker_hooks_v1__";
type WorkerGlobal = typeof globalThis & {
  [GLOBAL_KEY]?: HifzWorkerManager;
  [HOOKS_KEY]?: boolean;
};
const workerGlobal = globalThis as WorkerGlobal;

function registerShutdownHooks(manager: HifzWorkerManager) {
  if (workerGlobal[HOOKS_KEY]) return;
  workerGlobal[HOOKS_KEY] = true;
  process.once("exit", () => manager.shutdown());
  process.once("beforeExit", () => manager.shutdown());
  const onSignal = (signal: NodeJS.Signals) => {
    manager.shutdown();
    // `once` removes this listener before invoking it. If another listener
    // (for example Next's dev server) exists, let it own process shutdown;
    // otherwise restore the default terminate behaviour ourselves.
    if (process.listenerCount(signal) === 0) process.exit(0);
  };
  process.once("SIGINT", () => onSignal("SIGINT"));
  process.once("SIGTERM", () => onSignal("SIGTERM"));
}

export function getHifzWorker(): HifzWorkerManager {
  let manager = workerGlobal[GLOBAL_KEY];
  if (!manager) {
    manager = new HifzWorkerManager();
    workerGlobal[GLOBAL_KEY] = manager;
  }
  registerShutdownHooks(manager);
  return manager;
}

export function transcribeLocal(request: {
  type: HifzRequestType;
  pcm?: Buffer;
}): Promise<HifzWorkerResult> {
  return getHifzWorker().run(request.type, request.pcm);
}
