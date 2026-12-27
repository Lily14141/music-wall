import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { sfxFlipCross, sfxThud, unlockAudio } from "./sound";

// 专辑抽出动画样品那套，原样搬进每日推荐：
// 书脊侧放成排横拖，拖到哪本哪本向前伸出并偏转展示封面（不转正），
// 拿起有滞后升起与落架轻沉，左右两端变暗消失、入场反过来浮现，
// 反光与封面共面紧贴下缘，哑光卡纸质感（纸纹+柔光+边缘供色）。
// 渲染走命令式逐帧写样式（量化后只写变化量），React 只收当前下标
// （拖动中是最近一张，目标定下即报目标），联动下方信息、指示点与详情。

export interface RackAlbum {
  seedKey: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  /** 脊背/纸板边缘色（封面供色） */
  edge: string;
}

export interface RackHandle {
  goTo: (index: number) => void;
  /** 按架内目标下标步进，连按不丢步（不依赖 React 重渲染回写） */
  step: (delta: number) => void;
}

interface Props {
  albums: RackAlbum[];
  initialIndex: number;
  /**
   * 当前下标的单一真源：手拖时是离中心最近的一张；一松手/点指示点/
   * 滚轮定下目标，立刻报目标下标，不等弹簧到位——指示点、架下信息、
   * 抽出按钮与详情永远指同一张。
   */
  onCurrent: (index: number) => void;
  /** 点哪张打开哪张：带被点专辑的下标 */
  onPull: (index: number) => void;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 个别源图是竖版封面垫了左右白边，采样边缘列检出后放大裁满幅；正常方封面不裁 */
const cropCache = new Map<string, number>();
function coverCropScale(img: HTMLImageElement, src: string): number {
  const cached = cropCache.get(src);
  if (cached != null) return cached;
  let scale = 1;
  try {
    const n = 100;
    const cv = document.createElement("canvas");
    cv.width = n;
    cv.height = n;
    const g = cv.getContext("2d", { willReadFrequently: true });
    if (g) {
      g.drawImage(img, 0, 0, n, n);
      const d = g.getImageData(0, 0, n, n).data;
      const colWhite = (x: number) => {
        let white = 0;
        for (let y = 0; y < n; y++) {
          const i = (y * n + x) * 4;
          if ((d[i] ?? 0) > 242 && (d[i + 1] ?? 0) > 242 && (d[i + 2] ?? 0) > 242) white++;
        }
        return white / n > 0.92;
      };
      let left = 0;
      while (left < 20 && colWhite(left)) left++;
      let right = 0;
      while (right < 20 && colWhite(n - 1 - right)) right++;
      const bar = Math.min(left, right) / n;
      if (bar >= 0.03) scale = Math.min(1 / (1 - 2 * (bar + 0.016)), 1.55);
    }
  } catch {
    scale = 1;
  }
  cropCache.set(src, scale);
  return scale;
}

interface Item {
  slot: HTMLDivElement;
  box: HTMLDivElement;
  shadow: HTMLDivElement;
  faces: HTMLDivElement[];
  shades: HTMLDivElement[];
  sheen: HTMLDivElement;
  reflection: HTMLDivElement;
  lift: number;
  liftVel: number;
  wasHeld: boolean;
  dipPhase: number;
  dipAmt: number;
  cSlot: string;
  cBox: string;
  cZ: number;
  cShade: number;
  cShO: number;
  cShT: string;
  cSx: number;
  cSheenO: number;
  cReflO: number;
  cFade: number;
}

export const Rack = forwardRef<RackHandle, Props>(function Rack(
  { albums, initialIndex, onCurrent, onPull },
  ref,
) {
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const slotsRef = useRef<HTMLDivElement[]>([]);
  const goToRef = useRef<(index: number, vel?: number) => void>(() => {});
  const stepRef = useRef<(delta: number) => void>(() => {});
  const callbacksRef = useRef({ onCurrent, onPull });
  callbacksRef.current = { onCurrent, onPull };
  const albumsRef = useRef(albums);
  albumsRef.current = albums;

  useImperativeHandle(ref, () => ({
    goTo: (index: number) => goToRef.current(index, 0),
    step: (delta: number) => stepRef.current(delta),
  }));

  const seedKeys = albums.map((a) => a.seedKey).join(",");
  const edges = albums.map((a) => a.edge).join(",");

  // 供色采样是异步的，边缘色到了再刷到脊背上，不重建架子
  useEffect(() => {
    albumsRef.current.forEach((a, i) => {
      slotsRef.current[i]?.style.setProperty("--c", a.edge);
    });
  }, [edges]);

  useEffect(() => {
    const stage = stageRef.current;
    const scene = sceneRef.current;
    if (!stage || !scene) return;
    const list = albumsRef.current;
    const N = list.length;
    if (N === 0) return;
    const START = clamp(initialIndex, 0, N - 1);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ac = new AbortController();
    const { signal } = ac;

    const el = (cls: string, parent: HTMLElement): HTMLDivElement => {
      const d = document.createElement("div");
      d.className = cls;
      parent.appendChild(d);
      return d;
    };

    scene.replaceChildren();
    const items: Item[] = list.map((a, i) => {
      const slot = el("rack-slot", scene);
      slot.dataset.i = String(i);
      slot.setAttribute("aria-hidden", "true");
      slot.style.setProperty("--c", a.edge);

      const shadow = el("rack-shadow", slot);
      const box = el("rack-box", slot);
      // 反光在盒内、封面之前：与封面共面，随盒一起转，上缘贴住封面下缘
      const reflection = el("rack-reflection", box);
      const faces: HTMLDivElement[] = [];
      const shades: HTMLDivElement[] = [];

      const front = el("rack-face rack-front", box);
      faces.push(front);
      if (a.artworkUrl) {
        const rimg = document.createElement("img");
        rimg.src = a.artworkUrl;
        rimg.alt = "";
        rimg.draggable = false;
        rimg.decoding = "async";
        reflection.appendChild(rimg);
        const img = document.createElement("img");
        img.src = a.artworkUrl;
        img.alt = `《${a.title}》专辑封面`;
        img.draggable = false;
        img.decoding = "async";
        // 中央封面先解码，远处脊背最后：首帧就是 settled 的架子
        img.fetchPriority = i === START ? "high" : Math.abs(i - START) <= 2 ? "auto" : "low";
        const src = a.artworkUrl;
        img.addEventListener(
          "load",
          () => {
            const s = coverCropScale(img, src);
            if (s > 1) {
              img.style.transform = `scale(${s})`;
              rimg.style.transform = `scale(${s}, ${-s})`;
            }
          },
          { signal },
        );
        front.appendChild(img);
      } else {
        const fallback = el("rack-front-fallback", front);
        fallback.textContent = a.title;
      }
      const sheen = el("rack-sheen", front);
      el("rack-grain", front);
      el("rack-finish", front);
      shades.push(el("rack-shade", front));

      // 纸纹/压暗只放在看得见的封面、脊背、开口面；上下纸板边不叠层
      ["rack-spine", "rack-mouth", "rack-edge rack-edge-top", "rack-edge rack-edge-bottom"].forEach(
        (cls, fi) => {
          const f = el(`rack-face ${cls}`, box);
          faces.push(f);
          if (fi < 2) shades.push(el("rack-shade", f));
        },
      );

      const d0 = i - START;
      return {
        slot, box, shadow, faces, shades, sheen, reflection,
        lift: Math.exp(-((d0 / 0.5) * (d0 / 0.5))),
        liftVel: 0, wasHeld: i === START, dipPhase: 1, dipAmt: 0,
        cSlot: "", cBox: "", cZ: -1, cShade: -1, cShO: -1, cShT: "",
        cSx: Number.NaN, cSheenO: -1, cReflO: -1, cFade: -1,
      };
    });
    slotsRef.current = items.map((it) => it.slot);

    /* ---------- 状态 ---------- */
    let focus = START;
    let focusVel = 0;
    let target = START;
    let dragging = false;
    /** 手指真正在拖（越过轻点阈值）才让当前下标跟最近一张走；
        只是按下/轻点不切换，免得点脊背时信息先跳到中间那张 */
    let scrubbing = false;
    let dragMoved = 0;
    let startX = 0;
    let dragX = 0;
    let startFocus = 0;
    let downT = 0;
    let downAlbum = -1;
    let nearest = START;
    let size = 320;
    const samples: Array<{ t: number; f: number }> = [];
    let rafId = 0;
    let lastFrame = 0;
    let acc = 0;
    let lastRenderFocus = Number.NaN;
    let lastRenderSize = 0;
    let lastCross = START;
    let prevFocus = START;

    const measure = () => {
      size = items[0]?.slot.clientWidth || 320;
    };
    measure();

    /* 当前下标只从这里报出去：拖动中报最近一张，目标一定下
       （松手落点/指示点/滚轮/键盘）立刻报目标，不等弹簧滑到位 */
    let lastReported = START;
    const reportCurrent = (force = false) => {
      const current = scrubbing ? nearest : target;
      if (force || current !== lastReported) {
        lastReported = current;
        callbacksRef.current.onCurrent(current);
      }
    };

    const goTo = (i: number, vel?: number) => {
      target = clamp(Math.round(i), 0, N - 1);
      if (typeof vel === "number") focusVel = clamp(vel, -5.5, 5.5);
      reportCurrent(true);
      ensureLoop();
    };
    goToRef.current = goTo;
    stepRef.current = (delta: number) => goTo(target + delta, 0);

    /* ---------- 拖拽 / 轻点 / 滚轮 ----------
       指针事件只记手指位置，帧循环里应用，动作锁在刷新率上，
       不跟指针事件的不均匀高频走。 */
    const applyDrag = () => {
      let raw = startFocus - (dragX - startX) / (size * 0.25);
      if (raw < 0) raw *= 0.28; // 两端橡皮筋
      if (raw > N - 1) raw = N - 1 + (raw - (N - 1)) * 0.28;
      focus = raw;
      focusVel = 0;
    };
    stage.addEventListener(
      "pointerdown",
      (e) => {
        unlockAudio();
        dragging = true;
        dragMoved = 0;
        stage.classList.add("rack-dragging");
        try {
          stage.setPointerCapture(e.pointerId);
        } catch {
          /* 捕获失败不影响拖拽 */
        }
        startX = dragX = e.clientX;
        startFocus = focus; // 半路抓住弹簧
        downT = performance.now();
        samples.length = 0;
        const hit = e.target instanceof Element ? e.target.closest(".rack-slot") : null;
        downAlbum = hit instanceof HTMLElement ? Number.parseInt(hit.dataset.i ?? "-1", 10) : -1;
        ensureLoop();
      },
      { signal },
    );
    stage.addEventListener(
      "pointermove",
      (e) => {
        if (!dragging) return;
        dragX = e.clientX;
        dragMoved = Math.max(dragMoved, Math.abs(e.clientX - startX));
        if (dragMoved >= 7) scrubbing = true;
      },
      { signal },
    );
    const endDrag = (cancelled: boolean) => {
      if (!dragging) return;
      dragging = false;
      scrubbing = false;
      stage.classList.remove("rack-dragging");
      applyDrag(); // 落在手指离开的位置
      const quick = performance.now() - downT < 450;
      if (!cancelled && dragMoved < 7 && quick && downAlbum >= 0) {
        // 点哪张打开哪张：不再先把脊背抽到中央、等停稳再点一次。
        // 先把目标与当前下标都定到被点的这张，再进详情，三处同指一张。
        target = clamp(downAlbum, 0, N - 1);
        reportCurrent(true);
        callbacksRef.current.onPull(target);
        return;
      }
      // 速度取最后约 100ms 的帧采样：抬手前停住的手指读作 0，不凭旧速度甩
      let vel = 0;
      if (!cancelled && samples.length > 1) {
        const a = samples[0];
        const b = samples[samples.length - 1];
        if (a && b) {
          const span = (b.t - a.t) / 1000;
          if (span > 0.02) vel = clamp((b.f - a.f) / span, -5.5, 5.5);
        }
      }
      let projected = Math.abs(vel) > 0.35 ? focus + vel * 0.16 : focus;
      // 一次快甩最多走 3 张，架子不瞬移
      const anchor = clamp(Math.round(startFocus), 0, N - 1);
      projected = clamp(projected, anchor - 3, anchor + 3);
      goTo(projected, vel); // 弹簧继承手指速度，无接缝
    };
    stage.addEventListener(
      "pointerup",
      (e) => {
        dragX = e.clientX;
        endDrag(false);
      },
      { signal },
    );
    stage.addEventListener("pointercancel", () => endDrag(true), { signal });

    let wheelAcc = 0;
    let wheelT = 0;
    stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const now = performance.now();
        if (now - wheelT > 260) wheelAcc = 0;
        wheelT = now;
        wheelAcc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(wheelAcc) > 60) {
          goTo(target + (wheelAcc > 0 ? 1 : -1), 0);
          wheelAcc = 0;
        }
      },
      { passive: false, signal },
    );

    /* ---------- 架子几何 ----------
       封套侧放成排（RACK 角，封面窄条朝向你）；中央那本在 Z 上大幅
       伸出、清楚地在两个邻居前面，偏转朝向正面（FRONT 角）但不正对。
       间距均匀：左右邻居露出的窄条一样宽，逐张向深处退。所有封套
       同向转，架子整体比抽出的封面略偏右（render 里的不对称偏移），
       正是它把两侧窄条拉齐。 */
    const RACK = 63;
    const FRONT = 34;
    const xFor = (u: number) => u * 0.115 + 0.3 * (1 - Math.exp(-u * 2.6));

    /* ---------- 拿起 / 放回 ----------
       升起是自己的欠阻尼弹簧追着伸出走：先居中，再离架升起、小幅
       过冲稳住；离开时先停一拍，再沉回架子，落点一记轻沉、影子收拢。
       手动时被拿着的那本微微倾斜、滞后一点。 */
    let tiltZ = 0;
    let tiltY = 0;
    let held = 0;
    let lagX = 0;
    let motionActive = false;
    const updateMotion = (dt: number, vel: number) => {
      const kHeld = 1 - Math.exp(-dt * 8);
      held += ((dragging ? 1 : 0) - held) * kHeld;
      const tZ = reduced ? 0 : clamp(vel * 1.5, -4, 4);
      const tY = reduced ? 0 : clamp(vel * 2.0, -5, 5);
      const lagT = reduced ? 0 : clamp(-vel * size * 0.01, -size * 0.028, size * 0.028);
      const kTilt = 1 - Math.exp(-dt * 11);
      tiltZ += (tZ - tiltZ) * kTilt;
      tiltY += (tY - tiltY) * kTilt;
      lagX += (lagT - lagX) * kTilt;
      motionActive =
        Math.abs(tZ - tiltZ) > 0.02 ||
        Math.abs(tY - tiltY) > 0.02 ||
        Math.abs(lagT - lagX) > 0.2 ||
        Math.abs((dragging ? 1 : 0) - held) > 0.01;
      const K = 110;
      const C = 2 * 0.68 * Math.sqrt(K);
      const sub = dt / 2;
      for (let i = 0; i < N; i++) {
        const it = items[i];
        if (!it) continue;
        const d = i - focus;
        const open = Math.exp(-((d / 0.5) * (d / 0.5)));
        if (reduced) {
          it.lift = open;
          it.liftVel = 0;
          it.dipAmt = 0;
          continue;
        }
        for (let s = 0; s < 2; s++) {
          it.liftVel += (K * (open - it.lift) - C * it.liftVel) * sub;
          it.lift += it.liftVel * sub;
        }
        it.lift = clamp(it.lift, -0.08, 1.12);
        if (Math.abs(open - it.lift) > 0.0015 || Math.abs(it.liftVel) > 0.01) motionActive = true;
        // 落架：曾经被拿起、现在回到架边——轻沉 + 闷响，只一次
        if (open > 0.65) it.wasHeld = true;
        else if (it.wasHeld && open < 0.22 && it.lift < 0.2) {
          it.wasHeld = false;
          it.dipPhase = 0;
          sfxThud(Math.abs(vel));
        }
        if (it.dipPhase < 1) {
          it.dipPhase = Math.min(1, it.dipPhase + dt / 0.3);
          it.dipAmt = Math.sin(Math.PI * Math.pow(it.dipPhase, 0.8));
          motionActive = true;
        } else it.dipAmt = 0;
      }
    };

    /* ---------- 渲染：只写合成层属性，只写变化量 ---------- */
    const render = () => {
      for (let i = 0; i < N; i++) {
        const it = items[i];
        if (!it) continue;
        const d = i - focus;
        const ad = Math.abs(d);
        const open = Math.exp(-((d / 0.5) * (d / 0.5))); // 中央 1，排里约 0
        // 挤压在紧邻居上峰值：中央封面展开时邻居投影脊宽被压窄，
        // 焦点移开再释放——宽度联动，不是静态间隙
        const sq = (ad - 1) / 0.55;
        const squeeze = Math.exp(-sq * sq) * (1 - open);
        const sign = d < 0 ? -1 : 1;
        // 两端溶进黑里：3.4 张外开始变暗、后退，到 5.2 张淡没；
        // 回来走同一条曲线反向，入场是浮现不是蹦出来
        const fadeT = clamp((ad - 3.4) / 1.8, 0, 1);
        const fade = 1 - fadeT * fadeT * (3 - 2 * fadeT);
        const exit = 1 - fade;

        const lift = it.lift;
        const dip = it.dipAmt;
        const x =
          (sign * (xFor(ad) - 0.008 * squeeze + 0.03 * exit) -
            0.02 +
            0.04 * open +
            (0.175 * (1 - Math.exp(-ad * 1.5)) + 0.1 * Math.tanh(d * 1.4)) * (1 - open)) *
            size +
          lagX * open;
        // 抽出的更近，透视已让它最大；scale 略收补偿
        const scale = 0.97 - 0.038 * open - Math.min(ad, 4) * 0.006 * (1 - open) - 0.018 * exit;
        // 升起离开架线；落架轻沉把它压到线下一点再回
        const y =
          size *
          (0.5 * (1 - scale) * 0.9 - 0.006 * open - 0.042 * lift + 0.01 * dip + 0.012 * exit);
        // 架上靠后，被挤的邻居再退一步；中央向前伸出、清楚越过邻居，
        // 升起再近一步
        const z =
          size *
          (-0.24 - Math.min(ad, 5) * 0.018 - 0.018 * squeeze + 0.52 * open + 0.05 * lift - 0.055 * exit);
        const angle = RACK + 1.5 * squeeze + 4 * exit + (FRONT - RACK - 1.5 * squeeze) * open;

        // 变换量化到感知以下（0.5px / 0.05°），脊边拖动中不闪不撕
        const slotT = `translate(-50%,-50%) translate3d(${(Math.round(x * 2) / 2).toFixed(1)}px,${(Math.round(y * 2) / 2).toFixed(1)}px,${(Math.round(z * 2) / 2).toFixed(1)}px)`;
        if (slotT !== it.cSlot) {
          it.cSlot = slotT;
          it.slot.style.transform = slotT;
        }
        const zi = 200 - i + Math.round(open * 60);
        if (zi !== it.cZ) {
          it.cZ = zi;
          it.slot.style.zIndex = String(zi);
        }
        // 拿在手里：微微朝你倾、随甩动侧倾
        const boxT = `rotateX(${(-2 - 0.5 * open - 1.1 * held * open).toFixed(2)}deg) rotateY(${(Math.round((angle + tiltY * open) * 20) / 20).toFixed(2)}deg) rotateZ(${(-0.25 * open + tiltZ * open).toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        if (boxT !== it.cBox) {
          it.cBox = boxT;
          it.box.style.transform = boxT;
        }

        // 淡出写在面上、永不写 slot：slot 上 opacity 会压平 preserve-3d
        const fadeQ = Math.round(fade * 100) / 100;
        if (fadeQ !== it.cFade) {
          it.cFade = fadeQ;
          for (const f of it.faces) f.style.opacity = String(fadeQ);
          it.slot.style.visibility = fadeQ <= 0 ? "hidden" : "";
          it.slot.style.pointerEvents = fadeQ < 0.04 ? "none" : "";
        }

        const shade =
          Math.round((0.42 * (1 - Math.exp(-ad * 0.8)) + 0.18 * exit) * (1 - open) * 100) / 100;
        if (shade !== it.cShade) {
          it.cShade = shade;
          for (const s of it.shades) s.style.opacity = String(shade);
        }

        // 影子随升起分离——变宽、变软、落下去；落架时收拢变深
        const shO =
          Math.round(clamp(0.5 - 0.16 * lift - ad * 0.035 + 0.14 * dip, 0.05, 0.62) * fade * 100) /
          100;
        if (shO !== it.cShO) {
          it.cShO = shO;
          it.shadow.style.opacity = String(shO);
        }
        const shT = `scaleX(${(0.72 + 0.48 * lift - 0.08 * dip).toFixed(3)}) scaleY(${(0.95 + 0.45 * lift).toFixed(3)}) translateY(${(lift * size * 0.075 - dip * size * 0.01).toFixed(1)}px)`;
        if (shT !== it.cShT) {
          it.cShT = shT;
          it.shadow.style.transform = shT;
        }

        // 缎面柔光随偏转在封面上漂移
        const sx = Math.round((angle + tiltY * open - 52) * 0.8 * 2) / 2;
        if (sx !== it.cSx) {
          it.cSx = sx;
          it.sheen.style.setProperty("--sx", `${sx}%`);
        }
        const sheenO = Math.round((0.45 + 0.55 * open) * 100) / 100;
        if (sheenO !== it.cSheenO) {
          it.cSheenO = sheenO;
          it.sheen.style.opacity = String(sheenO);
        }

        // 反光与封面共面（见 CSS），对齐由构造保证；只有淡出跟伸出走
        const reflO = Math.round(0.36 * open * fade * (1 - 0.22 * clamp(lift, 0, 1)) * 100) / 100;
        if (reflO !== it.cReflO) {
          it.cReflO = reflO;
          it.reflection.style.opacity = String(reflO);
        }
      }
    };

    /* ---------- 物理 + 帧循环 ----------
       固定 240Hz 子步：60/120Hz 手感一致，掉帧不拖慢。高阻尼
       （比约 1.08，刚过临界）——吸附落点不回弹。静止时整环停下，
       不为一排静止的封套反复重绘。 */
    const STIFF = 210;
    const DAMP = (reduced ? 2.4 : 2.16) * Math.sqrt(STIFF);
    const frame = (now: number) => {
      rafId = 0;
      const dt = lastFrame ? clamp((now - lastFrame) / 1000, 0, 0.05) : 1 / 60;
      lastFrame = now;

      if (dragging) {
        applyDrag();
        samples.push({ t: now, f: focus });
        while (samples.length && (samples[0]?.t ?? now) < now - 100) samples.shift();
      } else if (focus !== target || focusVel !== 0) {
        acc += dt;
        const h = 1 / 240;
        while (acc >= h) {
          focusVel += (-STIFF * (focus - target) - DAMP * focusVel) * h;
          focus += focusVel * h;
          acc -= h;
        }
        if (Math.abs(focus - target) < 0.0004 && Math.abs(focusVel) < 0.004) {
          focus = target;
          focusVel = 0;
          acc = 0;
        }
      }

      const newNearest = clamp(Math.round(focus), 0, N - 1);
      nearest = newNearest;
      reportCurrent(); // 拖动中跟最近一张；非拖动时目标已报过，去重不重复发
      // 每跨一张一记翻动，只在手（或其惯性）驱动时
      if (newNearest !== lastCross) {
        const crossSpeed = Math.abs(focus - prevFocus) / Math.max(dt, 0.001);
        if (dragging || Math.abs(focusVel) > 0.8)
          sfxFlipCross(crossSpeed, newNearest > lastCross ? 1 : -1);
        lastCross = newNearest;
      }
      const vel = (focus - prevFocus) / Math.max(dt, 0.001);
      prevFocus = focus;
      updateMotion(dt, vel);

      if (focus !== lastRenderFocus || size !== lastRenderSize || motionActive || dragging) {
        lastRenderFocus = focus;
        lastRenderSize = size;
        render();
      }

      if (dragging || focus !== target || focusVel !== 0 || motionActive) ensureLoop();
      else lastFrame = 0; // 静止：停环
    };
    const ensureLoop = () => {
      if (!rafId) rafId = requestAnimationFrame(frame);
    };

    const onResize = () => {
      measure();
      ensureLoop();
    };
    window.addEventListener("resize", onResize, { signal });
    const ro = new ResizeObserver(onResize);
    ro.observe(stage);

    // 首帧同步画 settled 的架子，立刻可交互，不等第一帧 rAF；
    // 同时把架上实际位置报回上层（换日/从详情返回重挂时对齐下标）
    render();
    lastRenderFocus = focus;
    lastRenderSize = size;
    reportCurrent(true);
    ensureLoop();

    return () => {
      ac.abort();
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      goToRef.current = () => {};
      stepRef.current = () => {};
      slotsRef.current = [];
    };
    // 架子按专辑集合重建；initialIndex 只在重建时读（换日/返回详情由 key 控制）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKeys]);

  return (
    <div
      ref={stageRef}
      className="rack-stage"
      role="group"
      aria-label="一排侧放的专辑，左右拖动浏览，拖到哪本哪本向前伸出，点任意一张打开它的详情"
    >
      <div aria-hidden className="rack-floor" />
      <div ref={sceneRef} className="rack-scene" />
    </div>
  );
});
