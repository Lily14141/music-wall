// 底部切换小 UI：简洁小黑胶唱针底栏，小黑胶唱针与「音乐墙 / 每日推荐」两项切换，
// 右侧竖排收搜索与声音开关（顶部不再放，免臃肿）。点按钮、点盘面扇区或拖动盘面都会
// 抬针、转盘半圈、落针确认；目标一确定就通知上层换内容，内容
// 交叉淡入与转盘同步，落针声收尾（受静音控制）。每日推荐时
// 台座变暗色，与上方黑房间融成一体。

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { sfxNeedle } from "./sound";

export type SwitchMode = "wall" | "rec";
type Mode = SwitchMode;

const CX = 84;
const CY = 102;
const R = 74;
const NEEDLE_ANG = -52; // 落针点角度
const NEEDLE_R = 60;
const PIVOT = { x: 168, y: 30 };
const SECTOR = 170; // 每扇区 170°，间隙 10°
const BASE: Record<Mode, number> = { wall: NEEDLE_ANG, rec: NEEDLE_ANG + 180 };

function rad(d: number) {
  return (d * Math.PI) / 180;
}
function pt(cx: number, cy: number, r: number, deg: number): [number, number] {
  return [cx + r * Math.cos(rad(deg)), cy + r * Math.sin(rad(deg))];
}
function wedge(cx: number, cy: number, rOut: number, rIn: number, centerDeg: number, span: number) {
  const a0 = centerDeg - span / 2;
  const a1 = centerDeg + span / 2;
  const p0 = pt(cx, cy, rOut, a0);
  const p1 = pt(cx, cy, rOut, a1);
  const p2 = pt(cx, cy, rIn, a1);
  const p3 = pt(cx, cy, rIn, a0);
  return (
    `M${p0[0].toFixed(1)} ${p0[1].toFixed(1)}` +
    ` A${rOut} ${rOut} 0 0 1 ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}` +
    ` L${p2[0].toFixed(1)} ${p2[1].toFixed(1)}` +
    ` A${rIn} ${rIn} 0 0 0 ${p3[0].toFixed(1)} ${p3[1].toFixed(1)} Z`
  );
}

const NEEDLE_PT = pt(CX, CY, NEEDLE_R, NEEDLE_ANG);
const ARM_ANG = (Math.atan2(NEEDLE_PT[1] - PIVOT.y, NEEDLE_PT[0] - PIVOT.x) * 180) / Math.PI;
const TAIL = pt(PIVOT.x, PIVOT.y, 24, ARM_ANG + 180); // 配重短柄端

const GROOVES: { r: number; opacity: number; width: number }[] = [];
for (let r = 29, i = 0; r <= 70; r += 2.6, i++) {
  GROOVES.push({ r, opacity: i % 2 ? 0.045 : 0.09, width: 0.7 });
}
for (const br of [66, 57, 48, 40, 33]) GROOVES.push({ r: br, opacity: 0.08, width: 2.2 });
GROOVES.push({ r: 27.5, opacity: 0.16, width: 1.4 });

const NOTCHES = [BASE.wall - 90, BASE.wall + 90].map((a) => pt(CX, CY, R - 5.5, a));

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

function nearestSector(rot: number): Mode {
  const dWall = Math.abs(((rot % 360) + 540) % 360 - 180);
  const dRec = Math.abs((((rot - 180) % 360) + 540) % 360 - 180);
  return dWall <= dRec ? "wall" : "rec";
}
function targetFor(id: Mode, fromRot: number) {
  const base = id === "wall" ? 0 : 180;
  return base + 360 * Math.round((fromRot - base) / 360);
}

export function SwitchDock({
  mode,
  onModeChange,
  muted,
  onToggleMuted,
  onSearch,
  fluid,
  onToggleFluid,
}: {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  muted: boolean;
  onToggleMuted: () => void;
  onSearch: () => void;
  fluid: boolean;
  onToggleFluid: () => void;
}) {
  const modeRef = useRef<Mode>(mode);
  modeRef.current = mode;
  const onModeChangeRef = useRef(onModeChange);
  onModeChangeRef.current = onModeChange;
  const rotationRef = useRef(0);
  const liftRef = useRef(0);
  const animRef = useRef<number | null>(null);
  const dragRef = useRef<{
    lastAng: number;
    moved: number;
    tapAng: number;
    samples: { t: number; rot: number }[];
  } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const discRotRef = useRef<SVGGElement | null>(null);
  const armRef = useRef<SVGGElement | null>(null);
  const armShadowRef = useRef<SVGLineElement | null>(null);
  const needleMarkRef = useRef<SVGCircleElement | null>(null);
  const sectorHiRef = useRef<SVGPathElement | null>(null);
  const reducedRef = useRef(
    typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  // 动画期直接写 DOM 属性，不进 state，整棵树不重渲染
  const render = () => {
    const rotation = rotationRef.current;
    const lift = liftRef.current;
    discRotRef.current?.setAttribute("transform", `rotate(${rotation} ${CX} ${CY})`);
    armRef.current?.setAttribute("transform", `rotate(${-15 * lift} ${PIVOT.x} ${PIVOT.y})`);
    const sh = armShadowRef.current;
    if (sh) {
      const off = 3 + 6 * lift;
      sh.setAttribute("x1", String(TAIL[0] + off * 0.6));
      sh.setAttribute("y1", String(TAIL[1] + off));
      sh.setAttribute("x2", String(NEEDLE_PT[0] + off * 0.6));
      sh.setAttribute("y2", String(NEEDLE_PT[1] + off));
      sh.setAttribute("opacity", String(0.5 + 0.5 * lift));
    }
    needleMarkRef.current?.setAttribute("opacity", String(0.25 + 0.75 * lift));
    const hi = sectorHiRef.current;
    if (hi) {
      hi.setAttribute("d", wedge(CX, CY, R - 2, 26, BASE[nearestSector(rotation)], SECTOR));
      hi.setAttribute("opacity", lift > 0.05 ? String(0.9 * lift) : "0");
    }
  };

  useEffect(() => {
    render();
    return () => {
      if (animRef.current != null) cancelAnimationFrame(animRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tween = (dur: number, fn: (t: number) => void, done?: () => void) => {
    if (animRef.current != null) cancelAnimationFrame(animRef.current);
    if (reducedRef.current || dur <= 0) {
      fn(1);
      done?.();
      return;
    }
    const start = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / dur);
      fn(t);
      if (t < 1) animRef.current = requestAnimationFrame(frame);
      else {
        animRef.current = null;
        done?.();
      }
    };
    animRef.current = requestAnimationFrame(frame);
  };

  const dropNeedle = (id: Mode) => {
    const from = liftRef.current;
    tween(
      230,
      (t) => {
        const e = easeOut(t);
        liftRef.current =
          from * (1 - e) + (t > 0.82 ? Math.sin(((t - 0.82) / 0.18) * Math.PI) * 0.05 : 0);
        render();
      },
      () => {
        liftRef.current = 0;
        render();
        sfxNeedle();
        if (navigator.vibrate) navigator.vibrate(12);
      },
    );
  };

  const switchTo = (id: Mode, fromRot?: number) => {
    // 目标一确定就换内容：上方交叉淡入与抬针转盘同步，不等落针才跳切
    if (id !== modeRef.current) onModeChangeRef.current(id);
    const target = targetFor(id, fromRot ?? rotationRef.current);
    const dist = Math.abs(target - rotationRef.current);
    const liftFrom = liftRef.current;
    tween(
      190,
      (t) => {
        liftRef.current = liftFrom + (1 - liftFrom) * easeOut(t);
        render();
      },
      () => {
        const startRot = rotationRef.current;
        const dur = Math.max(240, Math.min(680, 240 + dist * 2.4));
        tween(
          dur,
          (t) => {
            rotationRef.current = startRot + (target - startRot) * easeInOut(t);
            render();
          },
          () => dropNeedle(id),
        );
      },
    );
  };

  const pointerAngle = (e: ReactPointerEvent) => {
    const rect = stageRef.current!.getBoundingClientRect();
    const s = rect.width / 200;
    const x = (e.clientX - rect.left) / s - CX;
    const y = (e.clientY - rect.top) / s - CY;
    return { ang: (Math.atan2(y, x) * 180) / Math.PI, r: Math.hypot(x, y) };
  };

  const onDiscDown = (e: ReactPointerEvent<SVGCircleElement>) => {
    if (animRef.current != null) {
      cancelAnimationFrame(animRef.current);
      animRef.current = null;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pointerAngle(e);
    dragRef.current = {
      lastAng: p.ang,
      moved: 0,
      tapAng: p.ang,
      samples: [{ t: performance.now(), rot: rotationRef.current }],
    };
    const liftFrom = liftRef.current;
    tween(170, (t) => {
      liftRef.current = liftFrom + (1 - liftFrom) * easeOut(t);
      render();
    });
    e.preventDefault();
  };

  const onDiscMove = (e: ReactPointerEvent<SVGCircleElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const p = pointerAngle(e);
    const d = ((p.ang - drag.lastAng + 540) % 360) - 180;
    drag.lastAng = p.ang;
    drag.moved += Math.abs(d);
    rotationRef.current += d;
    drag.samples.push({ t: performance.now(), rot: rotationRef.current });
    if (drag.samples.length > 6) drag.samples.shift();
    render();
  };

  const endDrag = (cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (drag.moved < 4 && !cancelled) {
      // 点了哪个扇区（盘面局部角）
      const local = (((drag.tapAng - rotationRef.current) % 360) + 360) % 360;
      const dWall = Math.abs(((local - BASE.wall + 540) % 360) - 180);
      const id: Mode = dWall > 90 ? "rec" : "wall";
      if (id === modeRef.current && Math.abs(rotationRef.current - targetFor(id, rotationRef.current)) < 1) {
        dropNeedle(id); // 已在该面：只重新落针
      } else {
        switchTo(id);
      }
      return;
    }
    // 甩动惯性后吸附到最近对齐位
    let vel = 0;
    if (drag.samples.length > 1 && !cancelled) {
      const a = drag.samples[0]!;
      const b = drag.samples[drag.samples.length - 1]!;
      if (b.t > a.t) vel = (b.rot - a.rot) / (b.t - a.t); // 度/毫秒
    }
    const projected = rotationRef.current + Math.max(-160, Math.min(160, vel * 130));
    switchTo(nearestSector(projected), projected);
  };

  const dark = mode === "rec";
  const vars = dark
    ? {
        plinth: "#221c17",
        edge: "rgba(255,255,255,0.10)",
        sheen: "rgba(255,255,255,0.10)",
        mat: "#2b241e",
        pill: "#2e2721",
        card: "#2a231d",
        ink: "#f3ede6",
        sub: "#9a8f84",
        shadow:
          "0 20px 44px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.10), inset 0 -1px 0 rgba(0,0,0,0.5)",
      }
    : {
        plinth: "#eaeaee",
        edge: "rgba(20,20,28,0.08)",
        sheen: "rgba(255,255,255,0.55)",
        mat: "#d8d8de",
        pill: "#dedee3",
        card: "#ffffff",
        ink: "#1c1c1e",
        sub: "#8a8a93",
        shadow:
          "0 20px 44px rgba(20,20,28,0.14), inset 0 1px 0 rgba(255,255,255,0.85), inset 0 -1px 0 rgba(0,0,0,0.06)",
      };

  return (
    <div className="relative z-20 mx-auto w-full max-w-[520px] shrink-0 px-4 pb-2 pt-1">
      <section
        aria-label="切换：音乐墙与每日推荐"
        className="relative flex items-center gap-2.5 overflow-hidden rounded-[26px] py-1 pl-1 pr-3"
        style={{
          background: vars.plinth,
          border: `1px solid ${vars.edge}`,
          boxShadow: vars.shadow,
          transition: "background 0.7s ease, border-color 0.7s ease, box-shadow 0.7s ease",
        }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background: `linear-gradient(180deg, ${vars.sheen}, transparent 42%, rgba(0,0,0,0.06))`,
            transition: "background 0.7s ease",
          }}
        />
        <div
          aria-hidden
          className="sleeve-paper pointer-events-none absolute inset-0 mix-blend-overlay"
          style={{ opacity: dark ? 0.1 : 0.18, transition: "opacity 0.7s ease" }}
        />

        <div
          ref={stageRef}
          className="relative z-[1] aspect-square w-[min(30vw,118px)] shrink-0 touch-none select-none"
        >
          <svg
            viewBox="0 0 200 200"
            preserveAspectRatio="xMidYMid meet"
            aria-hidden
            className="absolute inset-0 block h-full w-full overflow-visible"
          >
            <defs>
              <radialGradient id="dockVinyl" cx="42%" cy="38%" r="78%">
                <stop offset="0%" stopColor="#34343a" />
                <stop offset="42%" stopColor="#1b1b1e" />
                <stop offset="76%" stopColor="#0b0b0c" />
                <stop offset="95%" stopColor="#19191c" />
                <stop offset="100%" stopColor="#050506" />
              </radialGradient>
              <radialGradient id="dockLabel" cx="45%" cy="40%" r="78%">
                <stop offset="0%" stopColor="#f8f1df" />
                <stop offset="72%" stopColor="#ecdcba" />
                <stop offset="100%" stopColor="#d9c69c" />
              </radialGradient>
              <linearGradient id="dockMetal" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f2efe9" />
                <stop offset="42%" stopColor="#b9b3a8" />
                <stop offset="58%" stopColor="#7d776c" />
                <stop offset="100%" stopColor="#d8d2c7" />
              </linearGradient>
              <linearGradient id="dockMetalDark" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#4d4941" />
                <stop offset="55%" stopColor="#26231f" />
                <stop offset="100%" stopColor="#3c382f" />
              </linearGradient>
              <linearGradient id="dockPrism" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ff9a8a" stopOpacity="0" />
                <stop offset="30%" stopColor="#ffb37a" stopOpacity="0.55" />
                <stop offset="52%" stopColor="#f7e38a" stopOpacity="0.5" />
                <stop offset="72%" stopColor="#8ad8c8" stopOpacity="0.5" />
                <stop offset="100%" stopColor="#9ab8ff" stopOpacity="0" />
              </linearGradient>
              <filter id="dockSoft" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3.2" />
              </filter>
              <clipPath id="dockDiscClip">
                <circle cx={CX} cy={CY} r={R} />
              </clipPath>
            </defs>

            {/* 盘垫 */}
            <ellipse cx="87" cy="109" rx="76" ry="73" fill="rgba(0,0,0,0.30)" filter="url(#dockSoft)" />
            <circle cx={CX} cy={CY} r="78.5" style={{ fill: vars.mat, transition: "fill 0.7s ease" }} />
            <circle cx={CX} cy={CY} r="78.5" fill="none" stroke="rgba(0,0,0,0.16)" />
            <circle cx={CX} cy={CY} r="76.5" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="0.8" />

            {/* 盘面（随切换旋转） */}
            <g ref={discRotRef}>
              <circle cx={CX} cy={CY} r={R} fill="url(#dockVinyl)" />
              <path d={wedge(CX, CY, R - 2, 26, BASE.wall, SECTOR)} fill="rgba(201,162,58,0.10)" />
              <path d={wedge(CX, CY, R - 2, 26, BASE.rec, SECTOR)} fill="rgba(217,154,138,0.09)" />
              <path ref={sectorHiRef} fill="rgba(255,244,214,0.13)" opacity="0" />
              <g fill="none">
                {GROOVES.map((g, i) => (
                  <circle
                    key={i}
                    cx={CX}
                    cy={CY}
                    r={g.r.toFixed(1)}
                    stroke={`rgba(255,255,255,${g.opacity})`}
                    strokeWidth={g.width}
                  />
                ))}
              </g>
              {NOTCHES.map((p, i) => (
                <circle key={i} cx={p[0].toFixed(1)} cy={p[1].toFixed(1)} r="1.7" fill="rgba(255,244,214,0.5)" />
              ))}
              <circle cx={CX} cy={CY} r="73" fill="none" stroke="rgba(255,255,255,0.15)" />
              <circle cx={CX} cy={CY} r="70.5" fill="none" stroke="rgba(0,0,0,0.55)" strokeWidth="1.2" />
              {/* 纸质盘心标签 */}
              <circle cx={CX} cy={CY} r="25" fill="url(#dockLabel)" />
              <circle cx={CX} cy={CY} r="25" fill="none" stroke="rgba(120,95,50,0.4)" />
              <circle cx={CX} cy={CY} r="23.4" fill="none" stroke="rgba(140,110,60,0.28)" strokeWidth="0.7" />
              <circle cx={CX} cy={CY} r="16.5" fill="none" stroke="rgba(140,110,60,0.22)" strokeWidth="0.7" />
              <circle cx={CX} cy={CY} r="3.4" fill="#6f675a" stroke="#3a352c" strokeWidth="0.8" />
              <circle cx={CX - 1} cy={CY - 1} r="1.1" fill="rgba(255,255,255,0.55)" />
            </g>

            {/* 固定光源的各向异性高光（不随盘面转） */}
            <g clipPath="url(#dockDiscClip)">
              <path d={wedge(CX, CY, R - 1, 25, -115, 48)} fill="rgba(255,255,255,0.04)" />
              <path d={wedge(CX, CY, R - 1, 25, 65, 48)} fill="rgba(255,255,255,0.03)" />
              <path d={wedge(CX, CY, R - 1, 25, -90, 15)} fill="url(#dockPrism)" opacity="0.12" />
              <path d={wedge(CX, CY, R - 1, 25, -130, 7)} fill="rgba(255,255,255,0.05)" />
            </g>
            <circle cx={CX} cy={CY} r={R} fill="none" stroke="rgba(255,255,255,0.10)" />

            {/* 落针标记 */}
            <circle
              ref={needleMarkRef}
              cx={NEEDLE_PT[0]}
              cy={NEEDLE_PT[1]}
              r="6.5"
              fill="none"
              stroke="rgba(255,240,205,0.55)"
              strokeWidth="1.2"
              strokeDasharray="2.6 3.4"
              opacity="0.25"
            />

            {/* 唱臂 */}
            <g ref={armRef}>
              <line
                ref={armShadowRef}
                stroke="rgba(0,0,0,0.38)"
                strokeWidth="6"
                strokeLinecap="round"
                opacity="0.5"
              />
              <circle cx={TAIL[0]} cy={TAIL[1]} r="9.5" fill="url(#dockMetalDark)" stroke="rgba(255,255,255,0.16)" />
              <circle cx={TAIL[0]} cy={TAIL[1]} r="5.8" fill="none" stroke="rgba(255,255,255,0.16)" />
              <line
                x1={TAIL[0]}
                y1={TAIL[1]}
                x2={NEEDLE_PT[0]}
                y2={NEEDLE_PT[1]}
                stroke="url(#dockMetal)"
                strokeWidth="4.6"
                strokeLinecap="round"
              />
              <line
                x1={TAIL[0]}
                y1={TAIL[1] - 1.3}
                x2={NEEDLE_PT[0]}
                y2={NEEDLE_PT[1] - 1.3}
                stroke="rgba(255,255,255,0.75)"
                strokeWidth="1.3"
                strokeLinecap="round"
              />
              <g transform={`translate(${NEEDLE_PT[0]} ${NEEDLE_PT[1]}) rotate(${ARM_ANG + 24})`}>
                <line x1="-1" y1="-9" x2="6" y2="-15" stroke="url(#dockMetal)" strokeWidth="1.8" strokeLinecap="round" />
                <rect x="-22" y="-10.5" width="24" height="9.5" rx="3" fill="#201d1a" stroke="rgba(255,255,255,0.14)" />
                <rect x="-20" y="-9.2" width="18" height="2.8" rx="1.4" fill="#3a362f" />
                <rect x="-4" y="-1" width="6" height="4.6" rx="1" fill="#b98a2e" />
                <path d="M 0 3.6 L 0 6.2" stroke="#e8e2d4" strokeWidth="1.2" strokeLinecap="round" />
              </g>
              <circle cx={PIVOT.x} cy={PIVOT.y} r="14.5" fill="url(#dockMetalDark)" stroke="rgba(255,255,255,0.15)" />
              <circle cx={PIVOT.x} cy={PIVOT.y} r="11" fill="none" stroke="rgba(255,255,255,0.11)" />
              <circle cx={PIVOT.x} cy={PIVOT.y} r="7.4" fill="url(#dockMetal)" />
              <circle cx={PIVOT.x} cy={PIVOT.y} r="2.5" fill="#4c4740" />
            </g>

            <circle
              cx={CX}
              cy={CY}
              r="80"
              fill="transparent"
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={onDiscDown}
              onPointerMove={onDiscMove}
              onPointerUp={() => endDrag(false)}
              onPointerCancel={() => endDrag(true)}
            />
          </svg>
        </div>

        <div
          role="group"
          aria-label="切换"
          className="relative z-[1] flex min-w-0 flex-1 rounded-full p-[3px]"
          style={{ background: vars.pill, transition: "background 0.7s ease" }}
        >
          <div
            aria-hidden
            className="absolute bottom-[3px] left-[3px] top-[3px] w-[calc(50%-3px)] rounded-full"
            style={{
              background: vars.card,
              boxShadow: "0 2px 8px rgba(0,0,0,0.16), inset 0 1px 0 rgba(255,255,255,0.35)",
              transform: dark ? "translateX(100%)" : "translateX(0)",
              transition:
                "transform 0.5s cubic-bezier(0.3,1.2,0.3,1), background 0.7s ease",
            }}
          />
          {(
            [
              { key: "wall", label: "音乐墙" },
              { key: "rec", label: "每日推荐" },
            ] as { key: Mode; label: string }[]
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={mode === item.key}
              aria-label={`切换到${item.label}`}
              onClick={() => {
                if (modeRef.current !== item.key || liftRef.current > 0) switchTo(item.key);
              }}
              className="relative z-[1] h-10 min-w-0 flex-1 whitespace-nowrap rounded-full px-0.5 text-[14px] font-semibold transition-colors duration-300"
              style={{ color: mode === item.key ? vars.ink : vars.sub }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* 流体墙 / 搜索 / 声音：收进底栏右侧竖排，顶部只留分类，不臃肿 */}
        <div className="relative z-[1] flex shrink-0 flex-col gap-1.5">
          <button
            type="button"
            aria-label={fluid ? "关闭流体墙背景" : "开启流体墙背景"}
            aria-pressed={fluid}
            onClick={onToggleFluid}
            className="flex h-[34px] w-[34px] items-center justify-center rounded-full transition-transform active:scale-95"
            style={{
              background: fluid ? vars.ink : vars.pill,
              color: fluid ? vars.plinth : vars.sub,
              transition: "background 0.7s ease, color 0.7s ease",
            }}
          >
            {/* 四格封面墙小图标 */}
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
              <rect x="3" y="3" width="8" height="8" rx="1.5" fill="currentColor" opacity="0.95" />
              <rect x="13" y="3" width="8" height="8" rx="1.5" fill="currentColor" opacity="0.55" />
              <rect x="3" y="13" width="8" height="8" rx="1.5" fill="currentColor" opacity="0.55" />
              <rect x="13" y="13" width="8" height="8" rx="1.5" fill="currentColor" opacity="0.95" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="搜索专辑"
            onClick={onSearch}
            className="flex h-[34px] w-[34px] items-center justify-center rounded-full transition-transform active:scale-95"
            style={{ background: vars.pill, color: vars.sub, transition: "background 0.7s ease, color 0.7s ease" }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
              <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
              <path d="M16.5 16.5L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            aria-label={muted ? "打开音效" : "静音"}
            aria-pressed={muted}
            onClick={onToggleMuted}
            className="flex h-[34px] w-[34px] items-center justify-center rounded-full transition-transform active:scale-95"
            style={{ background: vars.pill, color: vars.sub, transition: "background 0.7s ease, color 0.7s ease" }}
          >
            {muted ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
                <path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
                <path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            )}
          </button>
        </div>
      </section>
    </div>
  );
}
