// 音乐墙 + 每日推荐（底部小黑胶唱针切换）。
//
// 音乐墙：合辑库 145 张两大类（我喜欢的音乐 76、其他 69）+
// 红心分类（每日推荐里红心过的专辑，落库同步）。顶部切换大类，
// 其下切换 Covers / Crate / List 三个模块；每次打开排序随机
// （封面/列表），翻箱保持字母序；焦点各自记住，点封面进同一播放器。
// 每日推荐：每天十张书脊架 + 简洁详情，红心即加入音乐墙红心分类。
// 流体墙背景：封面行左右交替流动铺满整页，底栏右侧开关，关掉回纯色背景。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "./sdk-shim";
import { ALBUMS, CATEGORIES, type Album, type Category } from "./data";
import { Covers } from "./Covers";
import { Crate } from "./Crate";
import { Player } from "./Player";
import { SwitchDock, type SwitchMode } from "./SwitchDock";
import { DailyRec } from "./DailyRec";
import { FluidWall } from "./FluidWall";
import { Search } from "./Search";
import { api, type ApiResponse } from "./api";
import { loadMuted, setMuted, unlockAudio } from "./sound";
import { warmCovers } from "./coverCache";

type View = "covers" | "crate" | "list";
type WallCategory = Category | "heart";
type HeartAlbum = ApiResponse<typeof api, "getHearts">["albums"][number];

/** 翻箱字母：拉丁首字母大写，其余归 #（红心专辑量小，不做拼音） */
function letterOf(name: string): string {
  const c = name.trim().charAt(0).toUpperCase();
  return c >= "A" && c <= "Z" ? c : "#";
}

/** 红心专辑 → 音乐墙 Album（封面/曲目/试听与每日推荐同源） */
function toWallAlbum(al: HeartAlbum): Album {
  let hash = 0;
  for (const ch of al.seedKey) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return {
    slug: `heart-${al.seedKey}`,
    title: al.title,
    artist: al.artist,
    year: al.year ?? 0,
    color: `hsl(${hash} 42% 52%)`,
    letter: letterOf(al.artist),
    albumLetter: letterOf(al.title),
    category: "heart",
    group: "红心",
    count: al.tracks.length,
    cover: al.artworkUrl ?? "",
    tracks: al.tracks.map((t) => ({
      title: t.name,
      artist: al.artist,
      sec: Math.round((t.durationMs ?? 0) / 1000),
      preview: t.previewUrl ?? undefined,
    })),
  };
}

const VIEWS: { key: View; label: string }[] = [
  { key: "covers", label: "封面" },
  { key: "crate", label: "翻箱" },
  { key: "list", label: "列表" },
];

/** 每次打开洗一次牌：封面/列表随机序，翻箱内部按字母重排不受影响。 */
function shuffled<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function App() {
  const [mode, setMode] = useState<SwitchMode>("wall");
  const [category, setCategory] = useState<WallCategory>("liked");
  const [view, setView] = useState<View>("covers");
  const [muted, setMutedState] = useState(() => loadMuted());
  // 焦点只存 ref 不进 state：拖动跨辑时每张都 setState 会让整棵树
  // 跟着重渲染（76 根刻度+整排封面），是拖动卡顿的主因之一。
  // 切大类/模块时本来就会重渲染，那时读 ref 即可。
  const focusByCatRef = useRef<Record<WallCategory, number>>({ liked: 0, other: 0, heart: 0 });
  const [playerIndex, setPlayerIndex] = useState<number | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  // 流体墙背景开关：默认开，记住上次选择；关掉就是原来的纯色背景
  const [fluid, setFluid] = useState(() => {
    try {
      return window.localStorage.getItem("music-wall-fluid") !== "0";
    } catch {
      return true;
    }
  });
  const toggleFluid = () => {
    setFluid((prev) => {
      try {
        window.localStorage.setItem("music-wall-fluid", prev ? "0" : "1");
      } catch {
        /* 存不了就只管本次 */
      }
      return !prev;
    });
  };

  // 本次打开的随机序（两大类各洗一次，会话内切换保持不变）
  const orderByCat = useMemo<Record<Category, Album[]>>(
    () => ({
      liked: shuffled(ALBUMS.filter((a) => a.category === "liked")),
      other: shuffled(ALBUMS.filter((a) => a.category === "other")),
    }),
    [],
  );
  const heartsQuery = useQuery({
    queryKey: ["hearts"],
    queryFn: () => api.getHearts({}),
  });
  const heartAlbums = useMemo(
    () => (heartsQuery.data?.albums ?? []).map(toWallAlbum),
    [heartsQuery.data],
  );
  const albums = category === "heart" ? heartAlbums : orderByCat[category];
  const allAlbums = useMemo(
    () => [...orderByCat.liked, ...orderByCat.other, ...heartAlbums],
    [orderByCat, heartAlbums],
  );
  const focusIndex = Math.max(0, Math.min(focusByCatRef.current[category], albums.length - 1));

  // 封面缓存分层预热：首屏几张立即解码不白闪；随后空闲时低
  // 优先级把两大类 145 张全部拉进浏览器缓存（只拉不解码），
  // 之后翻到/拖到任何一张都是本地命中。队列去重限并发，
  // 不抢首屏与交互（见 coverCache.ts）。
  useEffect(() => {
    warmCovers(orderByCat.liked.slice(0, 5).map((a) => a.cover), {
      decode: true,
      now: true,
    });
    const t = window.setTimeout(() => {
      warmCovers(orderByCat.other.slice(0, 5).map((a) => a.cover), {
        decode: true,
      });
    }, 700);
    // 全库预热推迟到打开约 3 秒后：刚打开就拖时不跟手势抢带宽/解码
    const t2 = window.setTimeout(() => {
      warmCovers(orderByCat.liked.map((a) => a.cover));
      warmCovers(orderByCat.other.map((a) => a.cover));
    }, 3000);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(t2);
    };
  }, [orderByCat]);

  useEffect(() => {
    if (heartAlbums.length > 0) warmCovers(heartAlbums.map((a) => a.cover));
  }, [heartAlbums]);

  const onFocus = useCallback(
    (i: number) => {
      focusByCatRef.current[category] = i;
    },
    [category],
  );
  const onOpen = useCallback(
    (i: number) => {
      onFocus(i);
      setPlayerIndex(i);
    },
    [onFocus],
  );
  /** 搜索点开库内专辑：切到它所在大类并打开播放器 */
  const onOpenFromSearch = useCallback(
    (album: Album) => {
      const list = album.category === "heart" ? heartAlbums : orderByCat[album.category];
      const i = list.findIndex((a) => a.slug === album.slug);
      if (i < 0) return;
      setCategory(album.category);
      setMode("wall");
      focusByCatRef.current[album.category] = i;
      setSearchOpen(false);
      setPlayerIndex(i);
    },
    [heartAlbums, orderByCat],
  );

  const toggleMuted = () => {
    const next = !muted;
    setMuted(next);
    setMutedState(next);
    if (!next) unlockAudio();
  };

  const dark = mode === "rec";
  const heartEmpty = category === "heart" && heartAlbums.length === 0;

  return (
    <div
      className="relative flex h-dvh flex-col overflow-hidden text-[var(--text)]"
      style={{
        backgroundColor: dark ? "#070708" : "var(--bg)",
        transition: "background-color 0.7s ease",
      }}
      onPointerDownCapture={unlockAudio}
    >
      <SafeAreaTopScrim
        backgroundColor={fluid ? "transparent" : dark ? "#070708" : "var(--bg)"}
      />

      {/* 流体墙：封面行左右交替流动铺满整页背景，可开关 */}
      <FluidWall on={fluid} dark={dark} />

      {mode === "wall" ? (
        <div key="wall" className="module-in relative flex min-h-0 flex-1 flex-col">
          {/* 大类切换：我喜欢的音乐 / 其他 / 红心 */}
          <div className="relative z-20 flex items-start justify-center px-4 pt-safe">
            <div
              role="tablist"
              aria-label="切换合辑大类"
              className={`mt-2 flex rounded-full p-1 ${
                fluid ? "bg-white/60 shadow-[0_2px_12px_rgba(20,20,28,0.10)] backdrop-blur-md" : "bg-black/[0.055]"
              }`}
            >
              {CATEGORIES.map((c) => {
                const count = orderByCat[c.key].length;
                return (
                  <button
                    key={c.key}
                    type="button"
                    role="tab"
                    aria-selected={category === c.key}
                    aria-label={`切换到${c.label}，${count} 张`}
                    onClick={() => setCategory(c.key)}
                    className={`h-9 whitespace-nowrap rounded-full px-3.5 text-[14px] transition-all duration-300 ${
                      category === c.key
                        ? "bg-white font-semibold shadow-[0_2px_10px_rgba(20,20,28,0.14)]"
                        : "text-[var(--dim)]"
                    }`}
                  >
                    {c.label}
                    <span className="ml-1.5 text-[12px] tabular-nums text-[var(--dim)]">
                      {count}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                role="tab"
                aria-selected={category === "heart"}
                aria-label={`切换到红心专辑，${heartAlbums.length} 张`}
                onClick={() => setCategory("heart")}
                className={`h-9 whitespace-nowrap rounded-full px-3.5 text-[14px] transition-all duration-300 ${
                  category === "heart"
                    ? "bg-white font-semibold shadow-[0_2px_10px_rgba(20,20,28,0.14)]"
                    : "text-[var(--dim)]"
                }`}
              >
                <span aria-hidden className="text-[#e5484d]">♥</span>
                <span className="ml-1.5 text-[12px] tabular-nums text-[var(--dim)]">
                  {heartAlbums.length}
                </span>
              </button>
            </div>
          </div>

          {/* 模块切换（红心为空时不显示，先去每日推荐红心一张） */}
          {!heartEmpty && (
            <div className="relative z-20 flex justify-center pt-2">
              <div
                role="tablist"
                aria-label="切换模块"
                className={`flex rounded-full p-0.5 ${
                  fluid ? "bg-white/55 shadow-[0_2px_10px_rgba(20,20,28,0.08)] backdrop-blur-md" : "bg-black/[0.045]"
                }`}
              >
                {VIEWS.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    role="tab"
                    aria-selected={view === v.key}
                    aria-label={`切换到${v.label}模块`}
                    onClick={() => setView(v.key)}
                    className={`h-7 min-w-[64px] rounded-full px-3.5 text-[13px] transition-all duration-300 ${
                      view === v.key
                        ? "bg-white font-semibold shadow-[0_2px_8px_rgba(20,20,28,0.14)]"
                        : "text-[var(--dim)]"
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {heartEmpty ? (
            <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
              <span aria-hidden className="text-[44px] leading-none text-[#e5484d]/25">♥</span>
              <p className="text-[15px] font-medium">红心还是空的</p>
              <p className="max-w-[260px] text-[13px] leading-relaxed text-[var(--dim)]">
                {heartsQuery.isPending
                  ? "正在看看红心过的专辑…"
                  : "在每日推荐里点开一张专辑，红心它，就会来到这里。"}
              </p>
              {!heartsQuery.isPending && (
                <button
                  type="button"
                  className="mt-1 rounded-full bg-[var(--text)] px-5 py-2.5 text-[14px] font-semibold text-white transition active:scale-95"
                  onClick={() => setMode("rec")}
                >
                  去每日推荐看看
                </button>
              )}
            </div>
          ) : (
            <div
              key={`${category}-${view}-${albums.length}`}
              className="module-in relative flex min-h-0 flex-1 flex-col"
            >
              {view === "covers" && (
                <Covers
                  albums={albums}
                  initialIndex={focusIndex}
                  onFocus={onFocus}
                  onOpen={onOpen}
                />
              )}
              {view === "crate" && (
                <Crate
                  albums={albums}
                  initialAlbumIndex={focusIndex}
                  onFocus={onFocus}
                  onOpen={onOpen}
                />
              )}
              {view === "list" && (
                <AlbumList albums={albums} focusIndex={focusIndex} onOpen={onOpen} fluid={fluid} />
              )}
            </div>
          )}
        </div>
      ) : (
        <div key="rec" className="module-in relative flex min-h-0 flex-1 flex-col pt-safe">
          <DailyRec
            onShowHearts={() => {
              setCategory("heart");
              setMode("wall");
            }}
          />
        </div>
      )}

      {/* 底部小黑胶唱针切换：音乐墙 / 每日推荐 */}
      <SwitchDock mode={mode} onModeChange={setMode} muted={muted} onToggleMuted={toggleMuted} onSearch={() => setSearchOpen(true)} fluid={fluid} onToggleFluid={toggleFluid} />

      <div className="pb-safe" aria-hidden />

      {searchOpen && (
        <Search
          albums={allAlbums}
          onOpenLibrary={onOpenFromSearch}
          onClose={() => setSearchOpen(false)}
        />
      )}

      {mode === "wall" && playerIndex != null && albums[playerIndex] && (
        <Player
          albums={albums}
          index={playerIndex}
          onIndexChange={(i) => { setPlayerIndex(i); onFocus(i); }}
          onClose={() => setPlayerIndex(null)}
        />
      )}
    </div>
  );
}

/** 模块三 List：整齐列表行（小封面 + 标题 + 艺人 + 曲数），随机序，可滚动。 */
function AlbumList({
  albums,
  focusIndex,
  onOpen,
  fluid,
}: {
  albums: Album[];
  focusIndex: number;
  onOpen: (i: number) => void;
  fluid: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // 焦点行不在视口内时才滚过去（初次进入/播放器里切辑后回来）；
  // 用户自己滚动列表时焦点不变，不会被拽回
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const pitch = fluid ? 80 : 76; // 流体墙时行间多 4px 间隔
    const top = focusIndex * pitch;
    if (top < el.scrollTop || top + 76 > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top - el.clientHeight / 2 + 38);
    }
  }, [focusIndex, fluid]);
  return (
    <div className="relative z-10 mx-auto flex min-h-0 w-full max-w-[560px] flex-1 flex-col">
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 pt-2"
        aria-label="合辑列表"
      >
        {albums.map((album, i) => (
          <button
            key={album.slug}
            type="button"
            aria-label={`打开《${album.title}》，${album.artist}，${album.count} 首`}
            onClick={() => onOpen(i)}
            className={`flex h-[76px] w-full items-center gap-4 rounded-2xl px-3 text-left transition-colors active:bg-black/[0.05] ${
              fluid ? "mb-1 bg-white/55 backdrop-blur-md" : ""
            }`}
            style={{ contentVisibility: "auto", containIntrinsicSize: "auto 76px" }}
          >
            <span
              className="relative block h-14 w-14 shrink-0 overflow-hidden rounded-[4px]"
              style={{
                background: album.color,
                boxShadow:
                  "0 6px 16px rgba(20,20,28,0.22), inset 0 0 0 1px rgba(0,0,0,0.08)",
              }}
            >
              <img
                src={album.cover}
                alt=""
                draggable={false}
                loading="lazy"
                decoding="async"
                fetchPriority="low"
                className="h-full w-full object-cover"
              />
              <span
                aria-hidden
                className="absolute inset-y-0 right-0 w-[3px] bg-gradient-to-l from-black/25 to-transparent"
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] font-semibold leading-snug">
                {album.title}
              </span>
              <span className="block truncate text-[13px] text-[var(--dim)]">
                {album.artist}
                {album.year > 0 ? ` · ${album.year}` : ""} · {album.count} 首
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
