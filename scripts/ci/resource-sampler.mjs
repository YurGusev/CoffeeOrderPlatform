import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const PROC = "/proc";
export const DEFAULT_SAMPLING_INTERVAL_MS = 1000;
// Linux kernel exposes /proc/<pid>/stat counters in USER_HZ ticks (100 on x86_64).
const CLOCK_TICKS_PER_SECOND = 100;
const METRICS = Object.freeze([
  "cpuUserMs",
  "cpuSystemMs",
  "peakRssBytes",
  "ioReadBytes",
  "ioWriteBytes",
]);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseStat(text) {
  const close = text.lastIndexOf(")");
  if (close === -1) return undefined;
  const fields = text
    .slice(close + 2)
    .trim()
    .split(/\s+/u);
  const ppid = Number(fields[1]);
  const userTicks = Number(fields[11]);
  const systemTicks = Number(fields[12]);
  if (![ppid, userTicks, systemTicks].every(Number.isSafeInteger))
    return undefined;
  return { ppid, userTicks, systemTicks };
}

async function readTreeSnapshot(rootPid) {
  let entries;
  try {
    entries = await readdir(PROC, { withFileTypes: true });
  } catch {
    return null;
  }
  const pids = new Set(
    entries
      .filter((entry) => entry.isDirectory() && /^\d+$/u.test(entry.name))
      .map((entry) => Number(entry.name)),
  );
  if (!pids.has(rootPid)) return null;
  const stat = new Map();
  for (const pid of pids) {
    try {
      const parsed = parseStat(
        await readFile(join(PROC, String(pid), "stat"), "utf8"),
      );
      if (parsed) stat.set(pid, parsed);
    } catch {
      // Processes may exit while the tree is enumerated.
    }
  }
  if (!stat.has(rootPid)) return null;
  const children = new Map();
  for (const [pid, value] of stat) {
    if (!children.has(value.ppid)) children.set(value.ppid, []);
    children.get(value.ppid).push(pid);
  }
  const tree = [];
  const pending = [rootPid];
  while (pending.length > 0) {
    const pid = pending.pop();
    tree.push(pid);
    for (const child of children.get(pid) ?? []) pending.push(child);
  }
  const cpu = new Map();
  const io = new Map();
  let peakRssBytes = null;
  for (const pid of tree) {
    // The measured process is the harness itself, not the workload: counting its
    // own deltas would report CPU/IO for phases whose child exited before a sample.
    if (pid === rootPid) continue;
    cpu.set(pid, {
      userTicks: stat.get(pid).userTicks,
      systemTicks: stat.get(pid).systemTicks,
    });
    try {
      const status = await readFile(join(PROC, String(pid), "status"), "utf8");
      const match = /^VmHWM:\s+(\d+)\s+kB$/mu.exec(status);
      if (match) {
        const value = Number(match[1]) * 1024;
        peakRssBytes = Math.max(peakRssBytes ?? 0, value);
      }
    } catch {
      // VmHWM is optional; absence is recorded via missingMetrics.
    }
    try {
      const text = await readFile(join(PROC, String(pid), "io"), "utf8");
      const read = /^read_bytes:\s+(\d+)$/mu.exec(text);
      const write = /^write_bytes:\s+(\d+)$/mu.exec(text);
      if (read && write)
        io.set(pid, {
          readBytes: Number(read[1]),
          writeBytes: Number(write[1]),
        });
    } catch {
      // /proc/<pid>/io may be restricted; absence is recorded via missingMetrics.
    }
  }
  return { cpu, io, peakRssBytes };
}

/** Continuous sampler for a child process tree; call start() before spawn. */
export function createTreeSampler(pid, { intervalMs = 1000 } = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 0)
    throw new TypeError("pid must be a positive integer");
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0)
    throw new TypeError("intervalMs must be a positive integer");
  let baseline = null;
  let last = null;
  let timer = null;
  let totals = {
    cpuUserMs: 0,
    cpuSystemMs: 0,
    ioReadBytes: 0,
    ioWriteBytes: 0,
  };
  let peakRssBytes = null;
  let sawCpu = false;
  let sawIo = false;

  const accumulate = (snapshot) => {
    if (!snapshot || !last) return;
    for (const [pid, current] of snapshot.cpu) {
      const previous = last.cpu.get(pid);
      const userTicks = previous
        ? current.userTicks - previous.userTicks
        : current.userTicks;
      const systemTicks = previous
        ? current.systemTicks - previous.systemTicks
        : current.systemTicks;
      if (userTicks >= 0 && systemTicks >= 0) {
        totals.cpuUserMs += (userTicks * 1000) / CLOCK_TICKS_PER_SECOND;
        totals.cpuSystemMs += (systemTicks * 1000) / CLOCK_TICKS_PER_SECOND;
        sawCpu = true;
      }
    }
    for (const [pid, current] of snapshot.io) {
      const previous = last.io.get(pid);
      const readBytes = previous
        ? current.readBytes - previous.readBytes
        : current.readBytes;
      const writeBytes = previous
        ? current.writeBytes - previous.writeBytes
        : current.writeBytes;
      if (readBytes >= 0 && writeBytes >= 0) {
        totals.ioReadBytes += readBytes;
        totals.ioWriteBytes += writeBytes;
        sawIo = true;
      }
    }
    if (snapshot.peakRssBytes !== null)
      peakRssBytes = Math.max(peakRssBytes ?? 0, snapshot.peakRssBytes);
    last = snapshot;
  };

  const sample = async () => {
    try {
      const snapshot = await readTreeSnapshot(pid);
      accumulate(snapshot);
    } catch {
      // Telemetry must never change the result of the measured command.
    }
  };

  return {
    async start() {
      baseline = await readTreeSnapshot(pid);
      last = baseline;
      timer = setInterval(sample, intervalMs);
      timer.unref?.();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = null;
      await sample();
      const missingMetrics = [];
      const value = (name, seen, amount) => {
        if (!seen) {
          missingMetrics.push(name);
          return null;
        }
        return Math.round(amount);
      };
      return {
        cpuUserMs: value("cpuUserMs", sawCpu, totals.cpuUserMs),
        cpuSystemMs: value("cpuSystemMs", sawCpu, totals.cpuSystemMs),
        peakRssBytes: value(
          "peakRssBytes",
          peakRssBytes !== null,
          peakRssBytes ?? 0,
        ),
        ioReadBytes: value("ioReadBytes", sawIo, totals.ioReadBytes),
        ioWriteBytes: value("ioWriteBytes", sawIo, totals.ioWriteBytes),
        missingMetrics,
        ...(baseline ? {} : { treeUnavailable: true }),
      };
    },
  };
}

/** One bounded observation window, intended for verification and tests. */
export async function sampleTree(pid, intervalMs = 1000) {
  const sampler = createTreeSampler(pid, { intervalMs });
  await sampler.start();
  await delay(intervalMs);
  return sampler.stop();
}

export const sampledMetricNames = METRICS;
