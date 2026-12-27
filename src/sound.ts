// 音效：WebAudio 合成，无音频文件。只留三声（Lily 定版）：
// 翻箱、黑胶从封套抽出的摩擦、落针。小声。
// 默认开；首次手势时解锁 AudioContext（浏览器自动播放策略）。

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;
let noiseBuf: AudioBuffer | null = null;
const lastAt: Record<string, number> = {};

export function isMuted() {
  return muted;
}
export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem("yin-le-qiang-muted", m ? "1" : "0");
  } catch {
    /* 忽略 */
  }
}
export function loadMuted() {
  try {
    muted = localStorage.getItem("yin-le-qiang-muted") === "1";
  } catch {
    muted = false;
  }
  return muted;
}

/** 首次 pointerdown 调用，创建/恢复上下文。 */
export function unlockAudio() {
  if (typeof window === "undefined") return;
  if (!ctx) {
    const AC = window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.85;
    master.connect(ctx.destination);
    const len = ctx.sampleRate;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    // 白噪声为主（脆），只掺一点粉化避免刺耳
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = white * 0.72 + last * 1.1;
    }
  }
  if (ctx.state === "suspended") void ctx.resume();
}

function ready(key: string, minGapMs: number): AudioContext | null {
  if (muted || !ctx || !master || ctx.state !== "running") return null;
  const now = performance.now();
  if (now - (lastAt[key] ?? 0) < minGapMs) return null;
  lastAt[key] = now;
  return ctx;
}

function noise(
  c: AudioContext,
  opts: {
    dur: number;
    type: BiquadFilterType;
    freqFrom: number;
    freqTo: number;
    q?: number;
    gain: number;
    delay?: number;
    attack?: number;
  },
) {
  if (!noiseBuf || !master) return;
  const t0 = c.currentTime + (opts.delay ?? 0);
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  src.playbackRate.value = 0.94 + Math.random() * 0.12;
  const filter = c.createBiquadFilter();
  filter.type = opts.type;
  filter.Q.value = opts.q ?? 0.9;
  filter.frequency.setValueAtTime(opts.freqFrom, t0);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.freqTo), t0 + opts.dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(opts.gain, t0 + (opts.attack ?? opts.dur * 0.22));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
  src.connect(filter).connect(g).connect(master);
  src.start(t0, Math.random() * 0.5);
  src.stop(t0 + opts.dur + 0.05);
}

function tone(
  c: AudioContext,
  opts: { freq: number; freqTo?: number; dur: number; gain: number; type?: OscillatorType; delay?: number },
) {
  if (!master) return;
  const t0 = c.currentTime + (opts.delay ?? 0);
  const osc = c.createOscillator();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.freq, t0);
  if (opts.freqTo) osc.frequency.exponentialRampToValueAtTime(opts.freqTo, t0 + opts.dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(opts.gain, t0 + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + opts.dur + 0.05);
}

/**
 * 翻箱：逐张跟手的一记纸声。调用方在卡片翻过焦点边界的那一帧
 * 立刻调用，起音 1–3ms 不拖拍；speed 是当下翻动速度（张/秒），
 * count 是这一拍翻过的张数，dir 是方向。
 * 慢翻：完整一点的纸面唰 + 极轻落叠；快翻：自动变短、变亮、
 * 单声更小，连成轻 riffle 而不是一串同音量机枪声。
 * count>1（索引轨高速 scrub 一帧跨多张）时补 1–2 记衰减的
 * 微 tick 把张数听出来，不排长队、不落后于手。
 * 返回 false 表示被最小间隔挡下，调用方应保留张数下一帧再发；
 * 静音/未解锁返回 true（已消费，不积压）。
 */
export function sfxCrateFlip(speed = 1.5, count = 1, dir = 1): boolean {
  if (muted || !ctx || !master || ctx.state !== "running") return true;
  const c = ready("crate", 20);
  if (!c) return false;
  const s = Math.min(40, Math.max(0.3, Math.abs(speed)));
  // 0=慢翻，1=快翻（对数感：2→6 张/秒变化最明显，之后收敛）
  const t = Math.min(1, Math.max(0, Math.log2(s / 1.2) / 3.2));
  const n = Math.min(8, Math.max(1, Math.round(count)));
  const dur = 0.095 - 0.057 * t; // 慢 95ms → 快 38ms，利落收尾
  const gain = Math.min(0.042, (0.019 + 0.015 * t) * (1 + 0.1 * Math.min(n - 1, 3)));
  const jitter = 0.95 + Math.random() * 0.1; // 每张音高微差，不机械重复

  const tick = (delay: number, scale: number) => {
    // 纸边脆响：起音即峰值，听感与翻过瞬间对齐
    noise(c, {
      dur: 0.018, type: "highpass", freqFrom: 3800 * jitter, freqTo: 3800 * jitter,
      gain: (0.011 + 0.009 * t) * scale, attack: 0.0015, delay,
    });
    // 纸面唰：带通扫频，方向不同扫向相反；越快越亮
    const lo = (1050 + 850 * t) * jitter;
    const hi = (2400 + 1100 * t) * jitter;
    noise(c, {
      dur: dur * (delay > 0 ? 0.7 : 1), type: "bandpass",
      freqFrom: dir >= 0 ? lo : hi, freqTo: dir >= 0 ? hi : lo,
      q: 0.7, gain: gain * scale, attack: 0.003, delay,
    });
    // 纸板落叠轻响：只在慢翻时有，紧贴主声不拖尾
    if (t < 0.55 && delay === 0) {
      tone(c, { freq: 195, freqTo: 125, dur: 0.04, gain: 0.008 * (1 - t), delay: 0.004 });
    }
  };

  tick(0, 1);
  if (n >= 2) tick(0.015, 0.55);
  if (n >= 3) tick(0.03, 0.35);
  return true;
}

/**
 * 黑胶从封套里抽出的摩擦声：盘面贴着纸内衬滑动的持续沙沙声。
 * 合成要点——带通噪声随抽出速度扫频，振幅带 stick-slip 式
 * 细密起伏（盘面一格格蹭过纸面），叠一层低频纸 rustle，
 * 末尾盘边离开封套口一记极轻的纸口弹响。随放慢的滑出
 * 同步拉长：缓起、峰值在前段、后段利落收掉，全程约
 * 0.72 秒、无拖尾，小声清脆。关闭装回无声。
 */
export function sfxVinylSlide() {
  const c = ready("slide", 600);
  if (!c || !noiseBuf || !master) return;
  const dur = 0.72;
  const peak = 0.038;
  const t0 = c.currentTime;

  const layer = (
    type: BiquadFilterType,
    freqFrom: number,
    freqMid: number,
    freqTo: number,
    q: number,
    gainScale: number,
    rate: number,
  ) => {
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    src.playbackRate.value = rate;
    const filter = c.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freqFrom, t0);
    filter.frequency.exponentialRampToValueAtTime(freqMid, t0 + dur * 0.45);
    filter.frequency.exponentialRampToValueAtTime(freqTo, t0 + dur);
    const g = c.createGain();
    // stick-slip 振幅曲线：缓起、峰值在前段、后段利落收掉无拖尾
    const points = 72;
    const curve = new Float32Array(points);
    for (let i = 0; i < points; i++) {
      const t = i / (points - 1);
      const envelope = Math.sin(Math.PI * t ** 0.72) ** 1.1;
      const slip =
        0.8 +
        0.2 * Math.sin(t * Math.PI * 7 + Math.sin(t * Math.PI * 2.4) * 1.2) *
          Math.sin(t * Math.PI * 1.6);
      curve[i] = peak * gainScale * envelope * slip;
    }
    g.gain.setValueCurveAtTime(curve, t0, dur);
    src.connect(filter).connect(g).connect(master!);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + dur + 0.05);
  };

  // 主摩擦层：盘面蹭纸内衬
  layer("bandpass", 700, 1350, 900, 0.55, 1, 0.92);
  // 纸 rustle 低层：封套纸面被带动
  layer("lowpass", 900, 1400, 700, 0.4, 0.55, 0.78);
  // 高频细沙：盘边与纸口的细摩擦
  layer("highpass", 4200, 5000, 3800, 0.7, 0.11, 1.08);
  // 盘边离开/进入封套口的轻弹
  noise(c, {
    dur: 0.05,
    type: "bandpass",
    freqFrom: 2100,
    freqTo: 1300,
    q: 1.4,
    gain: 0.012,
    delay: dur * 0.92,
    attack: 0.006,
  });
}

/**
 * 每日推荐架子跨张翻动：每越过一张一记纸板摩擦，响度/亮度随
 * 跨越速度，方向决定音高倾斜；50ms 节流，快速甩动不叠成蜂鸣。
 */
export function sfxFlipCross(speed: number, dir: number) {
  const c = ready("flip-cross", 50);
  if (!c) return;
  const s = Math.min(7, Math.max(0.4, speed)); // 张/秒
  noise(c, {
    dur: 0.09 + s * 0.008,
    type: "bandpass",
    freqFrom: (dir > 0 ? 1500 : 1150) + s * 160,
    freqTo: (dir > 0 ? 1500 : 1150) + s * 160,
    q: 0.9,
    gain: 0.026 + s * 0.019,
    attack: 0.012,
  });
}

/** 每日推荐封套放回落架：沉回架子的一记软闷响，速度越快越实。 */
export function sfxThud(speed: number) {
  const c = ready("thud", 120);
  if (!c) return;
  noise(c, {
    dur: 0.11,
    type: "lowpass",
    freqFrom: 240,
    freqTo: 240,
    gain: 0.018 + Math.min(3, Math.max(0, speed)) * 0.012,
    attack: 0.01,
  });
}

/** 轻翻一页（换日/换碟）：复用翻箱纸声的小声版。 */
export function sfxFlip() {
  sfxCrateFlip(1.6, 1, 1);
}

/** 抽盘摩擦：与音乐库打开专辑同一声。 */
export function sfxFriction() {
  sfxVinylSlide();
}

/** 落针：细 click + 一记柔和低 thump，小声。 */
export function sfxNeedle() {
  const c = ready("needle", 400);
  if (!c) return;
  noise(c, { dur: 0.022, type: "highpass", freqFrom: 3000, freqTo: 3000, gain: 0.032, attack: 0.003 });
  tone(c, { freq: 105, freqTo: 68, dur: 0.13, gain: 0.03, delay: 0.012 });
}
