// 音乐墙合辑库：145 张（我喜欢的音乐 76 + 其他 69），
// 数据与封面由 build-time 脚本生成（library.ts / coverArt.ts），来源见 DATA-PLAN.md。
// 首屏只建专辑元数据；曲目（2420 首 + 试听链接）在首次打开播放器时
// 才物化，试听 URL 以紧凑码存 library.ts、用到时还原，压首屏体积。

import { ALBUMS_RAW, SONGS } from "./library";
import { COVERS } from "./coverArt";

export interface Track {
  title: string;
  artist: string;
  sec: number;
  /** 试听/全曲流地址，点曲目才流式播放；无则进度按曲长模拟。
   *  /dz/<id> 为同源代理（_worker.js 转发 Deezer preview）。 */
  preview?: string;
  /** 预估可播时长（秒）：全曲=曲长，OTOTOY≈45，iTunes/Deezer=30；元数据加载后以实际为准 */
  previewSec?: number;
  /** 网易云外链全曲（非试听片段） */
  previewFull?: boolean;
}

export interface Album {
  slug: string;
  title: string;
  artist: string;
  /** 0 表示合辑无单一发行年，界面不显示 */
  year: number;
  color: string;
  /** 翻箱字母分隔（艺人模式） */
  letter: string;
  /** 翻箱字母分隔（专辑模式） */
  albumLetter: string;
  category: "liked" | "other" | "heart";
  /** 艺人 / 散曲 / 核心专辑 / 收藏合辑 / 自创歌单 */
  group: string;
  /** 声明总曲数（收藏合辑可能大于已载入曲目） */
  count: number;
  cover: string;
  tracks: Track[];
}

/** 紧凑码 → 完整 URL。iTunes 码格式见 library.ts 头注；
 *  163/<网易云id>=外链全曲，oto/<trackcode>=OTOTOY 45 秒试听，
 *  dz/<Deezer id>=Deezer 30 秒 preview（签名 15 分钟过期，播放时现取）。 */
function previewUrl(code: string): string {
  if (code.startsWith("http")) return code; // 老式 iTunes URL 整串存
  if (code.startsWith("163/")) return `https://music.163.com/song/media/outer/url?id=${code.slice(4)}.mp3`;
  if (code.startsWith("oto/")) return `https://ototoy.jp/api/trial/op/${code.slice(4)}.mp3`;
  if (code.startsWith("dz/")) return `/dz/${code.slice(3)}`; // 同源代理，见 _worker.js
  const [kind = "", uuid = "", mzaf = ""] = code.split("/");
  const head = /^\d+$/.test(kind) ? `AudioPreview${kind}` : `Music${kind.slice(1)}`;
  const flat = uuid.replace(/-/g, "");
  return (
    `https://audio-ssl.itunes.apple.com/itunes-assets/${head}/v4/` +
    `${flat.slice(0, 2)}/${flat.slice(2, 4)}/${flat.slice(4, 6)}/${uuid}` +
    `/mzaf_${mzaf}.plus.aac.p.m4a`
  );
}

export const ALBUMS: Album[] = ALBUMS_RAW.map((raw, i) => {
  let tracks: Track[] | null = null;
  return {
    slug: raw.slug,
    title: raw.title,
    artist: raw.artist,
    year: raw.year,
    color: raw.color,
    letter: raw.letter,
    albumLetter: raw.albumLetter,
    category: raw.category,
    group: raw.group,
    count: raw.count,
    cover: COVERS[i] ?? "",
    get tracks() {
      tracks ??= raw.tracks.flatMap((si) => {
        const s = SONGS[si];
        if (!s) return [];
        const code = s[3] ?? "";
        return [{
          title: s[0],
          artist: s[1],
          sec: s[2],
          preview: code ? previewUrl(code) : undefined,
          previewSec: !code ? undefined
            : code.startsWith("163/") ? s[2]
            : code.startsWith("oto/") ? Math.min(45, s[2])
            : 30,
          previewFull: code.startsWith("163/") || undefined,
        }];
      });
      return tracks;
    },
  };
});

export const CATEGORIES = [
  { key: "liked", label: "我喜欢的音乐" },
  { key: "other", label: "其他" },
] as const;
export type Category = (typeof CATEGORIES)[number]["key"];

export const fmtTime = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
