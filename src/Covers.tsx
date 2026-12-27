// 模块一 Covers：coverflow 拖动。
//
// 按 Stack 截图的比例与质感：中央是一张薄方形封面满幅到边、
// 几乎没厚度（无背板/书脊/开口缝，不做盒子），占屏宽约 65%；
// 左右邻居是真实封面绕 Y 轴斜探出来被中央遮挡。黑胶平时藏
// 在封套里，转到中央才从右侧滑出探出约三分之一盘面（只见细
// 密沟槽与柔和光带，标签仍藏封套后），离开中央滑回——独立
// 弹簧、可打断。横拖 1:1 跟手，松手按距离/速度投影吸附，惯
// 性可跨多张。下方倒影渐隐，计数/专辑名/艺人年份紧贴其下，
// 名字下方一条快速拖动条：一张专辑一根细刻度，拖到哪里哪
// 里的刻度隆起成波峰、原本凸起的地方落下去，封面跟手定位，
// 松手吸附最近一张。每次打开细刻度先藏起、只留起始位的凸
// 起，滑动/拖动专辑或拖条后细刻度才弹簧淡入。点中央封面
// 进入播放器（黑胶完整抽出）。

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Album } from "./data";
import { DiscFace, SleeveFace, clamp, reducedMotion, smooth, springStep } from "./shared";
import { setWarmPaused, warmCovers } from "./coverCache";

/**
 * coverflow 横向偏移（单位：封面边长 s）。
 * f(1)=0.62 —— 邻居中心距中央 0.62s，真实封面斜探被中央遮挡；
 * f'(0)=0.845 —— 中央封面拖动 1:1 跟手的换算步距；
 * 远处渐近压缩，整排像扇面一样叠退。
 */
function coverOffset(d: number): number {
  return (0.8448 * d) / (1 + 0.362 * Math.abs(d));
}

interface Engine {
  mode: "shelf" | "scrub";
  pos: number;
  posVel: number;
  posTarget: number;
  reveal: number[];
  revealVel: number[];
  revealTargets: number[];
  spin: number;
  spinVel: number;
  /** 快速条波峰幅度 0..1：静止小凸起，拖条时隆起 */
  bump: number;
  bumpVel: number;
  bumpTarget: number;
  /** 细刻度显现 0..1：打开时 0（只留凸起），滑动/拖动后淡入到 1 */
  ticks: number;
  ticksVel: number;
  ticksTarget: number;
}

/**
 * 黑胶切出目标：只有当前张（转到中央的那张）才露出。
 * 吸附落位时只认落点那张，快速掠过的中间张不切出；
 * 拖动中慢拖/停在中央也切出，甩动掠过不切出。
 */
function revealTargetFor(e: Engine, i: number): number {
  const d = Math.abs(i - e.pos);
  if (e.mode === "shelf") {
    return i === Math.round(e.posTarget) && d < 0.42 ? 1 : 0;
  }
  return d < 0.2 && Math.abs(e.posVel) < 1.4 ? 1 : 0;
}

interface PointerState {
  id: number;
  startX: number;
  startY: number;
  album: number;
  gesture: "pending" | "scrub";
  startPos: number;
  moved: number;
  samples: { x: number; t: number }[];
}

export function Covers({
  albums,
  initialIndex,
  onFocus,
  onOpen,
}: {
  albums: Album[];
  initialIndex: number;
  onFocus: (i: number) => void;
  onOpen: (i: number) => void;
}) {
  const n = albums.length;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const albumRefs = useRef<(HTMLDivElement | null)[]>([]);
  const discRefs = useRef<(HTMLDivElement | null)[]>([]);
  const spinRefs = useRef<(HTMLDivElement | null)[]>([]);
  const sleeveDimRefs = useRef<(HTMLDivElement | null)[]>([]);
  const discDimRefs = useRef<(HTMLDivElement | null)[]>([]);
  const reflectRefs = useRef<(HTMLDivElement | null)[]>([]);
  const shadowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const wasActiveRef = useRef(true);
  const sizeRef = useRef({ w: 390, h: 470, s: 200 });
  const engineRef = useRef<Engine>({
    mode: "shelf",
    pos: initialIndex,
    posVel: 0,
    posTarget: initialIndex,
    reveal: Array.from({ length: albums.length }, () => 0),
    revealVel: Array.from({ length: albums.length }, () => 0),
    revealTargets: Array.from({ length: albums.length }, () => 0),
    spin: 0,
    spinVel: 0,
    bump: 0.45,
    bumpVel: 0,
    bumpTarget: 0.45,
    ticks: 0,
    ticksVel: 0,
    ticksTarget: 0,
  });
  const pointerRef = useRef<PointerState | null>(null);
  const wheelRef = useRef(0);
  const reducedRef = useRef(false);
  const focusRef = useRef(initialIndex);
  const [focusIndex, setFocusIndex] = useState(initialIndex);
  // 窗口化：只渲染焦点 ±5，焦点一跨界窗口立刻跟上（不滞后，
  // 否则快速甩动时前方是还没挂载的空白）
  const labelRef = useRef<HTMLDivElement | null>(null);
  const labelWrapRef = useRef<HTMLDivElement | null>(null);
  const tickRefs = useRef<(HTMLDivElement | null)[]>([]);
  const tickScaleRef = useRef<Float32Array>(new Float32Array(0));
  const tickOpacityRef = useRef<Float32Array>(new Float32Array(0));
  const barLineRef = useRef<HTMLDivElement | null>(null);
  const barLineOpacityRef = useRef(-1);
  const discShadowRef = useRef<Float32Array>(new Float32Array(0));
  /** rAF 空闲停转后的唤醒口（交互/goTo/尺寸变化时调用） */
  const wakeRef = useRef<() => void>(() => {});
  const barRef = useRef<HTMLDivElement | null>(null);
  const barPointerRef = useRef<{
    id: number;
    startX: number;
    moved: boolean;
    samples: { pos: number; t: number }[];
  } | null>(null);
  const lastHapticRef = useRef(0);
  const stageRectRef = useRef<DOMRect | null>(null);
  const barRectRef = useRef<DOMRect | null>(null);
  const warmIdxRef = useRef(-999);
  const tickRangeRef = useRef<{ lo: number; hi: number }>({ lo: 0, hi: -1 });
  const focusAlbum = albums[clamp(focusIndex, 0, n - 1)] ?? albums[0]!;

  const renderFrame = useCallback(() => {
    const e = engineRef.current;
    const { w, h, s } = sizeRef.current;
    // 整体上移贴近顶部切换区：封面上沿离舞台顶只留一小段呼吸，
    // 中间不留大片空白；信息随地板线紧贴其下
    const cy = s / 2 + clamp(h * 0.045, 24, 48);
    const floorY = cy + s / 2 + 10;
    const sPx = `${s}px`;
    // 专辑信息紧贴封面：计数落在倒影渐隐的尾巴上，标题艺人随其后
    const labelTop = `${Math.round(floorY + s * 0.19)}px`;
    if (labelWrapRef.current && labelWrapRef.current.style.top !== labelTop) {
      labelWrapRef.current.style.top = labelTop;
    }

    // 只遍历 pos 附近的窗口下标（挂载窗 ±5 在内）：窗口边缘新
    // 挂载的封面也必须被定位+定尺寸，漏一个就是 0×0 隐形
    const aLo = Math.max(0, Math.floor(e.pos) - 7);
    const aHi = Math.min(n - 1, Math.ceil(e.pos) + 7);
    for (let i = aLo; i <= aHi; i++) {
      const el = albumRefs.current[i];
      if (!el) continue;
      const d = i - e.pos;
      const ad = Math.abs(d);
      // 远到完全出画的封面：藏一次就跳过逐帧样式写入
      if (ad > 3.4) {
        if (el.style.visibility !== "hidden") {
          el.style.visibility = "hidden";
          const r0 = reflectRefs.current[i];
          if (r0) r0.style.visibility = "hidden";
          const s0 = shadowRefs.current[i];
          if (s0) s0.style.visibility = "hidden";
        }
        continue;
      }
      if (el.style.visibility === "hidden") el.style.visibility = "visible";
      const t = smooth(ad);
      const cx = w / 2 + coverOffset(d) * s;
      const rotY = Math.sign(d) * (32 * t + 8 * clamp(ad - 1, 0, 2) * 0.5);
      const scale = 1 - 0.06 * Math.min(ad, 2.5);
      const zPx = -64 * Math.min(ad, 3);
      const brightness = 1 - 0.08 * Math.min(ad, 1.6);

      if (el.style.width !== sPx) {
        el.style.width = sPx;
        el.style.height = sPx;
      }
      el.style.transform =
        `translate3d(${cx - s / 2}px, ${cy - s / 2}px, ${zPx}px) ` +
        `rotateY(${rotY}deg) scale(${scale})`;
      const zStr = String(100 - Math.round(ad * 10));
      if (el.style.zIndex !== zStr) el.style.zIndex = zStr;
      const dim = clamp(1 - brightness, 0, 0.45);
      const sleeveDim = sleeveDimRefs.current[i];
      if (sleeveDim) sleeveDim.style.opacity = String(dim);
      const discDim = discDimRefs.current[i];
      if (discDim) discDim.style.opacity = String(dim * 0.9);

      const disc = discRefs.current[i];
      if (disc) {
        const reveal = clamp(e.reveal[i] ?? 0, 0, 1.05);
        // 探出约三分之一盘面：只见沟槽弧面，标签藏在封套后
        disc.style.transform = `translate3d(${0.34 * s * reveal}px, 0, 0)`;
        // boxShadow 是绘制属性：量化后没变就不重写，省逐帧重绘
        if (discShadowRef.current.length !== n) {
          discShadowRef.current = new Float32Array(n).fill(-1);
        }
        const shadowA = Math.round(0.22 * clamp(reveal, 0, 1) * 200) / 200;
        if (discShadowRef.current[i] !== shadowA) {
          discShadowRef.current[i] = shadowA;
          disc.style.boxShadow = `0 10px 20px rgba(10,10,14,${shadowA.toFixed(3)})`;
        }
        const spinEl = spinRefs.current[i];
        if (spinEl && reveal > 0.02) spinEl.style.transform = `rotate(${e.spin}deg)`;
      }

      const refl = reflectRefs.current[i];
      if (refl) {
        if (refl.style.width !== sPx) {
          refl.style.width = sPx;
          refl.style.height = `${s * 0.46}px`;
          const img = refl.firstElementChild as HTMLElement | null;
          if (img) img.style.height = sPx;
        }
        const rVis = ad > 2.2 ? "hidden" : "visible";
        if (refl.style.visibility !== rVis) refl.style.visibility = rVis;
        if (rVis === "visible") {
          refl.style.transform =
            `translate3d(${cx - s / 2}px, ${floorY + 4}px, ${zPx}px) ` +
            `rotateY(${rotY}deg) scale(${scale})`;
          refl.style.opacity = String(0.17 * (1 - 0.5 * Math.min(ad, 1)));
          const rz = String(40 - Math.round(ad * 10));
          if (refl.style.zIndex !== rz) refl.style.zIndex = rz;
        }
      }

      const sh = shadowRefs.current[i];
      if (sh) {
        // 宽度固定、横向缩放走 transform：逐帧改 width 会触发布局/重绘
        const facing = 1 - 0.34 * Math.min(ad, 1);
        const sw = s * 1.06;
        const swPx = `${sw}px`;
        if (sh.style.width !== swPx) sh.style.width = swPx;
        if (sh.style.visibility === "hidden") sh.style.visibility = "visible";
        sh.style.transform =
          `translate3d(${cx + 0.1 * s * facing - sw / 2}px, ${floorY + 2}px, 0) ` +
          `scaleX(${facing * scale})`;
        sh.style.opacity = String(0.2 - 0.09 * Math.min(ad, 1));
        const sz = String(30 - Math.round(ad * 10));
        if (sh.style.zIndex !== sz) sh.style.zIndex = sz;
      }
    }
    // 快速条：刻度在 pos 处隆起成高斯波峰，拖到哪里峰跟到哪里，
    // 原本凸起的地方随 pos 离开自然落下去。只动 transform/opacity，
    // 没变化的刻度不写样式（静止时零开销）。
    if (tickScaleRef.current.length !== n) {
      tickScaleRef.current = new Float32Array(n).fill(-1);
      tickOpacityRef.current = new Float32Array(n).fill(-1);
    }
    // 底线与细刻度同进退：打开时全隐，只剩凸起
    const lineOpacity = Math.round(clamp(e.ticks, 0, 1) * 100) / 100;
    if (barLineRef.current && barLineOpacityRef.current !== lineOpacity) {
      barLineOpacityRef.current = lineOpacity;
      barLineRef.current.style.opacity = String(lineOpacity);
    }
    const sigma = 2.6 + 0.9 * e.bump;
    const peakPx = 5 + 21 * e.bump;
    const baseOpacity = 0.14 * clamp(e.ticks, 0, 1);
    // 只算波峰附近 ±12 根刻度（并集上一帧范围把旧峰落下）；
    // 细刻度淡入动画期间才全量。76 根逐帧 exp/pow 是纯浪费。
    const ticksAnimating =
      Math.abs(e.ticks - e.ticksTarget) > 0.002 || Math.abs(e.ticksVel) > 0.005;
    const tLo = ticksAnimating ? 0 : Math.max(0, Math.min(Math.floor(e.pos) - 12, tickRangeRef.current.lo));
    const tHi = ticksAnimating ? n - 1 : Math.min(n - 1, Math.max(Math.ceil(e.pos) + 12, tickRangeRef.current.hi));
    tickRangeRef.current = {
      lo: Math.max(0, Math.floor(e.pos) - 12),
      hi: Math.min(n - 1, Math.ceil(e.pos) + 12),
    };
    for (let i = tLo; i <= tHi; i++) {
      const tick = tickRefs.current[i];
      if (!tick) continue;
      const di = i - e.pos;
      const g = Math.abs(di) > 11 ? 0 : Math.exp(-0.5 * (di / sigma) * (di / sigma));
      const scaleY = (5 + (peakPx - 5) * g) / 26;
      // 波峰本身始终可见；远处细刻度随 ticks 淡入
      const opacity = baseOpacity + (0.96 - baseOpacity) * Math.pow(g, 1.35);
      const scaleChanged = Math.abs(scaleY - (tickScaleRef.current[i] ?? -1)) >= 0.0015;
      const opacityChanged = Math.abs(opacity - (tickOpacityRef.current[i] ?? -1)) >= 0.004;
      if (!scaleChanged && !opacityChanged) continue;
      tickScaleRef.current[i] = scaleY;
      tickOpacityRef.current[i] = opacity;
      if (scaleChanged) {
        tick.style.transform = `translateX(-50%) scaleY(${scaleY.toFixed(3)})`;
      }
      if (opacityChanged) tick.style.opacity = opacity.toFixed(3);
    }

    const idx = clamp(Math.round(e.pos), 0, n - 1);
    if (idx !== focusRef.current) {
      focusRef.current = idx;
      setFocusIndex(idx);
      onFocus(idx);
      // 拖条跨过一张专辑给一记极轻的触感定位（节流，快速划过不连震）
      if (barPointerRef.current) {
        const now = performance.now();
        if (now - lastHapticRef.current > 50) {
          lastHapticRef.current = now;
          try {
            navigator.vibrate?.(2);
          } catch {
            /* 不支持则无 */
          }
        }
      }
    }
    // 标题随翻页淡出淡入：换字发生在最淡的那一刻
    if (labelRef.current) {
      const frac = Math.abs(e.pos - idx);
      labelRef.current.style.opacity = String(1 - smooth(frac / 0.5) * 0.88);
      labelRef.current.style.transform = `translateY(${frac * 7}px)`;
    }
  }, [albums, n, onFocus]);

  useEffect(() => {
    reducedRef.current = reducedMotion();
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = 0;
      const frameDt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      let dt = frameDt;
      const e = engineRef.current;
      const reduced = reducedRef.current;
      while (dt > 0) {
        const step = Math.min(dt, 1 / 60);
        dt -= step;
        if (e.mode !== "scrub") {
          [e.pos, e.posVel] = springStep(
            e.pos, e.posVel, e.posTarget,
            reduced ? 280 : 152, reduced ? 34 : 22, step,
          );
        }
        const rLo = Math.max(0, Math.floor(e.pos) - 3);
        const rHi = Math.min(n - 1, Math.ceil(e.pos) + 3);
        for (let i = rLo; i <= rHi; i++) {
          const target = revealTargetFor(e, i);
          e.revealTargets[i] = target;
          const [nr, nv] = springStep(
            e.reveal[i] ?? 0, e.revealVel[i] ?? 0, target,
            reduced ? 300 : 72, reduced ? 36 : 15, step,
          );
          e.reveal[i] = nr;
          e.revealVel[i] = nv;
        }
        [e.bump, e.bumpVel] = springStep(
          e.bump, e.bumpVel, e.bumpTarget,
          reduced ? 300 : 190, reduced ? 36 : 24, step,
        );
        [e.ticks, e.ticksVel] = springStep(
          e.ticks, e.ticksVel, e.ticksTarget,
          reduced ? 300 : 90, reduced ? 36 : 16, step,
        );
      }
      let revealActive = false;
      for (let i = Math.max(0, Math.floor(e.pos) - 3);
           i <= Math.min(n - 1, Math.ceil(e.pos) + 3); i++) {
        if (Math.abs((e.reveal[i] ?? 0) - (e.revealTargets[i] ?? 0)) > 0.001 ||
            Math.abs(e.revealVel[i] ?? 0) > 0.002) { revealActive = true; break; }
      }
      // 黑胶慢转：露出时转，拖动中稍快；收回后滑行停转
      const centerReveal = e.reveal[clamp(Math.round(e.pos), 0, n - 1)] ?? 0;
      const spinTarget = reduced || centerReveal < 0.25 ? 0 : e.mode === "scrub" ? 58 : 30;
      e.spinVel += (spinTarget - e.spinVel) * (1 - Math.exp(-frameDt * 2.2));
      e.spin = (e.spin + e.spinVel * frameDt) % 360;
      const active =
        e.mode === "scrub" ||
        Math.abs(e.pos - e.posTarget) > 0.0004 ||
        Math.abs(e.posVel) > 0.001 ||
        Math.abs(e.bump - e.bumpTarget) > 0.001 ||
        Math.abs(e.bumpVel) > 0.002 ||
        Math.abs(e.ticks - e.ticksTarget) > 0.001 ||
        Math.abs(e.ticksVel) > 0.002 ||
        revealActive;
      if (active || wasActiveRef.current) renderFrame();
      else if (e.spinVel > 0.5) {
        // 静止时只更新盘面旋转，不重排整排
        const ci = clamp(Math.round(e.pos), 0, n - 1);
        for (let i = Math.max(0, ci - 2); i <= Math.min(n - 1, ci + 2); i++) {
          const spinEl = spinRefs.current[i];
          if (spinEl && (e.reveal[i] ?? 0) > 0.02) {
            spinEl.style.transform = `rotate(${e.spin}deg)`;
          }
        }
      }
      wasActiveRef.current = active;
      // 静止且盘面停转就停 rAF 省电省帧；交互时 wakeRef 唤醒
      if (active || e.spinVel > 0.5) raf = requestAnimationFrame(tick);
    };
    wakeRef.current = () => {
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };
    wakeRef.current();
    return () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
  }, [renderFrame, n]);

  /** 滑动/拖动开始：细刻度淡入（打开时只留凸起）。 */
  const revealTicks = useCallback(() => {
    const e = engineRef.current;
    if (e.ticksTarget !== 1) e.ticksTarget = 1;
    wakeRef.current();
  }, []);

  useLayoutEffect(() => {
    renderFrame();
  }, [focusIndex, renderFrame]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const r = stage.getBoundingClientRect();
      stageRectRef.current = r;
      const s = clamp(Math.min(r.width * 0.65, r.height * 0.5), 170, 380);
      sizeRef.current = { w: r.width, h: r.height, s };
      renderFrame();
      wakeRef.current();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [renderFrame]);

  const stagePoint = (clientX: number, clientY: number) => {
    // 用测量时缓存的 rect：pointermove 里逐次 getBoundingClientRect
    // 会逼浏览器同步布局
    const r = stageRectRef.current;
    if (!r) return { x: clientX, y: clientY };
    return { x: clientX - r.left, y: clientY - r.top };
  };

  // 焦点附近封面提前拉取+解码进缓存（±6~±8 解码、±9~±16 只拉），
  // 快速翻页/拖条时不白闪；共用队列去重+限并发，不抢交互。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      warmCovers(
        [6, -6, 7, -7, 8, -8].map((d) => albums[focusIndex + d]?.cover),
        { decode: true },
      );
      warmCovers(
        [9, -9, 10, -10, 11, -11, 12, -12, 13, -13, 14, -14, 15, -15, 16, -16]
          .map((d) => albums[focusIndex + d]?.cover),
      );
    }, 240);
    return () => window.clearTimeout(timer);
  }, [focusIndex, albums]);

  const goTo = (i: number) => {
    revealTicks();
    const e = engineRef.current;
    e.posTarget = clamp(i, 0, n - 1);
    // 远跳（End/Page）不让弹簧穿过几十张：落到目标前两张滑入
    if (Math.abs(e.posTarget - e.pos) > 8) {
      e.pos = e.posTarget - Math.sign(e.posTarget - e.pos) * 2;
      e.posVel = 0;
    }
    if (e.mode === "scrub") e.mode = "shelf";
  };

  // ---- 名字下方快速拖动条 ----
  // 按下波峰隆起并弹簧滑向手指（波峰随行，原凸起落下、新位置
  // 升起），一旦拖动立刻改为 1:1 跟手；
  // 松手吸附最近一张，波峰落回静止小凸起。
  const barPosAt = (clientX: number) => {
    const r = barRectRef.current ?? barRef.current?.getBoundingClientRect();
    if (!r || r.width === 0) return engineRef.current.pos;
    return clamp((clientX - r.left) / r.width, 0, 1) * (n - 1);
  };

  const warmAround = (idx: number) => {
    // 落点没跨辑就不重复排队/解码（原先每个 pointermove 都跑一遍）
    if (idx === warmIdxRef.current) return;
    warmIdxRef.current = idx;
    warmCovers(
      [0, 1, -1, 2, -2, 3, -3].map((d) => albums[idx + d]?.cover),
      { decode: true, front: true },
    );
  };

  const onBarDown = (ev: React.PointerEvent) => {
    if (barPointerRef.current || pointerRef.current) return;
    ev.preventDefault();
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    barRectRef.current = barRef.current?.getBoundingClientRect() ?? null;
    warmIdxRef.current = -999;
    setWarmPaused(true);
    const e = engineRef.current;
    const mapped = barPosAt(ev.clientX);
    barPointerRef.current = {
      id: ev.pointerId,
      startX: ev.clientX,
      moved: false,
      samples: [{ pos: mapped, t: performance.now() }],
    };
    e.bumpTarget = 1;
    revealTicks();
    warmAround(Math.round(mapped));
    // 按下先弹簧滑向手指（波峰随行、原凸起落下），拖动起来再跟手
    if (Math.abs(mapped - e.pos) < 0.5) {
      e.mode = "scrub";
      e.posVel = 0;
    } else {
      goTo(Math.round(mapped));
    }
    wakeRef.current();
  };

  const onBarMove = (ev: React.PointerEvent) => {
    const p = barPointerRef.current;
    if (!p || p.id !== ev.pointerId) return;
    if (!p.moved && Math.abs(ev.clientX - p.startX) < 3) return;
    p.moved = true;
    const e = engineRef.current;
    const mapped = barPosAt(ev.clientX);
    const now = performance.now();
    p.samples.push({ pos: mapped, t: now });
    while (p.samples.length > 2 && now - (p.samples[0]?.t ?? now) > 110) {
      p.samples.shift();
    }
    const first = p.samples[0];
    const lastS = p.samples[p.samples.length - 1];
    e.posVel =
      first && lastS && lastS.t - first.t >= 16
        ? clamp(((lastS.pos - first.pos) / (lastS.t - first.t)) * 1000, -40, 40)
        : 0;
    e.mode = "scrub";
    e.pos = mapped;
    warmAround(Math.round(mapped));
    wakeRef.current();
  };

  const endBar = (ev: React.PointerEvent, cancelled: boolean) => {
    const p = barPointerRef.current;
    if (!p || p.id !== ev.pointerId) return;
    barPointerRef.current = null;
    barRectRef.current = null;
    setWarmPaused(false);
    wakeRef.current();
    const e = engineRef.current;
    e.bumpTarget = 0.45;
    if (e.mode === "scrub") {
      // 精确吸附最近一张，只带一点余速，不甩过头
      e.posTarget = clamp(Math.round(e.pos), 0, n - 1);
      e.posVel = cancelled ? 0 : clamp(e.posVel * 0.12, -2.5, 2.5);
      e.mode = "shelf";
    }
  };

  const onBarKeyDown = (ev: React.KeyboardEvent) => {
    const e = engineRef.current;
    if (ev.key === "ArrowRight") goTo(Math.round(e.posTarget) + 1);
    else if (ev.key === "ArrowLeft") goTo(Math.round(e.posTarget) - 1);
    else if (ev.key === "PageDown") goTo(Math.round(e.posTarget) + 10);
    else if (ev.key === "PageUp") goTo(Math.round(e.posTarget) - 10);
    else if (ev.key === "End") goTo(n - 1);
    else if (ev.key === "Home") goTo(0);
    else return;
    ev.preventDefault();
  };

  const onPointerDown = (ev: React.PointerEvent) => {
    if (pointerRef.current) return;
    const { x, y } = stagePoint(ev.clientX, ev.clientY);
    const target = (ev.target as HTMLElement).closest<HTMLElement>("[data-album]");
    pointerRef.current = {
      id: ev.pointerId,
      startX: x,
      startY: y,
      album: target ? Number(target.dataset.album) : -1,
      gesture: "pending",
      startPos: engineRef.current.pos,
      moved: 0,
      samples: [{ x, t: performance.now() }],
    };
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    wakeRef.current();
  };

  const onPointerMove = (ev: React.PointerEvent) => {
    const p = pointerRef.current;
    if (!p || p.id !== ev.pointerId) return;
    const { x, y } = stagePoint(ev.clientX, ev.clientY);
    const now = performance.now();
    p.samples.push({ x, t: now });
    while (p.samples.length > 2 && now - (p.samples[0]?.t ?? now) > 120) {
      p.samples.shift();
    }
    const dx = x - p.startX;
    const dy = y - p.startY;
    p.moved = Math.max(p.moved, Math.hypot(dx, dy));
    const e = engineRef.current;
    const { s } = sizeRef.current;

    if (p.gesture === "pending" && Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy) * 0.7) {
      p.gesture = "scrub";
      e.mode = "scrub";
      setWarmPaused(true);
      wakeRef.current();
      revealTicks();
      p.startPos = e.pos;
      p.startX = x;
      }
    if (p.gesture === "scrub") {
      const stepPx = s * 0.845;
      const raw = p.startPos - (x - p.startX) / stepPx;
      e.pos =
        raw < 0 ? raw * 0.32
        : raw > n - 1 ? n - 1 + (raw - (n - 1)) * 0.32
        : raw;
      const first = p.samples[0];
      const lastS = p.samples[p.samples.length - 1];
      e.posVel =
        first && lastS && lastS.t - first.t >= 16
          ? clamp(-(((lastS.x - first.x) / (lastS.t - first.t)) * 1000) / stepPx, -11, 11)
          : 0;
    }
  };

  const endPointer = (ev: React.PointerEvent, cancelled: boolean) => {
    const p = pointerRef.current;
    if (!p || p.id !== ev.pointerId) return;
    pointerRef.current = null;
    setWarmPaused(false);
    wakeRef.current();
    const e = engineRef.current;
    const { s } = sizeRef.current;

    if (p.gesture === "scrub") {
      const first = p.samples[0];
      const lastS = p.samples[p.samples.length - 1];
      const velPx =
        !cancelled && first && lastS && lastS.t - first.t >= 16
          ? ((lastS.x - first.x) / (lastS.t - first.t)) * 1000
          : 0;
      const vel = clamp(-velPx / (s * 0.845), -11, 11);
      e.posVel = vel;
      e.posTarget = clamp(Math.round(e.pos + vel * 0.3), 0, n - 1);
      e.mode = "shelf";
      return;
    }
    if (cancelled || p.moved >= 8) return;
    const nearest = clamp(Math.round(e.pos), 0, n - 1);
    if (p.album === nearest) onOpen(nearest);
    else if (p.album >= 0) goTo(p.album);
  };

  const onKeyDown = (ev: React.KeyboardEvent) => {
    const e = engineRef.current;
    if (ev.key === "ArrowRight") goTo(Math.round(e.posTarget) + 1);
    else if (ev.key === "ArrowLeft") goTo(Math.round(e.posTarget) - 1);
    else if (ev.key === "PageDown") goTo(Math.round(e.posTarget) + 10);
    else if (ev.key === "PageUp") goTo(Math.round(e.posTarget) - 10);
    else if (ev.key === "End") goTo(n - 1);
    else if (ev.key === "Home") goTo(0);
    else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      onOpen(clamp(Math.round(e.pos), 0, n - 1));
    }
  };

  const onWheel = (ev: React.WheelEvent) => {
    const delta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
    wheelRef.current += delta;
    if (Math.abs(wheelRef.current) < 36) return;
    const dir = Math.sign(wheelRef.current);
    wheelRef.current = 0;
    goTo(Math.round(engineRef.current.posTarget) + dir);
  };

  const winLo = Math.max(0, focusIndex - 5);
  const windowAlbums = albums
    .slice(winLo, Math.min(n, focusIndex + 6))
    .map((album, k) => ({ album, i: winLo + k }));

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={stageRef}
        role="application"
        aria-label="封面 coverflow：左右拖动翻页，点按中央封面进入播放器"
        tabIndex={0}
        className="relative z-10 min-h-0 flex-1 touch-none select-none outline-none"
        style={{ perspective: "1150px" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(ev) => endPointer(ev, false)}
        onPointerCancel={(ev) => endPointer(ev, true)}
        onKeyDown={onKeyDown}
        onWheel={onWheel}
        onContextMenu={(ev) => ev.preventDefault()}
      >
        {windowAlbums.map(({ album, i }) => (
          <ShadowEl key={`shadow-${album.slug}`} i={i} shadowRefs={shadowRefs} />
        ))}

        {windowAlbums
          .filter(({ i }) => Math.abs(i - focusIndex) <= 2)
          .map(({ album, i }) => (
            <ReflectEl key={`reflect-${album.slug}`} album={album} i={i} reflectRefs={reflectRefs} />
          ))}

        {windowAlbums.map(({ album, i }) => (
          <AlbumCard
            key={album.slug}
            album={album}
            i={i}
            showDisc={Math.abs(i - focusIndex) <= 1}
            priority={Math.abs(i - focusIndex) <= 2}
            albumRefs={albumRefs}
            discRefs={discRefs}
            spinRefs={spinRefs}
            discDimRefs={discDimRefs}
            sleeveDimRefs={sleeveDimRefs}
          />
        ))}
      </div>

      <div
        ref={labelWrapRef}
        className="pointer-events-none absolute inset-x-0 z-10 flex flex-col items-center px-6 text-center"
        style={{ top: "64%" }}
      >
        <div ref={labelRef} className="will-change-transform">
          <p className="text-[12px] tabular-nums text-[var(--dim)]">
            {focusIndex + 1} / {n}
          </p>
          <p className="mt-1 text-[20px] font-semibold leading-snug">{focusAlbum.title}</p>
          <p className="mt-0.5 text-[13px] text-[var(--dim)]">
            {focusAlbum.artist}
            {focusAlbum.year > 0 ? ` · ${focusAlbum.year}` : ""} · {focusAlbum.count} 首
          </p>
        </div>

        {/* 快速拖动条：一张专辑一根刻度，拖到哪里哪里凸起 */}
        <div
          ref={barRef}
          role="slider"
          aria-label="快速定位专辑"
          aria-valuemin={1}
          aria-valuemax={n}
          aria-valuenow={focusIndex + 1}
          aria-valuetext={`第 ${focusIndex + 1} 张，共 ${n} 张，${focusAlbum.title}`}
          tabIndex={0}
          className="pointer-events-auto relative mt-2.5 h-11 w-[min(320px,74vw)] cursor-grab touch-none select-none outline-none active:cursor-grabbing"
          onPointerDown={onBarDown}
          onPointerMove={onBarMove}
          onPointerUp={(ev) => endBar(ev, false)}
          onPointerCancel={(ev) => endBar(ev, true)}
          onKeyDown={onBarKeyDown}
          onContextMenu={(ev) => ev.preventDefault()}
        >
          <div
            ref={barLineRef}
            aria-hidden
            className="absolute inset-x-0 bottom-[9px] h-px bg-black/[0.07] opacity-0"
          />
          {albums.map((album, i) => (
            <Tick
              key={album.slug}
              i={i}
              left={n > 1 ? (i / (n - 1)) * 100 : 50}
              active={i === focusIndex}
              color={i === focusIndex ? focusAlbum.color : "#1c1c1e"}
              tickRefs={tickRefs}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

type ElRefs = { current: (HTMLDivElement | null)[] };

/** 焦点跨辑时整排不重渲染：只有 showDisc/priority 变化的卡才更新。 */
const AlbumCard = memo(function AlbumCard({
  album, i, showDisc, priority, albumRefs, discRefs, spinRefs, discDimRefs, sleeveDimRefs,
}: {
  album: Album;
  i: number;
  showDisc: boolean;
  priority: boolean;
  albumRefs: ElRefs;
  discRefs: ElRefs;
  spinRefs: ElRefs;
  discDimRefs: ElRefs;
  sleeveDimRefs: ElRefs;
}) {
  return (
    <div
      ref={(el) => { albumRefs.current[i] = el; }}
      data-album={i}
      aria-hidden
      className="absolute left-0 top-0 cursor-grab will-change-transform active:cursor-grabbing"
    >
      <div
        ref={(el) => { discRefs.current[i] = el; }}
        aria-hidden
        className="absolute inset-[5.5%] rounded-full will-change-transform"
        style={{ zIndex: 1 }}
      >
        {showDisc && (
          <div
            ref={(el) => { spinRefs.current[i] = el; }}
            aria-hidden
            className="absolute inset-0 rounded-full will-change-transform"
          >
            <DiscFace album={album} />
          </div>
        )}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            background:
              "conic-gradient(from 298deg, transparent 0deg, rgba(255,255,255,0.12) 30deg, rgba(255,255,255,0.21) 56deg, rgba(255,255,255,0.07) 86deg, transparent 116deg, transparent 188deg, rgba(255,255,255,0.07) 222deg, transparent 256deg)",
          }}
        />
        <div
          ref={(el) => { discDimRefs.current[i] = el; }}
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-full bg-black opacity-0"
        />
      </div>
      <div
        className="absolute inset-0 overflow-hidden rounded-[6px]"
        style={{
          zIndex: 2,
          boxShadow: "0 12px 26px rgba(20,20,28,0.18), inset 0 0 0 1px rgba(0,0,0,0.05)",
        }}
      >
        <SleeveFace album={album} priority={priority} />
        <div
          ref={(el) => { sleeveDimRefs.current[i] = el; }}
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-black opacity-0"
        />
      </div>
    </div>
  );
});

const ShadowEl = memo(function ShadowEl({ i, shadowRefs }: { i: number; shadowRefs: ElRefs }) {
  return (
    <div
      ref={(el) => { shadowRefs.current[i] = el; }}
      aria-hidden
      className="pointer-events-none absolute left-0 top-0 h-[18px] rounded-[50%] will-change-transform"
      style={{
        background:
          "radial-gradient(ellipse at center, rgba(10,10,16,0.55) 0%, rgba(10,10,16,0.25) 55%, transparent 72%)",
      }}
    />
  );
});

const ReflectEl = memo(function ReflectEl({
  album, i, reflectRefs,
}: {
  album: Album;
  i: number;
  reflectRefs: ElRefs;
}) {
  return (
    <div
      ref={(el) => { reflectRefs.current[i] = el; }}
      aria-hidden
      className="pointer-events-none absolute left-0 top-0 overflow-hidden will-change-transform"
      style={{
        transformOrigin: "50% 0%",
        WebkitMaskImage: "linear-gradient(to bottom, rgba(0,0,0,0.55), transparent 82%)",
        maskImage: "linear-gradient(to bottom, rgba(0,0,0,0.55), transparent 82%)",
      }}
    >
      <img src={album.cover} alt="" draggable={false} decoding="async" fetchPriority="low" className="w-full object-cover" style={{ transform: "scaleY(-1)" }} />
    </div>
  );
});

/** 刻度不挂 will-change：76 个合成层本身就是负担；memo 后跨辑只动两根。 */
const Tick = memo(function Tick({
  i, left, active, color, tickRefs,
}: {
  i: number;
  left: number;
  active: boolean;
  color: string;
  tickRefs: ElRefs;
}) {
  return (
    <div
      ref={(el) => { tickRefs.current[i] = el; }}
      aria-hidden
      className="absolute bottom-[10px] h-[26px] w-[2px] rounded-full"
      style={{
        left: `${left}%`,
        transformOrigin: "50% 100%",
        transform: "translateX(-50%) scaleY(0.2)",
        opacity: 0,
        backgroundColor: color,
        transition: "background-color 0.35s ease",
      }}
    />
  );
});
