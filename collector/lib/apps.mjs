// Which programs use the processor, memory, graphics card and disk: a small task manager, for looking only.
// One hidden PowerShell stays open and prints Windows' own counters every few seconds; the sums are done here.
// Only program names leave this file: no paths, no command lines.
import { spawn } from 'node:child_process';

const EVERY_S = 5, TOP = 8, HOUR = 3600e3, SPIKE_MB = 4096;
const SKIP = new Set(['_total', 'idle']);
const NAMES = { svchost: 'Windows services', system: 'Windows', 'memory compression': 'Windows compressed memory', node: 'Node.js scripts', msmpeng: 'Windows Defender', registry: 'Windows registry', dwm: 'Windows desktop', wmiprvse: 'Windows monitoring (WMI)', 'occontrol.service': 'Alienware OCControl', 'awcc.service': 'Alienware Command Center' };

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
(Get-Process -Id $PID).PriorityClass = 'BelowNormal'
$cp = New-Object Diagnostics.PerformanceCounterCategory 'Process'
$ce = New-Object Diagnostics.PerformanceCounterCategory 'GPU Engine'
$cm = New-Object Diagnostics.PerformanceCounterCategory 'GPU Process Memory'
$seen = @{}
while (Get-Process -Id ${process.pid}) {
  $o = New-Object Text.StringBuilder
  $d = $cp.ReadCategory()
  $id = $d['id process']; $cpu = $d['% processor time']; $ws = $d['working set - private']; $io = $d['io data bytes/sec']
  foreach ($k in $id.Keys) {
    $i = $id[$k].RawValue; $n = $k -replace '#\\d+$', ''
    if (-not $seen.ContainsKey($n)) {
      $p = Get-Process -Id $i; $seen[$n] = 1
      [void]$o.Append("N\`t$n\`t$($p.ProcessName)\`t$($p.Description)\`n")
    }
    [void]$o.Append("P\`t$n\`t$i\`t$($cpu[$k].RawValue)\`t$($ws[$k].RawValue)\`t$($io[$k].RawValue)\`n")
  }
  $t = $id['_total'].Sample.TimeStamp100nSec
  $e = $null; $e = $ce.ReadCategory(); $u = $e['utilization percentage']
  if ($u) { foreach ($k in $u.Keys) { $v = $u[$k].RawValue; if ($v) { [void]$o.Append("G\`t$k\`t$v\`n") } } }
  $m = $null; $m = $cm.ReadCategory(); $u = $m['dedicated usage']
  if ($u) { foreach ($k in $u.Keys) { [void]$o.Append("M\`t$k\`t$($u[$k].RawValue)\`n") } }
  [void]$o.Append("E\`t$t")
  [Console]::Out.WriteLine($o.ToString()); [Console]::Out.Flush()
  Start-Sleep -Seconds ${EVERY_S}
}`;

/** Turns the printed counters into use per program. Counters only grow, so use is the difference between two readings. */
export class AppUse {
  constructor(cores) { this.cores = cores; this.names = new Map(); this.prev = null; this.peaks = new Map(); this.#fresh(); }
  #fresh() { this.cur = { procs: new Map(), gpu: new Map(), vram: new Map() }; }

  /** One printed line. Returns the new list when a reading is complete, otherwise null. */
  line(text, now = Date.now()) {
    const [kind, a, b, c, d, e] = text.replace(/\r$/, '').split('\t');
    if (kind === 'N') this.names.set(a, NAMES[a] || (c || '').trim() || b || a);
    else if (kind === 'P' && !SKIP.has(a)) this.cur.procs.set(`${b} ${a}`, { pid: b, name: a, cpu: +c, ram: +d, io: +e });
    else if (kind === 'G') this.cur.gpu.set(a, +b);
    else if (kind === 'M') { const pid = /^pid_(\d+)/.exec(a)?.[1]; if (pid) this.cur.vram.set(pid, (this.cur.vram.get(pid) || 0) + +b); }
    else if (kind === 'E') { this.cur.t = +a; const out = this.#sum(now); this.prev = this.cur; this.#fresh(); return out; }
    return null;
  }

  #sum(now) {
    const { cur, prev } = this, dt = prev ? cur.t - prev.t : 0; // in 100 ns, the same unit as processor time
    const engines = new Map(); // like Windows' own task manager: a program's busiest part of the graphics card
    if (dt > 0) for (const [k, v] of cur.gpu) {
      const pid = /^pid_(\d+)/.exec(k)?.[1], was = prev.gpu.get(k) ?? 0;
      if (pid && v > was) engines.set(pid, Math.max(engines.get(pid) || 0, Math.min(100, (100 * (v - was)) / dt)));
    }
    const by = new Map();
    for (const [k, p] of cur.procs) {
      const was = prev?.procs.get(k), n = this.names.get(p.name) || p.name;
      const g = by.get(n) || { n, c: 0, cpu: 0, ram: 0, gpu: 0, vram: 0, io: 0 };
      g.c += 1; g.ram += p.ram; g.vram += cur.vram.get(p.pid) || 0; g.gpu += engines.get(p.pid) || 0;
      if (was && dt > 0) { g.cpu += Math.max(0, p.cpu - was.cpu); g.io += Math.max(0, p.io - was.io); }
      by.set(n, g);
    }
    const r1 = (x) => Math.round(x * 10) / 10;
    const all = [...by.values()].map((g) => ({ ...g, cpu: dt > 0 ? r1(Math.min(100, (100 * g.cpu) / dt / this.cores)) : 0, gpu: r1(Math.min(100, g.gpu)), ram: Math.round(g.ram / 2 ** 20), vram: Math.round(g.vram / 2 ** 20), io: dt > 0 ? r1(g.io / 2 ** 20 / (dt / 1e7)) : 0 }));
    for (const g of all) if (g.ram >= SPIKE_MB) {
      const l = this.peaks.get(g.n) || []; l.push({ t: now, ram: g.ram });
      // Keep only readings that can still become the highest of the last hour.
      while (l.length > 1 && l.at(-2).ram <= l.at(-1).ram) l.splice(-2, 1);
      this.peaks.set(g.n, l);
    }
    for (const [n, l] of this.peaks) { while (l.length && now - l[0].t > HOUR) l.shift(); if (!l.length) this.peaks.delete(n); }
    if (!prev) return null; // the first reading has nothing to compare with
    const keep = new Set();
    for (const f of ['cpu', 'ram', 'gpu', 'io']) all.filter((g) => g[f] > 0).sort((x, y) => y[f] - x[f]).slice(0, TOP).forEach((g) => keep.add(g));
    const high = (n, ram) => { const p = this.peaks.get(n)?.[0]; return p && p.ram > ram * 1.5 ? p : null; };
    for (const g of all) if (high(g.n, g.ram)) keep.add(g);
    const list = [...keep].map((g) => { const p = high(g.n, g.ram); return p ? { ...g, peak: p } : g; });
    for (const n of this.peaks.keys()) if (!by.has(n)) list.push({ n, c: 0, cpu: 0, ram: 0, gpu: 0, vram: 0, io: 0, peak: this.peaks.get(n)[0] }); // closed since
    return { t: now, list };
  }
}

export class Apps {
  constructor(cores) { this.use = new AppUse(cores); this.last = null; if (process.platform === 'win32') this.#start(); }
  #start() {
    const again = () => { this.use.prev = null; setTimeout(() => this.#start(), 30e3).unref?.(); };
    let p, buf = '';
    try { p = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return again(); }
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      buf += d; const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) { const r = this.use.line(l); if (r) this.last = r; }
    });
    let done = false; const end = () => { if (!done) { done = true; again(); } };
    p.on('error', end); p.on('exit', end);
    this.proc = p;
  }
  snapshot() { return this.last && Date.now() - this.last.t < 60e3 ? this.last : null; }
}
