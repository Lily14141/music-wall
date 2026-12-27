// 播放器呈现（三模块共用）：点封面进入。
//
// 打开是「拿掉包装」：封套与黑胶一起出现，黑胶先从封套右侧
// 缓缓滑出（摩擦声同步），随后封套被拿走，只留黑胶放大居中，
// 整段舒缓约 1.1 秒。关闭时原路装回，无声、更快。
// 详情里左右划切换专辑：直接用目标专辑的黑胶滑入中央，
// 当前盘同时滑出，两盘一进一出无缝衔接，不重走拿包装。
// 下方歌曲栏跟随做入场退场：旧内容随盘滑出淡出（列表比
// 控制区滑得更远，带层次），落点换辑后新内容从同侧滑入
// 淡入，弹簧驱动，与黑胶过渡同步，不跳切。
// 界面固定一屏不整页拖动：顶部返回与专辑信息直接融在背景
// 供色光晕里（无栏无框），下方歌曲栏是完整的圆角四边形
// 方框占满剩余高度，歌曲挑选只在方框内滚动，长合辑增量渲染。
//
// 音频：iTunes/Deezer 30 秒、OTOTOY 45 秒试听，网易云外链为全曲，点曲目/播放才播；
// 无试听的专辑进度按真实曲长模拟推进。播放模式三档：列表
// （顺序播到尾停）/ 循环（单曲循环）/ 随机（不重复洗牌：
// 一轮内播过的不再抽，全部过一轮才重新洗牌加入，上一首
// 按本轮已播顺序回退），
// 点模式钮循环切换，图标翻转+彩环+浮动标签，黑胶轻转一下。
// 播放时黑胶慢转（约 6 秒一圈），落针有声。
// 其余操作无音效（只留翻箱/包装/落针三声）。

import { useEffect, useRef, useState } from "react";
import { fmtTime, type Album } from "./data";
import { DiscFace, SleeveFace, clamp, lerp, reducedMotion, smooth, springStep } from "./shared";
import { sfxNeedle, sfxVinylSlide } from "./sound";
import { warmCovers } from "./coverCache";

type PlayMode = "list" | "loop" | "shuffle";
const MODES: { key: PlayMode; label: string }[] = [
  { key: "list", label: "列表播放" },
  { key: "loop", label: "单曲循环" },
  { key: "shuffle", label: "随机播放" },
];

function loadMode(): PlayMode {
  try {
    const v = localStorage.getItem("yin-le-qiang-play-mode");
    return v === "loop" || v === "shuffle" ? v : "list";
  } catch {
    return "list";
  }
}

function ModeIcon({ mode, size = 20 }: { mode: PlayMode; size?: number }) {
  const common = {
    width: size, height: size, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const, "aria-hidden": true,
  };
  if (mode === "loop") {
    return (
      <svg {...common}>
        <path d="M20.5 12a8.5 8.5 0 1 1-2.5-6" />
        <path d="M20.8 2.8v4.4h-4.4" />
        <text x="12" y="15.6" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="currentColor" stroke="none">1</text>
      </svg>
    );
  }
  if (mode === "shuffle") {
    return (
      <svg {...common}>
        <path d="M16 3.5h4.5V8" />
        <path d="M4 20L20.5 3.5" />
        <path d="M20.5 16v4.5H16" />
        <path d="M14.5 14.5L20.5 20.5" />
        <path d="M4 4l5 5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M8.5 6h11M8.5 12h11M8.5 18h7" />
      <path d="M3.8 4.8v4.4l3.8-2.2z" fill="currentColor" stroke="none" />
      <circle cx="5.2" cy="12" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="5.2" cy="18" r="1.15" fill="currentColor" stroke="none" />
    </svg>
  );
}


/** Deezer preview 签名 15 分钟过期：存 track id，JSONP 现取（官方 output=jsonp）。
 *  打开专辑时预取缓存，点播同步 play()，避免异步取链后被自动播放策略拦截。 */
const dzCache = new Map<string, { url: string; at: number }>();
const dzPending = new Map<string, Promise<string | null>>();
function resolveDeezerPreview(id: string): Promise<string | null> {
  const hit = dzCache.get(id);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return Promise.resolve(hit.url);
  const pend = dzPending.get(id);
  if (pend) return pend;
  const task = new Promise<string | null>((resolve) => {
    const cb = `__dz_${id}_${Math.random().toString(36).slice(2, 8)}`;
    const script = document.createElement("script");
    const timer = window.setTimeout(() => { cleanup(); resolve(null); }, 8000);
    const cleanup = () => {
      window.clearTimeout(timer);
      delete (window as unknown as Record<string, unknown>)[cb];
      script.remove();
    };
    (window as unknown as Record<string, unknown>)[cb] = (data: { preview?: string }) => {
      cleanup();
      if (data?.preview) dzCache.set(id, { url: data.preview, at: Date.now() });
      resolve(data?.preview || null);
    };
    script.onerror = () => { cleanup(); resolve(null); };
    script.src = `https://api.deezer.com/track/${id}?output=jsonp&callback=${cb}`;
    document.head.appendChild(script);
  });
  dzPending.set(id, task);
  void task.finally(() => dzPending.delete(id));
  return task;
}

export function Player({
  albums,
  index,
  onIndexChange,
  onClose,
}: {
  albums: Album[];
  index: number;
  onIndexChange: (i: number) => void;
  onClose: () => void;
}) {
  const album = albums[clamp(index, 0, albums.length - 1)] ?? albums[0]!;
  const prevAlbum = albums[index - 1];
  const nextAlbum = albums[index + 1];

  const [trackIdx, setTrackIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [closing, setClosing] = useState(false);
  const [previewDur, setPreviewDur] = useState<number | null>(null);
  const [mode, setMode] = useState<PlayMode>(loadMode);
  const [toastKey, setToastKey] = useState(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  // 随机不重复洗牌：一轮内播过的不再纳入抽取，全部过一轮
  // 才重新洗牌加入。bag 为本轮还没播的曲目（已洗牌队列），
  // history/pos 为本轮已播顺序（上一首回退、下一首先沿原
  // 顺序前进，走完才继续从 bag 抽）。
  const shuffleRef = useRef<{
    slug: string;
    len: number;
    bag: number[];
    history: number[];
    pos: number;
  } | null>(null);
  // 长合辑曲目增量渲染，避免一次挂几百行
  const [listLimit, setListLimit] = useState(60);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const sleeveRef = useRef<HTMLDivElement | null>(null);
  const discRef = useRef<HTMLDivElement | null>(null);
  const spinRef = useRef<HTMLDivElement | null>(null);
  const armRef = useRef<HTMLDivElement | null>(null);
  const prevRef = useRef<HTMLDivElement | null>(null);
  const nextRef = useRef<HTMLDivElement | null>(null);
  const prevSpinRef = useRef<HTMLDivElement | null>(null);
  const nextSpinRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  /** 舞台宽缓存：逐帧读 clientWidth 会在样式写入后强制同步布局 */
  const stageWRef = useRef(360);
  const wasSettledRef = useRef(false);
  /** 静止停 rAF 后的唤醒口（任意按下/按键/播放都先唤醒） */
  const wakeRef = useRef<() => void>(() => {});
  const lastElapsedTextRef = useRef("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const infoRef = useRef<HTMLDivElement | null>(null);
  const listWrapRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const advanceRef = useRef<(dir: 1 | -1, auto?: boolean) => void>(() => {});

  const stateRef = useRef({
    lift: 0,
    liftVel: 0,
    spin: 0,
    spinVel: 0,
    elapsed: 0,
    duration: 0, // 当前进度总长：试听为 preview 时长，无试听为曲长
    trackIdx: 0,
    playing: false,
    closing: false,
    scrubbing: false,
    dragX: 0,
    switchX: 0,
    switchVel: 0,
    switchTarget: 0,
    switching: 0, // 0 无，±1 正在滑出
    enter: 1, // 新内容入场进度 0→1（弹簧），1 为静止
    enterVel: 0,
    enterDir: 1, // 入场方向：与切换方向同侧滑入
    unwrapPlayed: false,
    needlePlayed: false,
    audioKey: "", // 当前 audio.src 对应的 slug:track
  });
  const albumRef = useRef(album);
  albumRef.current = album;
  const indexRef = useRef(index);
  indexRef.current = index;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;

  const track = album.tracks[trackIdx] ?? album.tracks[0] ?? { title: album.title, artist: album.artist, sec: 0 };
  const previewUrl = track.preview;

  // 打开/切到专辑即预热同源代理边缘缓存（皇牌空战等整张 dz 源），点播零等待
  useEffect(() => {
    for (const t of album.tracks) {
      if (t.preview?.startsWith("/dz/")) {
        void fetch(t.preview, { method: "HEAD" }).catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [album.slug]);

  const getAudio = () => {
    if (!audioRef.current) {
      const a = new Audio();
      a.preload = "auto";
      a.addEventListener("loadedmetadata", () => {
        if (Number.isFinite(a.duration) && a.duration > 0) {
          stateRef.current.duration = a.duration;
          setPreviewDur(a.duration);
        }
      });
      a.addEventListener("ended", () => {
        // 播完按模式推进：循环重播 / 随机下一首 / 列表顺序
        advanceRef.current(1, true);
      });
      a.addEventListener("error", () => {
        // /dz/ 代理失败有 JSONP 回退，别先把播放态打掉
        if (a.src.includes("/dz/")) return;
        stateRef.current.playing = false;
        setPlaying(false);
      });
      audioRef.current = a;
    }
    return audioRef.current;
  };

  const stopAudio = () => {
    const a = audioRef.current;
    if (a) {
      a.pause();
      a.removeAttribute("src");
      a.load();
    }
    stateRef.current.audioKey = "";
  };

  /** 洗一副牌：全部曲目下标随机排（可排除当前曲）。 */
  const shuffledIndices = (len: number, exclude = -1): number[] => {
    const out: number[] = [];
    for (let i = 0; i < len; i++) if (i !== exclude) out.push(i);
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };

  /** 开新一轮随机：当前曲算本轮第一首，其余洗牌待抽。 */
  const initShuffle = (alb: Album, cur: number) => {
    shuffleRef.current = {
      slug: alb.slug,
      len: alb.tracks.length,
      bag: shuffledIndices(alb.tracks.length, cur),
      history: [cur],
      pos: 0,
    };
    return shuffleRef.current;
  };

  /** 随机状态与当前专辑对不上（刚打开/切辑）时以当前曲开一轮。 */
  const ensureShuffle = (alb: Album, cur: number) => {
    const s = shuffleRef.current;
    if (!s || s.slug !== alb.slug || s.len !== alb.tracks.length) {
      return initShuffle(alb, cur);
    }
    return s;
  };

  /** 点曲目/上下首：切到该曲并播放（有试听播试听，无试听模拟进度）。 */
  const playTrack = (i: number) => {
    const alb = albumRef.current;
    if (alb.tracks.length === 0) return;
    const idx = clamp(i, 0, alb.tracks.length - 1);
    if (modeRef.current === "shuffle") {
      // 手动点播也算本轮播过：从待抽牌里拿掉，本轮不再随机到；
      // 随机推进已先记好 history（当前位置即该曲）则不重复记。
      const s = ensureShuffle(alb, idx);
      if (s.history[s.pos] !== idx) {
        s.bag = s.bag.filter((n) => n !== idx);
        s.history = s.history.slice(0, s.pos + 1);
        s.history.push(idx);
        s.pos = s.history.length - 1;
      }
    }
    const st = stateRef.current;
    st.trackIdx = idx;
    st.elapsed = 0;
    st.needlePlayed = false;
    setTrackIdx(idx);
    const url = alb.tracks[idx]?.preview;
    if (url) {
      const a = getAudio();
      const key = `${alb.slug}:${idx}`;
      st.duration = alb.tracks[idx]?.previewSec ?? 30;
      st.playing = true;
      setPlaying(true);
      const start = (src: string) => {
        if (stateRef.current.audioKey !== key) return; // 已切走
        a.src = src;
        a.currentTime = 0;
        a.play().catch(() => {
          st.playing = false;
          setPlaying(false);
        });
      };
      if (st.audioKey !== key) {
        st.audioKey = key;
        setPreviewDur(null);
        if (url.startsWith("/dz/")) {
          // 同源代理同步起播；代理失败（本地预览无 worker 等）
          // 再回退 JSONP 现取签名链直连 dzcdn
          const dzId = url.slice(4);
          const onErr = () => {
            a.removeEventListener("error", onErr);
            if (stateRef.current.audioKey !== key) return;
            resolveDeezerPreview(dzId).then((src) => {
              if (src) start(src);
              else if (stateRef.current.audioKey === key) {
                st.playing = false;
                setPlaying(false);
              }
            });
          };
          a.addEventListener("error", onErr, { once: true });
          start(url);
        } else {
          start(url);
        }
      } else {
        a.currentTime = 0;
        a.play().catch(() => {
          st.playing = false;
          setPlaying(false);
        });
      }
    } else {
      stopAudio();
      st.duration = alb.tracks[idx]?.sec ?? 0;
      setPreviewDur(null);
      st.playing = true;
      setPlaying(true);
    }
  };

  const togglePlay = () => {
    const st = stateRef.current;
    if (st.playing) {
      audioRef.current?.pause();
      st.playing = false;
      st.needlePlayed = false;
      setPlaying(false);
      return;
    }
    const alb = albumRef.current;
    const url = alb.tracks[st.trackIdx]?.preview;
    const a = audioRef.current;
    // 试听暂停后继续：同一曲、未播完则 resume
    if (url && a && st.audioKey === `${alb.slug}:${st.trackIdx}` && !a.ended && a.currentTime > 0) {
      st.playing = true;
      setPlaying(true);
      a.play().catch(() => {
        st.playing = false;
        setPlaying(false);
      });
      return;
    }
    // 无试听模拟：播完后重播本曲
    if (!url && st.duration > 0 && st.elapsed >= st.duration - 0.05) st.elapsed = 0;
    if (!url && st.elapsed > 0) {
      st.playing = true;
      setPlaying(true);
      return;
    }
    playTrack(st.trackIdx);
  };

  /** 上/下一首与播完自动推进共用：按当前模式决定去向。 */
  const advance = (dir: 1 | -1, auto = false) => {
    const alb = albumRef.current;
    const len = alb.tracks.length;
    if (len === 0) return;
    const cur = stateRef.current.trackIdx;
    if (auto && modeRef.current === "loop") {
      playTrack(cur);
      return;
    }
    if (modeRef.current === "shuffle" && len > 1) {
      const s = ensureShuffle(alb, cur);
      if (dir < 0) {
        // 上一首：按本轮已播顺序回退，不重新随机
        if (s.pos > 0) {
          s.pos -= 1;
          playTrack(s.history[s.pos]!);
        }
        return;
      }
      // 回退过再前进：先沿本轮原顺序走回去，走完才抽新牌
      if (s.pos < s.history.length - 1) {
        s.pos += 1;
        playTrack(s.history[s.pos]!);
        return;
      }
      if (s.bag.length === 0) {
        // 一轮全部播完：全部重新洗牌加入新一轮，
        // 只避开新一轮第一首与上一轮最后一首相同（连播同一首）
        s.bag = shuffledIndices(len);
        if (s.bag[0] === cur) [s.bag[0], s.bag[1]] = [s.bag[1]!, s.bag[0]!];
        s.history = [cur];
        s.pos = 0;
      }
      const nxt = s.bag.shift()!;
      s.history.push(nxt);
      s.pos = s.history.length - 1;
      playTrack(nxt);
      return;
    }
    const nxt = cur + dir;
    if (nxt < 0 || nxt >= len) {
      if (auto) {
        stateRef.current.playing = false;
        stateRef.current.needlePlayed = false;
        setPlaying(false);
      } else if (modeRef.current === "loop") {
        playTrack(dir > 0 ? 0 : len - 1);
      }
      return;
    }
    playTrack(nxt);
  };
  advanceRef.current = advance;

  const cycleMode = () => {
    const order: PlayMode[] = ["list", "loop", "shuffle"];
    const next = order[(order.indexOf(mode) + 1) % order.length]!;
    // 切进随机以当前曲开新一轮：其余全部洗牌，播过的不再抽
    if (next === "shuffle") {
      initShuffle(albumRef.current, stateRef.current.trackIdx);
    }
    setMode(next);
    modeRef.current = next;
    try {
      localStorage.setItem("yin-le-qiang-play-mode", next);
    } catch {
      /* 忽略 */
    }
    setToastKey((k) => k + 1);
    // 黑胶轻轻一转，像拨了一下唱片
    if (!reducedMotion()) stateRef.current.spinVel += 115;
  };

  const requestClose = () => {
    const st = stateRef.current;
    if (st.closing) return;
    st.closing = true;
    st.playing = false;
    st.needlePlayed = false;
    stopAudio();
    setClosing(true);
    setPlaying(false);
  };

  // 两盘间距（占舞台宽比例）：目标盘滑到中央时当前盘正好滑出，
  // 落点与换辑后的静止位重合，切换无跳变。
  const DISC_SPACING = 0.94;
  const commitSwitch = (dir: 1 | -1, vel = 0) => {
    const st = stateRef.current;
    if (st.closing || st.switching !== 0) return;
    const target = indexRef.current + dir;
    if (target < 0 || target >= albums.length) return;
    const w = stageRef.current?.clientWidth ?? 360;
    st.switching = dir;
    st.switchTarget = -dir * w * DISC_SPACING;
    st.switchVel = clamp(vel, -2400, 2400); // 承接手指速度，不顿挫
    st.dragX = 0;
    stopAudio();
    st.playing = false;
    setPlaying(false);
  };

  // 切换专辑后回到第一首、暂停待播
  const prevIndexRef = useRef(index);
  useEffect(() => {
    if (prevIndexRef.current === index) return;
    prevIndexRef.current = index;
    const st = stateRef.current;
    st.trackIdx = 0;
    st.elapsed = 0;
    st.duration = albumRef.current.tracks[0]?.preview
      ? (albumRef.current.tracks[0]?.previewSec ?? 30)
      : (albumRef.current.tracks[0]?.sec ?? 0);
    st.playing = false;
    st.needlePlayed = false;
    setTrackIdx(0);
    setPlaying(false);
    setPreviewDur(null);
    setListLimit(60);
    // 切辑后随机重新开一轮（第一首算本轮已播）
    if (modeRef.current === "shuffle") initShuffle(albumRef.current, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      stageWRef.current = stage.clientWidth || 360;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  // 邻居黑胶封面提前解码进缓存：左右划时盘面直接合成，不现解大图卡帧
  useEffect(() => {
    warmCovers(
      [albums[index - 1]?.cover, albums[index + 1]?.cover, albums[index - 2]?.cover, albums[index + 2]?.cover],
      { decode: true, now: true },
    );
  }, [albums, index]);

  const scrollIndexRef = useRef(index);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (scrollIndexRef.current !== index) {
      // 切辑：新列表入场前瞬间归零，不平滑滚动跟入场打架
      scrollIndexRef.current = index;
      list.scrollTop = 0;
      return;
    }
    const row = list.children[trackIdx] as HTMLElement | undefined;
    if (row) {
      const top = row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2;
      list.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }
  }, [trackIdx, index]);

  useEffect(() => {
    stateRef.current.duration = albumRef.current.tracks[0]?.preview
      ? (albumRef.current.tracks[0]?.previewSec ?? 30)
      : (albumRef.current.tracks[0]?.sec ?? 0);
    const onKey = (ev: KeyboardEvent) => {
      wakeRef.current();
      if (ev.key === "Escape") requestClose();
      else if (ev.key === " ") {
        ev.preventDefault();
        togglePlay();
      } else if (ev.key === "ArrowRight") commitSwitch(1);
      else if (ev.key === "ArrowLeft") commitSwitch(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      stopAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const reduced = reducedMotion();
    let raf = 0;
    let idleTimer = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = 0;
      const frameDt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      const st = stateRef.current;
      const alb = albumRef.current;

      let dt = frameDt;
      while (dt > 0) {
        const step = Math.min(dt, 1 / 60);
        dt -= step;
        // 拿掉包装：放慢舒缓，整段约 1.1 秒（阻尼比约 0.95
        // 无过冲，滑出与拿走两段都看得清）；关闭仍更快
        [st.lift, st.liftVel] = springStep(
          st.lift, st.liftVel, st.closing ? 0 : 1,
          reduced ? 300 : st.closing ? 64 : 27,
          reduced ? 36 : st.closing ? 15.2 : 9.9, step,
        );
        [st.switchX, st.switchVel] = springStep(
          st.switchX, st.switchVel, st.switchTarget, 110, 21, step,
        );
        // 新内容入场弹簧：干脆落位，约 0.35 秒
        [st.enter, st.enterVel] = springStep(
          st.enter, st.enterVel, 1, reduced ? 600 : 150, reduced ? 48 : 24, step,
        );
      }
      if (st.closing && st.lift < 0.035 && Math.abs(st.liftVel) < 0.08) {
        onCloseRef.current();
        return;
      }
      // 黑胶开始从封套滑出的那一刻出摩擦声，与滑出同步；关闭无声
      if (!st.closing && !st.unwrapPlayed && st.lift > 0.02) {
        st.unwrapPlayed = true;
        sfxVinylSlide();
      }
      // 目标盘滑到中央（与静止位重合）→ 换专辑，位置清零无跳变
      if (st.switching !== 0 && Math.abs(st.switchX - st.switchTarget) < 3) {
        const dir = st.switching;
        st.switching = 0;
        st.switchX = 0;
        st.switchVel = 0;
        st.switchTarget = 0;
        st.needlePlayed = false;
        // 旧内容此刻已滑出淡到近乎不见，换辑后新内容从同侧滑入
        st.enter = 0;
        st.enterVel = 0;
        st.enterDir = dir;
        onIndexChangeRef.current(indexRef.current + dir);
      }

      const cur = alb.tracks[st.trackIdx];
      const hasPreview = Boolean(alb.tracks[st.trackIdx]?.preview);
      if (hasPreview) {
        const a = audioRef.current;
        if (a && st.audioKey === `${alb.slug}:${st.trackIdx}`) {
          st.elapsed = a.currentTime;
          if (Number.isFinite(a.duration) && a.duration > 0) st.duration = a.duration;
        }
      } else if (st.playing && !st.scrubbing && cur && st.lift > 0.8 && st.switching === 0) {
        // 无试听：按真实曲长模拟，播完即停
        st.elapsed += frameDt;
        if (st.elapsed >= cur.sec) {
          st.elapsed = cur.sec;
          advanceRef.current(1, true);
        }
      }

      // 黑胶慢转：约 54°/秒（6.7 秒一圈），起转/停转都缓
      const spinTarget = st.playing && st.lift > 0.75 && !reduced ? 54 : 0;
      st.spinVel = lerp(st.spinVel, spinTarget, 1 - Math.exp(-frameDt * 1.15));
      st.spin = (st.spin + st.spinVel * frameDt) % 360;

      // 完全静止（打开完成、未播放、无拖动/切换、盘停转）时
      // 跳过整段 DOM 写入，只留一帧收尾，避免空转重绘
      const settled =
        !st.closing &&
        st.lift > 0.999 &&
        Math.abs(st.liftVel) < 0.01 &&
        st.switchX === 0 &&
        st.dragX === 0 &&
        st.enter > 0.999 &&
        !st.playing &&
        !st.scrubbing &&
        st.spinVel < 0.5;
      if (settled && wasSettledRef.current) {
        // 完全静止：停 rAF，只留 300ms 慢轮询兜底（交互会主动唤醒）
        idleTimer = window.setTimeout(() => {
          last = performance.now();
          raf = requestAnimationFrame(tick);
        }, 300);
        return;
      }
      wasSettledRef.current = settled;

      // —— 直写 DOM ——
      const lift = clamp(st.lift, 0, 1.04);
      const out = smooth(clamp(lift / 0.46, 0, 1)); // 黑胶滑出封套
      const remove = smooth(clamp((lift - 0.5) / 0.48, 0, 1)); // 包装被拿走
      const offsetX = st.dragX + st.switchX;
      const stageW = stageWRef.current;
      if (rootRef.current) {
        rootRef.current.style.opacity = String(clamp(lift * 1.9, 0, 1));
      }
      if (stageRef.current) {
        const enter = 0.94 + 0.06 * smooth(clamp(lift, 0, 1));
        stageRef.current.style.transform =
          `translate3d(${offsetX}px, 0, 0) scale(${enter})`;
      }
      // 切换进度：0 静止，1 目标盘到达中央
      const spacing = stageW * DISC_SPACING;
      const switchP = clamp(Math.abs(offsetX) / spacing, 0, 1);
      // 下方歌曲栏入场退场，与黑胶同步：退场随盘滑出、淡到近乎
      // 不见（落点换辑不跳切），入场新内容从同侧滑入淡入。
      // 列表比控制区滑得更远，带一点层次；只动 transform/opacity。
      const exitFade = 1 - 0.98 * smooth(clamp(switchP / 0.8, 0, 1));
      const enterE = smooth(clamp(st.enter, 0, 1));
      const contentOpacity = clamp(exitFade * clamp(st.enter * 1.7, 0, 1), 0, 1);
      const enterShift = (1 - enterE) * st.enterDir;
      const contentBusy = switchP > 0.04 || st.enter < 0.65;
      if (infoRef.current) {
        infoRef.current.style.opacity = String(contentOpacity);
        infoRef.current.style.transform =
          `translate3d(${offsetX * 0.38 + enterShift * 44}px, 0, 0)`;
        infoRef.current.style.pointerEvents = contentBusy ? "none" : "";
      }
      if (listWrapRef.current) {
        listWrapRef.current.style.opacity = String(contentOpacity);
        listWrapRef.current.style.transform =
          `translate3d(${offsetX * 0.55 + enterShift * 76}px, ${(1 - enterE) * 6}px, 0)`;
        listWrapRef.current.style.pointerEvents = contentBusy ? "none" : "";
      }
      if (headerRef.current) {
        headerRef.current.style.opacity = String(contentOpacity);
        headerRef.current.style.transform =
          `translate3d(${offsetX * 0.4 + enterShift * 36}px, 0, 0)`;
      }
      if (sleeveRef.current) {
        sleeveRef.current.style.transform =
          `translate3d(${-118 * remove}%, calc(-50% + ${7 * remove}%), 0) ` +
          `rotate(${-9 * remove}deg) scale(${1 - 0.07 * remove})`;
        sleeveRef.current.style.opacity = String(1 - remove);
        sleeveRef.current.style.zIndex = out > 0.35 ? "1" : "2";
      }
      if (discRef.current) {
        const x = 40 * out * (1 - remove);
        const scale = lerp(0.97, 1.09, remove) * (1 - 0.05 * switchP);
        discRef.current.style.transform =
          `translate3d(${x}%, calc(-50% - ${2.5 * remove}%), 0) scale(${scale})`;
        discRef.current.style.zIndex = "3";
      }
      if (spinRef.current) {
        spinRef.current.style.transform = `rotate(${st.spin}deg)`;
      }
      // 目标专辑的黑胶：在舞台内与当前盘同几何、隔一个间距，
      // 随拖动/弹簧滑入中央，落点即静止位；同速旋转、由小放大。
      const neighborDisc = (
        el: HTMLDivElement | null,
        spinEl: HTMLDivElement | null,
        side: 1 | -1,
      ) => {
        if (!el) return;
        const show = clamp((side * -offsetX) / spacing, 0, 1);
        el.style.opacity = String(clamp(show * 2.4, 0, 1));
        el.style.transform =
          `translate3d(${side * spacing}px, calc(-50% - 2.5%), 0) ` +
          `scale(${lerp(0.92, 1.09, show)})`;
        if (spinEl) spinEl.style.transform = `rotate(${st.spin}deg)`;
      };
      neighborDisc(prevRef.current, prevSpinRef.current, -1);
      neighborDisc(nextRef.current, nextSpinRef.current, 1);
      const duration = st.duration > 0 ? st.duration : (cur?.sec ?? 0);
      const progress = duration > 0 ? clamp(st.elapsed / duration, 0, 1) : 0;
      if (armRef.current) {
        const drop = smooth(clamp((lift - 0.68) / 0.3, 0, 1)) * clamp(1 - switchP * 1.8, 0, 1);
        if (drop > 0.85 && st.playing && !st.needlePlayed) {
          st.needlePlayed = true;
          sfxNeedle();
        }
        const playAngle = lerp(-24, 2, progress);
        const angle = st.playing || st.scrubbing
          ? lerp(-37, playAngle, drop)
          : lerp(-37, playAngle - 7, drop);
        armRef.current.style.transform = `rotate(${angle}deg)`;
        armRef.current.style.opacity = String(clamp(drop * 2.2, 0, 1));
      }
      const progressPct = `${(progress * 100).toFixed(1)}%`;
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${progress.toFixed(4)})`;
      }
      if (knobRef.current && knobRef.current.style.left !== progressPct) {
        knobRef.current.style.left = progressPct;
      }
      const elapsedText = fmtTime(st.elapsed);
      if (elapsedRef.current && lastElapsedTextRef.current !== elapsedText) {
        lastElapsedTextRef.current = elapsedText;
        elapsedRef.current.textContent = elapsedText;
      }
      raf = requestAnimationFrame(tick);
    };
    wakeRef.current = () => {
      if (idleTimer) {
        window.clearTimeout(idleTimer);
        idleTimer = 0;
      }
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      if (idleTimer) window.clearTimeout(idleTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const seekTo = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const ratio = clamp((clientX - r.left) / r.width, 0, 1);
    const st = stateRef.current;
    const alb = albumRef.current;
    const duration = st.duration > 0 ? st.duration : (alb.tracks[st.trackIdx]?.sec ?? 0);
    st.elapsed = ratio * duration;
    const a = audioRef.current;
    if (a && st.audioKey === `${alb.slug}:${st.trackIdx}` && Number.isFinite(a.duration)) {
      a.currentTime = ratio * a.duration;
    }
  };

  // 左右划切换专辑（盘面区域）
  const swipeRef = useRef<{
    id: number; startX: number; startY: number; active: boolean;
    samples: { x: number; t: number }[];
  } | null>(null);
  const onSwipeDown = (ev: React.PointerEvent) => {
    if (swipeRef.current || stateRef.current.closing || stateRef.current.lift < 0.85) return;
    swipeRef.current = {
      id: ev.pointerId, startX: ev.clientX, startY: ev.clientY,
      active: false, samples: [{ x: ev.clientX, t: performance.now() }],
    };
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
  };
  const onSwipeMove = (ev: React.PointerEvent) => {
    const p = swipeRef.current;
    if (!p || p.id !== ev.pointerId) return;
    const now = performance.now();
    p.samples.push({ x: ev.clientX, t: now });
    while (p.samples.length > 2 && now - (p.samples[0]?.t ?? now) > 110) p.samples.shift();
    const dx = ev.clientX - p.startX;
    const dy = ev.clientY - p.startY;
    if (!p.active && Math.abs(dx) > 9 && Math.abs(dx) >= Math.abs(dy) * 0.8) p.active = true;
    if (p.active) {
      const st = stateRef.current;
      const atEdge = (dx > 0 && !prevAlbum) || (dx < 0 && !nextAlbum);
      st.dragX = atEdge ? dx * 0.32 : dx;
    }
  };
  const onSwipeUp = (ev: React.PointerEvent, cancelled: boolean) => {
    const p = swipeRef.current;
    if (!p || p.id !== ev.pointerId) return;
    swipeRef.current = null;
    const st = stateRef.current;
    if (!p.active || cancelled) {
      st.dragX = 0;
      return;
    }
    const first = p.samples[0];
    const lastS = p.samples[p.samples.length - 1];
    const vel = first && lastS && lastS.t - first.t >= 16
      ? ((lastS.x - first.x) / (lastS.t - first.t)) * 1000
      : 0;
    const dx = st.dragX;
    st.dragX = 0;
    if ((dx < -68 || vel < -520) && nextAlbum) {
      st.switchX = dx;
      commitSwitch(1, vel);
    } else if ((dx > 68 || vel > 520) && prevAlbum) {
      st.switchX = dx;
      commitSwitch(-1, vel);
    } else {
      st.switchX = dx;
      st.switchTarget = 0;
      st.switchVel = vel;
    }
  };

  const totalLabel = previewUrl ? fmtTime(previewDur ?? track.previewSec ?? 30) : fmtTime(track.sec);
  // 随机模式上一首只回退本轮已播顺序，本轮还没上一首时置灰
  const shuffleState = shuffleRef.current;
  const shuffleCanPrev =
    shuffleState != null && shuffleState.slug === album.slug && shuffleState.pos > 0;

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`播放器：《${album.title}》`}
      className="absolute inset-0 z-50 flex flex-col overflow-hidden bg-[var(--bg)] opacity-0"
      onPointerDownCapture={() => wakeRef.current()}
      onKeyDownCapture={() => wakeRef.current()}
    >
      {/* 供色光晕铺满背景，顶部与盘面都融在里面，没有色带边界 */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div
          key={album.slug}
          className="glow-in absolute inset-0"
          style={{
            background:
              `radial-gradient(ellipse 90% 52% at 50% 16%, ${album.color}30 0%, transparent 68%), ` +
              `radial-gradient(ellipse 70% 40% at 50% 42%, ${album.color}1f 0%, transparent 70%)`,
          }}
        />
      </div>

      {/* 顶部：返回与专辑信息直接融进背景，无栏无框无影 */}
      <div className="relative z-20 flex shrink-0 items-center gap-3 px-4 pt-safe">
        <button
          type="button"
          aria-label="关闭播放器"
          onClick={requestClose}
          className="mt-1 flex h-10 w-10 items-center justify-center rounded-full text-[var(--text)]/70 transition active:scale-90 active:bg-black/[0.05]"
        >
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path d="M5 9l7 7 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <div ref={headerRef} className="mt-1 min-w-0 flex-1 text-center will-change-transform">
          <p className="truncate text-[15px] font-semibold leading-tight">{album.title}</p>
          <p className="truncate text-[12px] leading-tight text-[var(--dim)]">
            {album.artist}
            {album.year > 0 ? ` · ${album.year}` : ""} · {album.count} 首
          </p>
        </div>
        <div className="mt-1 h-10 w-10" aria-hidden />
      </div>

      {/* 盘面：包装拿掉后只留黑胶 + 唱臂；左右划切换，界面固定不拖动 */}
      <div className="relative z-10 mx-auto w-[min(92vw,430px,40dvh)] shrink-0 sm:w-[min(60vw,460px,46dvh)]">
        <div
          className="relative aspect-[1.14] w-full touch-none select-none"
          role="application"
          aria-label="黑胶盘面：左右滑动切换专辑"
          onPointerDown={onSwipeDown}
          onPointerMove={onSwipeMove}
          onPointerUp={(ev) => onSwipeUp(ev, false)}
          onPointerCancel={(ev) => onSwipeUp(ev, true)}
          onContextMenu={(ev) => ev.preventDefault()}
        >
          <div ref={stageRef} className="absolute inset-0 will-change-transform" style={{ zIndex: 2 }}>
            {/* 邻居专辑的黑胶：与当前盘同几何，切换时滑入中央 */}
            {prevAlbum && (
              <div
                ref={prevRef}
                aria-hidden
                className="absolute left-[15%] top-1/2 aspect-square w-[70%] rounded-full opacity-0 will-change-transform"
                style={{ zIndex: 2, boxShadow: "0 24px 46px rgba(10,10,14,0.42)" }}
              >
                <div ref={prevSpinRef} className="absolute inset-0 rounded-full will-change-transform">
                  <DiscFace album={prevAlbum} />
                </div>
              </div>
            )}
            {nextAlbum && (
              <div
                ref={nextRef}
                aria-hidden
                className="absolute left-[15%] top-1/2 aspect-square w-[70%] rounded-full opacity-0 will-change-transform"
                style={{ zIndex: 2, boxShadow: "0 24px 46px rgba(10,10,14,0.42)" }}
              >
                <div ref={nextSpinRef} className="absolute inset-0 rounded-full will-change-transform">
                  <DiscFace album={nextAlbum} />
                </div>
              </div>
            )}
            <div
              ref={sleeveRef}
              aria-hidden
              className="absolute left-[17%] top-1/2 aspect-square w-[66%] will-change-transform"
              style={{ zIndex: 2 }}
            >
              <div
                className="absolute inset-0 overflow-hidden rounded-[4px]"
                style={{ boxShadow: "0 22px 42px rgba(20,20,28,0.32), inset 0 0 0 1px rgba(0,0,0,0.10)" }}
              >
                <SleeveFace album={album} priority />
              </div>
            </div>
            <div
              ref={discRef}
              aria-hidden
              className="absolute left-[15%] top-1/2 aspect-square w-[70%] rounded-full will-change-transform"
              style={{ zIndex: 3, boxShadow: "0 24px 46px rgba(10,10,14,0.42)" }}
            >
              <div ref={spinRef} className="absolute inset-0 rounded-full will-change-transform">
                <DiscFace album={album} />
              </div>
            </div>
            <div
              ref={armRef}
              aria-hidden
              className="pointer-events-none absolute right-0 top-0 will-change-transform"
              style={{ zIndex: 5, width: "52%", aspectRatio: "1 / 1", transformOrigin: "86% 14%" }}
            >
              {/* 配重短杆 + 锤 */}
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
                    boxShadow: "0 2px 6px rgba(20,20,28,0.4)",
                  }}
                />
              </div>
              {/* 臂管：银色细管 + 高光 */}
              <div
                aria-hidden
                className="absolute rounded-full"
                style={{
                  left: "86%", top: "14%", width: "75%", height: 4.5,
                  transformOrigin: "0 50%", transform: "rotate(131deg)",
                  background: "linear-gradient(180deg,#f4f2ec 0%,#c3c6ce 45%,#7c7f89 100%)",
                  boxShadow: "0 3px 7px rgba(10,10,16,0.45)",
                }}
              >
                {/* 唱头座 + 唱头 + 针尖 + 提手 */}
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
                      boxShadow: "0 3px 7px rgba(10,10,16,0.5)",
                    }}
                  />
                  <div aria-hidden className="absolute rounded-[2px] bg-[#101116]" style={{ right: 2, top: 8, width: 9, height: 7 }} />
                  <div aria-hidden className="absolute bg-[#a9adb8]" style={{ right: 4, top: 15, width: 1.6, height: 6, transform: "rotate(14deg)" }} />
                  <div aria-hidden className="absolute rounded-full border border-[#6a6c76]" style={{ left: 3, top: -8, width: 13, height: 8, borderBottom: "none" }} />
                </div>
              </div>
              {/* 枢轴底座：同心环 */}
              <div
                aria-hidden
                className="absolute rounded-full"
                style={{
                  left: "86%", top: "14%", width: "17.5%", aspectRatio: "1 / 1",
                  transform: "translate(-50%, -50%)",
                  background: "radial-gradient(circle at 38% 34%, #fdfcf9 0%, #e6e3da 62%, #c6c2b6 100%)",
                  boxShadow: "inset 0 0 0 1px rgba(20,20,28,0.28), inset 0 0 0 5px rgba(255,255,255,0.35), 0 4px 12px rgba(20,20,28,0.28)",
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
          </div>
        </div>
      </div>

      <div className="relative z-10 flex min-h-0 w-full flex-1 flex-col">
      {/* 当前曲目 + 进度 + 控制：切换时随盘退场/入场 */}
      <div ref={infoRef} className="relative z-10 mx-auto w-full max-w-[440px] shrink-0 px-7 will-change-transform">
        <div key={`${album.slug}-${trackIdx}`} className="label-in text-center">
          <p className="truncate text-[19px] font-semibold leading-snug">{track.title}</p>
          <p className="mt-0.5 text-[13px] text-[var(--dim)]">
            {track.artist || album.artist}
            {previewUrl ? <span className="text-[var(--dim)]"> · {track.previewFull ? "全曲" : "试听"}</span> : null}
          </p>
        </div>

        <div
          role="slider"
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={Math.round(previewDur ?? track.sec)}
          aria-valuenow={Math.floor(stateRef.current.elapsed)}
          tabIndex={0}
          className="group relative mt-0.5 h-8 cursor-pointer touch-none"
          onPointerDown={(ev) => {
            stateRef.current.scrubbing = true;
            (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
            seekTo(ev.clientX, ev.currentTarget as HTMLElement);
          }}
          onPointerMove={(ev) => {
            if (stateRef.current.scrubbing) seekTo(ev.clientX, ev.currentTarget as HTMLElement);
          }}
          onPointerUp={() => { stateRef.current.scrubbing = false; }}
          onPointerCancel={() => { stateRef.current.scrubbing = false; }}
          onKeyDown={(ev) => {
            const st = stateRef.current;
            const dur = st.duration > 0 ? st.duration : track.sec;
            if (ev.key === "ArrowRight") st.elapsed = clamp(st.elapsed + 5, 0, dur);
            else if (ev.key === "ArrowLeft") st.elapsed = clamp(st.elapsed - 5, 0, dur);
            const a = audioRef.current;
            if (a && st.audioKey === `${album.slug}:${st.trackIdx}`) a.currentTime = st.elapsed;
          }}
        >
          <div className="absolute inset-x-0 top-1/2 h-[6px] -translate-y-1/2 rounded-full bg-black/[0.09]">
            <div ref={fillRef} className="h-full w-full origin-left rounded-full" style={{ transform: "scaleX(0)", background: album.color }} />
          </div>
          <div
            ref={knobRef}
            className="absolute top-1/2 h-[17px] w-[17px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_2px_7px_rgba(0,0,0,0.32)] ring-1 ring-black/[0.06]"
            style={{ left: "0%" }}
          />
        </div>
        <div className="-mt-0.5 flex justify-between text-[11.5px] tabular-nums text-[var(--dim)]">
          <span ref={elapsedRef}>0:00</span>
          <span>{totalLabel}</span>
        </div>

        <div className="relative mt-1 flex items-center justify-center gap-5">
          {toastKey > 0 && (
            <div
              key={toastKey}
              aria-hidden
              className="mode-toast pointer-events-none absolute -top-11 left-1/2 z-10 flex items-center gap-1.5 whitespace-nowrap rounded-full bg-black/70 px-3.5 py-1.5 text-[12.5px] font-medium text-white shadow-[0_8px_20px_rgba(20,20,28,0.28)]"
            >
              <ModeIcon mode={mode} size={14} />
              {MODES.find((m) => m.key === mode)?.label}
            </div>
          )}
          <button
            type="button"
            aria-label={`播放模式：${MODES.find((m) => m.key === mode)?.label}，点按切换`}
            onClick={cycleMode}
            className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-[0_2px_10px_rgba(20,20,28,0.07)] transition active:scale-95"
            style={{
              background: mode === "list" ? "rgba(255,255,255,0.55)" : `${album.color}22`,
              color: mode === "list" ? "var(--dim)" : album.color,
            }}
          >
            {toastKey > 0 && (
              <span
                key={`ring-${toastKey}`}
                aria-hidden
                className="mode-ring pointer-events-none absolute inset-0 rounded-full"
                style={{
                  background: `conic-gradient(from 0deg, transparent 0deg, transparent 230deg, ${album.color} 360deg)`,
                  WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2.5px))",
                  mask: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2.5px))",
                }}
              />
            )}
            <span key={mode} className="mode-flip flex">
              <ModeIcon mode={mode} />
            </span>
          </button>
          <button
            type="button"
            aria-label="上一首"
            onClick={() => advance(-1)}
            disabled={
              (mode === "list" && trackIdx === 0) ||
              (mode === "shuffle" && !shuffleCanPrev)
            }
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/85 text-[var(--text)] shadow-[0_2px_10px_rgba(20,20,28,0.07)] transition active:scale-95 disabled:opacity-25"
          >
            <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M7 5h2v14H7zM20 5v14L10 12z" />
            </svg>
          </button>
          <button
            type="button"
            aria-label={playing ? "暂停" : "播放"}
            onClick={togglePlay}
            className="flex h-[62px] w-[62px] items-center justify-center rounded-full text-white shadow-[0_14px_30px_rgba(20,20,28,0.30)] transition active:scale-95"
            style={{ background: album.color }}
          >
            {playing ? (
              <svg width="25" height="25" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
              </svg>
            ) : (
              <svg width="25" height="25" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M8 5v14l11-7z" />
              </svg>
            )}
          </button>
          <button
            type="button"
            aria-label="下一首"
            onClick={() => advance(1)}
            disabled={mode === "list" && trackIdx === album.tracks.length - 1}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/85 text-[var(--text)] shadow-[0_2px_10px_rgba(20,20,28,0.07)] transition active:scale-95 disabled:opacity-25"
          >
            <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M15 5h2v14h-2zM4 5v14l10-7z" />
            </svg>
          </button>
          <div className="h-11 w-11 shrink-0" aria-hidden />
        </div>
      </div>

      {/* 歌曲栏：完整的圆角四边形方框占满剩余高度，四边都收在
          屏内；界面固定，歌曲挑选只在方框内滚动，不链到页面 */}
      <div ref={listWrapRef} className="relative z-10 mx-auto mt-3 flex min-h-0 w-full max-w-[440px] flex-1 flex-col px-4 will-change-transform">
        <div
          ref={listRef}
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-[24px] bg-white/75 px-2 py-2 shadow-[0_10px_30px_rgba(20,20,28,0.08)] ring-1 ring-black/[0.04]"
          aria-label="曲目列表，可滚动"
          onScroll={(ev) => {
            const el = ev.currentTarget;
            if (el.scrollTop + el.clientHeight > el.scrollHeight - 320) {
              setListLimit((v) => Math.min(v + 60, album.tracks.length));
            }
          }}
        >
          {album.tracks.length === 0 ? (
            <p className="px-3 py-6 text-center text-[13px] text-[var(--dim)]">
              共 {album.count} 首
            </p>
          ) : null}
          {album.tracks.slice(0, Math.max(listLimit, trackIdx + 12)).map((tr, i) => {
            const current = i === trackIdx;
            return (
              <button
                key={`${tr.title}-${i}`}
                type="button"
                aria-label={`播放第 ${i + 1} 首《${tr.title}》`}
                aria-current={current || undefined}
                onClick={() => playTrack(i)}
                className="flex w-full items-center gap-3 rounded-2xl px-3 py-[9px] text-left transition-colors active:bg-black/[0.05]"
                style={current ? { background: `${album.color}14` } : undefined}
              >
                <span
                  className="flex w-6 shrink-0 items-center justify-center text-[12px] tabular-nums"
                  style={{ color: current ? album.color : "var(--dim)" }}
                >
                  {current && playing ? (
                    <span className="eq" aria-hidden>
                      <span /><span /><span />
                    </span>
                  ) : (
                    i + 1
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[14px] ${current ? "font-semibold" : ""}`}>
                    {tr.title}
                  </span>
                  {tr.artist && tr.artist !== album.artist ? (
                    <span className="block truncate text-[11.5px] text-[var(--dim)]">{tr.artist}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[12px] tabular-nums text-[var(--dim)]">
                  {fmtTime(tr.sec)}
                </span>
              </button>
            );
          })}
          {album.tracks.length > 0 && album.count > album.tracks.length ? (
            <p className="px-3 py-3 text-center text-[12px] text-[var(--dim)]">
              共 {album.count} 首 · 已载入 {album.tracks.length} 首
            </p>
          ) : null}
        </div>
      </div>
      <div aria-hidden className="h-4 shrink-0" />
      <div aria-hidden className="shrink-0 pb-safe" />
      </div>
      {closing ? <span className="sr-only">正在关闭</span> : null}
    </div>
  );
}
