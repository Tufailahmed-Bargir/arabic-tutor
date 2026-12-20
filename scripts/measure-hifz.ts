/**
 * Benchmarks the local Hifz speech worker on this PC.
 *
 *   bun scripts/measure-hifz.ts --quick     fast smoke test
 *   bun scripts/measure-hifz.ts --minutes 5 five-minute streaming run
 *
 * Synthetic 16 kHz mono PCM is generated in memory only; nothing is saved to disk.
 * Numbers cover worker startup, recognition latency, queue depth, CPU and memory.
 * Synthetic tone audio is not a substitute for real recitation accuracy testing.
 */
import {
  HifzWorkerError,
  getHifzWorker,
  modelAvailable,
  transcribeLocal,
  type HifzRequestType,
  type HifzWorkerResult,
} from "../lib/hifz-worker";
import {
  BLOCK_SAMPLES,
  SAMPLE_RATE,
  StreamCore,
  type StreamRequest,
  type StreamResponse,
  type StreamSink,
} from "../features/hifz/stream-windows";

const QUICK = process.argv.includes("--quick");
const MINUTES_ARG = process.argv.findIndex(
  (arg) => arg === "--minutes" || arg.startsWith("--minutes="),
);
let minutes: number | null = null;
if (MINUTES_ARG >= 0) {
  const arg = process.argv[MINUTES_ARG];
  const raw = arg.includes("=")
    ? arg.slice(arg.indexOf("=") + 1)
    : process.argv[MINUTES_ARG + 1];
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    throw new Error("--minutes expects a positive number");
  minutes = value;
}
if (!QUICK && minutes === null) minutes = 5;

const SPEECH_PHRASE =
  "bismillah ir rahman ir raheem alhamdu lillahi rabbil alameen ar rahman ir raheem maliki yawmid deen iyyaka nabudu wa iyyaka nastaeen ihdinas siratal mustaqeem siratal ladhina anamta alayhim ghayril maghdubi alayhim wa lad daalleen";

function syntheticTone(seconds: number, seed = 7): Int16Array {
  const samples = Math.max(1, Math.round(seconds * SAMPLE_RATE));
  const pcm = new Int16Array(samples);
  let state = seed >>> 0;
  for (let i = 0; i < samples; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = (state / 0xffffffff - 0.5) * 0.04;
    const t = i / SAMPLE_RATE;
    const syllable = 0.55 + 0.45 * Math.sin(2 * Math.PI * 3.2 * t);
    const f0 = 180 + 25 * Math.sin(2 * Math.PI * 0.7 * t);
    const carrier = 0.42 * Math.sin(2 * Math.PI * f0 * t);
    const value = (carrier * syllable + noise) * 0.25;
    pcm[i] = Math.max(-1, Math.min(1, value)) * 0x7fff;
  }
  return pcm;
}

function resampleLinear(
  samples: Int16Array,
  fromRate: number,
  toRate: number,
): Int16Array {
  if (fromRate === toRate) return samples;
  const length = Math.max(1, Math.floor((samples.length * toRate) / fromRate));
  const out = new Int16Array(length);
  const ratio = fromRate / toRate;
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const index = Math.min(samples.length - 1, Math.floor(pos));
    const next = Math.min(samples.length - 1, index + 1);
    const fraction = pos - Math.floor(pos);
    const value = samples[index] * (1 - fraction) + samples[next] * fraction;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(value)));
  }
  return out;
}

/**
 * Generates synthetic speech entirely in memory with Windows SAPI (no file
 * written). Falls back to a deterministic tone on machines without SAPI.
 */
async function loadBenchmarkAudio(): Promise<{
  pcm: Int16Array;
  source: string;
}> {
  if (process.platform === "win32") {
    try {
      const command =
        "Add-Type -AssemblyName System.Speech; " +
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; " +
        "$ms = New-Object System.IO.MemoryStream; " +
        "$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); " +
        `$s.SetOutputToAudioStream($ms, $fmt); $s.Speak('${SPEECH_PHRASE}'); $s.Dispose(); ` +
        "[Convert]::ToBase64String($ms.ToArray())";
      const proc = Bun.spawn(
        ["powershell.exe", "-NoProfile", "-Command", command],
        { stdout: "pipe", stderr: "ignore" },
      );
      const base64 = (await new Response(proc.stdout).text())
        .replace(/\s+/g, "")
        .trim();
      await proc.exited;
      if (proc.exitCode === 0 && base64.length > 0) {
        const bytes = Buffer.from(base64, "base64");
        const native = new Int16Array(Math.floor(bytes.length / 2));
        for (let i = 0; i < native.length; i++) {
          native[i] =
            (((bytes[i * 2] ?? 0) | ((bytes[i * 2 + 1] ?? 0) << 8)) << 16) >>
            16;
        }
        const pcm = resampleLinear(native, 22050, SAMPLE_RATE);
        if (pcm.length > SAMPLE_RATE) {
          return {
            pcm,
            source:
              "in-memory Windows SAPI synthetic speech (en-US voice, resampled 16 kHz)",
          };
        }
      }
    } catch {
      // Fall back to a deterministic tone below.
    }
  }
  return {
    pcm: syntheticTone(8),
    source: "in-memory synthetic tone fallback (not speech)",
  };
}

function speechWindow(
  pcm: Int16Array,
  seconds: number,
  offsetSeconds = 0,
): Int16Array {
  const length = Math.max(1, Math.round(seconds * SAMPLE_RATE));
  const offset = Math.min(
    Math.max(0, Math.round(offsetSeconds * SAMPLE_RATE)),
    Math.max(0, pcm.length - 1),
  );
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) out[i] = pcm[(offset + i) % pcm.length];
  return out;
}

function blockFrom(pcm: Int16Array, index: number): Int16Array {
  const block = new Int16Array(BLOCK_SAMPLES);
  const start = (index * BLOCK_SAMPLES) % Math.max(1, pcm.length);
  for (let i = 0; i < BLOCK_SAMPLES; i++)
    block[i] = pcm[(start + i) % pcm.length];
  return block;
}

function bufferView(pcm: Int16Array): Buffer {
  return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
}

interface ProcessMetrics {
  cpuSeconds: number;
  workingSetBytes: number;
  peakWorkingSetBytes: number;
}

async function sampleProcess(pid: number): Promise<ProcessMetrics | null> {
  try {
    if (process.platform === "win32") {
      const command = `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { Write-Output ("{0}|{1}|{2}" -f [double]$p.TotalProcessorTime.TotalSeconds, $p.WorkingSet64, $p.PeakWorkingSet64) }`;
      const proc = Bun.spawn(
        ["powershell.exe", "-NoProfile", "-Command", command],
        { stdout: "pipe", stderr: "ignore" },
      );
      const output = (await new Response(proc.stdout).text()).trim();
      await proc.exited;
      if (!output) return null;
      const parts = output.split("|").map(Number);
      if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n)))
        return null;
      return {
        cpuSeconds: parts[0],
        workingSetBytes: parts[1],
        peakWorkingSetBytes: parts[2],
      };
    }
    if (process.platform === "linux") {
      const status = await Bun.file(`/proc/${pid}/status`).text();
      const rss = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0) * 1024;
      const peak = Number(/VmHWM:\s+(\d+)/.exec(status)?.[1] ?? 0) * 1024;
      const stat = await Bun.file(`/proc/${pid}/stat`).text();
      const fields = stat.split(" ");
      const ticks = Number(fields[13] ?? 0) + Number(fields[14] ?? 0);
      return {
        cpuSeconds: ticks / 100,
        workingSetBytes: rss,
        peakWorkingSetBytes: peak,
      };
    }
  } catch {
    return null;
  }
  return null;
}

interface Summary {
  count: number;
  median: number;
  p95: number;
  max: number;
  min: number;
}

function summarize(values: number[]): Summary {
  if (values.length === 0)
    return { count: 0, median: 0, p95: 0, max: 0, min: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
      : (sorted[mid] ?? 0);
  const p95Index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
  return {
    count: sorted.length,
    median,
    p95: sorted[p95Index] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
    min: sorted[0] ?? 0,
  };
}

function formatMs(value: number): string {
  return `${value.toFixed(0)} ms`;
}

function formatSummary(label: string, summary: Summary): string {
  return `${label} (n=${summary.count}): median ${formatMs(summary.median)}, p95 ${formatMs(summary.p95)}, min ${formatMs(summary.min)}, max ${formatMs(summary.max)}`;
}

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function measureRequest(
  type: Exclude<HifzRequestType, "warm">,
  pcm: Int16Array,
): Promise<{ result: HifzWorkerResult; latencyMs: number }> {
  const started = performance.now();
  const result = await transcribeLocal({ type, pcm: bufferView(pcm) });
  return { result, latencyMs: performance.now() - started };
}

async function runWarmBench(speech: Int16Array): Promise<{
  partials: number[];
  finals: number[];
  burst: number[];
  maxQueueDepth: number;
}> {
  const partials: number[] = [];
  const finals: number[] = [];
  const burst: number[] = [];
  let maxQueueDepth = 0;
  const partialSamples: Int16Array[] = QUICK
    ? [speechWindow(speech, 0.8, 0), speechWindow(speech, 3.2, 0.8)]
    : [
        speechWindow(speech, 0.8, 0),
        speechWindow(speech, 1.6, 0.5),
        speechWindow(speech, 2.4, 1.2),
        speechWindow(speech, 3.2, 0.8),
        speechWindow(speech, 4.0, 0),
        speechWindow(speech, 4.8, 1.5),
      ];
  const finalSamples: Int16Array[] = QUICK
    ? [speechWindow(speech, 1.5, 0), speechWindow(speech, 4.5, 0.5)]
    : [
        speechWindow(speech, 1.2, 0),
        speechWindow(speech, 2.4, 0.6),
        speechWindow(speech, 3.6, 0.2),
        speechWindow(speech, 5.0, 0.4),
      ];

  for (const sample of partialSamples) {
    const { latencyMs } = await measureRequest("partial", sample);
    partials.push(latencyMs);
    maxQueueDepth = Math.max(maxQueueDepth, getHifzWorker().stats().queueDepth);
  }
  for (const sample of finalSamples) {
    const { latencyMs } = await measureRequest("final", sample);
    finals.push(latencyMs);
    maxQueueDepth = Math.max(maxQueueDepth, getHifzWorker().stats().queueDepth);
  }

  if (QUICK) {
    // Brief burst to observe bounded queue depth (does not overload). These
    // numbers include queueing delay, so they are reported separately.
    const burstSample = speechWindow(speech, 0.3, 0.4);
    const pending = [0, 1, 2].map(() =>
      measureRequest("partial", burstSample).then((r) => r.latencyMs),
    );
    maxQueueDepth = Math.max(maxQueueDepth, getHifzWorker().stats().queueDepth);
    burst.push(...(await Promise.all(pending)));
  }
  return { partials, finals, burst, maxQueueDepth };
}

async function runStreaming(
  minutesToRun: number,
  speech: Int16Array,
): Promise<void> {
  const worker = getHifzWorker();
  const pidBefore = worker.stats().pid;
  const beforeMetrics = pidBefore ? await sampleProcess(pidBefore) : null;
  const startedAt = performance.now();
  const partialLatencies: number[] = [];
  const finalLatencies: number[] = [];
  const queueDepths: number[] = [];
  const errors: string[] = [];
  let requests = 0;
  let overloads = 0;

  let resolveDrained = () => {};
  const drained = new Promise<void>((resolve) => {
    resolveDrained = resolve;
  });
  let core: StreamCore | null = null;

  const sink: StreamSink = {
    send(request: StreamRequest) {
      requests++;
      const start = performance.now();
      transcribeLocal({
        type: request.type,
        pcm: bufferView(request.pcm),
      })
        .then((result: HifzWorkerResult) => {
          const latency = performance.now() - start;
          if (request.type === "partial") partialLatencies.push(latency);
          else finalLatencies.push(latency);
          const response: StreamResponse = {
            seq: request.seq,
            type: request.type,
            text: result.text,
            confidence: result.confidence,
            words: result.words,
          };
          core?.receive(response);
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : String(error);
          let code: "overloaded" | "model-unavailable" | "worker-failed" =
            "worker-failed";
          if (error instanceof HifzWorkerError) {
            if (error.code === "overloaded") {
              overloads++;
              code = "overloaded";
            } else if (error.code === "model-unavailable") {
              code = "model-unavailable";
            }
          }
          errors.push(message);
          core?.fail(code);
        });
    },
    onInterim() {},
    onFinal() {},
    onError(code) {
      errors.push(code);
    },
    onDrained() {
      resolveDrained();
    },
  };
  core = new StreamCore(sink);

  const source = speech;
  let blockIndex = 0;
  const tick = () => {
    queueDepths.push(worker.stats().queueDepth);
    core?.addChunk(blockFrom(source, blockIndex++));
    queueDepths.push(worker.stats().queueDepth);
  };
  const interval = setInterval(tick, 100);
  await Bun.sleep(minutesToRun * 60_000);
  clearInterval(interval);
  core.stop();
  let drainTimer: NodeJS.Timeout | null = null;
  await Promise.race([
    drained,
    new Promise<void>((resolve) => {
      drainTimer = setTimeout(resolve, 60_000);
    }),
  ]);
  if (drainTimer) clearTimeout(drainTimer);
  const elapsedSeconds = (performance.now() - startedAt) / 1000;

  const pidAfter = worker.stats().pid;
  const afterMetrics = pidAfter ? await sampleProcess(pidAfter) : null;
  const maxQueue = queueDepths.reduce((a, b) => Math.max(a, b), 0);
  const avgQueue =
    queueDepths.length === 0
      ? 0
      : queueDepths.reduce((a, b) => a + b, 0) / queueDepths.length;

  console.log(
    `streaming run: ${minutesToRun} min (${elapsedSeconds.toFixed(1)} s)`,
  );
  console.log(
    `requests: ${requests}, overloads: ${overloads}, errors: ${errors.length}`,
  );
  console.log(formatSummary("warm partial", summarize(partialLatencies)));
  console.log(formatSummary("warm final", summarize(finalLatencies)));
  console.log(
    `queue depth: max ${maxQueue}, avg ${avgQueue.toFixed(2)} (samples=${queueDepths.length})`,
  );
  if (afterMetrics) {
    const cpuDelta = beforeMetrics
      ? afterMetrics.cpuSeconds - beforeMetrics.cpuSeconds
      : afterMetrics.cpuSeconds;
    console.log(
      `worker CPU: ${cpuDelta.toFixed(2)} s total, ${((cpuDelta / elapsedSeconds) * 100).toFixed(1)}% of one core`,
    );
    console.log(
      `worker memory: working set ${mb(afterMetrics.workingSetBytes)}, peak ${mb(afterMetrics.peakWorkingSetBytes)}`,
    );
  }
}

async function main() {
  if (!modelAvailable()) {
    throw new Error(
      "Local speech model is missing from ~/.cache/hifz-arabic (model.bin, config.json, tokenizer.json, vocabulary.txt).",
    );
  }
  const worker = getHifzWorker();
  const benchmarkAudio = await loadBenchmarkAudio();
  console.log(`audio source: ${benchmarkAudio.source}`);

  const coldStart = performance.now();
  await transcribeLocal({ type: "warm" });
  const coldMs = performance.now() - coldStart;
  const pid = worker.stats().pid;
  const afterWarm = pid ? await sampleProcess(pid) : null;
  const cpuBefore = afterWarm?.cpuSeconds ?? 0;

  console.log(
    `cold worker startup (python + model load, pid ${pid ?? "?"}): ${formatMs(coldMs)}`,
  );

  const benchStart = performance.now();
  const bench = await runWarmBench(benchmarkAudio.pcm);
  const benchElapsed = (performance.now() - benchStart) / 1000;
  const partialSummary = summarize(bench.partials);
  const finalSummary = summarize(bench.finals);

  console.log(formatSummary("warm partial", partialSummary));
  console.log(formatSummary("warm final", finalSummary));
  if (bench.burst.length > 0) {
    console.log(formatSummary("queued burst partial", summarize(bench.burst)));
  }
  if (bench.partials.length > 0) {
    console.log(
      `cold start to first partial result: ${formatMs(coldMs + bench.partials[0])}`,
    );
  }
  console.log(`max queue depth observed: ${bench.maxQueueDepth}`);

  if (minutes !== null) {
    await runStreaming(minutes, benchmarkAudio.pcm);
  } else {
    const afterPid = worker.stats().pid;
    const afterMetrics = afterPid ? await sampleProcess(afterPid) : null;
    if (afterMetrics) {
      const cpuDelta = Math.max(0, afterMetrics.cpuSeconds - cpuBefore);
      console.log(
        `worker CPU during warm bench (${benchElapsed.toFixed(1)} s wall): ${cpuDelta.toFixed(2)} s, ${((cpuDelta / benchElapsed) * 100).toFixed(1)}% of one core`,
      );
      console.log(
        `worker memory: working set ${mb(afterMetrics.workingSetBytes)}, peak ${mb(afterMetrics.peakWorkingSetBytes)}`,
      );
    }
  }
  console.log(
    "note: synthetic in-memory speech measures engine latency only, not real Arabic recitation accuracy.",
  );
}

try {
  await main();
} finally {
  getHifzWorker().shutdown();
}
