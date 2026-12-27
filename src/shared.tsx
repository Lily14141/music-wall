// 三模块共用：弹簧物理 + 封套/黑胶视觉件。
// 只动 transform / opacity 合成层，静止停渲染，保拖动不卡。

import type { Album } from "./data";

export const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** 弹簧积分一步（半隐式欧拉，子步由调用方切分）。 */
export function springStep(
  x: number,
  v: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number,
): [number, number] {
  const a = stiffness * (target - x) - damping * v;
  const nv = v + a * dt;
  return [x + nv * dt, nv];
}

export const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 封套前封：一张薄方形封面，满幅到边、几乎没厚度。
 * 没有背板、书脊、开口缝、纸板边——那些都是盒子感。
 * 只留供色占位（封面未到不白闪）+ 封面图本身。
 */
export function SleeveFace({
  album,
  priority = false,
}: {
  album: Album;
  /** 焦点附近的封面优先加载，远处让路给首屏 */
  priority?: boolean;
}) {
  return (
    <>
      <div aria-hidden className="absolute inset-0" style={{ background: album.color }} />
      <img
        src={album.cover}
        alt=""
        draggable={false}
        decoding="async"
        fetchPriority={priority ? "high" : "auto"}
        className="absolute inset-0 h-full w-full object-cover"
        style={{ WebkitUserDrag: "none" } as React.CSSProperties}
      />
    </>
  );
}

/**
 * 黑胶盘面：沟槽、反光扇区、唱片标签。
 * 标签用专辑封面图本身（圆形裁切对齐盘心），不是纯色+文字。
 * 旋转由外层 transform 驱动。
 */
export function DiscFace({ album }: { album: Album }) {
  return (
    <div
      className="absolute inset-0 rounded-full"
      style={{
        // 细密沟槽：1px 级同心纹，不是一圈圈粗环
        background:
          "repeating-radial-gradient(circle at 50% 50%, #0e0f12 0 1px, #1d1f25 1px 2.5px)",
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.05)",
        // 盘面逐帧旋转/位移：隔离绘制，避免牵连周围重绘
        contain: "layout paint",
        transform: "translateZ(0)",
        backfaceVisibility: "hidden",
      }}
    >
      {/* 曲目分隔带：几道极淡的宽窄变化，融在沟槽里不抢眼 */}
      {[90, 82, 73, 64, 54].map((p) => (
        <div
          key={p}
          aria-hidden
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            width: `${p}%`,
            height: `${p}%`,
            boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.35), 0 0 0 1px rgba(255,255,255,0.03)",
          }}
        />
      ))}
      {/* 柔和光带：宽而淡的两扇反光，像真黑胶斜光下的 sheen */}
      <div
        aria-hidden
        className="absolute inset-0 rounded-full"
        style={{
          background:
            "conic-gradient(from 196deg, transparent 0deg, rgba(255,255,255,0.10) 30deg, rgba(255,255,255,0.16) 52deg, rgba(255,255,255,0.05) 78deg, transparent 104deg, transparent 182deg, rgba(255,255,255,0.06) 214deg, rgba(255,255,255,0.10) 236deg, transparent 268deg)",
        }}
      />
      <div
        aria-hidden
        className="absolute inset-0 rounded-full"
        style={{
          background:
            "radial-gradient(circle at 50% 50%, transparent 62%, rgba(255,255,255,0.045) 88%, rgba(0,0,0,0.22) 100%)",
        }}
      />
      {/* 标签：封面图圆形裁切 */}
      <div
        aria-hidden
        className="absolute left-1/2 top-1/2 h-[33%] w-[33%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full"
        style={{
          background: album.color,
          boxShadow:
            "0 0 0 1px rgba(0,0,0,0.6), 0 0 0 3px rgba(255,255,255,0.05), inset 0 0 0 1px rgba(255,255,255,0.18)",
        }}
      >
        <img
          src={album.cover}
          alt=""
          draggable={false}
          decoding="async"
          fetchPriority="low"
          className="h-full w-full object-cover"
          style={{ WebkitUserDrag: "none" } as React.CSSProperties}
        />
        <div
          aria-hidden
          className="absolute inset-0 rounded-full"
          style={{
            background:
              "radial-gradient(circle at 50% 42%, transparent 55%, rgba(0,0,0,0.18) 100%)",
          }}
        />
      </div>
      {/* 盘心孔 */}
      <div
        aria-hidden
        className="absolute left-1/2 top-1/2 h-[4.6%] w-[4.6%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f4f4f6]"
        style={{ boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.28), 0 1px 2px rgba(0,0,0,0.4)" }}
      />
    </div>
  );
}
