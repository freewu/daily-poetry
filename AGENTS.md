# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

# 原生构建前置（Windows）

`just android` 的 Gradle 构建跑在 Windows 侧（WSL 通过 `cmd.exe` 调 `gradlew.bat`），
失败时只看 `exit code 1` 没用，要翻 `%USERPROFILE%\.gradle\daemon\9.3.1\daemon-*.out.log`。
四个已知坑（`just android-doctor` / `just envcheck` 会自检前两个）：

1. **JDK 17**：`@react-native/gradle-plugin` 用 `jvmToolchain(17)` + foojay resolver，
   而 Gradle 不扫 IDEA 的 `%USERPROFILE%\jdks`，找不到就去 GitHub 自动下载（国内常卡死在
   0 字节 `.part` 上，配置阶段静默挂几十分钟）。解决：在 `%USERPROFILE%\.gradle\gradle.properties` 写
   `org.gradle.java.installations.paths=C:\\...\\jdk-17.x` 和
   `org.gradle.java.installations.auto-download=false`。
2. **Debug 包不能脱机用**：`just android` / `android-install` 装的是 Debug 变体，JS bundle
   **不在 APK 里**，启动时靠 `adb reverse tcp:8081` 向 Metro 要 —— 拔线 / 关 `just start` /
   手机重连 Wi-Fi 之后打开就只有「Unable to load script」或白屏（不是崩溃，也不是包的 bug）。
   要脱机验证就打 Release：`just apk`（`gradlew assembleRelease`，JS 打进包里；
   `android/app/build.gradle` 的 release 用模板自带的 `debug.keystore` 签名，
   所以能直接 `adb install -r` 覆盖装上去，收藏 / 设置都留着）。上架 AAB 仍走 EAS。
   产物统一收进 `dist/`（已 gitignore）：`just apk` → `daily-poetry-<版本>-vc<N>.apk`；
   `just pkg` 一次出 APK + IPA。iOS 的 `.ipa` 只能在 macOS 上本地打（`just ipa`，
   **关掉 code signing** 归档再把 `.app` 塞进 `Payload/` 打成 zip，装设备要自签），
   Windows 上走 `just ipa-eas`（EAS 云端签名，下完自动落 `dist/`）。
3. **ccache**：`ReactNative-application.cmake` 会自动 `find_program(ccache)` 并设为编译器启动器；
   Cygwin/MSYS 版 ccache 认不了 `C:\...\clang++.exe`，NDK 编译会整片
   `ccache: FATAL: Could not find compiler ... in PATH`。用原生版（`choco install ccache`），
   或禁用那个 ccache.exe。
4. **AVD 搬家**：模拟器的 AVD 家默认是 `%USERPROFILE%\.android`，认的是 `avd\*.ini` 里的
   `path=`。整块挪到别的盘（`D:\env\.android`）之后老位置往往只剩个**空壳** `*.avd` 目录
   —— `-list-avds` 照样列出名字，真启动却退回 arm 引擎
   （`FATAL: CPU Architecture 'arm' is not supported by the QEMU2 emulator`）。现在
   `tool/android-env.sh` 按「哪个目录里真有 `*.ini`」找 AVD 家
   （`ANDROID_AVD_HOME` / `ANDROID_USER_HOME` / `~/.android` / `/mnt/*/env/.android`），
   再挂到 `WSLENV`（`/p`）上交给 Windows 的 emulator.exe —— **WSL 的变量默认不传给
   Windows 进程**，光 `export` 没用。`tool/android.sh boot` 还会检 `.ini` 里的 `path=`
   是否还指着老地方，指错了直接把该改成什么打出来。

# 出包流水线（GitHub Actions + tool/version.sh）

- 改版本号只跑 `bash tool/version.sh 1.2.0`：它换掉 `app.json` 的 `expo.version`，
  同时把 `android.versionCode` / `ios.buildNumber` 各 +1（缺字段就补 1）—— 只改前一个
  是老事故（Play 直接拒、TestFlight 上传报重复）。脚本校验 `x.y.z`、拒同版本、
  落盘前 `JSON.parse` 复验。
- **每次改版本号的固定收尾（缺一不可，别只改完 `app.json` 就结束）**：
  1. 跑 `bash tool/version.sh X.Y.Z`，提交并 push 到 `main`（`chore(release): 版本号 …`）。
  2. 汇总**本版本**改动：以 `git log --oneline <上一个 tag>..HEAD`（没有上一个 tag 就看
     上一次版本提交之后）为底，按「新增 / 修复 / 优化」写成面向用户的 GitHub Release 正文。
  3. 打并推送 tag：`git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`。
     `v*` tag 会触发 `.github/workflows/release.yml` 强制出包，`publish` 任务把
     Android APK + iOS IPA 挂到同名 GitHub Release。
  4. 把第 2 步的正文写进 GitHub Release：提前创建用
     `gh release create vX.Y.Z --title "vX.Y.Z" --notes "…"`（或用临时 notes 文件，
     用完删掉别提交）；如果 workflow 已经用 `--generate-notes` 建好了，就用
     `gh release edit vX.Y.Z --notes "…"` 覆盖。提前创建的 Release 会被 `publish`
     复用，只往上面追加两个安装包。
  5. 用 `gh release view vX.Y.Z --json assets` 或 Actions 页面确认 Release 里同时有
     `daily-poetry-<版本>-vc<N>.apk` 和 `daily-poetry-<版本>-b<N>.ipa` 两个附件。
- push 到 main 就跑 `.github/workflows/release.yml`，但**版本没变时只有几秒钟的
  `version` 任务**（跟 `HEAD^` 的 `app.json` 比），包不重出；Actions 页面 `Run workflow`
  强制出一次；`v*` tag 除了出包，`publish` 还会把两个包挂到同名 GitHub Release。
- 五个 job：`version`（闸门，产出 version / versionCode / buildNumber / build）→
  `db`（拉语料 + `build-db.mjs` + `build-stats.mjs`，产物当 artifact 传给下游）→
  `android` / `ios`（各自 `npm ci` + `expo prebuild --clean` + 构建）→ `publish`。
  语料按三个抓取脚本的哈希缓存，Gradle 按 `package-lock.json` 缓存。
- 两个包都「拿起来能装」：APK 是 Release 变体（JS 打进包里、签名用模板自带 debug
  keystore），IPA 关签名归档后把 `.app` 塞进 `Payload/` 打成 zip（AltStore / Sideloadly 认）。
  上架的正式签名包仍走 EAS（`just ipa-eas`），CI 不碰凭证。
- `assets/poetry.db` 是 .gitignore 里的产物，所以 CI **必须**自己建库：别把 `db` 任务
  「优化」掉，也别指望本地 `dist/` 能拼进去。
- 本地 `tool/android.sh apk` 在 WSL 下**客户端**偶尔卡住不退（Gradle 其实已经
  `BUILD SUCCESSFUL`）：`kill` 掉脚本，手动
  `cp android/app/build/outputs/apk/release/app-release.apk dist/daily-poetry-<版本>-vc<N>.apk`
  再 `adb install -r` 即可，产物跟 CI 那个同源。

# 数据与简繁

- 语料在 `.data/chinese-poetry`（`just data`；`data-full` 再多取古文观止 / 幽梦影 / 论语 / 四书 / 蒙学），
  库产物 `assets/poetry.db`（`just db`，不入库）。标准模式下十四部集子共 95435 首
  （全唐诗 57599 + 全宋词 21049 + 元曲 10906 + 乐府诗集 3770 + 花间集 447 + 唐诗三百首 320
  + 诗经 305 + 宋词三百首 286 + 纳兰性德词 258 + 千家诗 214 + 毛泽东诗词 145 + 楚辞 65
  + 南唐词 45 + 曹操诗集 26），每日池 1966 首。
- 乐府诗集是**第二个语料来源**：`.data/yuefu/yuefu.json` 由 `scripts/fetch-yuefu.mjs`
  从中文维基文库抓（`Category:樂府詩集` 一百卷，`==曲调（作者）==` / `===诗题===` 两级标题切条目，
  题解 / `:` 注疏 / header-footer 剥掉）。它在 chinese-poetry 目录**外面**，`build-db.mjs`
  用 `join(dirname(DATA_DIR), 'yuefu', 'yuefu.json')` 找它 —— 别改成 `.data/chinese-poetry/` 下面，
  那是 sparse clone 的工作区。`fetch-yuefu` 按卷缓存原文到 `.data/yuefu/raw/`，重跑不重复请求；
  第五十八卷没维基化（`【詩題】朝代·作者` 纯文本，无 `===`），单独一套规则。
  乐府 **不进每日池**（大半是郊庙 / 燕射乐章），进池会把 1966 的轮换整体重排。
- 宋词三百首是**第三个语料来源**：`.data/songci300/songci300.json` 由 `scripts/fetch-songci300.mjs`
  从古文岛（原古诗文网）抓：https://www.guwendao.net/gushi/songsan.aspx 。全集页把九卷摊在一页，
  `<div class="typecont">` 切卷、`<div class="bookMl"><strong>卷一·唐五代词</strong></div>` 是卷名，
  条目是 `<span><a href="/shiwenv_xxx.aspx">词牌·首句</a>(作者)</span>`；正文在**详情页**的
  `<div class="contson">`（`<br />` / `</p>` 是换行），朝代取详情页的 `〔唐代〕`。
  286 首 / 114 位作者 / 9 卷，原文缓存到 `.data/songci300/raw/`（列表页 + 每首一页）。
  同样在 chinese-poetry 目录外面，`parseSongci300()` 用 `join(dirname(DATA_DIR), 'songci300', …)` 找它。
  - 题目是「词牌」或「词牌·首句」（`青玉案·元夕` / `水调歌头·丙辰中秋`），**副题必须留空**：
    `cipaiOf()` 优先认副题，往里塞东西词牌统计立刻串味（`·` 前段才是词牌）。
  - 词序（`丙辰中秋，欢饮达旦…`）在详情页是正文前面单独一个 `<p>`，照旧写成**正文第一行**。
  - 正文一句一行：`<br />` / `</p>` 换行后再按 `。！？；` 断句（`splitClauses()`），
    跟全宋词 / 唐诗的存法一致。
  - 校记整块丢（`EDITOR_NOTE`）：`(更短亭 一作：连短亭)` / `(后三句疑伪作)` 是编者注不是正文。
  - 朝代按详情页的 `〔唐代〕` / `〔五代〕` / `〔宋代〕` 映射成 `唐 / 五代 / 宋`（`五代` 不能
    简单剥「代」字，会变成「五」）。**进每日池**（选本是精选，跟唐诗三百首同理）。
  - 换源前用的是维基文库那版（283 首 / 82 作者，`=='''词牌'''（作者）==` 一条一首）；
    换源后**数量、题目形态、作者名（冯延巳）都变了**，所以 `SCHEMA_VERSION` 升到 7。
- 毛泽东诗词是**第四个语料来源，但抓不了**：知乎对脚本一律 403
  （`zhuanlan.zhihu.com/p/620593015` 是反爬壳页，`api/v4/articles/…` 也 403），
  所以走「浏览器存下来的页面 → `scripts/fetch-mao.mjs` 解析」：存档页放 `.data/mao/mao.html`
  （不入库），产物 `data/mao-poems.json`（145 首 / 98KB，**跟着仓库走**）才是建库的输入 ——
  `parseMao()` 读 `join(ROOT, 'data', 'mao-poems.json')`，fresh clone 不用再找那个页面。
  - 页面正文全在 `<div class="RichText ztext Post-RichText">` 的 `<p>` 里，编号行 `N. 体裁·题目`
    分首（`43～45. 十六字令` 这种一个编号段带几首，正文里用「其一 / 其二」分段，
    没有分段标记就按空行分），日期行 `1910年秋` 后面跟正文。
  - 题目统一成「体裁·题目」（`七律·长征` / `沁园春·长沙`），组诗缀 `·其N`（`十六字令·其一`）；
    **写作日期进副题**（`1925年秋`），详情页就是「选自《毛泽东诗词》· 1925年秋」。
  - `kind` 用「诗词」**不是「词」**：`isCiKind()` 只认「词」，一给这个号就会从
    `七律·长征` 里认出一个叫「七律」的假词牌（`cipaiOf()` 取 `·` 前段），词牌页立刻变垃圾。
  - 朝代一律「现代」，作者一律「毛泽东」；**不进每日池**（145 首里一半是残篇 / 联句 / 题词）。
  全宋词 / 元曲 属于主体语料，**不能**只放在 `FULL_DIRS` 里：`scripts/build-db.mjs` 的主体育法
  一直包含它们，语料缺失时只会「缺哪块跳哪块」地静默少两万多首。
  全唐诗 目录里混着全宋诗，`scripts/fetch-corpus.sh` 只按需取 `poet.tang.*.json` + `唐诗补录.json`。
- **坑**：`git sparse-checkout set` 在「模式没变」时是空操作——工作区里被删掉的文件
  不会补回来，「先 `just data`（旧版没宋词）+ 后 `just data-full`」就永远取不到那两块。
  所以脚本在 set 之后又跑一遍 `git checkout HEAD -- $DIRS` 兜底；`just data` 的
  「已存在就跳过」也点名抽查 `宋词/ci.song.0.json`、`元曲/yuanqu.json`、`全唐诗/poet.tang.0.json`
  而不是只看 `.data/chinese-poetry` 目录。
- 简繁双写：`*_tw` 列存繁體（繁体语料原样保留、简体源用 OpenCC `cn→tw`），
  `content/title/...` 存简体。App 端 `src/lib/script.ts` 的 `localizePoem()` 只做字段挑选，
  不引运行时转换库；检索同时 LIKE 简体列与繁体列。
- 改表结构必须同时改：`scripts/build-db.mjs` 的 `SCHEMA_VERSION`、`src/lib/db.ts` 的
  `DB_SCHEMA_VERSION`、`__tests__/helpers/memory-db.ts` 的 `SCHEMA`。
  **只加语料、结构没动也要把 `SCHEMA_VERSION` +1**：换库只认这个号，不升号老设备永远用旧库。
  （4 = 标准库并入全宋词 / 元曲；5 = 加乐府诗集；6 = 加宋词三百首；7 = 宋词三百首换源；
  8 = 加毛泽东诗词。）
  版本不一致时 `src/lib/db-bootstrap.ts` 会在启动时覆盖随包库，并按「题目 + 作者 + 首句」把收藏 / 足迹写回。
  覆盖会整份替换 `meta` 表，所以新增偏好设置时**必须**加进 `KEPT_SETTINGS` 白名单，
  否则换库会把用户设置重置（现有：`settings_theme / settings_push / settings_daily_gap /
  settings_daily_collections / settings_script / settings_font / settings_font_size /
  settings_layout / settings_punct / settings_tts_rate / settings_card_size /
  settings_card_script / settings_card_punct / challenge_log / settings_ai_enabled /
  settings_ai_base_url / settings_ai_model / settings_ai_api_key / settings_ai_prompt / settings_ai_provider`）。

# 每日推送（作者冷却 / 应景）

- 平日挑诗在 `src/lib/daily.ts`（纯函数，可单测）：以 1960-01-01 为起点逐日往前推，
  每天用 `dayNumber` 做种子的 mulberry32 抽**一位作者**，跳过最近 N 天出现过的，
  再从该作者的诗里抽一首 —— 「N 天内不重复作者」是构造出来的，不是抽完再筛。
  因此同一天在任何设备上都是同一首；作者数少于 N 时按作者数退化成轮流；
  没署名的诗统一算一位「佚名」（冷却身份只在挑选器内部用，不展示）。
- `settings_daily_gap`（`0|3|7|14|30`，默认 `7`）只影响平日轮换；档位表是 `GAP_OPTS`，
  设置页「每日推送 → 作者间隔」用 `Segment` 渲染，未命中值走 `gapKeyOf()` 退回默认。
- **每日精选**（`settings_daily_collections`，多选）：每日池不是写死的，
  设置页「每日推送 → 每日精选」就是那个下拉多选框（`src/components/multi-select.tsx`
  的 `MultiSelect`：字段点开从底部升起一份清单，逐项勾选，**至少留一部**）。
  - **诗词库里的「每日精选」小字跟着它走**（`(tabs)/library.tsx` 的 `CollectionCard`
    收一个 `daily` prop，来自 `dailyPrefs(db).collections`），**不再看建库时的 `daily` 列** ——
    那行小字是「这几天会从这里抽诗」的提示，用户把全宋词勾进来就该挂在它身上。
    「我的收藏」也在选集里，但它不是一个集子卡片，所以不上诗词库（它在收藏 tab）。
  - 能选的是**所有**集子（`dailyScopeOptions()`：精选的排前面、同档按收录数从多到少）
    + 最后那个虚拟集子「我的收藏」（`DAILY_FAVORITES = 'favorites'`，跟挑战出题池
    `CHALLENGE_FAVORITES` 是同一个值）。收藏为 0 时那一行是「我的收藏（空）」且点不动。
  - 语义是**整部纳入**：选了全唐诗就是 5.7 万首全是候选（不只 `daily = 1` 的），
    所以 `dailyPoolRows()` 不再带 `daily = 1` —— 空选集才退回「整个精选池」的老口径。
    「我的收藏」那一支查 `favorites` 表，与集子用 `UNION`（同一首不重复算，
    否则它在池子里占比翻倍、作者冷却也会把它当两首）。
  - **默认值不是「全选」**，是建库时 `DAILY_COLLECTIONS` 标了 `daily = 1` 的那九部
    （1966 首）：老设备和没存过设置的设备行为不变。`parseDailyScope(raw, available, fallback)`
    的第三个参数就是这个 fallback，`fallback` 也空了（测试库没 collections 数据）就返回空数组
    = 不限集子，整池。
  - **必须选择一个**：`parseDailyScope()`（读）/ `toggleDailyScope()`（写）/ `MultiSelect`（UI）
    三处同一套规矩 —— 取消到一部不剩时原样返回、最后一部点不掉；串是脏的 / 旧 id 全失效
    （换库、重下语料）都退回 fallback（那九部）。
  - 落库存的是逗号串，顺序按 `available` 写，同一个选择永远同一个串 —— 缓存指纹靠它对齐。
  - `poemForDay()` / `pickPoemForDate()` 多了第 4/5 个参数 `collections`（空 = 整池）；
    挑诗器缓存键是 `gap|集子`，换了集子就是另一条序列。池子读出来是空的（选集 id 全失效，
    或只勾了「我的收藏」而收藏是空的）`pickerFor()` 就**退回整池** —— 宁可多给几首，
    也别让首页开天窗。
  - 应景检索**不**跟着选集走：那是「节日 / 节气当天先推应景之作」，缩到 1966 首里
    大半节气会查无此人（见下条），所以还是扫全库。
  - 缓存指纹从 `push|gap` 变成 `push|gap|集子`（集子为空时还是 `push|gap`）；
    勾了「我的收藏」再多一段 `|favN`（收藏数量），否则加了收藏还要等旧缓存过期。
  - `settings_daily_collections` 在 `KEPT_SETTINGS` 白名单里，换库不丢。
- 应景（`poemForOccasion`）：拿节日 / 节气名（`occasion.label` + `keywords` 别名）在**全库**
  按题目检索，题目无命中再退到正文；命中集合按 `日期 + 节日 id` 的种子随机取一首
  （同一天稳定，来年换一首）。`ORDER BY daily DESC` 让精选池优先，冷门节气靠全库兜底；
  全库也没有才回退平日轮换（`pickPoemForDate` 的 `occasion: false`）。
- 24 个节气里大半在 1963 首精选池中零命中（立夏 0/2、小满 0/1…），所以应景检索**不能再**限定
  `daily = 1`，否则等于没做。
- 挑诗器按「库实例 + 档位 + 选集」缓存在 `WeakMap` 里（一次会话只建一次，逐日推到今天约 8ms）；
  测试里换 db 实例会重建，别把 20 多万次的循环写进断言。
- **隔夜缓存**（`src/lib/daily-cache.ts`）：挑今天的诗要跑应景检索（`LIKE '%词%'` 扫全库
  5.7 万行）或从 1960 年逐日推到今天，两步都在首屏必经路径上（桌面实测 75ms / 27ms）。
  所以首页画完后（`pickForDateCached()` 返回之后）**不 await** 地调 `prefetchUpcomingDays()`
  把往后 3 天的诗算好，写进 `meta` 的 `daily_picks`：
  `{ 'YYYY-MM-DD': { id, key: 'push|gap|集子', themed } }` —— 只存 id，不存正文。
  下次打开 `pickForDateCached()` 先读这条 KV（约 0.03ms）再 `getPoem(id)`。
  - 缓存**不改变结果**：`poemForDay` / `poemForOccasion` 都是「日期 + 池子 + 偏好」的纯函数，
    `__tests__/daily-cache-test.ts` 对拍「缓存 id == 现算 id」。
  - 偏好指纹 `key` 对不上（用户改了推送方式 / 作者间隔 / 精选诗集）就作废重算；
    只写今天及以后的日期（往回翻的日子不占缓存）；最多留 8 条（`CACHE_KEEP`）。
  - `daily_picks` **故意不进 `KEPT_SETTINGS`**：换库后旧 id 指向的是旧库的诗。
  - `prefetchUpcomingDays()` 用 `WeakSet<db>` 做「一整个会话只跑一次」的闸，
    测试想重跑得先 `resetPrefetchForTest()`。
  - 首页与诗词详情页都走 `pickForDateCached()`（别绕回去直接调 `pickPoemForDate`，
    那样缓存永远命中不了）。
- 首页翻日（`src/app/(tabs)/today.tsx`）：顶栏箭头 + **左右滑动**两条路改的是同一个
  `date` state。滑动用 `PanResponder` 包在 ScrollView 外面（`testID="today-swipe"`），
  判定在 `src/lib/swipe.ts`：`claimsSwipe()` 只在横向明显大于竖向（`|dy|*1.5 < |dx|`）时
  接管手势 —— 竖向的必须留给 ScrollView，否则上下滚诗会被吃掉；`swipeStep()` 松手时
  才用 56px 的真门槛，右滑 = 前一天、左滑 = 后一天。`next()` 的守门（不越过今天）写在
  `setDate` 的 updater 里，这样 `prev`/`next`/`PanResponder` 都是稳定引用，不用每帧重建。
- 测滑动的坑有两层，`__tests__/screens/today-screen-test.tsx` 的 `swipe()` 注释里写了：
  ① RNTL 派发事件前会**无参**调 `onStartShouldSetResponder` / `onMoveShouldSetResponder`
  探路，PanResponder 对无参调用一律 false → `fireEvent(view, 'responderGrant')` 被静默丢弃，
  只能直接调 View 上的 `onResponderGrant/Move/Release`；② `gestureState.dx` 是 PanResponder
  自己从 `event.touchHistory` 累计的，测试得喂 `touchBank` + 递增的 `mostRecentTimeStamp`，
  并且 `act` 要 `await`，否则后续用例会一起挂。

# 阅读设置（字体 / 字号 / 排版 / 标点 / 语速）

- 全部持久化在 `meta` 表的 `settings_*` KV 里，没有 AsyncStorage：
  `settings_font`（`system|song|kai`）、`settings_font_size`（**正文字号 px 字符串**，
  `'21'` 这种）、`settings_layout`（`horizontal|vertical`）、`settings_punct`（`keep|space`）、
  `settings_tts_rate`（`slow|normal|fast`）。
- 字号是**滑块**（`src/components/font-size-slider.tsx`，`@react-native-community/slider`），
  **10–24 号**、步长 1。老库里的四档键还有救：`bodySizeOf()`（`src/lib/typography.ts`）认
  `sm|md|lg|xl` 并按 `LEGACY_SIZE_SCALE` × 21 换算成 px，写回去就自动升级成数字
  （`xl` 换算出来 27.3，会被新上限 clamp 成 24）。
  `scaled()` 的下限是 **9** —— 必须比正文字号下限 10 小，否则缩到 10 号时行内小字
  （首句 13 号 × 10/21）反而比正文还大。
  **拖动只改界面、松手（`onSlidingComplete`）才落库**，否则一次拖动写几十遍 meta；
  页面用 `draftSize ?? bodySize` 显示，commit 时先清 draft 再 `setBodySize()`。
- 字族表在 `src/lib/typography.ts`，`AppTypographyProvider`（`src/typography.tsx`）
  读库并往下发 `family / bodySize / scale`（`scale = bodySize / 21`，`scaleOfBody()`）；
  `PoemLines` 不传 `fontSize` 时直接用 `bodySize`（px），行高固定 1.85 倍。
- 不打包字体：走系统 CJK 字族。Android `serif` 会落到 `NotoSerifCJK`（宋体感），
  没有楷体，所以 `fontOptions()` 在 Android 上过滤掉 `kai`；iOS 用 `Songti SC` / `Kaiti SC`。
- 竖排：RN 没有 `writing-mode`，`PoemLines` 把正文按 `columnsOf()` 拆成列，
  每列用 `toColumnText()` 逐字换行堆叠，外层 `flexDirection: 'row-reverse'` 从右往左排。
  **注意**：`row-reverse` 下 `scrollX=0` 是内容最左（也就是末句），所以横向溢出时
  必须 `scrollToEnd()`，否则长诗会从最后一列开始读（挂载 + `onContentSizeChange` 里各调一次，
  用户开始拖动后就不再自动跳）。
- 标点：`src/lib/punct.ts` 的 `hidePunct()` 把**每个**标点换成**一个空格**（不是删掉，否则两句
  黏在一起），**不合并**连续空格——「」，这种连着的一串要各留一位，压掉就又黏回去了；
  只去掉行首尾空格，**保留换行**——竖排的列数按行算，动换行会把版式搞乱。
- 竖排没有「空格宽度」这回事：`toColumnText()`（`src/lib/typography.ts`）把行内空白换成
  全角空格 `\u3000`，空位才跟字一样占整格；否则 `hidePunct` 换来的空格在竖列里会消失。
  标点只在 `PoemLines` / `PoemRow` 渲染时套，复制与朗读仍是原文标点。
- 卡片（`src/app/card/[id].tsx` + `src/components/share-card.tsx`）不跟阅读设置：
  正文字号默认 `CARD_BODY = 18`，题目 / 作者按 1.4 / 0.72 倍等比走，排版固定横排。
  卡片页底部的**字号滑块 / 用字（简繁）/ 标点（空·符）**是**局部 override**——
  state 用 `null` 表示「还没动过，跟设置」，`override ?? 设置值` 得到实际值，
  所以不用监听 provider 的异步加载，也**不会**把阅读设置写脏。
  `ShareCard` / `PoemLines` 因此各多出 `bodySize` / `script` / `punct` 覆盖 props。
- 分段选择器统一用 `src/components/segment.tsx` 的 `Segment`（`compact` 是卡片页那种
  小号版），别再在页面里复制一份；**多选**（设置的精选诗集）用 `src/components/multi-select.tsx`
  的 `MultiSelect`（下拉多选框）：字段上只显示摘要（「全部 15 部」/「唐诗三百首、诗经」/
  「A、B 等 5 部」+ `k/N`），点开是 `Modal` 里的清单，行尾带收录数。
  - 改一项就 `onChange` 一次（调用方即时落库），「完成」只是收起来 —— 没有「确定 / 取消」
    两段，因为字段上的摘要会直接变，不做草稿态反而不会丢改动。
  - 它自己拦「最后一项点不掉」（`accessibilityState.checked` 还在，但点了没反应）；
    `disabledKeys` 是另一种「这颗根本不选」（收藏为空时的「我的收藏」）。
  - testID 是 `-field` / `-option-<key>` / `-done` / `-backdrop` / `-hint`：RN 的 `Modal`
    在 `visible=false` 时 `render()` 直接 `return null`，所以**清单没展开时里面一行都不在树里**
    —— 测试必须先把 `-field` 点开。（摘要本身是纯函数 `summaryOf()`，单测在
    `__tests__/components/multi-select-test.ts`。）
- 朗读语速在 `src/lib/tts.ts`，`expo-speech` 的 `rate` 是倍率（1.0 = 系统默认，中文偏快，
  所以「标准」= 0.9）。`PoemActions` 每次朗读现读设置，改完不用重启。
- 朗读入口的显示条件在 `src/tts.ts` 的 `useTtsSupport()`：web 同步看 `speechSynthesis`，
  原生 `getAvailableVoicesAsync()` 空数组（没装 / 没启用 TTS 引擎）就收起。没有语音合成时
  `PoemActions` 不画「朗读」，设置页整段「朗读」（语速 + 试听）也不画。
  查询本身失败一律当作**支持**——查不到就藏功能比留个按钮更糟；有声音但不是中文也算支持
  （那是引擎语言包问题，不该由 App 替用户判断）。

# AI 解读（设置 → 详情页浮动按钮 → 缓存 + 追问）

- 配置全在设置页「AI 解读」段落：总开关 + 开启后才露出的 Provider / 模型地址 / 模型 / API Key / 提示词。
  键是 `settings_ai_enabled`（`on` / `off`）、`settings_ai_provider`、`settings_ai_base_url`、
  `settings_ai_model`、`settings_ai_api_key`、`settings_ai_prompt`，全部在 `KEPT_SETTINGS` 里（换库不丢）。
- Provider（`src/lib/ai.ts` 的 `AI_PROVIDERS`）用 `src/components/select.tsx` 的 `Select`
  （单选下拉，不是 chip / Segment），**默认 `deepseek`**（`AI_DEFAULT_BASE_URL` /
  `AI_DEFAULT_MODEL` 也改成了 DeepSeek 的 `deepseek-flash`）。内置 `deepseek / kimi / qwen / hy（混元）/
  bytedance（字节 / 火山方舟）/ glm（智谱）/ xiaomi（小米 MiMo）/ openai` 与 `custom`。
  选内置服务商会把预设的模型地址 + 模型一起写进 `settings_ai_base_url` /
  `settings_ai_model`（仍可在下方手改，改模型不会改 provider 标记）；`custom` 只写 provider 键，
  保留当前地址 / 模型让用户改成任意 OpenAI 兼容服务。`resolveAiProvider()` 优先认已存的合法键，
  旧库没有这个键时按已存地址 + 模型反推预设（对不上算 `custom`）。
  - 注意 OpenAI Key 与其它服务的 Key 共用同一个 `settings_ai_api_key`，切换服务商后要自己换 Key。
  地址 / 模型没改过用默认 `https://api.openai.com/v1` / `gpt-4o-mini` / 一段解读提示词；
  用户把地址或模型清空就保留为空，发起请求时直接提示去设置里填。API Key 允许留空
  （本地模型），为空时不发 `Authorization` 头。
- 网络 / 协议逻辑在 `src/lib/ai.ts`（纯函数 + 一个 fetch 封装）：
  - `chatEndpointOf()`：已是 `/chat/completions` 原样用；末段像版本号（`/v1`、`/v4`）
    补 `/chat/completions`；裸域名按 OpenAI 习惯补 `/v1/chat/completions`。
  - 标准 OpenAI 兼容 `POST`，body 是 `{ model, messages, stream: false }`；
    `messages` = `system`（提示词，空则默认）+ `user`（诗词原文，`poemMessageOf()`）+
    缓存里的历史对话。响应正文认 `choices[0].message.content` 的 string 或 parts 数组。
  - 非 2xx 优先展示接口返回的 `error.message`；网络异常 / 超时（60s AbortController）也转成
    可直接展示的中文文案。
- 缓存按诗 id 存 meta KV：`ai_chat:<poemId>`，内容是 `AiTurn[]`：
  `[{ role: 'assistant', content: '初次解读' }, { role: 'user', content: '追问' }, …]`
  （**首次的诗词原文不进缓存**，每次请求现拼）。`parseAiTurns()` 会过滤脏角色 / 空内容，
  只留最近 `AI_CHAT_MAX = 40` 条。`ai_chat:*` **故意不放进 `KEPT_SETTINGS`**：换库后诗 id
  可能指向另一首，旧解读一起清掉。
- `src/components/ai-assistant.tsx` 是详情页右侧浮动按钮（`testID="ai-float"`）+ 底部
  `Modal` 对话面板：点开时先 `loadAiChat()`，有缓存直接展示且**不发请求**；没有才自动发
  第一次解读并写回缓存。已有解读后底部输入框可继续追问，每一轮都会带上历史消息、成功就
  追加进同一份缓存；失败时回滚这次 question、把文字放回输入框、已有解读保留。
  - 只有 `settings_ai_enabled` 开启时 `src/app/poem/[id].tsx` 与首页
    `src/app/(tabs)/today.tsx` 才挂 `<AiAssistant/>`，并按 `poem.id` 做 `key`（翻日换诗会
    重新挂载）；两个页面都用 `useFocusEffect` 重读配置，从设置页改完回来立刻生效。
  - 输入法避让：Android edge-to-edge 下 `adjustResize` 不缩窗口、Modal 里 `KeyboardAvoidingView`
    也不可靠，所以 `AiAssistant` 自己监听键盘事件（iOS `keyboardWillShow/Hide`、Android
    `keyboardDidShow/Hide`），把键盘高度加到 overlay 的 `paddingBottom`，并按剩余高度限制
    面板 `maxHeight`——改输入区时别退回 `KeyboardAvoidingView`。
  - 组件 testID：`ai-float / ai-overlay / ai-panel / ai-close / ai-backdrop / ai-loading /
    ai-msg-<i> / ai-typing / ai-error / ai-retry / ai-input / ai-send`。测试里 `global.fetch` 直接打桩，
    `__tests__/ai-test.ts` 测纯函数 / 缓存 / 请求，`__tests__/screens/poem-ai-test.tsx` 测
    按钮条件、缓存命中、追问与失败重试。

# 诗词卡片（截图 → 相册 → 分享）

- `src/app/card/[id].tsx`：`?id=` 取诗，可选 `?date=`（每日一诗那天，印在底部）；
  `captureRef(viewRef)`（`react-native-view-shot`）截外层 `View`，**必须** `collapsable={false}`，
  否则 Android 会把这层拍平，截出来是空的。
- `src/lib/card-save.ts`：`expo-media-library` 的「相册」就是 MediaStore 的一个目录，
  `Album.create(name, [])` 会因为没有第一个文件而报错，所以必须先 `Album.get()`，
  存在就 `Asset.create(uri, album)`，不存在才带着这张图一起建。
- 权限：Android 10+ 往 MediaStore 插图片不需要权限，默认直接写、失败才要一次；
  iOS 必须先授权（调用方传 `askFirst`）。`app.json` 里的 `photosPermission` /
  `savePhotosPermission` 是 iOS 的用途文案。
- `src/lib/card-save.ts` 的 `shareImage()`：存成之后调 `expo-sharing` 弹系统面板
  （`mimeType: image/png` + `UTI: public.png`），返回 boolean —— 分享失败 / web 不支持
  **不影响「已保存」**，只决定要不要提示。`isAvailableAsync()` 为假时静默跳过。
- 卡片配色与字号写死在 `src/components/share-card.tsx`，不跟主题、不跟阅读字号：
  导出的图是给别人看的，版面要稳定。
- 卡片顶部是一行抬头：`CARD_MARK`（「每日诗词 APP」）+ 体裁芯片（`poem.kind`：诗 / 词 / 曲 / 文 / 蒙学）。
  两者在同一个 `styles.head` 里（`testID="share-card-head"`，横排居中、gap 8），
  别再拆成上下两行；芯片原来单占一行，2026-11 那版把它挪到抬头右边。
- **节日 / 节气**：带 `?date=` 的每日一诗，如果那天是节日 / 节气，**底部日期行末尾**多一个
  小芯片（红框红字，`borderColor` / `color` 都是印泥红 `ACCENT`，不填底）：
  `2026年11月7日 · 农历九月廿九 [立冬]`。顺序是用户定的：日期 → 农历 → 节日 / 节气，
  **不要**再回到题目上方那个大抬头（2026-11 第一版做过，嫌抢正文），也别夹到日期中间。
  判定在 `src/lib/lunar.ts` 的 `occasionTag()`，卡片侧拼在 `cardDateParts(date)` 里
  （日期 / 节日或节气 / 农历 三段）；`cardDateLine()` 把三段按**卡片上的顺序**
  （日期 → 农历 → 节日或节气）join 成一行给别处用。
  - 判定先认 `occasionFor()` 那一套（跟应景推送同一口径 —— 二月二 既是龙头节又是春分，
    两边都说春分，不会「诗是春分写的、卡片写龙头节」），农历库认得而我们没收录的节日
    （腊八节 / 中元节）再照名字显示。名字是农历库给的**简体**，不随卡片「用字」转换。
  - 只认 `date`，不认「今天」：收藏 / 详情页进卡片没有 `date`，不会凭空冒出一个节气。
  - 那一段是独立的 `<Text testID="share-card-occasion">`（要能上框），所以日期行
    `share-card-stamp` 里**不含**它；平常日子日期行还是纯字符串。
- 卡片页底部的**字号 / 用字（简繁）/ 标点（空·符）会记住上次的选择**：存在 meta 的
  `settings_card_size` / `settings_card_script` / `settings_card_punct`（三个键都在
  `KEPT_SETTINGS` 白名单里，换库不丢），读写都走 `src/lib/card.ts` 的
  `cardBodyOf()` / `cardScriptOf()` / `cardPunctOf()` —— 没存过就返回 `null`，
  此时字号用卡片默认 18、简繁 / 标点跟阅读设置；脏值 / 越界字号（`99`）读回来是 24。
  字号拖动**只在 `onSlidingComplete` 落库**（`onChange` 一次拖动触发几十遍），
  跟阅读设置的字号滑块是同一套路。它**不是**阅读设置，别写到 `settings_font_size` 上。
- 卡片上两个品牌位是**两个常量**（`src/lib/card.ts`）：顶部抬头 `CARD_MARK`（`每日诗词 APP`，
  说清这是哪个 App）；底部**只印** `cardDateLine()` 的「2026年11月3日 · 农历九月廿五」
  （`date` 没传就不画，连上面那条分隔线一起）；`CARD_BRAND`（`每日一诗`）现在**只做
  相册文件名前缀**，卡片上不再出现 —— 改它就等于改相册里的文件名。

# 集子（诗词列表 / 作者统计 / 词牌）

- 路由：`src/app/collection/[id]/index.tsx` 是**集子的落点页 —— 全部诗词**（`poems.tsx` 已并入，
  别再建回单页），顶栏右侧两个 `BarLink`：「按作者」→ `collection/[id]/authors.tsx`，
  词集才有的「按词牌」→ `collection/[id]/cipai/index.tsx`；
  `collection/[id]/cipai/[name].tsx` 是某个词牌的作品，`author/[name].tsx` 是某位作者的作品
  （参数 `name` / `coll` / `tw` / `id`）。
  `[id].tsx` 和 `[id]/index.tsx` 不能共存（`cipai.tsx` 与 `cipai/[name].tsx` 同理，所以词牌统计页是
  `cipai/index.tsx`），改结构时别再写回单文件；新增子页要同步 `_layout.tsx` 的
  `Stack.Screen name="collection/[id]/xxx"`。
  两个统计页的「全部诗词」走 `useBackOr()`（`src/components/bar-link.tsx`）：能返回就返回，
  深链直接进来（没有上一页）才 push 列表页。
- **作者表 / 词牌表是同一个组件**：`src/components/indexed-list.tsx` 的 `IndexedList`
  （分组标题 + 行 + 右侧字母条 + `getItemLayout`）。作者和词牌都是「首字母分组、组内数量多的在前、
  名字后面跟收录数、点进去看作品」，展示形式一旦分两份写就必然长歪。
  它只收 `{ name, nameTw?, count }[]` 按首字母分好组的数据 + 三个回调（`labelOf` / `testIDOf` / `onPick`），
  行的渲染、行高、跳转全在里面。
- **词牌**（`src/lib/cipai.ts`）：库里没有这一列，现算。
  - 副题里有词牌就用副题（花间集是「卷N·词牌」要剥卷次），否则看题目：
    **`·`（U+00B7）取前段**（『长相思·山一程』），**`・`（U+30FB）取后段**
    ——全宋词 2377 首写的是「别名・正名」（『酹江月・念奴娇』『凤栖梧・蝶恋花』），
    按别名各算一词牌会抖出 1409 个名字，认正名后归并成 884 个。两个字符长得很像，别合并处理。
  - 全宋词 / 宋词三百首的词牌**就在题目里**（`ci.song.*.json` 只有 rhythmic，建库时写进了 title），
    花间集 / 南唐词的副题才是 rhythmic。所以别改成只读 `subtitle`，那会让 2 万首全宋词变哑巴。
  - 只有 `kind === '词'` 的集子出词牌页（元曲是曲牌，没做），诗集进去直说「没有词牌」。
  - 词牌**统计**不在这里现算：建库时就算好写进随包 `assets/stats.json`（见下节「预统计」）。
    实时算的只剩「某个词牌的作品」——`poemsOfCipai()`（`src/lib/db.ts`）先按
    `title/subtitle LIKE '%词牌%'` 抄个超集，再用 `cipaiOf()` **精确比对**删掉误伤 ——
    「念奴娇」的 LIKE 超集 608 首里就有 1 首不是它。
  - 排序复用 `groupAuthors()`（词牌统计的产物形状跟 `AuthorStat` 一模一样），没另写一套分组。
- 首字母 / 排序全在 `src/lib/authors.ts`，用 `pinyin-pro` 现算（不落库、不加列、不改 schema）：
  - `pinyin(name, { surname: 'all' })` 才能把 曾 / 单 / 仇 / 查 / 乐 按姓氏读；
    仍有个别（如「尉迟恭」的尉）按常用音读，属于可接受的误差。
  - 「佚名」「无名氏」「无名」「不详」在 `ANON_NAMES` 里，**统一进 `#`（其他）**，
    否则会按拼音排进 Y / W 冒充真作者；没署名（空串）同样进 `#`，显示为「佚名」。
  - 组间 A→Z 且 `#` 最后（`compareLetters`）；**组内先比作品数（降序）**，同数再按全拼、
    再按名字；空串 sortKey 用 `\uffff` 垫底。作品数是这本集子里的收录数（建库时
    `COUNT(*) GROUP BY author` 算好写进 `assets/stats.json`），不是诗人一生的总量。
- 字母条 `src/components/letter-rail.tsx` 贴在**右侧**（拇指够得着、也不压名字），
  只渲染**实际存在**的字母（分组就是字母表），
  `SectionList` 的 `onViewableItemsChanged` 用 `useCallback([])`（RN 要求常量引用，
  而 `react-hooks/refs` 规则禁止渲染期读 `ref.current`）；`scrollToLocation` 外面必须 try/catch。
- **点字母不生效的坑**：`SectionList` 是虚拟化的，没量过的分段 `scrollToLocation` 会失败
  ——没有 `getItemLayout` 又没给 `onScrollToIndexFailed` 时，RN 只打一行 warning 就静默不动；
  就算给了 `onScrollToIndexFailed`，它也只能拿 `_averageCellLength`（已量过的那几十格的平均值）
  去估位置，而「标题 26px / 作者行 44px」混在一起的平均值乘以全唐诗那 3700 个扁平下标，
  误差是**几百行**（表现：高亮换了，列表停在别的字母）。
  现在的做法是**直接给精确坐标**：`src/lib/section-layout.ts` 的 `makeSectionLayout()`
  按「每组 = 1 标题 + n 行 + 1 空尾部」算前缀和，`IndexedList` 把行 / 分组标题的**高度写死**
  （`ROW_PAD + 行高(字号×1.4)`、`HEAD_H = 26`），列表头部高度靠 `onLayout` 量一次当起点；
  于是 `scrollToLocation` 一次到位，`onScrollToIndexFailed` / 粗滚重试那套全删掉了。
  **改行高必须同时改 `getItemLayout` 的口径**，否则跳转就会歪（`sectionsHeight()` 是它的总和）。
- **预统计走 JSON，页面不跑运行时 SQL**（`assets/stats.json`，约 280KB / gzip 65KB，**产物入库**）：
  - 生成 `scripts/build-stats.mjs`：`just db` / `db-full` 建完库顺带跑；只校验不写盘加 `--check`
    （`just dbcheck`，`just check` 也调它）。算的就是两条 —— `GROUP BY author`（带
    `MAX(author_tw)`）和拿 `cipaiOf()` 过一遍整集（这就是以前页面里那件「把 2.1 万首正文全读进内存」的事）。
  - 形状 `{ version, collections: { [id]: { total, authors: [{name,nameTw?,count}], cipai: [...] } } }`；
    `nameTw` 跟 `name` 一样就**省略**（省几百 KB 的重复）；`version` 对应 `src/lib/stats.ts` 的
    `STATS_VERSION`。`total` 是集子总首数，**作者 count 之和未必等于它**（没署名的诗算 `''` 这位作者）。
    只有 `kind === '词'` 的集子算词牌，其余 `cipai: []`。
  - **建库脚本是 .mjs，只能把 `src/lib/cipai.ts` 的两条规则（`VOLUME` / `·` / `・`）照抄一份**，
    改词牌规则**必须两处一起改**；`__tests__/assets/stats-test.ts` 会用 TS 那边现算一遍对拍，
    漏改一条就红（它还校验集子不多不少、`total` 对得上、作者跟 `GROUP BY` 一致）。
  - 页面侧 `statsOf(coll)`（`src/lib/stats.ts`）**同步**返回，不用 `await`；
    `collection/[id]/cipai/index.tsx` 因此不再 `poemsOfCollection` 整集装载。
    `authorsOfCollection()` 已删除 —— 要作者统计就 `statsOf()`。
  - 组件测试：内存库里造的数据不可能出现在随包 JSON 里，用 `__tests__/helpers/stats.ts` 的
    `seedStats(db)` 按内存库现算一份塞进 `setStatsForTest()`；**改过库（例如 `UPDATE ... author_tw`）
    要再调一次**，否则页面读到的是改之前的。
- 统计页的量：全唐诗 3650 位作者（`quantangshi`）、全宋词 884 个词牌（最多的是浣溪沙 817 首），
  唐诗三百首 75 位，宋词三百首 114 位作者 / 136 个词牌（最多的是清平乐 11 首），
  毛泽东诗词只有一位作者（145 首全归「毛泽东」；`kind` 是「诗词」不是「词」，没有词牌页），
  诗经 305 首全是「佚名」→ 只有一个「其他」分组。
  作者作品数之和必须等于集子总首数（测试盯着这条）。

# 诗词挑战（填空十题）

- 入口在收藏页标题右边那块（`testID="challenge-entry"`）→ `src/app/challenge/index.tsx`（选题源）
  → `src/app/challenge/[pool].tsx`（对局）；战绩在 `src/app/challenge/log.tsx`
  （入口页**右上角** `challenge-log-entry`，只显示「战绩 N」徽标，明细全在这页）。
  `pool` 是 `favorites` 或集子 id，可带 `?seed=` 复现某局；
  **三个路由都得在 `_layout.tsx` 里 `Stack.Screen`**（`challenge/index` / `challenge/[pool]` / `challenge/log`）。
  选题源名「我的收藏」来自常量 `CHALLENGE_FAVORITES = 'favorites'`（`src/lib/db.ts`）。
- 出题全在 `src/lib/challenge.ts`（纯函数，可单测）：抽诗 → 按行断句 → 挑一句挖成 `BLANK` → 配三个干扰项。
  种子走 `src/lib/random.ts` 的 `rng()`，**同一天同一来源出同一份题**，重开一局才换种子。
  挖空只从 `content`（简体正文）派生，要繁体就让调用方先 `localizePoem()` 再传进来。
- **语料噪声必须挡在门外**（不挡会出「（〖1〗句次成公简诗句后」这种题）：
  - 全唐诗《补录》里混着约 570 首整理稿 / 校勘记，正文带 `〖〗［］` —— `buildChallenge()` 整首跳过；
  - 候选句只收**纯汉字**（`HAN_ONLY`），夹着数字 / 字母 / 拼音的一律不挖；
  - 括号 / 引号 / 书名号也算断句符（`CLAUSE_SEP`），否则注明会整段被当成一句。
- 挖空句 5–16 个字（`BLANK_MIN` / `BLANK_MAX`）：太短能猜出来，太长选项排不下。
  干扰项按**字数接近**挑（先 ±2，再 ±5，最后不限），候选句来自池子里所有诗——
  所以池子至少要 `CHALLENGE_MIN_POOL = 4` 首，入口页按这个数禁用不够的来源。
- 池子不足十首时不报错，**一首诗出多题**（每遍重新洗牌挑另一句，遍数给到 `size + 2`），
  实在凑不满就返回少几题，页面照样能玩。
- 评级 `rankOf()`：6 及格 / 8 优秀 / 10 诗仙下凡（`PASS_RATE` / `GOOD_RATE`），
  题数不是十题按比例算，全对永远是「诗仙下凡」，`total <= 0` 落到 `fail`。
- **分数线只活在代码里，不上 UI**：入口页不再列「6 / 10 及格、8 / 10 优秀」，
  结果页 low 分只给「加油」（`RANKS.fail.label`），`RANKS[*].hint` 里也**不许出现题数**
  （`challenge-test` 有一条正则盯着）。要加档位就改这里，别把门槛抄回页面。
- 结果页入场动效在 `[pool].tsx` 内部两个小组件：`Pop`（分数 spring 弹一下）、
  `Rise`（`delay` 错开的淡入 + 上浮，评级 120 / 提示 240 / 用时 340 / 全对 460）。
  都用 `useNativeDriver: true` + `clamp`（spring 会过冲，opacity 超出 1 会闪白）。
  加新行就再包一层 `Rise`，别在 `resultHead` 外面套 ScrollView 动画。
- 战绩（用时 / 答对数 / 参与时间 / 来源）存 `meta` KV 的 `challenge_log`，**不建表**；
  入口页只查「有几局」（给右上角徽标），明细页 `challenge/log.tsx` 才整份读，用它自己的 `useFocusEffect`；
  所以这次没动 `SCHEMA_VERSION`；只留最近 `CHALLENGE_LOG_MAX = 20` 局，新的排最前。
  `challenge_log` 已进 `src/lib/db-bootstrap.ts` 的 `KEPT_SETTINGS`（换库不清战绩）。
  将来要按月统计之类再建表，那时才需要升 schema。
- **`challengePoems()` 的两层排序**：内层 `ORDER BY RANDOM() LIMIT ?` 抽 40 首，
  外面再包一层 `ORDER BY id` —— 行序是 `buildChallenge()` 洗牌的输入，
  不固定的话同一个种子会出不同的题（测试直接飘）。
- 页面写法上两个已有的坑：换一局用**外层组件换 `key` 重挂载**，不要 `useEffect` 里 `setState`
  （`react-hooks/set-state-in-effect`）；开局时刻用 `useRef(0)` 在 effect 里写，
  **别在 render 里读 `Date.now()`**（`react-hooks/purity`）。
- 战绩行里的分数带 `testID="challenge-log-score"`：汇总块里也有个「8/10」，
  测试用 `getByText` 会撞车。

# 图标 / 启动图（`just assets`）

- 全部由 `scripts/make-assets.py`（Pillow）生成，产物在 `assets/images/`：`icon.png`、
  `android-icon-{foreground,monochrome}.png`、`splash-icon.png`、`splash-icon-dark.png`、
  `favicon.png`、`tab/*.png`。换图标 = 替换根目录 `logo.png` 再 `just assets`，别再手改 PNG。
- **换完图标必须 `just native-reset`（= `rm -rf android ios` + `expo prebuild --clean`）再装机**：
  `android/` 是 prebuild 产物（`.gitignore` 里），`expo run:android` 在它已存在时**不会**重跑
  prebuild，`res/mipmap-*/ic_launcher*.webp`、`drawable-*/splashscreen_logo.png` 全是旧的
  —— 表现就是「素材明明换了，装出来还是老图标」。app.json 的 `icon` / `adaptiveIcon` /
  `expo-splash-screen` 改动同理。
- 印章是从 `logo.png` **抠出来的**。阈值不写死：纸底亮度按 **P60** 现量（源图亮一点暗一点
  都不用改代码），纸底 −26 以下算纸、再往下 36 级过渡、−62 以下是纯印泥。26 级余量是**必须**的：
  少了纸纹噪点会透出来，深色启动图上就是一层红灰（`splash-icon` 四角 alpha>10 现在是 0%）。
  外框只看「够深且偏红」的列 / 行分布（各取 >10 个印泥像素），投影和脏点撑不大框；
  crop 后再留 5% 白。
  **透明像素要填印泥色**，否则缩放时边缘朝纸色漂，透明底上会留一圈白光。
- 版式沿用老口径：`icon.png` 纸底（`#F4EDDA`）+ 印章占长边 60%，`android-icon-foreground`
  透明底 59%（落在 66% 安全区内），`splash-icon` 62%，`favicon` 朱砂底 + 白色印章 68%，
  `monochrome` 是白色剪影（Android 13 主题图标只取 alpha）。
- 存图前**量化到 256 色**（`save()`）：原图带纸纹，真彩 RGBA 每张 400–500KB，
  量化后整套 332KB 且肉眼看不出差别。别改回真彩。
- 深色启动图单独一张 `splash-icon-dark.png`（`app.json` 的 `plugins.expo-splash-screen.dark.image`）：
  深红印泥贴在 `#181510` 上几乎看不见，得换成纸色的「反白印」`CREAM_INK`。
- `logo.png` 是**源图**，得跟着仓库走（`just assets` 依赖它）；`tab/*.png` 仍从
  `@expo/vector-icons` 的 Ionicons.ttf 渲染，跟 `(tabs)/_layout.tsx` 里的图标名对得上。

# 官网（`docs/`）

- 纯静态三件套，无构建步骤：`docs/index.html`（**简体是唯一真相**）+ `docs/style.css` + `docs/app.js`，
  资源在 `docs/assets/`。GitHub Pages 直接把 Pages 源指到 `/docs` 即可，预览 `just docs-serve`。
- **简繁不是逐字转换，是整串对照表**：`tool/docs-i18n.mjs` 把 index.html 里每个文本节点 /
  `alt` / `aria-label` / `content` 的简体原文（trim 后）当键，用 OpenCC `cn→twp` 转出臺灣正體当值，
  写进 `docs/assets/i18n.js`（约 200 条，23KB）。`app.js` 在 DOM 上按 trim 后的整串查表替换 ——
  所以**改完 HTML 文案必须 `just docs-i18n`**，否则繁体模式里新句子原样露出简体；
  `just docs-check` 只校验不写盘（对不上退出码 1）。
  - 别把逐字转换塞进运行时（`opencc-js` 的浏览器包 2.3MB，且会翻坏「后台 / 里面 / 皇后」这类词）。
  - 键里带换行 / 缩进也能对上（两边都从同一份 HTML 抠），但整段重排过就要重跑。
  - 动态文案（三态主题、按钮 aria）写在 `app.js` 里自己维护，**不进对照表**；
    它们所在的元素挂 `data-no-i18n`，`collect()` 会跳过。
- **主题三态**：`跟随系统 / 浅色 / 深色`，循环切换，selection 存 `localStorage.dp-theme`
  （`auto` 是**删键**，不是写 `"auto"`）。首屏 `<head>` 里的内联脚本先定一次
  `data-theme`（避免刷新闪白），`app.js` 再接管按钮与 `matchMedia` 的 `change`。
  **取不到系统偏好**（没有 `matchMedia`、或读不到）一律按**深色**——深色是纸墨主题的主场。
  注意 Chrome `--headless` 默认报 `prefers-color-scheme: dark`，别看错成「跟随系统没生效」。
- **语言**：`localStorage.dp-lang`（`hans|hant`）；首屏内联脚本按 `navigator.languages`
  挑第一个 `zh` 的变体（`Hant` / `-TW|-HK|-MO` 走繁体），没存过就跟随浏览器。
  `data-theme` / `data-lang` 都挂在 `<html>` 上，CSS 靠 `:root[data-theme="dark"]` 换 token
  （颜色照抄 `src/theme.tsx` 的宣纸 / 夜读两套）。
- **截图**：全部来自 Release APK（Debug 变体没有 JS bundle，拔线即白屏），
  由 `tool/screenshots.sh shoot-all` 出原图再压成 **720×1600 / 256 色**（`webp` 子命令只做压缩），
  放 `docs/assets/screenshots/`。`index.html` 里每张图都包在
  `<button class="phone" data-shot="名字">` 里 —— **灯箱就是遍历所有 `[data-shot]`**，
  按 DOM 顺序翻页，说明取同级 `<figcaption>`。新截图不加 `data-shot` 就进不了灯箱。
  - 同一张图在首屏预览和正文章节里各有一份，灯箱**按 `img src` 去重**，
    不去重的话「下一张」会原地踏步。
- **深浅两套图**：有深色版的图都带 `data-dark="…-dark.png"`，`app.js` 的 `applyShotTheme()`
  跟着主题换 `src`（先把原值存进 `dataset.light`，切回来再换回去）；深色图在
  `requestIdleCallback` 里预取，换主题才不会闪一下空框。
  `settings.png ↔ settings-dark.png` 是**互为明暗**的一对（不是两个不同页面），
  所以 `settings-dark` 的 `data-dark` 指回 `settings.png`。
- 出图两种序列：`bash tool/screenshots.sh shoot-all` 出浅色，
  `DP_DARK=1 bash tool/screenshots.sh shoot-all` 走**同一套步骤**、产物带 `-dark`
  （开头先切「深色」主题；收藏那步**跳过**点红心 —— 深色序列再点就是取消收藏，
  两次的列表对不上）。`webp` 只做压缩，已是 720×1600 的直接跳过（反复过 LANCZOS 字会糊）。
- 脚本按 testID 点，集子 id 用建库时那个（全宋词是 **`collection-ci`**，不是 quansongci）；
  诗词库网格只渲染前十张卡片、滚不到后面的集子，要去别的集子直接走深链：
  `adb shell am start -a android.intent.action.VIEW -d "dailypoetry://collection/ci"`
  （路径就是 expo-router 的路由，`poem/2`、`settings` 同理，比一层层点稳）。
- 脚本里三条纪律（都是被坑出来的，改脚本时别退回去）：
  - **回 tab 一律 `tab <x>`，不要裸 `tap_xy <x> 2230`**：详情 / 集子 / 设置这些压栈页
    底下没有 tab 栏，那个坐标正好落在页面自己的按钮上（诗篇详情 y2211–2337 被操作条占满）。
    `tab()` 先用 `tab_bar_visible()`（找 `navigation_bar_item`）判断，不在根上才 BACK 回来。
  - **所有 adb 调用都套 `timeout`，`ui_dump_xml` 还要重试**：`uiautomator dump` 偶发
    无限挂起（不报错、永远不回，见过 7 分钟），表现为脚本像死了一样。超时按「这次没抓到」
    处理让上层重试，别当崩溃。`el_tap` 同理会 dump 最多 5 次再报错 —— 刚切过来的页面首帧
    可能还没画完。
  - **切主题不走 UI**：设置页「外观」在最底下、`我的` 那排是 sticky 头，滚到底之后
    uiautomator 报的 bounds 是坏的（y2 < y1），点下去全靠运气。设备是 root + 自带
    `sqlite3`，`set_theme <auto|light|dark>` 直接改 meta 的 `settings_theme` 再冷启动
    —— 白名单里的键，换库也不丢。两个序列**开头都写一遍**主题（深色序列会把库里留成 dark）。
- **首屏预览切换器**：`.hero__frames` 里八张 `figure.hero__frame[data-preview]` **叠在同一个
  grid 格**上（`grid-area:1/1` + `opacity/visibility` 过渡；用 `display:none` 容器高度会跟着跳），
  顶部导航的 `a[data-preview]` 与手机截图正下方 `.hero__menu` 里的 `button[data-preview]`
  悬停 / 聚焦 / 点击都调 `showPreview(key)`；后者是两行四列的胶囊（`grid-template-columns: repeat(4)`，
  桌面 `max-width: 320px`、窄屏 360px），亮着的那颗 `.is-on` = 当前这张图，`aria-pressed` 同步。
  加一页 = 加一个 frame + 一个 nav 链接 + 一颗菜单按钮，三处 key 必须同名（现在：`daily / reading /
  card / favorites / library / challenge / data / tech`）。导航在 ≤1040px 收起，
  **菜单不收起** —— 窄屏换图只能走它（老版这里只是句 `.hero__hint` 提示，已经在 1040px 以下隐藏）。
- 版式：`.split`（图文左右交替，放 1–2 张）× `.band-head` + `.shots--row`（文字在上、
  四部手机并排，放 3–4 张）。四张挤进半栏会缩到 200px 宽、字全糊，所以那几个区块用横贯版式。
  `figure.shot` 的 `figcaption` 是给人看的一句话说明，别写成文件名。
- 验证排版：`just docs-serve` 后浏览器打开即可；WSL 里 **Windows 侧 Chrome 连不上 WSL 的
  http 端口**（NAT），但 `file:///E:/work/github/daily-poetry/docs/index.html` 能直接打开，
  headless 截图 + `--virtual-time-budget` 足够查溢出（截图窗口给得越矮，`loading="lazy"`
  的图越可能在截屏时还没画完，看到黑块不是样式坏了，把 budget 加到 20s）。
  交互（主题循环 / 简繁 / 首屏换图 / 灯箱翻页）不用肉眼：`--dump-dom` 里能看到
  `data-theme`、`img src`、`.hero__frame.is-on`、`#lightbox[data-open]` 这些结果值 ——
  在页面末尾临时插一段脚本操作 DOM 再 dump 就行（验完删掉临时文件，别提交）。

# 提交与推送

- **每次开发收尾（功能做完 / 修完 bug / 写完文档）都要 `git commit` 并 `git push` 到
  `origin/main`**（<https://github.com/freewu/daily-poetry>），别把改动留一堆在工作区里。
  提交前跑 `just check`（DB 校验 + `tsc` + `expo lint` + `jest`）；只动文档 / 官网时至少跑
  `just docs-check`。
- 提交信息用 `type(scope): 中文一句话`（现有历史：`feat(card): …`、`fix(tool): …`、`docs: …`），
  正文写「为什么」而不是复述 diff。
- 工作区里常有别处正在改的东西：**只 `git add` 本次相关的路径**，别 `git add -A`；
  同一个文件里混着两件事时用 `git add -p` 挑 hunk（`AGENTS.md` 就常这样）。
- WSL 里的 `git push` 走 `http.proxy = 127.0.0.1:7897`（Windows 上的 Clash Verge），
  Clash 没开 / 只监听 Windows 本机时报 `Failed to connect to 127.0.0.1 port 7897`。
  这时**换成 Windows 的 git 推**（它才看得见那个代理）：
  `cmd.exe /c "cd /d E:\work\github\daily-poetry && git push origin main"`。
