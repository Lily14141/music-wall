// 模块二 Crate 翻箱：竖向唱片箱（按 Lily 录屏拉近）。
//
// 当前卡居中大图；翻过的在上方叠成脊条（顶部标签条露头），
// 后面的在下方叠成脊条（整卡在当前卡下方、只露顶部标签条与
// 分隔卡标签页）。字母分隔卡是整张纯色卡 + 右上标签页 + 数量。
// 上拖向后翻、下拖回翻 1:1 跟手，松手距离/速度投影吸附，
// flick 惯性可翻多张，弹簧可打断。点当前封面进播放器，
// 点脊条/标签页直接翻过去。右侧一条索引轨快速定位：只留
// A、Z、# 三个标记，各按其段在箱中的真实位置摆放（# 段排在
// Z 之后，Z/# 都靠箱尾），竖轨+当前字母滑块+拖动气泡，与
// 封面底部波峰条形态区分；拖动 1:1 跟手 scrub 全箱，翻到
// Z/# 分隔卡时滑块正好压在对应标记上。无解释小字。

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Album } from "./data";
import { SleeveFace, clamp, lerp, reducedMotion, smooth, springStep } from "./shared";
import { sfxCrateFlip } from "./sound";
import { setWarmPaused, warmCovers } from "./coverCache";

/** 分隔标注两套：按艺人首字母 / 按专辑首字母。 */
type LabelMode = "artist" | "album";

type Item =
  | { kind: "divider"; letter: string; count: number; key: string }
  | { kind: "album"; album: Album; albumIndex: number; key: string };

const DIVIDER_COLORS = ["#c24b33", "#e07b2a", "#7d8478", "#41604f", "#b39a45", "#8a5a44", "#5a6b8a"];
const dividerColor = (letter: string) =>
  DIVIDER_COLORS[letter.charCodeAt(0) % DIVIDER_COLORS.length]!;

interface PointerState {
  id: number;
  startX: number;
  startY: number;
  item: number;
  gesture: "pending" | "scrub";
  startPos: number;
  moved: number;
  samples: { y: number; t: number }[];
}

export function Crate({
  albums,
  initialAlbumIndex,
  onFocus,
  onOpen,
}: {
  albums: Album[];
  initialAlbumIndex: number;
  onFocus: (albumIndex: number) => void;
  onOpen: (albumIndex: number) => void;
}) {
  const [labelMode, setLabelMode] = useState<LabelMode>(() => {
    try {
      return localStorage.getItem("yin-le-qiang-crate-label") === "album" ? "album" : "artist";
    } catch {
      return "artist";
    }
  });
  const items = useMemo<Item[]>(() => buildItems(albums, labelMode), [albums, labelMode]);
  const m = items.length;
  const initialItem = Math.max(
    0,
    items.findIndex((it) => it.kind === "album" && it.albumIndex === initialAlbumIndex),
  );
  /** 右侧索引轨只留 A、Z、# 三个标记，位置与各段在箱中的
   *  真实位置对齐：标记中心 = 该段分隔卡在全箱中的比例处，
   *  与滑块中心（18px + pos/(m-1) × (轨高-36px)）同一映射，
   *  所以翻到 Z/# 分隔卡时滑块正好压在对应标记上，把滑块
   *  拖到标记处也正好落在该段开头。某段不存在则不画标记，
   *  不拿假位置糊弄。拖动仍 scrub 全箱。 */
  const railAnchors = useMemo(
    () =>
      ["A", "Z", "#"].flatMap((letter) => {
        const i = items.findIndex(
          (it) => it.kind === "divider" && it.letter === letter,
        );
        if (i < 0 || m <= 1) return [];
        const frac = i / (m - 1);
        return [{ letter, top: `calc(18px + ${frac} * (100% - 36px))` }];
      }),
    [items, m],
  );
  const letterOfItem = useCallback(
    (it: Item | undefined): string =>
      !it ? "" : it.kind === "divider" ? it.letter : labelMode === "album" ? it.album.albumLetter : it.album.letter,
    [labelMode],
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const labelRefs = useRef<(HTMLDivElement | null)[]>([]);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const sizeRef = useRef({ w: 390, h: 560, s: 300, railH: 420 });
  const railRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const stageRectRef = useRef<DOMRect | null>(null);
  const railRectRef = useRef<DOMRect | null>(null);
  const warmIdxRef = useRef(-999);
  const railPointerRef = useRef<{
    id: number;
    startY: number;
    moved: boolean;
    samples: { pos: number; t: number }[];
  } | null>(null);
  const [railDragging, setRailDragging] = useState(false);
  const lastRailLetterRef = useRef("");
  const lastHapticRef = useRef(0);
  /** rAF 空闲停转后的唤醒口 */
  const wakeRef = useRef<() => void>(() => {});
  const wasActiveRef = useRef(true);
  const engineRef = useRef({
    mode: "shelf" as "shelf" | "scrub",
    pos: initialItem,
    posVel: 0,
    posTarget: initialItem,
  });
  const pointerRef = useRef<PointerState | null>(null);
  const wheelRef = useRef(0);
  const reducedRef = useRef(false);
  const focusItemRef = useRef(initialItem);
  const focusAlbumRef = useRef(initialAlbumIndex);
  // 翻箱声跟手状态：以 pos 实际位移逐张触发（见 renderFrame），
  // 不看手势采样速度——眼睛看到翻过哪张，耳朵就听到哪张。
  const flipSoundRef = useRef({
    prevPos: initialItem,
    lastFrameAt: 0,
    index: initialItem, // 已发声到的焦点序号（带迟滞，防边界抖动连响）
    speed: 0, // 平滑后的翻动速度（张/秒）
    pending: 0, // 已翻过但还没发声的张数（高速/抖动时聚合）
    lastTickAt: 0,
  });
  // 窗口化：只渲染焦点 ±5 张卡（可见范围 ±3.4），焦点一跨界窗口立刻跟上
  const [focusItem, setFocusItem] = useState(initialItem);
  const labelRef = useRef<HTMLDivElement | null>(null);

  const renderFrame = useCallback(() => {
    const e = engineRef.current;
    const { w, h, s } = sizeRef.current;
    const cx = w / 2;
    const cy = h * 0.455;
    const sPx = `${s}px`;

    e.pos = clamp(e.pos, -0.6, m - 0.4);
    // 只遍历 pos 附近窗口（挂载窗 ±6 在内）：新挂载的卡也必须
    // 定位+定尺寸，漏一个就是 0×0 隐形（翻到后面刷不出来）
    const iLo = Math.max(0, Math.floor(e.pos) - 6);
    const iHi = Math.min(m - 1, Math.ceil(e.pos) + 6);
    for (let i = iLo; i <= iHi; i++) {
      const el = itemRefs.current[i];
      if (!el) continue;
      const d = i - e.pos;
      // 叠到完全看不见的卡：藏一次就跳过逐帧样式写入
      if (d > 3.6 || d < -3.4) {
        if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
        continue;
      }
      let ty: number;
      let scale: number;
      let rotX: number;
      let opacity = 1;
      let z: number;
      if (d >= 0) {
        // 后面的卡：整卡在当前卡下方叠脊条，翻到时升上来
        if (d <= 1) {
          const t = smooth(d);
          ty = lerp(0, s + 20, t);
          scale = lerp(1, 0.995, t);
          rotX = 7 * Math.sin(t * Math.PI);
        } else {
          ty = s + 20 + (d - 1) * 56;
          scale = 0.995;
          rotX = 0;
          opacity = d > 3.4 ? 0 : 1;
        }
        z = 100 + i * 2;
      } else {
        // 翻过的卡：退到上方，只露顶部脊条
        const k = -d;
        if (k <= 1) {
          const t = smooth(k);
          ty = lerp(0, -62, t);
          scale = lerp(1, 0.962, t);
          rotX = -13 * Math.sin(t * Math.PI * 0.72);
        } else {
          ty = -62 - (k - 1) * 36;
          scale = 0.962 - (k - 1) * 0.008;
          rotX = -4;
          opacity = k > 3.2 ? 0 : k > 2.6 ? 0.4 : 1;
        }
        z = k < 0.38 ? 100 + i * 2 : 40 + i;
      }
      if (el.style.width !== sPx) {
        el.style.width = sPx;
        el.style.height = sPx;
      }
      el.style.transform =
        `translate3d(${cx - s / 2}px, ${cy - s / 2 + ty}px, 0) ` +
        `rotateX(${rotX}deg) scale(${scale})`;
      const opStr = String(Math.round(opacity * 100) / 100);
      if (el.style.opacity !== opStr) el.style.opacity = opStr;
      const zStr = String(z);
      if (el.style.zIndex !== zStr) el.style.zIndex = zStr;
      const vis = opacity === 0 ? "hidden" : "visible";
      if (el.style.visibility !== vis) el.style.visibility = vis;

      const label = labelRefs.current[i];
      if (label) {
        const show = smooth((Math.abs(d) - 0.42) / 0.38);
        const showStr = String(Math.round(show * 100) / 100);
        if (label.style.opacity !== showStr) label.style.opacity = showStr;
        const lVis = show <= 0.01 ? "hidden" : "visible";
        if (label.style.visibility !== lVis) label.style.visibility = lVis;
      }
    }

    if (shadowRef.current) {
      const sw = `${s * 1.04}px`;
      if (shadowRef.current.style.width !== sw) {
        shadowRef.current.style.width = sw;
        shadowRef.current.style.transform = `translate3d(${cx - s * 0.52}px, ${cy + s / 2 + 8}px, 0)`;
      }
    }

    // 右侧索引轨：滑块/气泡随 pos 连续走，字母在 pos 附近放大
    const railH = sizeRef.current.railH;
    const frac = m > 1 ? clamp(e.pos, 0, m - 1) / (m - 1) : 0;
    const thumbY = frac * Math.max(0, railH - 36);
    if (thumbRef.current) {
      thumbRef.current.style.transform = `translate3d(0, ${thumbY}px, 0)`;
    }
    if (bubbleRef.current) {
      bubbleRef.current.style.transform = `translate3d(0, ${thumbY - 4}px, 0)`;
    }
    // 翻箱声逐张跟手：pos 每翻过一张的焦点边界（±0.55，带
    // 0.1 张迟滞防停在边界上抖动连响）就记一张；速度取这一帧
    // pos 的实际位移/帧时（与画面同一数据源，不滞后于手），
    // 平滑后决定音量/时长/亮度。主拖、惯性、弹簧、索引轨
    // scrub 全走这一条路，翻几张响几下。极慢抖动与索引轨
    // 高速 scrub 时短暂聚合张数再发，避免机枪声；停下后
    // pending 会在后续帧补发，不丢张。
    {
      const fs = flipSoundRef.current;
      const nowMs = performance.now();
      const dtMs = nowMs - fs.lastFrameAt;
      if (fs.lastFrameAt !== 0 && dtMs >= 4) {
        // 长停顿后残留的 pending 是早就翻完的卡，补发只会迟到，丢弃
        if (dtMs > 160) fs.pending = 0;
        const delta = e.pos - fs.prevPos;
        let crossed = 0;
        while (e.pos - fs.index >= 0.55) { fs.index++; crossed++; }
        while (fs.index - e.pos >= 0.55) { fs.index--; crossed++; }
        if (crossed > 0) fs.pending = Math.min(8, fs.pending + crossed);
        if (delta !== 0) {
          const inst = dtMs <= 50
            ? Math.abs(delta) / (dtMs / 1000)
            : Math.abs(e.posVel);
          // 停顿后重新起手不沿用旧速度；同向连续翻才平滑
          fs.speed = dtMs > 160 ? inst : fs.speed * 0.55 + inst * 0.45;
        }
        if (fs.pending > 0) {
          const minGap = fs.speed < 2.2 ? 110 : fs.speed > 25 ? 40 : 0;
          if (nowMs - fs.lastTickAt >= minGap) {
            const dir = delta !== 0 ? Math.sign(delta) : Math.sign(e.posVel) || 1;
            if (sfxCrateFlip(Math.max(fs.speed, 0.6), fs.pending, dir)) {
              fs.pending = 0;
              fs.lastTickAt = nowMs;
            }
          }
        }
        fs.prevPos = e.pos;
        fs.lastFrameAt = nowMs;
      } else if (fs.lastFrameAt === 0) {
        fs.prevPos = e.pos;
        fs.lastFrameAt = nowMs;
      }
      // dtMs<4：同帧重复调用（layout effect 等），不更新基准，
      // 位移累积到下一帧一起算，速度才不虚高。
    }

    const idx = clamp(Math.round(e.pos), 0, m - 1);
    if (idx !== focusItemRef.current) {
      focusItemRef.current = idx;
      setFocusItem(idx);
      // 索引轨 scrub 跨字母时轻触感（声音已逐张跟手，不再单独发）
      if (railPointerRef.current) {
        const letter = letterOfItem(items[idx]);
        if (letter && letter !== lastRailLetterRef.current) {
          lastRailLetterRef.current = letter;
          const now = performance.now();
          if (now - lastHapticRef.current > 60) {
            lastHapticRef.current = now;
            try {
              navigator.vibrate?.(2);
            } catch {
              /* 不支持则无 */
            }
          }
        }
      }
      const it = items[idx];
      if (it?.kind === "album") {
        focusAlbumRef.current = it.albumIndex;
        onFocus(it.albumIndex);
      }
    }
    if (labelRef.current) {
      const frac = Math.abs(e.pos - idx);
      labelRef.current.style.opacity = String(1 - smooth(frac / 0.5) * 0.88);
      labelRef.current.style.transform = `translateY(${frac * 6}px)`;
    }
  }, [items, m, onFocus, letterOfItem]);

  useEffect(() => {
    reducedRef.current = reducedMotion();
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = 0;
      const dt0 = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      let dt = dt0;
      const e = engineRef.current;
      const reduced = reducedRef.current;
      while (dt > 0) {
        const step = Math.min(dt, 1 / 60);
        dt -= step;
        if (e.mode !== "scrub") {
          [e.pos, e.posVel] = springStep(
            e.pos, e.posVel, e.posTarget,
            reduced ? 320 : 150, reduced ? 38 : 21.5, step,
          );
        }
      }
      const active =
        e.mode === "scrub" ||
        Math.abs(e.pos - e.posTarget) > 0.0004 ||
        Math.abs(e.posVel) > 0.001;
      if (active || wasActiveRef.current) renderFrame();
      wasActiveRef.current = active;
      // 静止停 rAF 省电省帧；交互时 wakeRef 唤醒
      if (active) raf = requestAnimationFrame(tick);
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
  }, [renderFrame]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const r = stage.getBoundingClientRect();
      stageRectRef.current = r;
      const s = clamp(Math.min(r.width * 0.845, r.height * 0.585), 200, 360);
      sizeRef.current = {
        w: r.width,
        h: r.height,
        s,
        railH: railRef.current?.clientHeight ?? sizeRef.current.railH,
      };
      renderFrame();
      wakeRef.current();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    if (railRef.current) ro.observe(railRef.current);
    return () => ro.disconnect();
  }, [renderFrame]);

  useLayoutEffect(() => {
    renderFrame();
  }, [focusItem, items, renderFrame]);

  // 窗口外邻近封面提前拉取+解码进共用缓存，快速翻箱时不白闪
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const covers = [7, -7, 8, -8, 9, -9, 10, -10, 11, -11, 12, -12, 13, -13, 14, -14]
        .map((d) => items[focusItem + d])
        .filter((it) => it?.kind === "album")
        .map((it) => (it as { album: Album }).album.cover);
      warmCovers(covers.slice(0, 6), { decode: true });
      warmCovers(covers.slice(6));
    }, 240);
    return () => window.clearTimeout(timer);
  }, [focusItem, items]);

  /** pos 被直接落位（切标注/远跳）时同步发声基准，不把跳跃算成翻卡。 */
  const resetFlipSound = (pos: number) => {
    const fs = flipSoundRef.current;
    fs.prevPos = pos;
    fs.index = Math.round(pos);
    fs.speed = 0;
    fs.pending = 0;
    fs.lastFrameAt = performance.now();
  };

  const switchLabelMode = (mode: LabelMode) => {
    if (mode === labelMode) return;
    try {
      localStorage.setItem("yin-le-qiang-crate-label", mode);
    } catch {
      /* 忽略 */
    }
    // 同步算出新排布里当前专辑的位置并直接落位（带一点回弹），
    // 不让弹簧飞越中间卡——飞越途中焦点会被改写、来回切换就错位/空白。
    const nextItems = buildItems(albums, mode);
    const target = Math.max(
      0,
      nextItems.findIndex(
        (it) => it.kind === "album" && it.albumIndex === focusAlbumRef.current,
      ),
    );
    const e = engineRef.current;
    e.mode = "shelf";
    e.pos = target;
    e.posTarget = target;
    e.posVel = mode === "album" ? 1.1 : -1.1;
    resetFlipSound(target);
    focusItemRef.current = target;
    setFocusItem(target);
    itemRefs.current.length = nextItems.length;
    labelRefs.current.length = nextItems.length;
    setLabelMode(mode);
    wakeRef.current();
  };

  const goTo = (i: number) => {
    wakeRef.current();
    const e = engineRef.current;
    e.posTarget = clamp(i, 0, m - 1);
    if (Math.abs(e.posTarget - e.pos) > 8) {
      e.pos = e.posTarget - Math.sign(e.posTarget - e.pos) * 2;
      e.posVel = 0;
      resetFlipSound(e.pos);
    }
    if (e.mode === "scrub") e.mode = "shelf";
  };

  const stagePoint = (clientX: number, clientY: number) => {
    const r = stageRectRef.current;
    if (!r) return { x: clientX, y: clientY };
    return { x: clientX - r.left, y: clientY - r.top };
  };

  const onPointerDown = (ev: React.PointerEvent) => {
    if (pointerRef.current) return;
    const { x, y } = stagePoint(ev.clientX, ev.clientY);
    const target = (ev.target as HTMLElement).closest<HTMLElement>("[data-item]");
    pointerRef.current = {
      id: ev.pointerId,
      startX: x,
      startY: y,
      item: target ? Number(target.dataset.item) : -1,
      gesture: "pending",
      startPos: engineRef.current.pos,
      moved: 0,
      samples: [{ y, t: performance.now() }],
    };
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    wakeRef.current();
  };

  const onPointerMove = (ev: React.PointerEvent) => {
    const p = pointerRef.current;
    if (!p || p.id !== ev.pointerId) return;
    const { x, y } = stagePoint(ev.clientX, ev.clientY);
    const now = performance.now();
    p.samples.push({ y, t: now });
    while (p.samples.length > 2 && now - (p.samples[0]?.t ?? now) > 110) {
      p.samples.shift();
    }
    const dx = x - p.startX;
    const dy = y - p.startY;
    p.moved = Math.max(p.moved, Math.hypot(dx, dy));
    const e = engineRef.current;
    const { s } = sizeRef.current;

    if (p.gesture === "pending" && Math.abs(dy) > 6 && Math.abs(dy) >= Math.abs(dx) * 0.7) {
      p.gesture = "scrub";
      e.mode = "scrub";
      setWarmPaused(true);
      wakeRef.current();
      p.startPos = e.pos;
      p.startY = y;
    }
    if (p.gesture === "scrub") {
      const stepPx = s * 0.58;
      const raw = p.startPos - (y - p.startY) / stepPx;
      e.pos =
        raw < 0 ? raw * 0.32
        : raw > m - 1 ? m - 1 + (raw - (m - 1)) * 0.32
        : raw;
      const first = p.samples[0];
      const lastS = p.samples[p.samples.length - 1];
      e.posVel =
        first && lastS && lastS.t - first.t >= 16
          ? clamp(-(((lastS.y - first.y) / (lastS.t - first.t)) * 1000) / stepPx, -12, 12)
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
          ? ((lastS.y - first.y) / (lastS.t - first.t)) * 1000
          : 0;
      const vel = clamp(-velPx / (s * 0.58), -12, 12);
      e.posVel = vel;
      e.posTarget = clamp(Math.round(e.pos + vel * 0.34), 0, m - 1);
      e.mode = "shelf";
      return;
    }
    if (cancelled || p.moved >= 8 || p.item < 0) return;
    const nearest = clamp(Math.round(e.pos), 0, m - 1);
    const tapped = items[p.item];
    if (p.item === nearest) {
      if (tapped?.kind === "album") onOpen(tapped.albumIndex);
      else goTo(nearest + 1);
    } else {
      goTo(p.item);
    }
  };

  // ---- 右侧索引轨（只留 A/Z/#）----
  // 按下弹簧翻过去；拖动：一旦移动就 1:1 scrub 全箱，
  // 滑块跟手、气泡显当前字母。
  const railPosAt = (clientY: number) => {
    const r = railRectRef.current ?? railRef.current?.getBoundingClientRect();
    if (!r || r.height <= 36) return engineRef.current.pos;
    const frac = clamp((clientY - r.top - 18) / (r.height - 36), 0, 1);
    return frac * (m - 1);
  };

  const warmAroundItem = (idx: number) => {
    if (idx === warmIdxRef.current) return;
    warmIdxRef.current = idx;
    const covers = [0, 1, -1, 2, -2, 3, -3]
      .map((d) => items[idx + d])
      .filter((it) => it?.kind === "album")
      .map((it) => (it as { album: Album }).album.cover);
    warmCovers(covers, { decode: true, front: true });
  };

  const onRailDown = (ev: React.PointerEvent) => {
    if (railPointerRef.current || pointerRef.current) return;
    ev.preventDefault();
    ev.stopPropagation();
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    railRectRef.current = railRef.current?.getBoundingClientRect() ?? null;
    warmIdxRef.current = -999;
    setWarmPaused(true);
    const e = engineRef.current;
    const mapped = railPosAt(ev.clientY);
    railPointerRef.current = {
      id: ev.pointerId,
      startY: ev.clientY,
      moved: false,
      samples: [{ pos: mapped, t: performance.now() }],
    };
    lastRailLetterRef.current = letterOfItem(items[clamp(Math.round(e.pos), 0, m - 1)]);
    setRailDragging(true);
    wakeRef.current();
    warmAroundItem(Math.round(mapped));
    if (Math.abs(mapped - e.pos) < 1.5) {
      e.mode = "scrub";
      e.posVel = 0;
    } else {
      goTo(Math.round(mapped));
    }
    wakeRef.current();
  };

  const onRailMove = (ev: React.PointerEvent) => {
    const p = railPointerRef.current;
    if (!p || p.id !== ev.pointerId) return;
    if (!p.moved && Math.abs(ev.clientY - p.startY) < 3) return;
    p.moved = true;
    const e = engineRef.current;
    const mapped = railPosAt(ev.clientY);
    const now = performance.now();
    p.samples.push({ pos: mapped, t: now });
    while (p.samples.length > 2 && now - (p.samples[0]?.t ?? now) > 110) {
      p.samples.shift();
    }
    const first = p.samples[0];
    const lastS = p.samples[p.samples.length - 1];
    e.posVel =
      first && lastS && lastS.t - first.t >= 16
        ? clamp(((lastS.pos - first.pos) / (lastS.t - first.t)) * 1000, -60, 60)
        : 0;
    e.mode = "scrub";
    e.pos = mapped;
    warmAroundItem(Math.round(mapped));
    wakeRef.current();
  };

  const endRail = (ev: React.PointerEvent, cancelled: boolean) => {
    const p = railPointerRef.current;
    if (!p || p.id !== ev.pointerId) return;
    railPointerRef.current = null;
    railRectRef.current = null;
    setWarmPaused(false);
    setRailDragging(false);
    const e = engineRef.current;
    if (e.mode === "scrub") {
      e.posTarget = clamp(Math.round(e.pos), 0, m - 1);
      e.posVel = cancelled ? 0 : clamp(e.posVel * 0.1, -3, 3);
      e.mode = "shelf";
    }
    wakeRef.current();
  };

  const onRailKeyDown = (ev: React.KeyboardEvent) => {
    const e = engineRef.current;
    if (ev.key === "ArrowDown" || ev.key === "ArrowRight") goTo(Math.round(e.posTarget) + 1);
    else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft") goTo(Math.round(e.posTarget) - 1);
    else if (ev.key === "PageDown") goTo(Math.round(e.posTarget) + 10);
    else if (ev.key === "PageUp") goTo(Math.round(e.posTarget) - 10);
    else if (ev.key === "End") goTo(m - 1);
    else if (ev.key === "Home") goTo(0);
    else return;
    ev.preventDefault();
    // 索引轨在舞台内：不拦住冒泡，舞台的同名按键会把这一步抵消/翻倍
    ev.stopPropagation();
  };

  const onKeyDown = (ev: React.KeyboardEvent) => {
    const e = engineRef.current;
    if (ev.key === "ArrowUp" || ev.key === "ArrowRight") goTo(Math.round(e.posTarget) + 1);
    else if (ev.key === "ArrowDown" || ev.key === "ArrowLeft") goTo(Math.round(e.posTarget) - 1);
    else if (ev.key === "PageDown") goTo(Math.round(e.posTarget) + 10);
    else if (ev.key === "PageUp") goTo(Math.round(e.posTarget) - 10);
    else if (ev.key === "End") goTo(m - 1);
    else if (ev.key === "Home") goTo(0);
    else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      const it = items[clamp(Math.round(e.pos), 0, m - 1)];
      if (it?.kind === "album") onOpen(it.albumIndex);
      else goTo(Math.round(e.pos) + 1);
    }
  };

  const onWheel = (ev: React.WheelEvent) => {
    wheelRef.current += ev.deltaY;
    if (Math.abs(wheelRef.current) < 36) return;
    const dir = Math.sign(wheelRef.current);
    wheelRef.current = 0;
    goTo(Math.round(engineRef.current.posTarget) + dir);
  };

  const winLo = Math.max(0, focusItem - 5);
  const windowItems = items
    .slice(winLo, Math.min(m, focusItem + 6))
    .map((item, k) => ({ item, i: winLo + k }));
  const focusIt = items[clamp(focusItem, 0, m - 1)];
  const focusLetter = letterOfItem(focusIt);
  // 当前专辑在箱序中的第几张（分隔卡不计），前缀计数预先算好
  const ordinalByItem = useMemo(() => {
    const out = new Array<number>(items.length);
    let count = 0;
    items.forEach((it, i) => {
      if (it.kind === "album") count++;
      out[i] = count;
    });
    return out;
  }, [items]);
  const albumOrdinal = ordinalByItem[clamp(focusItem, 0, m - 1)] ?? 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* 标注切换：艺人首字母 / 专辑首字母 */}
      <div className="relative z-20 flex justify-center pt-2.5">
        <div
          role="tablist"
          aria-label="翻箱分隔标注方式"
          className="flex rounded-full bg-black/[0.055] p-0.5"
        >
          {(
            [
              { key: "artist", label: "艺人 A–Z" },
              { key: "album", label: "专辑 A–Z" },
            ] as { key: LabelMode; label: string }[]
          ).map((o) => (
            <button
              key={o.key}
              type="button"
              role="tab"
              aria-selected={labelMode === o.key}
              aria-label={`按${o.key === "artist" ? "艺人" : "专辑"}首字母分隔`}
              onClick={() => switchLabelMode(o.key)}
              className={`h-7 rounded-full px-3.5 text-[12.5px] transition-all duration-300 ${
                labelMode === o.key
                  ? "bg-white font-semibold shadow-[0_2px_8px_rgba(20,20,28,0.14)]"
                  : "text-[var(--dim)]"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div
        ref={stageRef}
        role="application"
        aria-label="翻箱：上下拖动翻找唱片，点按当前封面进入播放器"
        tabIndex={0}
        className="relative z-10 min-h-0 flex-1 touch-none select-none overflow-hidden outline-none"
        style={{ perspective: "1300px" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(ev) => endPointer(ev, false)}
        onPointerCancel={(ev) => endPointer(ev, true)}
        onKeyDown={onKeyDown}
        onWheel={onWheel}
        onContextMenu={(ev) => ev.preventDefault()}
      >
        <div
          ref={shadowRef}
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 h-[20px] rounded-[50%]"
          style={{
            zIndex: 5,
            background:
              "radial-gradient(ellipse at center, rgba(10,10,16,0.38) 0%, rgba(10,10,16,0.14) 55%, transparent 72%)",
          }}
        />

        {windowItems.map(({ item, i }) => (
          <CrateCard
            key={item.key}
            item={item}
            i={i}
            priority={Math.abs(i - focusItem) <= 1}
            itemRefs={itemRefs}
            labelRefs={labelRefs}
          />
        ))}

        {/* 右侧索引轨：只留 A/Z/# 锚点+当前字母滑块，拖动快速定位全箱 */}
        <div
          ref={railRef}
          role="slider"
          aria-label="翻箱快速定位：拖动定位唱片"
          aria-valuemin={1}
          aria-valuemax={m}
          aria-valuenow={clamp(focusItem, 0, m - 1) + 1}
          aria-valuetext={`${focusLetter}，第 ${albumOrdinal} 张，共 ${albums.length} 张`}
          tabIndex={0}
          className="absolute right-0.5 top-1/2 z-[400] h-[min(60%,440px)] w-8 cursor-grab touch-none select-none outline-none active:cursor-grabbing"
          style={{ transform: "translateY(-50%)" }}
          onPointerDown={onRailDown}
          onPointerMove={onRailMove}
          onPointerUp={(ev) => endRail(ev, false)}
          onPointerCancel={(ev) => endRail(ev, true)}
          onKeyDown={onRailKeyDown}
          onContextMenu={(ev) => ev.preventDefault()}
        >
          <div
            aria-hidden
            className="absolute bottom-[18px] left-1/2 top-[18px] w-px -translate-x-1/2 bg-black/[0.10]"
          />
          {railAnchors.map((d) => (
            <span
              key={d.letter}
              aria-hidden
              className={`pointer-events-none absolute left-1/2 text-[11px] leading-none ${
                d.letter === focusLetter
                  ? "font-bold text-[var(--text)]"
                  : "font-medium text-[var(--dim)]"
              }`}
              style={{ top: d.top, transform: "translate(-50%, -50%)" }}
            >
              {d.letter}
            </span>
          ))}
          {/* 拖动气泡：当前字母 + 位置 */}
          <div
            ref={bubbleRef}
            aria-hidden
            className="pointer-events-none absolute right-full top-0 mr-2 will-change-transform"
          >
            <div
              className="flex h-11 w-[54px] flex-col items-center justify-center rounded-2xl bg-black/80 text-white shadow-[0_8px_20px_rgba(20,20,28,0.30)] transition-all duration-200"
              style={{
                opacity: railDragging ? 1 : 0,
                transform: `scale(${railDragging ? 1 : 0.7})`,
              }}
            >
              <span className="text-[17px] font-bold leading-none">{focusLetter}</span>
              <span className="mt-0.5 text-[10px] tabular-nums text-white/70">
                {albumOrdinal}/{albums.length}
              </span>
            </div>
          </div>
          {/* 当前字母滑块 */}
          <div
            ref={thumbRef}
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-0 -ml-[13px] will-change-transform"
          >
            <div
              className="flex h-9 w-[26px] items-center justify-center rounded-full bg-white/95 shadow-[0_4px_14px_rgba(20,20,28,0.22),inset_0_0_0_1px_rgba(0,0,0,0.06)] transition-transform duration-200"
              style={{ transform: `scale(${railDragging ? 1.18 : 1})` }}
            >
              <span
                className="text-[13px] font-bold leading-none"
                style={{ color: dividerColor(focusLetter || "A") }}
              >
                {focusLetter}
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className="relative z-10 flex flex-col items-center px-6 pb-2 pt-1 text-center">
        <div ref={labelRef} className="will-change-transform">
          {focusIt?.kind === "album" ? (
            <>
              <p className="text-[17px] font-semibold leading-snug">{focusIt.album.title}</p>
              <p className="text-[12.5px] text-[var(--dim)]">
                {focusIt.album.artist} · {focusIt.album.count} 首 ·{" "}
                <span className="tabular-nums">
                  {albumOrdinal}/{albums.length}
                </span>
              </p>
            </>
          ) : (
            <>
              <p className="text-[17px] font-semibold leading-snug">{focusIt?.letter ?? ""}</p>
              <p className="text-[12.5px] text-[var(--dim)]">{focusIt?.count ?? 0} 张</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function buildItems(albums: Album[], labelMode: LabelMode): Item[] {
  const letterOf = (album: Album) =>
    labelMode === "album" ? album.albumLetter : album.letter;
  const sorted = albums
    .map((album, albumIndex) => ({ album, albumIndex }))
    .sort((a, b) => {
      const la = letterOf(a.album);
      const lb = letterOf(b.album);
      if (la !== lb) {
        // # 段排在 Z 之后（localeCompare 会把 # 放到 A 前面）
        if (la === "#") return 1;
        if (lb === "#") return -1;
        return la.localeCompare(lb);
      }
      return labelMode === "album"
        ? a.album.title.localeCompare(b.album.title, "zh")
        : a.album.artist.localeCompare(b.album.artist, "zh") ||
            a.album.title.localeCompare(b.album.title, "zh");
    });
  const counts = new Map<string, number>();
  for (const { album } of sorted) {
    const l = letterOf(album);
    counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  const out: Item[] = [];
  let lastLetter = "";
  for (const { album, albumIndex } of sorted) {
    const l = letterOf(album);
    if (l !== lastLetter) {
      out.push({
        kind: "divider",
        letter: l,
        count: counts.get(l) ?? 0,
        key: `div-${labelMode}-${l}`,
      });
      lastLetter = l;
    }
    out.push({ kind: "album", album, albumIndex, key: album.slug });
  }
  return out;
}

/** 字母分隔卡：整张纯色卡 + 右上标签页 + 底部数量。 */
function DividerCard({ letter, count }: { letter: string; count: number }) {
  const color = dividerColor(letter);
  const tabLeft = 56 + ((letter.charCodeAt(0) * 7) % 24);
  return (
    <div className="absolute inset-0">
      <div
        aria-hidden
        className="absolute -top-[27px] flex h-[32px] w-[58px] items-start justify-center rounded-t-[9px] pt-[5px]"
        style={{
          left: `${tabLeft}%`,
          background: color,
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.25), 0 -4px 10px rgba(20,20,28,0.10)",
        }}
      >
        <span className="text-[15px] font-bold leading-none text-white">{letter}</span>
      </div>
      <div
        className="absolute inset-0 overflow-hidden rounded-[6px]"
        style={{
          background: `linear-gradient(165deg, ${color} 0%, ${color} 78%, rgba(0,0,0,0.16) 130%)`,
          boxShadow:
            "0 18px 36px rgba(20,20,28,0.28), inset 0 1px 0 rgba(255,255,255,0.22), inset 0 0 0 1px rgba(0,0,0,0.08)",
        }}
      >
        <div aria-hidden className="sleeve-paper absolute inset-0" />
        <span className="absolute inset-x-0 bottom-5 text-center text-[13px] font-medium text-white/85">
          {count} 张
        </span>
      </div>
    </div>
  );
}

type ElRefs = { current: (HTMLDivElement | null)[] };

/** 焦点跨卡时整箱不重渲染：只有 priority 变化的卡才更新。 */
const CrateCard = memo(function CrateCard({
  item, i, priority, itemRefs, labelRefs,
}: {
  item: Item;
  i: number;
  priority: boolean;
  itemRefs: ElRefs;
  labelRefs: ElRefs;
}) {
  return (
    <div
      ref={(el) => { itemRefs.current[i] = el; }}
      data-item={i}
      aria-hidden
      className="absolute left-0 top-0 cursor-grab will-change-transform active:cursor-grabbing"
      style={{ transformOrigin: "50% 50%" }}
    >
      {item.kind === "album" ? (
        <div
          className="absolute inset-0 overflow-hidden rounded-[6px]"
          style={{
            boxShadow:
              "0 18px 36px rgba(20,20,28,0.30), inset 0 0 0 1px rgba(0,0,0,0.10)",
          }}
        >
          <SleeveFace album={item.album} priority={priority} />
          <div
            ref={(el) => { labelRefs.current[i] = el; }}
            aria-hidden
            className="absolute inset-x-0 top-0 flex h-[34px] items-center gap-1.5 px-3 opacity-0"
            style={{ background: "rgba(18,18,22,0.78)" }}
          >
            <span className="truncate text-[12.5px] font-semibold text-white">
              {item.album.title}
            </span>
            <span className="truncate text-[12px] text-white/65">
              · {item.album.artist}
            </span>
          </div>
        </div>
      ) : (
        <DividerCard letter={item.letter} count={item.count} />
      )}
    </div>
  );
});
