import { useEffect, useRef } from "react";

// 详情物件：拿音乐库（yin-le-qiang）那套——扁平大封套（满幅到边、
// 几乎没厚度，没有盒子感）+ 细密沟槽黑胶（标签用封面图圆形裁切）
// + 唱臂。封面态封套占满、黑胶从右侧探出；黑胶态封套滑走拿掉、
// 黑胶居中放大、唱臂落下。pull 0→1 连续，拖动/轻点都由上层驱动。
// 入场：黑胶从封套后同侧滑出（弹簧，约 1 秒舒缓落位），纯视觉不挡手，
// 一旦开始拖 pull 立刻让位。播放旋转约 54°/秒，起转/停转都缓。

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number) => clamp(v, 0, 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

interface Props {
  artworkUrl: string | null;
  artist: string;
  title: string;
  accent: string;
  /** 0 = 封面（黑胶右侧探出），1 = 黑胶（整盘居中、封套拿走） */
  pull: number;
  /** 黑胶态拖盘转动的角度（屏幕顺时针为正） */
  discRot: number;
  spinning: boolean;
  /** 当前曲目播放进度 0→1，驱动唱臂角度 */
  progress: number;
}

/** 黑胶盘面：细密沟槽、曲目分隔带、双扇反光、封面标签、盘心孔（音乐库 DiscFace） */
function DiscFace({ artworkUrl, title, accent }: { artworkUrl: string | null; title: string; accent: string }) {
  return (
    <div
      className="absolute inset-0 rounded-full"
      style={{
        background:
          "repeating-radial-gradient(circle at 50% 50%, #0e0f12 0 1px, #1d1f25 1px 2.5px)",
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.05)",
        contain: "layout paint",
        transform: "translateZ(0)",
        backfaceVisibility: "hidden",
      }}
    >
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
      <div
        aria-hidden
        className="absolute left-1/2 top-1/2 flex h-[33%] w-[33%] -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-full"
        style={{
          background: accent,
          boxShadow:
            "0 0 0 1px rgba(0,0,0,0.6), 0 0 0 3px rgba(255,255,255,0.05), inset 0 0 0 1px rgba(255,255,255,0.18)",
        }}
      >
        {artworkUrl ? (
          <img src={artworkUrl} alt="" draggable={false} decoding="async" className="h-full w-full object-cover" />
        ) : (
          <span className="px-2 text-center text-[11px] font-semibold text-black/70">{title}</span>
        )}
        <div
          aria-hidden
          className="absolute inset-0 rounded-full"
          style={{
            background: "radial-gradient(circle at 50% 42%, transparent 55%, rgba(0,0,0,0.18) 100%)",
          }}
        />
      </div>
      <div
        aria-hidden
        className="absolute left-1/2 top-1/2 h-[4.6%] w-[4.6%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f4f4f6]"
        style={{ boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.28), 0 1px 2px rgba(0,0,0,0.4)" }}
      />
    </div>
  );
}

/** 唱臂：枢轴底座 + 银色臂管 + 唱头座（音乐库 Player 同款几何） */
function Tonearm({ pull, spinning, progress }: { pull: number; spinning: boolean; progress: number }) {
  const drop = smooth((pull - 0.55) / 0.45);
  const playAngle = lerp(-24, 2, clamp01(progress));
  const angle = spinning ? lerp(-37, playAngle, drop) : lerp(-37, playAngle - 7, drop);
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute right-0 top-0 will-change-transform"
      style={{
        zIndex: 5,
        width: "46%",
        aspectRatio: "1 / 1",
        transformOrigin: "86% 14%",
        transform: `rotate(${angle}deg)`,
        opacity: clamp(drop * 2.2, 0, 1),
      }}
    >
      <div
        aria-hidden
        className="absolute rounded-full"
        style={{
          left: "86%", top: "14%", width: "17%", height: 3,
          transformOrigin: "0 50%", transform: "rotate(-49deg)",
          background: "#3a3b42",
        }}
      >
        <div
          aria-hidden
          className="absolute right-0 top-1/2 rounded-[4px]"
          style={{
            width: 17, height: 14, transform: "translate(70%, -50%)",
            background: "linear-gradient(180deg,#4a4c56 0 30%,#23242b 30% 100%)",
            boxShadow: "0 2px 6px rgba(0,0,0,0.5)",
          }}
        />
      </div>
      <div
        aria-hidden
        className="absolute rounded-full"
        style={{
          left: "86%", top: "14%", width: "75%", height: 4.5,
          transformOrigin: "0 50%", transform: "rotate(131deg)",
          background: "linear-gradient(180deg,#f4f2ec 0%,#c3c6ce 45%,#7c7f89 100%)",
          boxShadow: "0 3px 7px rgba(0,0,0,0.55)",
        }}
      >
        <div
          aria-hidden
          className="absolute right-0 top-1/2"
          style={{ width: 27, height: 9, transform: "translate(88%, -50%) rotate(-22deg)" }}
        >
          <div
            aria-hidden
            className="absolute inset-0 rounded-[3px]"
            style={{
              background: "linear-gradient(180deg,#d6d9e0 0 32%,#33343d 32% 100%)",
              boxShadow: "0 3px 7px rgba(0,0,0,0.6)",
            }}
          />
          <div aria-hidden className="absolute rounded-[2px] bg-[#101116]" style={{ right: 2, top: 8, width: 9, height: 7 }} />
          <div aria-hidden className="absolute bg-[#a9adb8]" style={{ right: 4, top: 15, width: 1.6, height: 6, transform: "rotate(14deg)" }} />
          <div aria-hidden className="absolute rounded-full border border-[#6a6c76]" style={{ left: 3, top: -8, width: 13, height: 8, borderBottom: "none" }} />
        </div>
      </div>
      <div
        aria-hidden
        className="absolute rounded-full"
        style={{
          left: "86%", top: "14%", width: "17.5%", aspectRatio: "1 / 1",
          transform: "translate(-50%, -50%)",
          background: "radial-gradient(circle at 38% 34%, #fdfcf9 0%, #e6e3da 62%, #c6c2b6 100%)",
          boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.35), inset 0 0 0 5px rgba(255,255,255,0.35), 0 4px 12px rgba(0,0,0,0.4)",
        }}
      >
        <div
          aria-hidden
          className="absolute left-1/2 top-1/2 rounded-full"
          style={{
            width: "38%", aspectRatio: "1 / 1", transform: "translate(-50%, -50%)",
            background: "radial-gradient(circle at 38% 32%, #8a8d96, #3f4049 75%)",
            boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,0.7)",
          }}
        />
      </div>
    </div>
  );
}

export function DetailObject(props: Props) {
  const { artworkUrl, title, accent, pull, spinning, progress } = props;
  const entryRef = useRef<HTMLDivElement>(null);
  const sleeveInRef = useRef<HTMLDivElement>(null);
  const spinRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(props);
  stateRef.current = props;
  const animRef = useRef({ entry: 0, entryVel: 0, spin: 0, spinVel: 0, raf: 0, last: 0 });

  // 入场弹簧 + 播放旋转共用一个 rAF；静止即停，spinning 变化时唤醒
  useEffect(() => {
    const anim = animRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) anim.entry = 1;
    const apply = () => {
      const e = smooth(anim.entry);
      if (entryRef.current) {
        entryRef.current.style.transform = `translate3d(${(-38 * (1 - e)).toFixed(2)}%, 0, 0)`;
      }
      if (sleeveInRef.current) {
        const s = 0.965 + 0.035 * e;
        sleeveInRef.current.style.transform = `scale(${s.toFixed(4)})`;
        sleeveInRef.current.style.opacity = String(clamp(anim.entry * 1.9, 0, 1));
      }
      if (spinRef.current) {
        spinRef.current.style.transform = `rotate(${(anim.spin + stateRef.current.discRot).toFixed(2)}deg)`;
      }
    };
    const tick = (now: number) => {
      anim.raf = 0;
      const dt = anim.last ? clamp((now - anim.last) / 1000, 0, 1 / 30) : 1 / 60;
      anim.last = now;
      const st = stateRef.current;
      // 用户一开始拖 pull，入场立刻让位，不跟手打架
      if (st.pull > 0.02) anim.entry = 1;
      if (anim.entry < 1) {
        // 音乐库拿掉包装的弹簧：k=27、阻尼比约 0.95，约 1.1 秒舒缓落位
        let rest = dt;
        while (rest > 0) {
          const step = Math.min(rest, 1 / 60);
          rest -= step;
          const a = 27 * (1 - anim.entry) - 9.9 * anim.entryVel;
          anim.entryVel += a * step;
          anim.entry += anim.entryVel * step;
        }
        if (anim.entry > 0.999 && Math.abs(anim.entryVel) < 0.01) anim.entry = 1;
      }
      const spinTarget = st.spinning && !reduced ? 54 : 0;
      anim.spinVel = lerp(anim.spinVel, spinTarget, 1 - Math.exp(-dt * 1.15));
      anim.spin = (anim.spin + anim.spinVel * dt) % 360;
      apply();
      if (anim.entry < 1 || st.spinning || Math.abs(anim.spinVel) > 0.5) {
        anim.raf = requestAnimationFrame(tick);
      } else {
        anim.last = 0;
      }
    };
    const wake = () => {
      if (!anim.raf) {
        anim.last = 0;
        anim.raf = requestAnimationFrame(tick);
      }
    };
    apply();
    wake();
    return () => {
      if (anim.raf) cancelAnimationFrame(anim.raf);
      anim.raf = 0;
    };
  }, [spinning]);

  // 拖盘转动时若 rAF 已停，直接把角度写上（不重启动画环）
  useEffect(() => {
    const anim = animRef.current;
    if (!anim.raf && spinRef.current) {
      spinRef.current.style.transform = `rotate(${(anim.spin + props.discRot).toFixed(2)}deg)`;
    }
  }, [props.discRot]);

  const p = clamp01(pull);
  // 弹簧末端过冲（pull 略超 0/1）不钳死：按 0.35 倍继续走一小截再沉回，
  // 落位有重量感而不是撞墙停住
  const over = (pull - p) * 0.35;
  const remove = smooth((p - 0.32) / 0.68) + over; // 封套被拿走
  const discMove = smooth(p) + over; // 黑胶居中放大

  return (
    <div className="absolute inset-0 flex items-center justify-center [container-type:size]" aria-hidden>
      <div className="relative aspect-[1.06] w-[min(97cqw,106cqh,620px)]">
        {/* 黑胶：封面态在封套后右侧探出，黑胶态居中放大到近满幅 */}
        <div
          className="absolute left-[28%] top-1/2 aspect-square w-[70%] rounded-full will-change-transform"
          style={{
            zIndex: 3,
            boxShadow: "0 28px 52px rgba(0,0,0,0.55)",
            transform: `translate3d(${(-18.6 * discMove).toFixed(2)}%, calc(-50% - ${(1.6 * discMove).toFixed(2)}%), 0) scale(${(1 + 0.257 * discMove).toFixed(4)})`,
          }}
        >
          <div ref={entryRef} className="absolute inset-0 will-change-transform">
            <div ref={spinRef} className="absolute inset-0 rounded-full will-change-transform">
              <DiscFace artworkUrl={artworkUrl} title={title} accent={accent} />
            </div>
          </div>
        </div>
        {/* 封套：扁平大封面满幅，黑胶态向左滑走拿掉 */}
        <div
          className="absolute left-[2%] top-1/2 aspect-square w-[76%] will-change-transform"
          style={{
            zIndex: remove > 0.55 ? 1 : 4,
            transform: `translate3d(${(-118 * remove).toFixed(2)}%, calc(-50% + ${(7 * remove).toFixed(2)}%), 0) rotate(${(-9 * remove).toFixed(2)}deg) scale(${(1 - 0.07 * remove).toFixed(4)})`,
            opacity: clamp01(1 - remove),
          }}
        >
          <div ref={sleeveInRef} className="absolute inset-0 will-change-transform">
            <div
              className="absolute inset-0 overflow-hidden rounded-[4px]"
              style={{ boxShadow: "0 26px 48px rgba(0,0,0,0.5), inset 0 0 0 1px rgba(255,255,255,0.08)" }}
            >
              <div aria-hidden className="absolute inset-0" style={{ background: accent }} />
              {artworkUrl ? (
                <img
                  src={artworkUrl}
                  alt={`《${title}》专辑封面`}
                  draggable={false}
                  decoding="async"
                  fetchPriority="high"
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <span className="absolute inset-0 flex items-center justify-center px-8 text-center font-serif-cn text-3xl font-bold text-black/70">
                  {title}
                </span>
              )}
              {/* 哑光纸面柔光，不画线 */}
              <div
                aria-hidden
                className="absolute inset-0"
                style={{
                  background:
                    "radial-gradient(58% 46% at 38% 26%, rgba(255,250,238,0.10), rgba(255,250,238,0) 62%), linear-gradient(115deg, rgba(255,250,238,0.05) 0%, rgba(255,250,238,0.012) 34%, rgba(255,250,238,0) 55%)",
                }}
              />
            </div>
          </div>
        </div>
        <Tonearm pull={p} spinning={spinning} progress={progress} />
      </div>
    </div>
  );
}
