// ============================================================================
//  ジェットコースター (Bloxd.io World Code)
//
//  乗り方  : 列車か緑の箱を右クリック、または !ride。数秒後に自動で発車する (定員 6 人)
//  コマンド: !ride (乗る)  !go か橙の箱 (すぐ発車)  !view (視点の切替)  !exit (降りる)
//            !coaster (作り直し)
//            !fix  (レールがばらばらに見えるとき。向きの計算方法を順に切り替える)
//            !debug (うまく動かないとき、今の状態と失敗した処理をチャットに出す)
//            !roll (宙返りで画面の傾きが変なとき。正 -> 逆 -> なし の順に切り替える)
//
//  物理    : 列車は 75 ブロックの高さから、重力・空気抵抗・摩擦だけで走る。
//            外から押すのは 乗り場の送り出し・巻き上げ・ロケット加速・ブレーキ だけ。
//  文字    : 画面に出すのは発車前の 3, 2, 1 だけ。操作の返事は音で知らせる (作れなかったときと !debug だけチャットに出す)
//  注意    : ワールドのブロックは一切変更しない (すべてメッシュ)。
// ============================================================================

const CFG = {
    origin: [0, 10, 40],    // 乗り場の基準点 (y は地面の高さ)。装置は x -130〜+137, z -5〜+77, 高さ 76 に広がる
    autoBuild: true,        // ワールド開始時に自動で作る
    waitSec: 6,             // 最初の人が乗ってから発車するまで
    view: "car",            // 最初の視点。car = 車載 / chase = 列車を追う / free = 自分のカメラ
    fov: 85, fovFast: 105,  // 車載カメラの視野角 (ふだん / 落下と加速の後)。酔いやすい人は両方 80 に
    shake: 1,               // 画面の揺れ (0 = なし)
    roll: 1,                // 画面の傾き (1 / -1 / 0)
    rollDelay: 2,           // 傾きを遅らせる tick 数。列車の表示の遅れと合わせる
    rotMode: 0,             // レールの向きの計算方法 (0〜3)。!fix で切り替わる
    music: "Epic1",         // 乗車中の曲 (null = 変えない)
    segments: 125,          // レールの分割数 (メッシュはこの 2 倍。上限はワールド全体で 400)
    lamps: 70,              // レールの下の光の数 (遠くからもコースの形が見える。流れて速さも感じる)
    hideDist: 260,

    // 物理
    airDrag: 0.0011, friction: 0.012,
    liftSpeed: 10,          // 巻き上げの速さ
    holdSec: 1.8,           // 頂上の崖っぷちで止まる時間
    launchSpeed: 39, launchPower: 14,
}

const G = 9.8
const DEG = Math.PI / 180
const STEP = 1 / 60
const CARS = 3, CAR_GAP = 3.2, SEATS = 2
const TAG = "[コースター] "
const DB_KEY = "coaster_state", DB_SET = "coaster_settings", DB_RIDERS = "coaster_riders"

const COL = {
    red: [255, 50, 50], white: [245, 246, 250], gold: [255, 200, 40], orange: [255, 130, 30],
    cyan: [40, 220, 240], blue: [50, 110, 255], purple: [185, 80, 255], pink: [255, 70, 180],
    green: [50, 220, 110], gray: [120, 128, 145], dark: [35, 40, 55], yellow: [255, 235, 60],
}
// 区間ごとのレールの色 (2 色を交互に並べると、流れる縞で速さが伝わる)
const PAINT = {
    station: ["gray", "white"], lift: ["gray", "yellow"], crest: ["yellow", "white"], edge: ["red", "yellow"],
    drop: ["red", "white"], loop: ["orange", "gold"], hill: ["cyan", "white"], turn: ["blue", "cyan"],
    launch: ["pink", "yellow"], roll: ["purple", "pink"], helix: ["green", "yellow"], hops: ["cyan", "white"],
    brake: ["gray", "red"], home: ["gray", "white"],
}

// ---------------------------------------------------------------- 状態
const M = {
    mode: "none",           // none / building / ready / count / run
    parts: [], P: {}, trash: [], trashWait: 0,
    job: null, restarts: 0, ghosts: 0, wantBuild: CFG.autoBuild, cleaned: false,
    todo: [],               // 受け付けた操作。1 tick に 1 つずつ行う
    tasks: [],              // 乗り降りの設定。1 tick に少しずつ進める
    wantRide: [],           // コースができる前に乗ろうとした人。完成したら自動で乗せる
    rot: CFG.rotMode, roll: CFG.roll,
    riders: {},             // プレイヤー ID -> { car, seat, view, saved, rollSent }
    count: 0, ticks: 0,
    resend: null,           // !fix の後、向きを送り直している途中の番号
}
let T = null                // コースの形
let R = null                // 列車の状態
const lastClick = {}, warned = {}

// ============================================================================
//  API 呼び出し (すべてここを通して try / catch で保護する)
// ============================================================================
function call(name, ...args) {
    try {
        return api[name](...args)
    } catch (e) {
        if (!warned[name]) {
            warned[name] = String(e).slice(0, 120)
            try { console.log(TAG + "API error " + name + ": " + e) } catch (e2) { /* 何もしない */ }
        }
        return undefined
    }
}

const players = () => call("getPlayerIds") || []
const riderIds = () => Object.keys(M.riders)

function say(playerId, text, color) {
    if (playerId) call("sendMessage", playerId, TAG + text, { color: color || "#ffffff" })
    else call("broadcastMessage", TAG + text, { color: color || "#ffffff" })
}

function world(p) {
    return [CFG.origin[0] + p[0], CFG.origin[1] + p[1], CFG.origin[2] + p[2]]
}

// 乗っている人には距離に関係なく、周りの人には列車の位置から聞こえる
function sound(name, volume, rate) {
    const v = clamp(volume, 0, 1), r = clamp(rate, 0.5, 4)
    const pos = { playerIdOrPos: world(along(T.p, R.s)), maxHearDist: 90, refDistance: 12 }
    for (const id of players()) {
        if (M.riders[id]) call("playSound", id, name, v, r)
        else call("playSound", id, name, v, r, pos)
    }
}

// 操作の返事。押した本人にだけ聞こえる
function reply(playerId, ok) {
    if (ok) call("playSound", playerId, "uiClick", 0.8, 1.2)
    else call("playSound", playerId, "rpgMetalPot1", 0.6, 0.6)
}

function banner(text, ms) {
    for (const id of riderIds()) call("queueMiddleTextUpper", id, text, ms)
}

// ============================================================================
//  数学の補助
// ============================================================================
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t, 0, 1))
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const unit = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1
    return [a[0] / l, a[1] / l, a[2] / l]
}
// p から a を u だけ, b を v だけ, c を w だけ進んだ点
const move = (p, a, u, b, v, c, w) => [0, 1, 2].map((i) => p[i] + a[i] * u + b[i] * v + (c ? c[i] * w : 0))

// ============================================================================
//  コースの形 (x=東, y=上, z=北。CFG.origin からの相対座標)
// ============================================================================
// 制御点を順に並べ、なめらかな閉曲線 (3 次 B スプライン) で結ぶ。u は座席から見た「上」の向き
function layout() {
    const c = [], tags = {}
    const pt = (x, y, z, ux, uy, uz) => c.push({ p: [x, y, z], u: ux === undefined ? [0, 1, 0] : [ux, uy, uz] })
    const tag = (name) => { tags[name] = c.length }
    // 水平な円弧。(cx,cz) を中心に角度 a0 から a1 (度) まで。y(k) は高さ、bank は内側への傾き (度)
    const arc = (cx, cz, r, a0, a1, n, y, bank) => {
        for (let i = 0; i <= n; i++) {
            const k = i / n, a = (a0 + (a1 - a0) * k) * DEG
            const b = bank * Math.min(1, 0.35 + 2.6 * Math.min(k, 1 - k)) * DEG
            const rr = typeof r === "function" ? r(k) : r
            pt(cx + rr * Math.cos(a), y(k), cz + rr * Math.sin(a), -Math.cos(a) * Math.sin(b), Math.cos(b), -Math.sin(a) * Math.sin(b))
        }
    }

    // --- 乗り場 -> 巻き上げ坂 (高さ 75) ---
    tag("station")
    for (const x of [-34, -24, -14, -4]) pt(x, 1.2, 0)
    tag("lift")
    pt(5, 1.6, 0); pt(14, 6, 0)
    for (let i = 1; i <= 5; i++) pt(14 + i * 14, 6 + i * 11.7, 0)
    pt(93, 71.5, 0); tag("crest"); pt(101, 74.6, 0)
    arc(108, 9, 9, -80, 80, 5, () => 75, 18)
    // --- 崖っぷちで一時停止 -> 80 度の落下 ---
    tag("edge")
    pt(103, 75, 18); pt(98, 74.4, 18)
    tag("drop")
    pt(93.6, 70.5, 18); pt(90.6, 62, 18); pt(88.4, 51, 18); pt(86.2, 40, 18); pt(83.4, 29, 18)
    pt(78.6, 18.5, 18); pt(70.5, 9.5, 18); pt(59.5, 4, 18); pt(48, 2.6, 18)
    // --- 斜めに倒した巨大ループ (上で小さく下で大きい、しずく形) ---
    tag("loop")
    {
        const tilt = 22 * DEG, top = 13, bottom = 33, shift = 8, n = 20
        let X = 0, Y = 0
        for (let i = 0; i <= n; i++) {
            const f = i / n * 2 * Math.PI
            const x = 38 - X, y = 3 + Y * Math.cos(tilt), z = 18 + Y * Math.sin(tilt) + shift * ease(i / n)
            pt(x, y, z, Math.sin(f), Math.cos(f) * Math.cos(tilt), Math.cos(f) * Math.sin(tilt))
            for (let k = 0; k < 40; k++) {
                const g = f + (k + 0.5) / 40 * 2 * Math.PI / n
                const ds = (top + (bottom - top) * (1 + Math.cos(g)) / 2) * 2 * Math.PI / n / 40
                X += Math.cos(g) * ds
                Y += Math.sin(g) * ds
            }
        }
    }
    // --- 体が浮く大きな丘 ---
    tag("hill")
    for (const [x, y] of [[-4, 3.4], [-16, 8], [-27, 18], [-37, 28.5], [-48, 34], [-59, 29], [-69, 20.5], [-79, 12], [-89, 6.5]]) pt(x, y, 26)
    // --- 横倒しの急旋回 ---
    tag("turn")
    arc(-104, 50, 24, -85, -275, 8, (k) => 4 + 17 * Math.sin(Math.PI * k), 82)
    // --- ロケット加速 (光のゲート) ---
    tag("launch")
    for (const x of [-90, -76, -62, -48, -34, -20]) pt(x, 3, 74)
    // --- 空中で 1 回転する丘 ---
    tag("roll")
    {
        const n = 10
        for (let i = 0; i <= n; i++) {
            const k = i / n, f = 2 * Math.PI * ease((k - 0.12) / 0.76)
            pt(-6 + 106 * k, 3 + 26 * Math.pow(Math.sin(Math.PI * k), 2), 74, 0, Math.cos(f), Math.sin(f))
        }
    }
    // --- らせん ---
    tag("helix")
    arc(110, 48, (k) => 26 - 8 * ease(k * 1.3 - 0.2), 85, -450, 18, (k) => 4 + 30 * Math.sin(Math.PI * clamp(k * 1.05, 0, 1)) * (1 - 0.15 * k), 62)
    // --- 連続の小さな丘 -> ブレーキ ---
    tag("hops")
    pt(95, 7, 29.5); pt(84, 8, 28.5); pt(73, 11.5, 26); pt(62, 13, 21); pt(51, 10, 15); pt(40, 5, 11)
    pt(30, 3, 9); pt(20, 6.5, 9); pt(10, 8.5, 9); pt(0, 5.5, 9); pt(-9, 3, 9); pt(-17, 5, 9); pt(-25, 6, 9); pt(-33, 4, 9)
    tag("brake")
    for (const x of [-42, -52, -62, -70]) pt(x, 2, 9)
    arc(-76, 4.5, 4.5, 80, 280, 5, () => 1.6, 10)
    tag("home")
    for (const x of [-68, -56, -45]) pt(x, 1.2, 0)
    return { c, tags }
}

// 曲線を DS ごとの点に直す。T.p 位置, T.f 進行方向, T.u 上, T.k 曲がり具合 (1/半径 のベクトル)
// (重い計算なので yield で細かく区切り、何 tick かに分けて進める)
function* buildTrack() {
    const { c, tags } = layout()
    const n = c.length, SUB = 16
    yield
    const dense = []
    for (let i = 0; i < n; i++) {
        const q = [c[(i + n - 1) % n], c[i], c[(i + 1) % n], c[(i + 2) % n]]
        for (let j = 0; j < SUB; j++) {
            const t = j / SUB
            const w = [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6]
            const mix = (key) => [0, 1, 2].map((a) => w[0] * q[0][key][a] + w[1] * q[1][key][a] + w[2] * q[2][key][a] + w[3] * q[3][key][a])
            dense.push({ p: mix("p"), u: mix("u"), s: 0 })
        }
        yield
    }
    let len = 0
    for (let i = 0; i < dense.length; i++) {
        dense[i].s = len
        len += dist(dense[i].p, dense[(i + 1) % dense.length].p)
        if (i % 100 === 0) yield
    }
    const N = Math.round(len), ds = len / N
    const T = { len, N, ds, p: [], f: [], u: [], k: [], at: {} }
    for (let i = 0, j = 0; i < N; i++) {
        const s = i * ds
        while (j + 1 < dense.length && dense[j + 1].s <= s) j++
        const a = dense[j], b = dense[(j + 1) % dense.length]
        const t = (s - a.s) / ((j + 1 < dense.length ? b.s : len) - a.s)
        T.p.push(lerp(a.p, b.p, t))
        T.u.push(lerp(a.u, b.u, t))
        if (i % 40 === 0) yield
    }
    for (let i = 0; i < N; i++) {
        T.f.push(unit(sub(T.p[(i + 1) % N], T.p[(i + N - 1) % N])))
        if (i % 60 === 0) yield
    }
    for (let i = 0; i < N; i++) {
        const f = T.f[i], u = T.u[i], d = dot(u, f)
        T.u[i] = unit([u[0] - f[0] * d, u[1] - f[1] * d, u[2] - f[2] * d])
        const g = sub(T.f[(i + 2) % N], T.f[(i + N - 2) % N])
        T.k.push([g[0] / 4 / ds, g[1] / 4 / ds, g[2] / 4 / ds])
        if (i % 30 === 0) yield
    }
    for (const name in tags) T.at[name] = dense[tags[name] * SUB].s
    return T
}

// 距離 s の地点の値 (間は直線で補う)
function along(list, s) {
    const x = ((s / T.ds) % T.N + T.N) % T.N, i = Math.floor(x)
    return lerp(list[i % T.N], list[(i + 1) % T.N], x - i)
}

// 距離 s でのレールの姿勢。r は進行方向に向かって右
function frame(s) {
    const f = unit(along(T.f, s)), u = unit(along(T.u, s))
    return { p: along(T.p, s), f, u, r: unit(cross(u, f)) }
}

// ============================================================================
//  走行の物理 (列車はレールに沿って動く質点。重力・空気抵抗・摩擦で速さが決まる)
// ============================================================================
function slope(s) {
    let y = 0
    for (let i = 0; i < CARS; i++) y += along(T.f, s - i * CAR_GAP)[1]
    return y / CARS
}

function within(s, a, b) {
    return s >= T.at[a] && s < T.at[b]
}

function stepTrain(dt) {
    const s = R.s, k = along(T.k, s)
    const press = Math.hypot(k[0] * R.v * R.v, k[1] * R.v * R.v + G, k[2] * R.v * R.v)   // 車輪がレールを押す強さ
    let a = -G * slope(s) - CFG.airDrag * R.v * R.v - CFG.friction * press
    R.power = ""
    const goal = T.len + T.stop                // 1 周して乗り場へ戻る地点
    if (s >= goal - 14) {
        const d = goal - s
        a = d > 0.02 ? -R.v * R.v / (2 * d) : -30
        if (R.v < 3 && d > 3) a = 3 - R.v
        if (d <= 0.05 || R.v <= 0) { R.v = 0; R.s = goal; R.done = true; return }
    } else if (s < T.at.lift + 6) {
        R.power = "drive"
        a = R.v < 6 ? 3 : 0
    } else if (within(s, "lift", "crest")) {
        R.power = "chain"
        if (R.v < CFG.liftSpeed) a = Math.min(5, (CFG.liftSpeed - R.v) * 6)
    } else if (within(s, "crest", "edge")) {
        a = clamp((5 - R.v) * 2, -8, 4)
    } else if (within(s, "edge", "drop") && R.hold < CFG.holdSec) {
        R.power = "hold"
        const near = s > T.at.drop - 2.5
        if (near) R.hold += dt
        a = clamp(((near ? 0.5 : 4) - R.v) * 6, -9, 4)
    } else if (within(s, "launch", "roll")) {
        R.power = "launch"
        if (R.v < CFG.launchSpeed) a = CFG.launchPower
    } else if (s >= T.at.brake) {
        a = clamp((8 - R.v) * 3, -14, 4)
    }
    R.v = Math.max(0, R.v + a * dt)
    R.s += R.v * dt
}

// ============================================================================
//  パーツ (レールも車体も「2 点を結ぶ棒」だけで作る。ひねりは左右の棒の位置で表す)
// ============================================================================
function addPart(key, w, h, d, color, opt) {
    const part = {
        key, w, h, d, color, glow: 0.4, x: 0, y: 0, z: 0, ry: 0, rz: 0, dir: null,
        id: null, name: undefined, prompt: null, optional: false,
        block: null, sx: NaN, sy: NaN, sz: NaN, sry: NaN, srz: NaN,
    }
    if (opt) Object.assign(part, opt)
    M.parts.push(part)
    M.P[key] = part
    return part
}

// 棒の向き dir から、回転 (y 軸, z 軸) を決める。前回に近い方の表し方を選び、表示が急に回らないようにする
function aimRod(part, dir) {
    const [x, y, z] = dir
    let a, b
    if (M.rot < 2) {                                    // z 軸 -> y 軸 の順に回る場合
        a = Math.atan2(-z, x)
        b = Math.asin(clamp(y, -1, 1))
    } else {                                            // y 軸 -> z 軸 の順に回る場合
        a = Math.asin(clamp(-z, -1, 1))
        b = Math.atan2(y, x)
    }
    const near = (v, base) => v + 2 * Math.PI * Math.round((base - v) / (2 * Math.PI))
    const alt = M.rot < 2 ? [a + Math.PI, Math.PI - b] : [Math.PI - a, b + Math.PI]
    const c1 = [near(a, part.ry), near(b, part.rz)], c2 = [near(alt[0], part.ry), near(alt[1], part.rz)]
    const far = (c) => Math.abs(c[0] - part.ry) + Math.abs(c[1] - part.rz)
    const best = part.dir && far(c2) < far(c1) ? c2 : c1
    part.ry = best[0]
    part.rz = best[1]
    part.dir = dir
}

function setRod(part, p, q) {
    part.x = (p[0] + q[0]) / 2
    part.y = (p[1] + q[1]) / 2
    part.z = (p[2] + q[2]) / 2
    aimRod(part, unit(sub(q, p)))
}

function addRod(key, p, q, size, color, opt) {
    const part = addPart(key, dist(p, q) + size * 0.5, size, size, color, opt)
    setRod(part, p, q)
    return part
}

function sectionAt(s) {
    let best = "station"
    for (const name in T.at) if (T.at[name] <= s + 0.01 && T.at[name] >= T.at[best]) best = name
    return best
}

const GAUGE = 0.5           // 線路の中心から左右のレールまで

// 曲がりやひねりの強い所ほど細かく、直線は長く分割する
function* railNodes() {
    const cost = [0]
    for (let i = 0; i < T.N; i++) {
        const j = (i + 1) % T.N
        const twist = Math.acos(clamp(dot(T.u[i], T.u[j]), -1, 1)), bend = Math.hypot(...T.k[i])
        cost.push(cost[i] + T.ds * (0.05 + Math.sqrt(bend)) + twist)
        if (i % 40 === 0) yield
    }
    const nodes = []
    for (let n = 0, i = 0; n < CFG.segments; n++) {
        const want = cost[T.N] * n / CFG.segments
        while (cost[i + 1] < want) i++
        nodes.push((i + (want - cost[i]) / (cost[i + 1] - cost[i])) * T.ds)
    }
    return nodes
}

function* defineParts() {
    M.parts = []
    M.P = {}
    const ground = (h) => -0.02 + h / 2

    // --- カメラ用の目印 (ごく小さく、目には見えない)。目の位置と、見る先の 2 つで 1 組 ---
    for (let i = 0; i <= CARS; i++) {
        addPart("eye" + i, 0.01, 0.01, 0.01, COL.dark)
        addPart("aim" + i, 0.01, 0.01, 0.01, COL.dark)
    }
    // --- 列車 ---
    for (let i = 0; i < CARS; i++) {
        const body = i ? COL.blue : COL.red, seat = { prompt: "RIDE", glow: 0.5 }
        addPart("bodyL" + i, 2.5, 0.36, 0.36, body, seat)
        addPart("bodyM" + i, i ? 2.4 : 3, 0.4, 0.4, i ? COL.white : COL.gold, seat)
        addPart("bodyR" + i, 2.5, 0.36, 0.36, body, seat)
        addPart("back" + i, 1.3, 0.42, 0.42, COL.dark, seat)
        addPart("bar" + i, 1.2, 0.09, 0.09, COL.yellow, { glow: 0.8 })
    }
    // --- 操作ボタン ---
    const b = T.p[Math.floor(T.stop / T.ds)]
    addPart("btnRide", 1.8, 1.2, 0.4, COL.green, { x: b[0] - 1.5, y: ground(1.2), z: -4, prompt: "RIDE", glow: 0.6 })
    addPart("btnGo", 1.8, 1.2, 0.4, COL.orange, { x: b[0] + 1.5, y: ground(1.2), z: -4, prompt: "GO", glow: 0.6 })

    // --- レール ---
    const nodes = yield* railNodes(), ends = []
    for (let i = 0, n = nodes.length; i < n; i++) {
        const s = nodes[i], o = frame(s)
        // 直線の棒で曲線を結ぶと内側へずれるので、継ぎ目を少し外側へ出してずれを半分にする
        const gap = Math.min((i + 1 < n ? nodes[i + 1] : nodes[0] + T.len) - s, s - (i ? nodes[i - 1] : nodes[n - 1] - T.len))
        const c = move(o.p, along(T.k, s), -gap * gap / 16, o.u, 0)
        ends.push([move(c, o.r, -GAUGE, o.u, 0), move(c, o.r, GAUGE, o.u, 0)])
        if (i % 6 === 0) yield
    }
    for (let i = 0; i < nodes.length; i++) {
        const next = ends[(i + 1) % nodes.length], paint = PAINT[sectionAt(nodes[i])][i % 2]
        addRod("railL" + i, ends[i][0], next[0], 0.18, COL[paint], { glow: 0.55 })
        addRod("railR" + i, ends[i][1], next[1], 0.18, COL[paint], { glow: 0.55 })
        if (i % 3 === 0) yield
    }
    // --- ロケット加速のゲート ---
    const rainbow = [COL.red, COL.orange, COL.yellow, COL.green, COL.cyan]
    for (let i = 0; i < 5; i++) {
        const p = along(T.p, T.at.launch + 6 + i * 15), opt = { glow: 0.9, optional: true }
        for (const side of [-1, 1]) {
            addPart("gate" + i + (side < 0 ? "L" : "R"), 0.4, p[1] + 3.4, 0.4, rainbow[i],
                { x: p[0], y: ground(p[1] + 3.4), z: p[2] + side * 2.1, ...opt })
        }
        addPart("gate" + i + "T", 0.4, 0.4, 4.6, rainbow[i], { x: p[0], y: p[1] + 3.5, z: p[2], ...opt })
    }
    // --- トンネル (落下の底と、終盤の小さな丘)。入口は光る枠 ---
    const tunnel = (key, x1, x2, z, h, half, color) => {
        const len = Math.abs(x1 - x2), x = (x1 + x2) / 2, wall = { glow: 0.12, optional: true }, lit = { glow: 0.95, optional: true }
        for (const side of [-1, 1]) {
            addPart(key + "W" + side, len, h, 0.4, COL.dark, { x, y: ground(h), z: z + side * half, ...wall })
            addPart(key + "F" + side, 0.7, h, 0.7, color, { x: x1, y: ground(h), z: z + side * half, ...lit })
        }
        addPart(key + "R", len, 0.4, half * 2 + 0.4, COL.dark, { x, y: h, z, ...wall })
        addPart(key + "T", 0.7, 0.7, half * 2 + 0.7, color, { x: x1, y: h, z, ...lit })
    }
    tunnel("tunnelA", 60, 45, 18, 8.4, 2.3, COL.red)
    tunnel("tunnelB", 22, -4, 9, 13, 2.6, COL.purple)
    // --- レールの下の光 ---
    const neon = ["Yellow Neon", "Cyan Neon", "Pink Neon", "Lime Neon"]
    for (let i = 0; i < CFG.lamps; i++) {
        const o = frame(T.len * i / CFG.lamps), q = move(o.p, o.u, -0.45, o.r, 0)
        addPart("lamp" + i, 0.4, 0.4, 0.4, COL.white, { x: q[0], y: q[1], z: q[2], block: neon[i % 4], optional: true })
        if (i % 8 === 0) yield
    }
    // --- 支柱 (真下に別のレールが通る所には立てない) ---
    let count = 0
    for (let s = T.at.lift + 14; s < T.at.brake && count < 22; s += 13) {
        const i = Math.floor(s / T.ds), p = T.p[i], h = p[1] - 0.25
        if (h < 5 || T.u[i][1] < 0.75) continue
        let clear = true
        yield
        for (let j = 0; j < T.N && clear; j++) {
            if (j % 150 === 149) yield
            const q = T.p[j], away = Math.abs(j - i) * T.ds
            if (Math.min(away, T.len - away) > 4 && q[1] < p[1] && Math.hypot(q[0] - p[0], q[2] - p[2]) < 2.6) clear = false
        }
        if (!clear) continue
        addPart("post" + count++, 0.5, h, 0.5, COL.gray, { x: p[0], y: h / 2, z: p[2], glow: 0.25, optional: true })
        s += 14
    }
}

// ============================================================================
//  列車とカメラの姿勢
// ============================================================================
function poseTrain() {
    const P = M.P
    for (let i = 0; i < CARS; i++) {
        const s = R.s - i * CAR_GAP, o = frame(s), { p, f, u, r } = o
        const bar = (part, side, up, len, ahead) => {
            const c = move(p, r, side, u, up, f, ahead || 0)
            setRod(part, move(c, f, -len / 2, u, 0), move(c, f, len / 2, u, 0))
        }
        const beam = (part, up, ahead, half) => {
            const c = move(p, u, up, f, ahead)
            setRod(part, move(c, r, -half, u, 0), move(c, r, half, u, 0))
        }
        bar(P["bodyL" + i], -0.5, 0.42, 2.5)
        bar(P["bodyM" + i], 0, 0.36, 2.4, i ? 0 : 0.3)
        bar(P["bodyR" + i], 0.5, 0.42, 2.5)
        beam(P["back" + i], 0.85, -0.85, 0.65)
        beam(P["bar" + i], 0.72, 0.75, 0.6)

        // 目は座席の上、見る先は少し先の線路の上 (カーブを自然に先読みする)
        const eye = move(p, u, 1.35, f, -0.25), ahead = frame(s + 9)
        const aim = move(ahead.p, ahead.u, 1.2, ahead.f, 0)
        place(P["eye" + i], eye)
        place(P["aim" + i], aim)

        // 画面の傾き: 視線に対して、座席の「上」が真上からどれだけ右へ倒れているか
        const d = unit(sub(aim, eye)), right = unit(cross([0, 1, 0], d)), up = cross(d, right)
        const raw = Math.atan2(dot(u, right), dot(u, up)), old = R.roll[i]
        R.roll[i] = raw + 2 * Math.PI * Math.round((old - raw) / (2 * Math.PI))
    }
    // 列車を追うカメラ。向きをゆっくり追わせるので、宙返りでも画面が回らない
    const o = frame(R.s - CAR_GAP)
    const flat = Math.hypot(o.f[0], o.f[2])
    if (flat > 0.3 && o.u[1] > 0) R.chase = unit(lerp(R.chase, [o.f[0] / flat, 0, o.f[2] / flat], 0.06))
    const back = 11 + R.v * 0.12
    const want = [o.p[0] - R.chase[0] * back, Math.max(1.5, o.p[1] + 4.5), o.p[2] - R.chase[2] * back]
    place(P["eye" + CARS], want)
    place(P["aim" + CARS], move(o.p, o.u, 0.8, o.f, 0))
}

function place(part, p) {
    part.x = p[0]
    part.y = p[1]
    part.z = p[2]
}

// ============================================================================
//  メッシュの生成と削除
// ============================================================================
function createMesh(part) {
    if (part.block) {
        return call("attemptCreateMeshEntity", "BloxdBlock",
            { blockName: part.block, size: [part.w, part.h, part.d], hideDist: CFG.hideDist })
    }
    return call("attemptCreateMeshEntity", "Box", {
        width: part.w, height: part.h, depth: part.d,
        diffuseColor: part.color,
        emissiveColor: part.color.map((v) => Math.round(v * part.glow)),
        meshOffset: [0, 0, 0],
        hideDist: CFG.hideDist,
    }, part.name)
}

// 動いたパーツだけ位置と回転を送る
function sendPose(part) {
    if (part.id === null) return
    if (part.x !== part.sx || part.y !== part.sy || part.z !== part.sz) {
        call("setPosition", part.id, ...world([part.x, part.y, part.z]))
        part.sx = part.x
        part.sy = part.y
        part.sz = part.z
    }
    if (part.dir && (part.ry !== part.sry || part.rz !== part.srz)) {
        // z 軸の回転は、ゲーム内では数学の向きと逆 (実機の画面で確認済み)
        call("setEntityRotation", part.id, 0, M.rot % 2 ? -part.ry : part.ry, -part.rz)
        part.sry = part.ry
        part.srz = part.rz
    }
}

function removeMesh(id) {
    if (call("deleteMeshEntity", id) !== true) M.trash.push({ id, tries: 0 })
}

function destroyAll() {
    for (const id of riderIds()) leave(id, false, true)
    while (M.tasks.length) runTasks(M.tasks[0].id)
    for (const part of M.parts) {
        if (part.id !== null) removeMesh(part.id)
        part.id = null
    }
    M.parts = []
    M.P = {}
    M.mode = "none"
    if (M.cleaned) call("deleteLobbyDbValue", DB_KEY)
}

// 削除に失敗した ID を 0.5 秒おきに 5 回まで再試行する
function retryTrash(ms) {
    if (!M.trash.length) return
    M.trashWait += ms
    if (M.trashWait < 500) return
    M.trashWait = 0
    M.trash = M.trash.filter((t) => call("deleteMeshEntity", t.id) !== true && ++t.tries < 5)
}

// メッシュの ID を保存し、コードを保存し直しても後始末できるようにする
function saveState() {
    const ids = M.parts.filter((p) => p.id !== null).map((p) => p.id)
    call("setLobbyDbValue", DB_KEY, JSON.stringify({ o: CFG.origin, ids }))
}

// 乗客の元の設定も保存し、走行中に保存し直されても元へ戻せるようにする
function saveRiders() {
    const riders = {}
    for (const id of riderIds()) riders[id] = M.riders[id].saved
    try {
        call("setLobbyDbValue", DB_RIDERS, JSON.stringify(riders))
    } catch (e) { /* 保存できなくても乗車は続ける */ }
}

function* cleanLeftovers() {
    try {
        const riders = JSON.parse(call("getLobbyDbValue", DB_RIDERS) || "{}"), here = players()
        for (const id in riders) if (here.includes(id)) yield* restore(id, riders[id])
    } catch (e) { /* 壊れた値は捨てる */ }
    call("deleteLobbyDbValue", DB_RIDERS)
    try {
        const old = JSON.parse(call("getLobbyDbValue", DB_KEY) || "{}")
        for (const id of old.ids || []) {
            // ID が別の物に使い回されていないよう、装置の範囲内にある物だけ消す
            const p = call("getPosition", id)
            if (p && Math.abs(p[0] - old.o[0]) < 160 && Math.abs(p[1] - old.o[1] - 40) < 60 && Math.abs(p[2] - old.o[2] - 37) < 70) {
                call("deleteMeshEntity", id)
            }
            yield
        }
    } catch (e) { /* 壊れた値は捨てる */ }
    call("deleteLobbyDbValue", DB_KEY)
}

// 保存に失敗して ID が分からなくなった古いコースを探して消す。
// 残っていると、古い列車が新しい列車に重なって見え、押しても反応しない。
// コースと同じ位置にあるメッシュだけを対象にする
function* cleanGhosts() {
    const cell = (x, y, z) => Math.round(x / 2) + "," + Math.round(y / 2) + "," + Math.round(z / 2)
    const spots = new Set()
    for (let i = 0; i < T.N; i++) {
        const p = T.p[i], u = T.u[i]
        for (const h of [0, 1]) spots.add(cell(p[0] + u[0] * h, p[1] + u[1] * h, p[2] + u[2] * h))
        if (i % 30 === 0) yield
    }
    for (const part of M.parts) spots.add(cell(part.x, part.y, part.z))
    yield
    const found = call("getEntitiesInRect", world([-135, -5, -10]), world([140, 85, 82])) || []
    const here = new Set(players())
    for (const id of found) {
        if (here.has(id)) continue
        const q = call("getPosition", id)
        if (q && spots.has(cell(q[0] - CFG.origin[0], q[1] - CFG.origin[1], q[2] - CFG.origin[2]))) {
            if (call("deleteMeshEntity", id) === true) M.ghosts++       // メッシュ以外は消えない
        }
        yield
    }
}

function loadSettings() {
    const raw = call("getLobbyDbValue", DB_SET)
    if (typeof raw !== "string") return
    try {
        const v = JSON.parse(raw)
        if ([0, 1, 2, 3].includes(v.rot)) M.rot = v.rot
        if ([1, 0, -1].includes(v.roll)) M.roll = v.roll
    } catch (e) { /* 壊れた値は捨てる */ }
}

function newRun() {
    R = {
        s: T.stop, v: 0, hold: 0, power: "", done: false, acc: 0, t: 0, doneMs: 0,
        g: 1, section: "station", clank: 0, windMs: 0, gate: 0, screamed: false,
        beatMs: 0, railMs: 0, joint: 0, tunnels: null,
        chase: [1, 0, 0], roll: [0, 0, 0], rollLog: [],
    }
}

// コースを作る仕事。yield の所で区切れるので、処理時間の上限に当たらず何 tick かに分けて進む
function* buildJob() {
    if (!M.cleaned) {
        yield* cleanLeftovers()
        M.cleaned = true
        loadSettings()
    }
    destroyAll()
    M.mode = "building"
    yield
    if (!T) {
        const track = yield* buildTrack()
        track.stop = track.at.station + 24
        T = track
    }
    newRun()
    yield* defineParts()
    poseTrain()
    yield
    yield* cleanGhosts()

    let fails = 0
    for (let i = 0; i < M.parts.length; i++) {
        const part = M.parts[i]
        let id = createMesh(part)
        while ((id === null || id === undefined) && !part.optional) {   // 飾りは作れなくても走れる
            if (++fails > 60) {
                destroyAll()
                M.wantRide = []
                say(null, "メッシュの上限に達したためコースを作れませんでした。他のメッシュを減らすか、ワールドに入り直してから !coaster を実行してください", "#ff6060")
                return
            }
            yield "wait"                    // 次の tick でもう一度試す
            id = createMesh(part)
        }
        if (id !== null && id !== undefined) {
            part.id = id
            sendPose(part)
            if (part.prompt) {
                call("setTargetedPlayerSettingForEveryone", id, "interactable", true, true)
                call("setTargetedPlayerSettingForEveryone", id, "interactionPrompt", part.prompt, true)
            }
        }
        if (i % 30 === 29) saveState()      // 途中でコードを保存し直されても、作りかけを後で消せる
        yield
    }
    M.mode = "ready"
    saveState()
    yield
    const waiting = M.wantRide.splice(0), here = players()
    for (const id of waiting) if (here.includes(id)) M.todo.push([board, id])
}

function beginBuild() {
    M.wantBuild = false
    M.mode = "building"
    M.job = buildJob()
}

function stepBuild() {
    for (let n = 0; n < 25; n++) {
        if (n && call("isNearInterrupt") === true) return
        let step
        try {
            step = M.job.next()
        } catch (e) {                       // 途中で打ち切られた: 最初からやり直す
            if (++M.restarts > 5) {
                M.job = null
                M.mode = "none"
                say(null, "コースを作れませんでした: " + e, "#ff6060")
            } else beginBuild()
            return
        }
        if (step.done) { M.job = null; M.restarts = 0; return }
        if (step.value === "wait") return
    }
}

function chunkReady() {
    return call("getBlock", ...CFG.origin.map(Math.floor)) !== "Unloaded"
}

// ============================================================================
//  乗り降り
// ============================================================================
// 乗車中だけ変える設定。降りるときに元の値へ戻す
const RIDE_OPTIONS = {
    gravityMultiplier: 0, speedMultiplier: 0, jumpAmount: 0, canCrouch: false, invincible: true,
    movementBasedFovScale: 0, cameraRoll: 0, cameraRollTransitionMs: 60,
}

function board(playerId) {
    if (M.riders[playerId]) { reply(playerId, false); return }
    if (M.mode === "run") { reply(playerId, false); return }
    if (M.mode !== "ready" && M.mode !== "count") {
        if (!M.wantRide.includes(playerId)) M.wantRide.push(playerId)
        if (!M.job) beginBuild()
        reply(playerId, true)
        return
    }
    let car = -1, seat = 0
    for (let n = 0; n < CARS * SEATS && car < 0; n++) {         // 先頭の車両から順に座る
        const c = Math.floor(n / SEATS), k = n % SEATS
        if (!riderIds().some((id) => M.riders[id].car === c && M.riders[id].seat === k)) { car = c; seat = k }
    }
    if (car < 0) { reply(playerId, false); return }

    runTasks(playerId)                      // 前回の降車の設定が残っていれば先に終える
    const p = call("getPosition", playerId)
    const saved = { pos: p ? [p[0], p[1], p[2]] : null, opts: {}, keys: [] }
    M.riders[playerId] = { car, seat, view: CFG.view, saved, rollSent: 0, fov: CFG.fov, viewWait: 600 }
    // 発車の準備を先に決める。この後の設定が途中で止まっても、列車は必ず動く
    if (M.mode === "ready") {
        M.mode = "count"
        M.count = CFG.waitSec
        sound("doorbell", 0.8, 1)
    }
    seatRider(playerId)
    M.tasks.push({ id: playerId, gen: setUp(playerId, saved) })
}

function* setUp(playerId, saved) {
    const options = { ...RIDE_OPTIONS }
    if (CFG.music) options.music = CFG.music
    for (const key in options) {
        const v = call("getClientOption", playerId, key)
        saved.keys.push(key)
        if (v === null || ["number", "string", "boolean"].includes(typeof v)) saved.opts[key] = v
        call("setClientOption", playerId, key, options[key])
        yield
    }
    call("setPlayerPose", playerId, "sitting")
    call("playSound", playerId, "seatbeltClick", 1, 1)
    yield
    for (const part of M.parts) {
        if (!part.prompt || part.id === null) continue
        if (part.key === "btnGo") continue
        call("setOtherEntitySetting", playerId, part.id, "interactable", false)
        yield
    }
    saveRiders()
}

// 途中の設定を進める。playerId を渡すと、その人の分を最後まで終える
function runTasks(playerId) {
    if (playerId !== undefined) {
        for (const task of M.tasks) if (task.id === playerId) while (!task.gen.next().done) { /* 最後まで進める */ }
        M.tasks = M.tasks.filter((task) => task.id !== playerId)
        return
    }
    for (let n = 0; n < 6 && M.tasks.length; n++) {
        let done = true
        try { done = M.tasks[0].gen.next().done } catch (e) { warned.task = String(e).slice(0, 120) }
        if (done) M.tasks.shift()
    }
}

// 乗る前の設定と場所へ戻す
function* restore(playerId, saved) {
    call("setClientOption", playerId, "gameCamera", { mode: "default", blendInMs: 400 })
    if (saved.pos) call("setPosition", playerId, saved.pos[0], saved.pos[1], saved.pos[2])
    call("setVelocity", playerId, 0, 0, 0)
    call("preventFallDamageNextGrounding", playerId)
    call("setPlayerPose", playerId, "standing")
    call("setOtherEntitySetting", playerId, playerId, "opacity", 1)
    yield
    for (const key of saved.keys || []) {
        if (key in saved.opts) call("setClientOption", playerId, key, saved.opts[key])
        else call("setClientOptionToDefault", playerId, key)
        yield
    }
}

function* stepOff(playerId, saved, tell) {
    yield* restore(playerId, saved)
    for (const part of M.parts) {
        if (!part.prompt || part.id === null) continue
        call("setOtherEntitySetting", playerId, part.id, "interactable", true)
        yield
    }
    if (tell) call("playSound", playerId, "seatbeltClick", 1, 0.8)
    saveRiders()
}

// now = true のときは、その場で最後まで戻す (退出・終了のとき)
function leave(playerId, tell, now) {
    const rider = M.riders[playerId]
    if (!rider) { if (now) runTasks(playerId); return }
    delete M.riders[playerId]
    if (M.mode === "count" && !riderIds().length) M.mode = "ready"
    M.tasks = M.tasks.filter((task) => task.id !== playerId)    // 乗る途中の設定は打ち切る
    M.tasks.push({ id: playerId, gen: stepOff(playerId, rider.saved, tell) })
    if (now) runTasks(playerId)
}

// 乗った直後は列車がまだ画面に届いていないことがあるため、少し待ってから視点を移す
function carryRiders(ms) {
    for (const id of riderIds()) {
        const rider = M.riders[id]
        seatRider(id)
        if (rider.viewWait > 0 && (rider.viewWait -= ms) <= 0) setView(id, 500)
    }
}

// 体を座席へ運ぶ (周りの景色が読み込まれ、他の人からも乗っている姿が見える)
function seatRider(playerId) {
    const rider = M.riders[playerId], o = frame(R.s - rider.car * CAR_GAP)
    const p = move(o.p, o.u, 0.45, o.r, rider.seat ? 0.42 : -0.42, o.f, -0.4)
    call("setPosition", playerId, ...world(p))
    call("setVelocity", playerId, 0, 0, 0)
}

// カメラは列車と同じ「メッシュ」に固定する。通信の遅れがあっても、列車と視点がずれない
function setView(playerId, blend) {
    const rider = M.riders[playerId], n = rider.view === "chase" ? CARS : rider.car
    const eye = M.P["eye" + n], aim = M.P["aim" + n]
    if (rider.view === "free" || !eye || eye.id === null || aim.id === null) {
        call("setClientOption", playerId, "gameCamera", { mode: "default", blendInMs: blend })
    } else {
        call("setClientOption", playerId, "gameCamera", {
            mode: "follow", target: eye.id, offset: [0, 0, 0], lookAt: aim.id,
            fov: rider.view === "chase" ? 80 : rider.fov,
            playerLook: { maxYaw: 80, maxPitch: 40 }, blendInMs: blend,
        })
    }
    call("setOtherEntitySetting", playerId, playerId, "opacity", rider.view === "car" ? 0 : 1)
}

function setFov(fov) {
    for (const id of riderIds()) {
        const rider = M.riders[id]
        if (rider.fov === fov) continue
        rider.fov = fov
        if (rider.view === "car") setView(id, 700)
    }
}

function nextView(playerId) {
    const rider = M.riders[playerId]
    if (!rider) { reply(playerId, false); return }
    const views = ["car", "chase", "free"]      // 車載 / 列車を追う / 自分のカメラ
    rider.view = views[(views.indexOf(rider.view) + 1) % 3]
    rider.viewWait = 0
    setView(playerId, 400)
    reply(playerId, true)
}

// 画面の傾き。列車の表示の遅れに合わせて、少し前の値を送る
function sendRoll() {
    R.rollLog.push(R.roll.slice())
    if (R.rollLog.length > CFG.rollDelay + 1) R.rollLog.shift()
    for (const id of riderIds()) {
        const rider = M.riders[id]
        const want = rider.view === "car" ? R.rollLog[0][rider.car] * M.roll : 0
        if (Math.abs(want - rider.rollSent) < 0.004) continue
        call("setClientOption", id, "cameraRoll", want)
        rider.rollSent = want
    }
}

// ============================================================================
//  演出 (音・揺れ・表示)
// ============================================================================
function shake(power, ms) {
    if (CFG.shake <= 0) return
    for (const id of riderIds()) call("shakePlayerCamera", id, clamp(power * CFG.shake, 0, 1), ms)
}

function sparks(p, preset) {
    const q = world(p)
    call("playParticleEffect", { presetId: preset, pos1: q, pos2: [q[0] + 0.5, q[1] + 0.5, q[2] + 0.5] }, null)
}

const FIREWORKS = ["red", "orange", "yellow", "green", "blue", "purple"]

function enterSection(name) {
    if (name === "lift") {
        sound("rpgMetalLatch", 1, 0.8)                          // 巻き上げの鎖がかかる
        sound("reel", 0.8, 0.7)
    } else if (name === "crest") {
        sound("suspenseRiser", 1, 1)
    } else if (name === "drop") {
        setFov(CFG.fovFast)
        sound("rpgMetalLatch", 1, 1.3)                          // 止め金が外れる
        sound("cryptWhoosh", 1, 0.7)
        sound("bigDrumSwish1", 1, 0.8)
        sound("crowdCheer", 0.8, 1.15)
        shake(0.6, 900)
    } else if (name === "loop") {
        sound("cryptWhoosh", 1, 0.8)
        sound("bigDrumSwish2", 1, 0.9)
        shake(0.4, 700)
    } else if (name === "hill") {
        sound("crowdCheer", 0.6, 1.3)
    } else if (name === "turn") {
        sound("tyreScreech", 0.45, 0.7)
        sound("bigDrumSwish3", 0.9, 1)
    } else if (name === "launch") {
        sound("rocketEngineLoop", 1, 1.2)
        sound("cannonFire1", 0.8, 1)
        shake(0.9, 1500)
    } else if (name === "roll") {
        sound("cryptWhoosh", 1, 1.1)
        sound("crowdCheer", 0.7, 1.2)
    } else if (name === "helix") {
        sound("bigDrumSwish1", 0.9, 1.1)
    } else if (name === "hops") {
        sound("laugh1", 0.6, 1.2)
    } else if (name === "brake") {
        setFov(CFG.fov)
        sound("tyreScreech", 0.8, 0.8)
        sound("catHiss1", 0.35, 0.5)                            // 空気ブレーキ
        shake(0.35, 700)
    } else if (name === "home") {
        sound("reel", 0.6, 0.6)
    }
}

// トンネルの出入口を通る距離 (区間の中で x が下回る最初の点)
function tunnelGates() {
    const cross = (from, to, x) => {
        for (let s = T.at[from]; s < T.at[to]; s += T.ds) if (along(T.p, s)[0] < x) return s
        return Infinity
    }
    return [cross("drop", "loop", 60), cross("drop", "loop", 45), cross("hops", "brake", 22), cross("hops", "brake", -4)]
}

function effects(ms) {
    const name = sectionAt(R.s % T.len)
    if (name !== R.section && R.s < T.len) {
        R.section = name
        enterSection(name)
    }
    if (R.power === "hold") {                                   // 崖っぷち: 止め金と心臓の音
        R.beatMs -= ms
        if (!R.screamed) sound("rpgMetalClick", 1, 0.6)
        R.screamed = true
        if (R.beatMs <= 0) {
            R.beatMs = 450
            sound("lowDrum1", 1, 0.7)
        }
    }
    if (R.power === "chain") {                                  // 巻き上げの歯車の音
        if (R.s - R.clank > 2.2) {
            R.clank = R.s
            sound("rpgMetalClick", 0.55, 0.75)
        }
    } else if (R.v > 2) {                                       // レールの継ぎ目を車輪が踏む音。速いほど細かく高い
        R.railMs += ms
        if (R.s - R.clank > 7 && R.railMs >= 150) {
            R.clank = R.s
            R.railMs = 0
            sound("lowDrum" + (2 + R.joint++ % 2), 0.12 + 0.3 * R.v / 40, 0.8 + R.v / 45)
        }
    }
    // 風の音と揺れは速さの 2 乗で強くなる
    const wind = (R.v / 38) ** 2
    R.windMs += ms
    if (R.windMs >= 300) {
        R.windMs = 0
        if (R.v > 11) sound("cryptWhoosh", 0.12 + 0.55 * wind, 0.8 + R.v / 45)
        shake(0.10 * wind + 0.035 * Math.max(0, R.g - 1.5), 380)
    }
    // トンネルに突っ込む音 (低い) と、抜ける音 (高い)
    if (!R.tunnels) R.tunnels = tunnelGates()
    while (R.tunnels.length && R.s >= R.tunnels[0]) {
        const entering = R.tunnels.length % 2 === 0
        R.tunnels.shift()
        sound(entering ? "hauntedHorrorImpact" : "drumSwish1", entering ? 0.8 : 0.9, entering ? 1 : 1.3)
    }
    // 加速のゲートをくぐるたびに音が上がり、花火が散る
    if (R.gate < 5 && R.s >= T.at.launch + 6 + R.gate * 15) {
        const p = along(T.p, T.at.launch + 6 + R.gate * 15)
        sound("game_start_countdown_01", 0.9, 0.9 + R.gate * 0.2)
        for (const side of [-3, 3]) sparks([p[0] + 6, p[1] + 2, p[2] + side], FIREWORKS[R.gate] + "FirecrackerSmall")
        R.gate++
    }
}

function finish() {
    sound("doorbell", 0.9, 1)
    sound("crowdCheer", 1, 1)
    sound("trumpetFlare", 0.9, 1)
    const p = along(T.p, R.s)
    FIREWORKS.forEach((color, i) => {
        sparks([p[0] + (Math.random() - 0.5) * 16, p[1] + 5 + Math.random() * 6, p[2] + 6 + Math.random() * 5], color + "FirecrackerLarge")
        if (i < 4) sound("firecracker" + (i + 1), 0.7, 0.8 + i * 0.15)
    })
}

// ============================================================================
//  操作
// ============================================================================
function depart() {
    newRun()
    M.mode = "run"
    for (const id of riderIds()) {                      // 走行中は「押す」の案内を出さない
        if (M.P.btnGo && M.P.btnGo.id !== null) call("setOtherEntitySetting", id, M.P.btnGo.id, "interactable", false)
    }
    sound("rpgMetalLatch", 1, 1)
    sound("game_start_countdown_final", 1, 1)
    sound("whistle", 0.8, 1)
}

function requestGo(playerId) {
    if (M.mode === "count") {
        if (!M.riders[playerId]) reply(playerId, false)
        else if (M.count > 3.05) M.count = 3.05
    } else if (M.mode === "run") {
        reply(playerId, false)
    } else {
        board(playerId)
        if (M.riders[playerId] && M.count > 3.05) M.count = 3.05
    }
}

function countDown(ms) {
    const before = Math.ceil(M.count)
    M.count -= ms / 1000
    const now = Math.ceil(M.count)
    if (M.count <= 0) { depart(); return }
    if (now !== before && now <= 3) {
        banner(String(now), 800)
        sound("game_start_countdown_0" + (4 - now), 1, 1)
    }
}

function saveSettings() {
    call("setLobbyDbValue", DB_SET, JSON.stringify({ rot: M.rot, roll: M.roll }))
}

function changeRotation(playerId) {
    M.rot = (M.rot + 1) % 4
    for (const part of M.parts) {
        if (!part.dir) continue
        aimRod(part, part.dir)
        part.sry = NaN                      // 向きを送り直す印
    }
    M.resend = 0
    saveSettings()
    reply(playerId, true)
}

function changeRoll(playerId) {
    M.roll = M.roll === 1 ? -1 : M.roll === -1 ? 0 : 1
    saveSettings()
    reply(playerId, true)
}

function sendTrain() {
    const used = new Set(riderIds().map((id) => (M.riders[id].view === "chase" ? CARS : M.riders[id].car)))
    for (const part of M.parts) {
        if (part.key === "btnRide") break           // ここより前が、動くパーツ (カメラの目印と列車)
        const eye = /^(eye|aim)(\d)$/.exec(part.key)
        if (eye && R.v > 0 && !used.has(Number(eye[2]))) continue      // 誰も使っていない目印は送らない
        sendPose(part)
    }
}

// 今の体感の重力 (座席を押す向き)
function feelG() {
    const k = along(T.k, R.s), u = unit(along(T.u, R.s)), w = R.v * R.v / G
    return (k[0] * w) * u[0] + (k[1] * w + 1) * u[1] + (k[2] * w) * u[2]
}

function runTick(ms) {
    R.acc += ms / 1000
    while (R.acc >= STEP - 1e-9 && !R.done) {
        R.acc -= STEP
        stepTrain(STEP)
        R.t += STEP
    }
    if (!riderIds().length && !R.done) {            // 全員が降りたら乗り場へ戻す
        M.mode = "ready"
        newRun()
        poseTrain()
        sendTrain()
        return
    }
    R.g = R.done ? 1 : feelG()
    poseTrain()
    carryRiders(ms)                         // 人と視点を先に送る
    sendRoll()
    sendTrain()
    if (!R.done) {
        effects(ms)
        return
    }
    if (!R.doneMs) finish()
    R.doneMs += ms
    if (R.doneMs >= 2500) {
        M.mode = "ready"
        for (const id of riderIds()) leave(id, true)
        newRun()
        poseTrain()
        sendTrain()
    }
}

// ============================================================================
//  コールバック
// ============================================================================
tick = (ms) => {
    try {
        const dt = ms > 0 && ms < 1000 ? ms : 50
        M.ticks++
        retryTrash(dt)
        if (M.wantBuild && players().length && chunkReady()) beginBuild()
        else if (M.job) stepBuild()

        if (M.todo.length) {
            const [action, playerId] = M.todo.shift()
            action(playerId)
        }
        if (M.tasks.length) runTasks()

        // !fix の後の送り直し (1 tick に 60 個ずつ)
        if (M.resend !== null && M.mode !== "building") {
            for (let n = 0; n < 60 && M.resend < M.parts.length; n++) sendPose(M.parts[M.resend++])
            if (M.resend >= M.parts.length) M.resend = null
        }

        if (M.mode === "count") {
            countDown(dt)
            carryRiders(dt)
            sendRoll()
        } else if (M.mode === "run") {
            runTick(dt)
        }
    } catch (e) {
        if (!warned.tick) {
            warned.tick = String(e).slice(0, 120)
            try { console.log(TAG + "tick error: " + e) } catch (e2) { /* 何もしない */ }
        }
    }
}

// 視線の先にある、押せるパーツを探す (ゲームが相手を教えてくれないときの備え)
function lookedAt(playerId) {
    const info = call("getPlayerFacingInfo", playerId)
    if (!info || !info.camPos || !info.dir) return null
    let best = null, near = 9
    for (const part of M.parts) {
        if (!part.prompt || part.id === null) continue
        const d = sub(world([part.x, part.y, part.z]), info.camPos), t = dot(d, info.dir)
        if (t < 0 || t > near) continue
        const miss = Math.hypot(d[0] - info.dir[0] * t, d[1] - info.dir[1] * t, d[2] - info.dir[2] * t)
        if (miss < 0.9) { best = part; near = t }
    }
    return best
}

function press(playerId, targetEId) {
    if (M.riders[playerId] && M.mode === "run") return
    // 押しっぱなしや、同じ操作で 2 つのコールバックが来たときは間引く
    const now = call("now") || 0
    const last = lastClick[playerId]
    if (last !== undefined && now - last < 350) return
    let part = targetEId ? M.parts.find((p) => p.prompt && p.id === targetEId) : null
    if (!part) part = lookedAt(playerId)
    if (!part) return
    lastClick[playerId] = now
    M.todo.push([part.key === "btnGo" ? requestGo : board, playerId])
}

// うまく動かないときの調査用。今の状態と API の失敗をチャットに出す
function report(playerId) {
    const made = M.parts.filter((p) => p.id !== null).length, rider = M.riders[playerId]
    const p = call("getPosition", playerId)
    say(playerId, "状態=" + M.mode + " 作成=" + made + "/" + M.parts.length + " 残骸=" + M.ghosts + " やり直し=" + M.restarts
        + " 乗客=" + riderIds().length + " 待ち=" + M.todo.length + "/" + M.tasks.length
        + (R ? " 速さ=" + R.v.toFixed(1) + " 距離=" + R.s.toFixed(0) + " 残り秒=" + M.count.toFixed(1) : ""))
    say(playerId, "自分=" + (rider ? rider.car + "-" + rider.seat + " " + rider.view : "乗っていない")
        + " 位置=" + (p ? [p[0], p[1], p[2]].map((v) => Math.round(v)).join(",") : "不明")
        + (R && T ? " 列車=" + world(along(T.p, R.s)).map((v) => Math.round(v)).join(",") : ""))
    const errors = Object.keys(warned)
    say(playerId, errors.length ? "失敗: " + errors.map((k) => k + " (" + warned[k] + ")").join(" / ") : "失敗なし")
}

onPlayerAltAction = (playerId, x, y, z, block, targetEId) => press(playerId, targetEId)

onPlayerClick = (playerId, wasAltClick, x, y, z, block, targetEId) => press(playerId, targetEId)

const COMMANDS = {
    "!ride": board, "!go": requestGo, "!view": nextView, "!fix": changeRotation, "!roll": changeRoll, "!debug": report,
    "!exit": (playerId) => leave(playerId, true),
    "!coaster": (playerId) => {
        const busy = M.mode === "run" || M.mode === "count"
        if (!busy) beginBuild()
        reply(playerId, !busy)
    },
}

onPlayerChat = (playerId, chatMessage) => {
    // 全角の「！」や大文字でも受け付ける
    const text = String(chatMessage).trim().toLowerCase().replace(/^\uff01/, "!")
    if (!Object.prototype.hasOwnProperty.call(COMMANDS, text)) return
    M.todo.push([COMMANDS[text], playerId])     // 実行は次の tick。ここで長く処理すると打ち切られる
    return false                                // コマンドはチャットに流さない
}

onPlayerLeave = (playerId) => {
    leave(playerId, false, true)
    M.todo = M.todo.filter((t) => t[1] !== playerId)
    M.wantRide = M.wantRide.filter((id) => id !== playerId)
    delete lastClick[playerId]
}

onClose = () => {
    M.wantBuild = false
    M.job = null
    destroyAll()
}
