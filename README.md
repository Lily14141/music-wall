# 音乐墙 · Music Wall

**在线逛逛：https://lily-music-wall.pages.dev**

我一张实体唱片都没有，歌全在网易云里躺着。所以做了这面墙——把听了好几年的歌，一张张摆出来，像真的有一架子黑胶可以翻。

![音乐墙桌面端](docs/desktop.png)

![音乐墙动图](docs/music-wall.gif)

## 玩法

- **封面**：左右拖，中间那张转正、黑胶探出来，拖到哪张哪张就是主角。名字下面有条快速拖动条，想去哪直接拽。
- **翻箱**：字母序立着翻，跟在唱片店里一张张拨过去一个意思，右边 A / Z / # 能快速定位。
- **列表**：不想玩花活的时候，就老老实实一列看完。
- **每日推荐**：每天十张没进我库的专辑，书脊侧放成排，拖到哪本哪本伸出来。点开能试听，喜欢就红心收进墙里。
- **流体墙**：封面排满整面背景，一行往右一行往左慢慢流。不喜欢可以关，底栏有开关。
- **搜索**：库内库外分开显示。库外的点开能听，红心就加入。

播放器里封面和黑胶可以来回切，黑胶是慢慢转的。随机播放一轮之内不重复，听完一轮才重新洗牌——这个我特意改过，真随机老是连着撞同一首，烦。

## 截图

| 封面 | 翻箱 | 每日推荐 |
| --- | --- | --- |
| ![封面](docs/covers.png) | ![翻箱](docs/crate.png) | ![每日推荐](docs/daily.png) |

![播放器](docs/player.png)

## 动画与实现细节（方便查找 / 复用）

没有用动画库。核心就一个弹簧积分器，剩下全是手调参数——搜关键词就能定位：`springStep`、`requestAnimationFrame`、`translate3d`、`rotateY`、`preserve-3d`、`prefers-reduced-motion`。

- **弹簧物理 `src/shared.tsx`**：`springStep(x, v, target, stiffness, damping, dt)`，半隐式欧拉积分（先更新速度再更新位置），调用方把帧时长切成 ≤1/60s 子步。所有拖动、吸附、抽出、落位共用它，区别只在刚度/阻尼。动画只写 `transform` / `opacity` 合成层属性，逐帧直接写 DOM、不进 React state；静止就停 `requestAnimationFrame`，交互时再唤醒。`prefers-reduced-motion` 时换成高刚度高阻尼，几乎无过冲。
- **封面 Coverflow `src/Covers.tsx`**：连续位置 `pos`（浮点下标）驱动整排。弹簧刚度 152 / 阻尼 22 吸附到整数位；每张按距离 `d = i - pos` 算 `rotateY`（邻居约 32° 斜置）、缩放、Z 深度、压暗和倒影。窗口化渲染，只挂载焦点附近的封面。黑胶抽出是独立弹簧（刚度 72 / 阻尼 15）：转到中央才探出约三分之一盘面（`translateX(0.34 × 边长 × reveal)`），离开自动收回；盘面慢转约 30°/秒，拖动中 58°/秒，收回后滑行停转。名字下的快速拖动条是一排刻度，当前位置隆起成高斯波峰（`exp(-0.5 × (di/σ)²)`），拖到哪峰跟到哪。
- **翻箱 Crate `src/Crate.tsx`**：竖向翻唱片箱。弹簧刚度 150 / 阻尼 21.5；后面的卡在下方叠脊条、翻过的退到上方只露顶部，`rotateX` 做翻起的弧。右侧 A / Z / # 索引轨与箱内位置同一映射，标记按各字母段真实位置摆放。翻箱声逐张跟手：位置每跨过一张的焦点边界就响一声，音量/时长/亮度随翻动速度。
- **每日推荐书脊架 `src/RecRack.tsx` + `src/theme.css`**：十本专辑书脊侧放成排（架上约 63°），拖到哪本哪本沿 Z 轴向前伸出、偏转到约 34° 面向你，不翻转、不转正。位置弹簧刚度 210、阻尼比约 1.08（刚过临界，吸附不回弹），固定 240Hz 子步，60/120Hz 手感一致。中央展开时紧邻居被挤压退让（高斯挤压项）；两端 3.4 张外开始变暗后退、5.2 张外淡没，入场走同一曲线反向浮现。拿起是独立欠阻尼弹簧（刚度 110、阻尼比 0.68）：先居中、再离架升起、落架轻沉，阴影随升起分离变宽变淡。封套是真 3D 盒体（`preserve-3d` 六面），反光与封面共面紧贴下缘。变换量化到 0.5px / 0.05°，脊边拖动不闪不撕。
- **播放器黑胶抽出 `src/Player.tsx`**：封面/黑胶两态同侧滑动切换，不翻转。打开时包装被拿走（封套滑出旋转淡出约 1.1 秒），只留黑胶；黑胶约 54°/秒缓起缓停（指数趋近目标转速）。沟槽是 `repeating-radial-gradient` 细密同心纹 + `conic-gradient` 双扇形光带，标签是封面图圆形裁切。随机播放一轮内不重复，播完一轮才重新洗牌。
- **流体墙 `src/FluidWall.tsx` + `src/theme.css`**：封面零间距直角拼贴铺满背景，一行向右一行向左。每行序列复制一份首尾相接，`translateX` 走 0 → -50%（或反向）无缝循环；每行速度 26–40px/s 略不同、相位错开。上面盖一层与背景同色的径向渐变薄纱，前景可读；开关时整面 0.8 秒交叉淡入淡出，关掉暂停动画不占性能。
- **唱针切换底栏 `src/SwitchDock.tsx`**：小黑胶盘面分两个 170° 扇区（音乐墙 / 每日推荐）。点按钮、点扇区或拖盘面都会抬针（190ms）→ 转盘半圈（240–680ms，`easeInOut`）→ 落针（230ms，末尾一记轻弹 + 落针声 + 轻震动）。目标一确定就通知上层换内容，交叉淡入与转盘同步，不等落针才跳切。SVG 逐帧写属性，不重渲染。
- **音效 `src/sound.ts`**：WebAudio 合成、无音频文件，只留三声——翻箱、包装摩擦（只取前半段）、落针。白噪声掺一点粉化过 `BiquadFilter`，小声清脆；首次手势解锁 `AudioContext`。
- **性能套路**：窗口化挂载（只渲染焦点 ±5~7 张）、封面空闲预热缓存、邻近解码、量化后只写变化量、静止停帧。145 张合辑拖起来不卡靠的是这些，不是硬件。

## 关于这个仓库

线上站是完整版。这个仓库放的是前端代码和说明，我自己的曲库数据、封面原图没有全量放进来（版权和体积都不合适），`src/library.ts`、`src/pool.json`、`src/coverArt.ts` 是空占位。想自己搭一面，先看组件怎么组织的，再换上你自己的数据。

技术上没什么玄的：React + TypeScript，动画基本靠 CSS transform 和弹簧参数手调，部署在 Cloudflare Pages。试听走公开的预览源，能听多长算多长。

---

# Music Wall

**Live demo: https://lily-music-wall.pages.dev**

I don't own a single physical record — all my music lives in a streaming app. So I built this wall: years of listening, laid out like a shelf of vinyl you can actually flip through.

## How it works

- **Covers** — drag sideways; the centered sleeve turns to face you and the record slides out. A quick-drag strip under the title jumps anywhere in the shelf.
- **Crate** — alphabetical, upright, flip through it like a record-store bin. A / Z / # rail on the right for quick jumps.
- **List** — for when you just want to scan everything in a column.
- **Daily picks** — ten albums a day that aren't in my library yet, spines in a row; whichever you drag to pulls out toward you. Preview them, heart the ones you want on your wall.
- **Fluid wall** — covers tile the whole background, rows drifting left and right in alternation. There's a switch in the dock if you'd rather have a plain background.
- **Search** — results split into "in my library" and "not in my library". Outside albums can be previewed and hearted straight onto the wall.

In the player you can switch between sleeve and vinyl; the record spins slowly, like it should. Shuffle doesn't repeat within a round — it only reshuffles after everything has played once. I changed that on purpose; true random kept serving the same song twice.

## Animation & implementation notes (for searching / reusing)

No animation library. One spring integrator does almost everything; the rest is hand-tuned parameters. Searchable keywords: `springStep`, `requestAnimationFrame`, `translate3d`, `rotateY`, `preserve-3d`, `prefers-reduced-motion`.

- **Spring physics — `src/shared.tsx`**: `springStep(x, v, target, stiffness, damping, dt)`, semi-implicit Euler (velocity first, then position), with frame time split into ≤1/60s substeps by callers. Dragging, snapping, pull-out and settling all share it; only stiffness/damping differ. Animation writes only compositor properties (`transform` / `opacity`) straight to the DOM per frame, never through React state; the `requestAnimationFrame` loop stops when idle and wakes on interaction. Under `prefers-reduced-motion` springs switch to high stiffness/damping with almost no overshoot.
- **Covers (coverflow) — `src/Covers.tsx`**: a continuous float position `pos` drives the whole row. Spring stiffness 152 / damping 22 snaps to integer slots; each sleeve derives `rotateY` (~32° for neighbours), scale, Z depth, dimming and reflection from its distance `d = i - pos`. Windowed rendering mounts only sleeves near the focus. The vinyl pull-out is its own spring (72 / 15): the record slides out about a third of its diameter (`translateX(0.34 × size × reveal)`) only when centered, and tucks back as you leave; it spins slowly (~30°/s, 58°/s while scrubbing) and coasts to a stop. The quick-drag strip under the title is a row of ticks with a Gaussian peak (`exp(-0.5 × (di/σ)²)`) that follows your finger.
- **Crate — `src/Crate.tsx`**: vertical record-bin flipping. Spring 150 / 21.5; upcoming sleeves stack as spines below, flipped ones retreat above showing only their top edge, with `rotateX` for the flip arc. The A / Z / # rail on the right shares the crate's position mapping, markers placed at each letter segment's real position. Flip sounds are per-sleeve and follow your hand: crossing each focus boundary triggers one tick, volume/length/brightness scaled by flip speed.
- **Daily-picks spine rack — `src/RecRack.tsx` + `src/theme.css`**: ten albums stand spine-out in a row (~63° on the rack); whichever you drag to pulls forward along Z and turns to ~34° toward you — no flipping, never fully front-facing. Position spring stiffness 210, damping ratio ~1.08 (just past critical, so snapping never bounces), fixed 240Hz substeps for identical feel at 60/120Hz. Neighbours squeeze aside (Gaussian squeeze term) as the center sleeve opens; sleeves beyond 3.4 slots dim and recede, gone by 5.2, entering along the same curve in reverse. Picking up is a separate underdamped spring (110, ratio 0.68): center first, then lift off the rack, settle with a soft dip, shadow separating and softening as it rises. Sleeves are true 3D boxes (`preserve-3d`, six faces) with the reflection coplanar under the cover. Transforms are quantized to 0.5px / 0.05° so spine edges don't shimmer while dragging.
- **Player vinyl — `src/Player.tsx`**: sleeve/vinyl states slide on the same side, no flip. Opening removes the packaging (sleeve slides out, rotates and fades over ~1.1s) leaving just the record, spinning ~54°/s with eased spin-up/down (exponential approach to target speed). Grooves are a fine `repeating-radial-gradient` plus dual-sector `conic-gradient` sheen; the label is the cover art circle-cropped. Shuffle never repeats within a round; it reshuffles only after everything has played once.
- **Fluid wall — `src/FluidWall.tsx` + `src/theme.css`**: covers tile the background edge-to-edge with zero gaps, rows drifting alternately right and left. Each row's sequence is duplicated end-to-end and `translateX` runs 0 → -50% (or reverse) for a seamless loop; row speeds vary 26–40px/s with staggered phases. A radial-gradient veil in the background color keeps the foreground readable; toggling cross-fades the whole wall over 0.8s and pauses the animation when off.
- **Tonearm switch dock — `src/SwitchDock.tsx`**: the mini record is split into two 170° sectors (Music Wall / Daily Picks). Tapping a button, a sector, or dragging the disc lifts the needle (190ms), rotates the platter half a turn (240–680ms, `easeInOut`), then drops the needle (230ms with a tiny bounce, a needle-drop sound and a light haptic). Content cross-fades in sync with the platter as soon as the target is chosen, not after the drop. SVG attributes are written per frame without re-rendering.
- **Sound — `src/sound.ts`**: WebAudio-synthesized, no audio files, only three sounds — crate flip, packaging friction (first half only), needle drop. White noise with a touch of pinkening through a `BiquadFilter`, quiet and crisp; `AudioContext` unlocks on first gesture.
- **Performance tricks**: windowed mounting (only ±5–7 sleeves around the focus), idle cover-cache warm-up, neighbour decoding, quantized write-only-what-changed style updates, and stopping the frame loop when idle. That's what keeps 145 compilations smooth, not hardware.

## About this repo

The live site is the full version. This repo holds the front-end code and docs. My personal library data and original cover art aren't included in full (copyright, and sheer size) — `src/library.ts`, `src/pool.json`, and `src/coverArt.ts` are empty placeholders. If you want your own wall, read how the components fit together and drop in your own data.

Under the hood it's plain React + TypeScript, animation mostly hand-tuned CSS transforms and spring values, hosted on Cloudflare Pages. Previews come from public preview sources — as long as each source allows.

## License

MIT — see [LICENSE](LICENSE). Album artwork and music belong to their respective owners; screenshots are shown for demonstration only.
