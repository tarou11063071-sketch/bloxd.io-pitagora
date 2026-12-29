// ============================================================================
//  COSMIC LASER & MUSIC MACHINE  光・重力・音階の連鎖装置 (Bloxd.io World Code)
//
//  操作 : 正面のパネルを右クリック、または次のチャットコマンド
//    !start        再生
//    !cosmic       装置を作る / 初期状態へ戻す
//    !here         自分の目の前 (北 = +z の方向) へ移設する
//    !slow         0.5 倍速の切替
//    !follow       撮影用カメラの切替 (人ごと)
//    !clearmeshes  基準点と自分の周り (半径 80) の 3D メッシュをすべて消す
//    !reset        周りのメッシュをすべて消してから、装置を作り直す
//    !debug        うまく動かないとき、今の状態と失敗した処理を表示する
//
//  注意 : 起動時・!reset・!clearmeshes は、他のコードが作った 3D メッシュも消す。
//         ワールドのブロックは一切変更しない。
// ============================================================================

const CFG = {
    origin: [0, 10, 0],     // 基準点 (y は地面の高さ)。装置は x -38〜+38, y 0〜+36, z -16〜+11 に広がる
    autoBuild: true,        // 起動時に、周りの古いメッシュを消してから自動で作る
    clearRadius: 80,        // 消去する範囲
    autoResetMs: 5000,      // ゴールから自動リセットまで
    slowRate: 0.5,
    volume: 0.7,            // 全体の音量 (0〜1)。0.7 より上げると、音が重なる場面で割れやすい
    soundDist: 90,          // 音が聞こえる距離
    hideDist: 160,
    hideY: -8,              // 出番のないパーツをしまう高さ (地面の下)
}

// ドレミファソラシ ド レミファソラシ ド (1 = ド)。harp_pling は元の高さがちょうどド (C4) なので、この速さで音階になる
const SCALE_RATES = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24].map((n) => Math.pow(2, n / 12))
// 和音の根音 (1 = ド)
const ROOT = { C: 1, D: 1.122, E: 0.63, F: 0.667, G: 0.749, A: 0.841 }

const BEAT = 0.4            // 150 BPM。1 拍 = 8 tick, 16 分音符 = 2 tick なので、音が tick にぴったり合う
const TAG = "[COSMIC] "
const DB_KEY = "cosmic_pitagora_ids"
const OLD_DB_KEYS = ["pitagora_meshes", "coaster_state"]    // 以前の装置が保存した ID も消す
const PI2 = Math.PI * 2

// 出来事の時刻 (秒)
const AT = {
    fire: 1.0, hit: 1.2, core: 2.4, rise: 3.2, ghost: 3.6,
    warp: [6.4, 7.6, 8.8, 10.0], dwell: 0.2,
    orbit: 11.2, fling: 14.4, split: 15.2, dive: 16.8,
    keys: 17.6, chord: 24.0, beam: 24.8, merge: 25.2, nova: 25.6, goal: 32.0,
}

const COL = {
    white: [255, 255, 255], ice: [190, 225, 255], blue: [40, 110, 255], cyan: [60, 230, 255], orange: [255, 130, 25],
    gold: [255, 195, 60], red: [255, 45, 60], green: [50, 235, 110], purple: [185, 70, 255], violet: [110, 70, 200],
    black: [0, 0, 0], night: [20, 17, 52], floor: [13, 12, 32], steel: [90, 100, 125], silver: [170, 215, 255],
    btnGreen: [40, 190, 90], btnRed: [215, 60, 60], btnBlue: [50, 110, 220], btnPurple: [150, 70, 210], btnOn: [255, 190, 40],
}
const ORB_COL = [COL.red, COL.blue, COL.green, COL.purple]
const FIREWORKS = ["red", "blue", "lime", "purple", "yellow", "cyan"]

// ---------------------------------------------------------------- 場所 (CFG.origin からの相対座標)
const STAGE = { w: 76, h: 36, z: 11 }                       // 背景 (夜空) の大きさ
const STAR = { x: -14.2, y: 10.6, rx: 6, ry: 8.4 }          // レーザーが描く七芒星
const CORE = [-5.2, 1.9, 0]                                 // 反重力コア
const BLUE_AT = [[-5.2, 19.8, 1.6], [8.4, 6.8, 1.6], [-1.0, 6.4, 1.6], [11.0, 20.4, 1.6]]
const ORANGE_AT = [[18.9, 4.6, 1.6], [-14.2, 10.6, 1.6], [3.6, 20.6, 1.6], [20.0, 8.6, 1.6]]
const HOLE = [16.2, 14.3, 0]                                // ブラックホール
const PRISM = [10.2, 12.3, 0]
const CENTER = [3.6, 11.6, 0]                               // ジャイロリングと銀河の中心
const PANEL = { x: 0.3, y: 0.7, z: -15 }                    // 低くして、立ったまま奥の鍵盤まで見えるようにする

// ---------------------------------------------------------------- 状態
const M = {
    mode: "none",           // none / building / ready / run / goal
    parts: [], P: {}, trash: [], trashWait: 0,
    job: null, restarts: 0, waitMs: 0, wantBuild: CFG.autoBuild, wantStart: false,
    todo: [],               // 受け付けた操作。1 tick に 1 つずつ行う
    slow: false,
    follow: {},             // 撮影用カメラを使っている人
    cleared: 0, scanned: false,
    tinted: [],             // 画面の色を変えている人
}
let S = null                // 再生の状態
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

// 相手がメッシュでないかもしれないときの削除。失敗は記録しない
function tryDelete(id) {
    try { return api.deleteMeshEntity(id) === true } catch (e) { return false }
}

const players = () => call("getPlayerIds") || []

function say(playerId, text, color) {
    const style = { color: color || "#ffffff" }
    if (playerId) {
        if (players().indexOf(playerId) >= 0) call("sendMessage", playerId, TAG + text, style)
    } else call("broadcastMessage", TAG + text, style)
}

const world = (p) => [CFG.origin[0] + p[0], CFG.origin[1] + p[1], CFG.origin[2] + p[2]]

// ============================================================================
//  数学の補助
// ============================================================================
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(u, 0, 1))
const easeOut = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3)
const add3 = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const lerp = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
function bezier(a, b, c, d, u) {
    const v = 1 - u, k0 = v * v * v, k1 = 3 * v * v * u, k2 = 3 * v * u * u, k3 = u * u * u
    return [0, 1, 2].map((i) => a[i] * k0 + b[i] * k1 + c[i] * k2 + d[i] * k3)
}
// 輪を作る棒の向き (円の接線)
function ringDir(a, tilt) {
    const c = Math.cos(a)
    return [-Math.sin(a), c * Math.cos(tilt), c * Math.sin(tilt)]
}
// 傾いた円の上の点。tilt は手前へ倒す角度 (0 = 正面を向いた円)
function onRing(c, r, a, tilt) {
    const s = Math.sin(a) * r
    return [c[0] + Math.cos(a) * r, c[1] + s * Math.cos(tilt), c[2] + s * Math.sin(tilt)]
}
function hue(h) {
    const f = (n) => {
        const k = (n + h / 60) % 6
        return Math.round(255 * (1 - 0.85 * Math.max(0, Math.min(k, 4 - k, 1))))
    }
    return [f(5), f(3), f(1)]
}

// ============================================================================
//  音。どの音源も元の高さと鳴り始めの遅れが違うので、合わせてから鳴らす
// ============================================================================
function sound(name, volume, rate, at) {
    call("broadcastSound", name, clamp(volume * CFG.volume, 0, 1), clamp(rate, 0.5, 4),
        { playerIdOrPos: world(at || CENTER), maxHearDist: CFG.soundDist, refDistance: 40 })
}
const note = (n, volume, at) => sound("harp_pling", volume, SCALE_RATES[n], at)
const chord = (list, volume, at) => list.forEach((n) => note(n, volume, at))
// 低音: 短い打音 (bass) に、1〜2 オクターブ低いハープの響きを重ねる
function low(root, volume, at) {
    const rate = ROOT[root]
    sound("bass", volume, rate, at)
    sound("harp_pling", volume * 0.75, rate > 0.9 ? rate / 2 : rate, at)
}
// クリスタル: exp_collect は「ド + ソ」の高い 2 音でできている (1 = 高いド)
const crystal = (rate, volume, at) => sound("exp_collect", volume, rate, at)
// トランペット: 元の高さは、ドから数えて 7.33 / 11.25 / 14.31 半音。いちばん近い音源を選んで正しい高さへ直す
const HORNS = [["trumpetNote1", 7.33], ["trumpetNote2", 11.25], ["trumpetNote3", 14.31]]
function horns(semitones, volume) {
    for (const n of semitones) {
        const h = HORNS.reduce((a, b) => Math.abs(b[1] - n) < Math.abs(a[1] - n) ? b : a)
        sound(h[0], volume, Math.pow(2, (n - h[1]) / 12))
    }
}

// ============================================================================
//  光の粒
// ============================================================================
function burst(at, color, count, power, size, life, texture) {
    const p = world(at), c = [color[0], color[1], color[2], 1]
    call("playParticleEffect", {
        texture: texture || "glint", blendMode: 1, manualEmitCount: count, hideDist: 120,
        pos1: [p[0] - 0.15, p[1] - 0.15, p[2] - 0.15], pos2: [p[0] + 0.15, p[1] + 0.15, p[2] + 0.15],
        dir1: [-1, -1, -1], dir2: [1, 1, 1], minEmitPower: power * 0.5, maxEmitPower: power,
        minSize: size * 0.6, maxSize: size, minLifeTime: life * 0.5, maxLifeTime: life, gravity: [0, 0, 0],
        colorGradients: [{ timeFraction: 0, minColor: c, maxColor: [255, 255, 255, 1] }, { timeFraction: 1, minColor: [c[0], c[1], c[2], 0], maxColor: [c[0], c[1], c[2], 0] }],
        velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }, { timeFraction: 1, factor: 0.2, factor2: 0.2 }],
    }, null)
}

function firework(at, color, large) {
    const p = world(at)
    call("playParticleEffect", {
        presetId: color + (large ? "FirecrackerLarge" : "FirecrackerSmall"), pos1: p, pos2: [p[0] + 0.5, p[1] + 0.5, p[2] + 0.5],
    }, null)
}

// ============================================================================
//  動きの式 (時刻 t から位置が決まる。途中の tick が抜けても、ずれは残らない)
// ============================================================================
// 七芒星の頂点。0 = 発射装置, 1〜6 = 鏡, 7 = コア
const LASER = [0, 1, 2, 3, 4, 5, 6].map((k) => {
    const a = (200 + k * 1080 / 7) * Math.PI / 180
    return [STAR.x + STAR.rx * Math.cos(a), STAR.y + STAR.ry * Math.sin(a), 0]
}).concat([CORE])
const laserDir = (k) => {
    const d = dist(LASER[k], LASER[k + 1])
    return [(LASER[k + 1][0] - LASER[k][0]) / d, (LASER[k + 1][1] - LASER[k][1]) / d]
}

function laserAt(t) {
    const x = clamp((t - AT.fire) / 0.2, 0, 6.9999), k = Math.floor(x)
    return { p: lerp(LASER[k], LASER[k + 1], x - k), k }
}

const ORBIT_TILT = 0.72, ORBIT_SEC = AT.fling - AT.orbit
// 3 周の公転。中心に近づくほど速くなる (最初の 3 倍まで加速)
function orbitAt(t) {
    const u = clamp((t - AT.orbit) / ORBIT_SEC, 0, 1)
    return onRing(HOLE, 4.3 - 2.4 * Math.pow(u, 1.2), Math.PI / 2 + 3 * PI2 * (0.5 * u + 0.5 * u * u), ORBIT_TILT)
}
// 公転の k/4 周目に着く時刻
const orbitBeat = (k) => AT.orbit + ORBIT_SEC * (-0.5 + Math.sqrt(0.25 + 2 * k / 12))

// ポータルからポータルへの飛行。手前へ飛び出し、手前から吸い込まれる
const FLY = [[-3, 7, -11], [5, 6, -12], [5, -11, -10], [2, 3, -10]]

function ballAt(t) {
    if (t < AT.rise) return CORE
    if (t < AT.warp[0]) {                                   // 反重力で加速しながら浮上
        const u = (t - AT.rise) / (AT.warp[0] - AT.rise), w = clamp((u - 0.75) / 0.25, 0, 1)
        return [CORE[0], CORE[1] + (BLUE_AT[0][1] - CORE[1]) * (0.2 * u + 0.8 * u * u), BLUE_AT[0][2] * ease(w) - 3 * Math.sin(Math.PI * w)]
    }
    for (let i = 0; i < 4; i++) {
        const from = AT.warp[i] + AT.dwell, to = i < 3 ? AT.warp[i + 1] : AT.orbit
        if (t >= to) continue
        const a = ORANGE_AT[i], u = clamp((t - from) / (to - from), 0, 1)
        if (i < 3) return bezier(a, add3(a, FLY[i], 1), add3(BLUE_AT[i + 1], [0, 0, -9], 1), BLUE_AT[i + 1], u)
        const d = orbitAt(AT.orbit), v = add3(orbitAt(AT.orbit + 0.02), d, -1)
        return bezier(a, add3(a, FLY[i], 1), add3(d, v, -(to - from) / 0.06), d, u)
    }
    if (t < AT.fling) return orbitAt(t)
    const a = orbitAt(AT.fling), v = add3(a, orbitAt(AT.fling - 0.02), -1), T = AT.split - AT.fling
    return bezier(a, add3(a, v, T / 0.06), add3(PRISM, [4, 1.2, 0], 1), PRISM, clamp((t - AT.fling) / T, 0, 1))
}
// ポータルの中にいる間は見えない
const ballSeen = (t) => t >= AT.rise && t < AT.split && !AT.warp.some((w) => t >= w && t < w + AT.dwell)

// ---------------------------------------------------------------- 光の鍵盤
const KEYS = 12
const LEAD = 9               // カメラの目印 2, レーザー弾 1, 球 2, オーブ 4
const keyAt = (i) => [-3 + 1.65 * i, 2.3 + 1.1 * Math.pow((i - 5.5) / 5.5, 2), 0]
// 8 つの和音 (カノン進行) x 2 拍。各拍で 4 つのオーブが 16 分音符ずつずれて踏む鍵盤の番号
const SCORE = [
    [0, 2, 4, 7], [2, 4, 7, 9], [1, 4, 6, 8], [4, 6, 8, 11], [0, 2, 5, 7], [2, 5, 7, 9], [2, 4, 6, 9], [4, 6, 9, 11],
    [0, 3, 5, 7], [3, 5, 7, 10], [0, 2, 4, 7], [2, 4, 7, 9], [3, 5, 7, 10], [0, 5, 7, 10], [1, 4, 6, 8], [4, 6, 8, 11],
]
const FINAL_KEYS = [0, 4, 7, 9]
const BASS_LINE = ["C", "G", "A", "E", "F", "C", "F", "G"]
// オーブごとの着地の予定 [時刻, 鍵盤]。最後は 4 つ同時
const HOPS = [0, 1, 2, 3].map((j) => {
    const list = SCORE.map((keys, k) => [AT.keys + k * BEAT + j * 0.1, keys[j]])
    if (j > 1) list.pop()
    return list.concat([[AT.chord, FINAL_KEYS[j]]])
})
const ORB_SIZE = 0.7
const landing = (j, key) => add3(keyAt(key), [0, 0.2 + ORB_SIZE / 2, -0.9 + 0.6 * j], 1)

const PLANET = [[3.3, 1.9], [4.8, 1.25], [6.3, 0.85], [7.8, 0.62]]      // [半径, 速さ]
const GALAXY_TILT = 1.02

function orbAt(j, t) {
    const list = HOPS[j]
    const helix = (time) => {                               // 二重リングの中を、らせんを描いて駆け抜ける
        const u = clamp((time - AT.split) / (AT.dive - AT.split), 0, 1), a = j * Math.PI / 2 + PI2 * 1.5 * u
        const h = 2.4 * Math.sin(Math.PI * u) + 0.6 * u
        return [PRISM[0] + (-3.4 - PRISM[0]) * u, PRISM[1] - 2.6 * u + h * Math.cos(a), h * Math.sin(a)]
    }
    if (t < AT.dive) return helix(t)
    if (t < list[0][0]) {
        const a = helix(AT.dive), v = add3(a, helix(AT.dive - 0.02), -1), b = landing(j, list[0][1]), T = list[0][0] - AT.dive
        return bezier(a, add3(a, v, T / 0.06), add3(b, [-1, 6, 0], 1), b, (t - AT.dive) / T)
    }
    if (t < AT.chord) {                                     // 鍵盤の上を放物線で跳ねる
        let k = 0
        while (list[k + 1][0] <= t) k++
        const u = (t - list[k][0]) / (list[k + 1][0] - list[k][0])
        const a = landing(j, list[k][1]), b = landing(j, list[k + 1][1]), p = lerp(a, b, u)
        p[1] += 4 * u * (1 - u) * (1.5 + 0.3 * Math.abs(list[k + 1][1] - list[k][1]))
        return p
    }
    if (t < AT.nova) {                                      // 渦を巻いて中央コアへ
        const u = clamp((t - AT.chord) / (AT.merge - AT.chord), 0, 1), a = landing(j, FINAL_KEYS[j])
        const dx = a[0] - CENTER[0], dy = a[1] - CENTER[1], r = Math.hypot(dx, dy) * Math.pow(1 - u, 1.25)
        const g = Math.atan2(dy, dx) + PI2 * 1.25 * u * u
        return [CENTER[0] + r * Math.cos(g), CENTER[1] + r * Math.sin(g), a[2] * (1 - u) - 3 * Math.sin(Math.PI * u) * (j % 2 ? 1 : -1)]
    }
    const [r, w] = PLANET[j], T = t - AT.nova               // 惑星になって公転
    return onRing(CENTER, r * easeOut(T / 1.4), j * 1.9 + w * T * 1.6, GALAXY_TILT)
}

// ============================================================================
//  パーツ (全部で 90 個以下の Box)
// ============================================================================
function add(key, at, size, color, glow, opt) {
    const part = {
        key, x: at[0], y: at[1], z: at[2], a: 0, yaw: 0, seen: 1,
        w: size[0], h: size[1], d: size[2], color, glow,
        pose: null,             // (t) => 位置を決める関数。動かないパーツは null
        id: null, name: undefined, prompt: null,
        sx: NaN, sy: NaN, sz: NaN, sa: 0, sw: 0, so: 1,       // 最後に送った値
        flashEnd: 0,
    }
    if (opt) Object.assign(part, opt)
    M.parts.push(part)
    M.P[key] = part
    return part
}

// 棒の長い向き (自分の x 軸) を d へ向ける。同じ向きを表す角度のうち、前回にいちばん近いものを選ぶ (急に回らないように)
function face(part, d) {
    const n = Math.hypot(d[0], d[1], d[2]) || 1, a = Math.asin(clamp(d[1] / n, -1, 1)), b = Math.atan2(-d[2], d[0])
    let best = Infinity, pick = null
    for (const [u, v] of [[a, b], [Math.PI - a, b + Math.PI], [-a, b + Math.PI], [Math.PI + a, b]]) {
        const u1 = u + PI2 * Math.round((part.a - u) / PI2), v1 = v + PI2 * Math.round((part.yaw - v) / PI2)
        const gap = Math.abs(u1 - part.a) + Math.abs(v1 - part.yaw)
        if (gap < best) { best = gap; pick = [u1, v1] }
    }
    part.a = pick[0]
    part.yaw = pick[1]
}

function put(part, p) {
    part.x = p[0]
    part.y = p[1]
    part.z = p[2]
}

// 出番 [from, to) の間だけ見えるパーツ。見えないうちに位置へ着かせ、終わったら地面の下へしまう
function show(part, from, to, pose) {
    part.pose = (t) => {
        part.seen = t >= from && t < to ? 1 : 0
        if (t > from - 0.16 && t < to + 0.16) put(part, pose(clamp(t, from, to)))
        else put(part, [part.x, CFG.hideY, part.z])
    }
    part.seen = 0
}

function defineParts() {
    M.parts = []
    M.P = {}

    // --- 撮影用カメラの目印 (見えない) ---
    for (const key of ["camEye", "camAim"]) add(key, [0.3, 11, -28], [0.02, 0.02, 0.02], COL.night, 0, { seen: 0 })

    // --- 主役 ---
    const bullet = add("bullet", LASER[0], [2, 0.26, 0.26], COL.white, 1)
    show(bullet, AT.fire, AT.core, (t) => {
        const now = laserAt(t), d = laserDir(now.k)
        bullet.a = Math.atan2(d[1], d[0])
        return now.p
    })
    for (let i = 0; i < 2; i++) {                           // 45 度ずらした 2 個の立方体で球に見せる
        const ball = add("ball" + i, CORE, [1.1, 1.1, 1.1], i ? COL.cyan : COL.blue, 1)
        ball.pose = (t) => {
            ball.seen = ballSeen(t) ? 1 : 0
            put(ball, t > AT.rise - 0.16 && t < AT.split + 0.16 ? ballAt(t) : [CORE[0], CFG.hideY, 0])
            ball.a = S.spin * 5 + i * Math.PI / 4
        }
        ball.seen = 0
    }
    for (let j = 0; j < 4; j++) {
        const orb = add("orb" + j, PRISM, [ORB_SIZE, ORB_SIZE, ORB_SIZE], ORB_COL[j], 1)
        show(orb, AT.split, Infinity, (t) => {
            orb.a = S.spin * 4 + j
            return orbAt(j, t)
        })
    }

    // --- 1. レーザー ---
    const d0 = laserDir(0), a0 = Math.atan2(d0[1], d0[0])
    const barrel = (key, back, size, color, glow) => {
        const part = add(key, add3(LASER[0], [d0[0], d0[1], 0], -back), size, color, glow, { a: a0 })
        const home = [part.x, part.y, part.z]
        part.pose = (t) => {                                // 発射の反動
            const kick = t < AT.fire ? 0 : 0.9 * Math.exp(-(t - AT.fire) * 5)
            put(part, add3(home, [d0[0], d0[1], 0], -kick))
        }
    }
    barrel("cannon", 1.7, [2.8, 1, 1], COL.steel, 0.25)
    barrel("muzzle", 0.6, [0.5, 1.6, 1.6], COL.cyan, 0.6)
    for (let k = 1; k <= 6; k++) {
        // 入射と反射のちょうど真ん中を向く (本物の鏡と同じ角度)
        const i = laserDir(k - 1), o = laserDir(k), n = Math.hypot(o[0] - i[0], o[1] - i[1])
        const nx = (o[0] - i[0]) / n, ny = (o[1] - i[1]) / n
        add("mirror" + k, [LASER[k][0] - nx * 0.17, LASER[k][1] - ny * 0.17, 0], [0.34, 2.4, 2], COL.silver, 0.6, { a: Math.atan2(ny, nx) })
    }
    for (let k = 0; k < 7; k++) {
        // 光線の役が終わったら、0〜3 は球とオーブの残像、4 と 5 は衛星レーザーになる
        const d = laserDir(k), mid = lerp(LASER[k], LASER[k + 1], 0.5), a = Math.atan2(d[1], d[0])
        const beam = add("beam" + k, mid, [dist(LASER[k], LASER[k + 1]), 0.18, 0.18], hue(k * 48), 1, { a, seen: 0 })
        const away = [mid[0], CFG.hideY, 0]
        beam.pose = (t) => {
            beam.seen = 0
            if (t < AT.ghost) {
                if (t >= AT.hit + k * 0.2 && t < 2.7 + k * 0.1) beam.seen = 1
                put(beam, t < 3.4 ? mid : away)
            } else if (k < 4) {
                beam.a = S.spin * 5 + k
                const orbs = t >= AT.split + 0.1, past = orbs ? t - 0.1 : t - 0.07 * (k + 1)
                if (orbs ? t < AT.merge : ballSeen(past) && ballSeen(t)) {
                    beam.seen = orbs ? 0.6 : 0.8 - 0.15 * k
                    put(beam, orbs ? orbAt(k, past) : ballAt(past))
                } else put(beam, orbs ? away : ballAt(t))
            } else if (k < 6 && t > AT.beam - 0.16) {
                beam.a = 0
                if (t >= AT.beam && t < AT.nova) beam.seen = k === 4 ? 1 : 0.45
                put(beam, [CENTER[0], 17.2 + 38 * (1 - clamp((t - AT.beam) / (AT.merge - AT.beam - 0.05), 0, 1)), 0])
            } else put(beam, away)
        }
    }

    // --- 2. 反重力コアと 2 つの光リング (後でブラックホールに吸い込まれて降着円盤になる) ---
    const core = add("core", CORE, [1.3, 1.3, 1.3], COL.cyan, 0.35, { a: Math.PI / 4 })
    core.pose = () => { core.a = Math.PI / 4 + S.spin * 0.8 }
    for (let i = 0; i < 10; i++) {
        const side = i % 2 ? 1 : -1, bar = add("lift" + i, CORE, [2.1, 0.22, 0.22], side > 0 ? COL.cyan : COL.ice, 1)
        bar.pose = (t) => {
            const a = side * (S.spin * 3) + Math.floor(i / 2) * PI2 / 5, tilt = Math.PI / 2 - side * 0.35
            const c = t < AT.rise ? CORE : ballAt(Math.min(t, AT.warp[0] - 0.4))
            const ring = onRing([c[0], c[1] + side * 0.4, c[2]], 1.7, a, tilt)
            const u = ease((t - AT.warp[0] - i * 0.12) / 1.3), g = S.disk * 0.8 + i * PI2 / 10 + 2 * (1 - u)
            settle(bar, t, lerp(ring, onRing(HOLE, 3.3 + 9 * (1 - u), g, 1.15), u), lerp(ringDir(a, tilt), ringDir(g, 1.15), u), 6 + i)
        }
    }

    // --- 3. ポータル ---
    // 2 組を使い回す。1 組目は 1 回目と 3 回目、2 組目は 2 回目と 4 回目のワープ
    for (let g = 0; g < 2; g++) {
        for (const [key, at, outer, inner, way] of [["blue", BLUE_AT, COL.blue, COL.cyan, 1], ["orange", ORANGE_AT, COL.orange, COL.gold, -1]]) {
            for (let n = 0; n < 2; n++) {                   // 逆に回る 2 枚で、8 つの角がある渦に見せる
                const plate = add(key + g + "ab"[n], at[g], n ? [1.75, 1.75, 0.14] : [2.6, 2.6, 0.14], n ? inner : outer, n ? 1 : 0.75)
                plate.pose = (t) => {
                    const i = t < AT.warp[g] + 0.8 ? g : g + 2, p = at[i]
                    plate.seen = i === g ? (t < AT.warp[g] + 0.7 ? 1 : 0) : (t >= AT.warp[i] - 0.9 && t < AT.warp[i] + 0.7 ? 1 : 0)
                    put(plate, t < AT.warp[g + 2] + 0.8 ? [p[0], p[1], p[2] - n * 0.12] : [p[0], CFG.hideY, p[2]])
                    plate.a = (n ? -1.4 : 1) * way * S.spin * 1.8 + n * Math.PI / 4
                }
            }
        }
    }

    // --- 4. ブラックホール ---
    for (let i = 0; i < 2; i++) {
        const hole = add("hole" + i, HOLE, [2, 2, 2], COL.black, 0)
        hole.pose = () => { hole.a = (i ? -1 : 1) * S.disk * 0.5 + i * Math.PI / 4 }
    }
    for (let i = 0; i < 6; i++) {
        const bar = add("disk" + i, HOLE, [2.5, 0.3, 0.3], i % 2 ? COL.gold : COL.orange, 1)
        bar.pose = (t) => {
            const a = S.disk + i * PI2 / 6
            settle(bar, t, onRing(HOLE, 2.3, a, 1.15), ringDir(a, 1.15), i)
        }
    }

    // --- 5. プリズムと二重ジャイロリング ---
    const prism = add("prism", PRISM, [1.2, 1.2, 1.2], COL.ice, 0.55)
    prism.pose = (t) => {                                   // 超新星の後は中心へ移り、太陽の 2 枚目になる
        prism.a = S.spin * 1.2
        put(prism, t < AT.nova ? PRISM : CENTER)
    }
    const nova = add("nova", CENTER, [1, 1, 1], COL.violet, 0.4)
    nova.pose = () => { nova.a = -S.spin }
    for (let i = 0; i < 16; i++) {
        const outer = i < 8, bar = add("gyro" + i, CENTER, [outer ? 3.6 : 2.75, 0.36, 0.36], outer ? COL.gold : COL.cyan, 0.85)
        bar.pose = (t) => {
            const a = (i % 8) * PI2 / 8 + S.gyro * (outer ? 0.7 : -0.9), r = outer ? 4.6 : 3.5
            const c = Math.cos(a), s = Math.sin(a), k = S.gyro * (outer ? 0.55 : 0.8), ck = Math.cos(k), sk = Math.sin(k)
            settle(bar, t, add3(CENTER, outer ? [c * ck, s, c * sk] : [c, s * ck, s * sk], r),
                outer ? [-s * ck, c, -s * sk] : [-s, c * ck, c * sk], 16 + i)
        }
    }

    // --- 6. 光の鍵盤 ---
    for (let i = 0; i < KEYS; i++) {
        const at = keyAt(i), key = add("key" + i, at, [1.5, 0.4, 2.7], hue(i * 27), 0.3, { hit: -9 })
        key.pose = (t) => {
            const sink = 0.5 * Math.exp(-Math.max(0, t - key.hit) * 7)
            const wave = t > AT.nova + 0.8 ? 0.35 * Math.sin((t - AT.nova) * PI2 / 0.8 - i * 0.7) : 0
            key.y = at[1] - (t >= key.hit ? sink : 0) + wave
        }
    }

    // --- 背景と操作パネル ---
    add("backdrop", [0, STAGE.h / 2, STAGE.z], [STAGE.w, STAGE.h, 0.4], COL.night, 0.45)
    add("floor", [0, 0.06, STAGE.z - 12], [STAGE.w, 0.1, 24], COL.floor, 0.4)
    add("board", [PANEL.x, PANEL.y, PANEL.z], [14, 1.3, 0.3], COL.steel, 0.15)
    const button = (key, dx, label, color) => {
        add(key, [PANEL.x + dx, PANEL.y, PANEL.z - 0.35], [2.6, 0.95, 0.4], color, 0.55, { name: label, prompt: label.replace(/[[\]]/g, "") })
    }
    button("btnStart", -5.1, "[START]", COL.btnGreen)
    button("btnReset", -1.7, "[RESET]", COL.btnRed)
    button("btnSlow", 1.7, slowLabel(), M.slow ? COL.btnOn : COL.btnBlue)
    button("btnFollow", 5.1, "[FOLLOW CAM: OFF]", COL.btnPurple)
}

const slowLabel = () => "[SLOW MO: " + (M.slow ? "ON" : "OFF") + "]"

// 輪の棒の行き先。超新星の後は、爆発で飛ばされて銀河の腕と光リングになる
function settle(bar, t, p, d, n) {
    if (t < AT.nova) { put(bar, p); face(bar, d); return }
    if (!bar.from) bar.from = [[bar.x, bar.y, bar.z], d]
    const T = t - AT.nova
    let goal, way
    if (n < 16) {                                           // 2 本の渦の腕
        const k = Math.floor(n / 2), r = 2.2 + 0.8 * k, a = (n % 2) * Math.PI - k * 0.42 + T * 1.1
        goal = onRing(CENTER, r, a, GALAXY_TILT)
        way = add3(onRing([0, 0, 0], 0.8, a, GALAXY_TILT), ringDir(a, GALAXY_TILT), -0.42 * r)
    } else {                                                // 2 本の光リング
        const outer = n < 24, a = (n % 8) * PI2 / 8 + T * (outer ? 0.5 : -0.8), tilt = outer ? 1.2 : 0.7
        goal = onRing(CENTER, outer ? 7.6 : 4.8, a, tilt)
        way = ringDir(a, tilt)
    }
    const u = easeOut(T / 1.5), blast = Math.sin(Math.PI * clamp(T / 1.5, 0, 1)) * 2.5
    const q = lerp(bar.from[0], goal, u), away = Math.max(0.5, dist(q, CENTER))
    put(bar, [0, 1, 2].map((i) => q[i] + (q[i] - CENTER[i]) / away * blast))
    const f = bar.from[1], same = f[0] * way[0] + f[1] * way[1] + f[2] * way[2] < 0 ? -1 : 1
    face(bar, lerp(f, [way[0] * same, way[1] * same, way[2] * same], u))
}

// ============================================================================
//  出来事の台本 (音・光・色の変化)。時刻の順に 1 回ずつ実行する
// ============================================================================
function buildScript() {
    const list = []
    const at = (t, run) => list.push({ t: Math.round(t * 1000) / 1000, run })
    const drums = (from, to, step, name, volume, rate) => {
        for (let t = from; t < to - 0.01; t += step) at(t, () => sound(name, volume, rate))
    }

    // --- 充填 ---
    ;[0, 2, 4, 7, 9].forEach((n, i) => at(i * 0.2, () => { note(n, 0.45 + 0.08 * i, LASER[0]); flash("muzzle", COL.white, 0.1) }))
    at(0, () => { low("C", 0.8, LASER[0]); sound("sonarBeep", 0.2, 1, LASER[0]) })

    // --- 1. 発射と 6 連続反射 (ソラシドレミ と上がり、コアで高いソ) ---
    at(AT.fire, () => {
        sound("zapAccent1", 0.8, 1.6, LASER[0])
        sound("bd", 0.9, 1, LASER[0])
        burst(LASER[0], COL.cyan, 24, 9, 0.4, 0.5)
    })
    for (let k = 1; k <= 6; k++) {
        at(AT.fire + k * 0.2, () => {
            note(3 + k, 0.9, LASER[k])
            crystal(SCALE_RATES[3 + k], 0.4, LASER[k])
            sound("glass" + (1 + k % 3), 0.12, 1.5, LASER[k])
            flash("mirror" + k, COL.white, 0.25)
            burst(LASER[k], hue(k * 48), 16, 7, 0.4, 0.5)
        })
    }
    at(AT.core, () => {
        chord([4, 7, 9, 11], 0.7, CORE)
        crystal(2, 0.5, CORE)
        low("C", 0.9, CORE)
        look("core", COL.white, 1)
        burst(CORE, COL.cyan, 40, 8, 0.5, 0.8)
    })
    for (let k = 0; k < 7; k++) {                           // 星が消えていくときの余韻
        at(2.6 + k * 0.1, () => {
            note(11 - k, 0.35, LASER[k])
            if (k) flash("mirror" + k, hue(k * 48), 0.2)
        })
    }

    // --- 2. 反重力の浮上 (ラドミラ → ファラドファ と昇る) ---
    at(AT.rise, () => {
        sound("cryptWhoosh", 0.5, 0.7, CORE)
        low("A", 0.9, CORE)
        look("core", COL.blue, 0.8)
        burst(CORE, COL.blue, 30, 6, 0.5, 0.9)
    })
    at(AT.rise + 4 * BEAT, () => low("F", 0.9, CORE))
    const climb = [5, 7, 9, 12, 5, 7, 10, 12]
    climb.forEach((n, i) => {
        at(AT.rise + i * BEAT, () => note(n, 0.7, ballAt(S.t)))
        at(AT.rise + i * BEAT + 0.2, () => note(Math.max(0, n - 5), 0.4, ballAt(S.t)))
    })
    drums(AT.rise + 1.6, AT.warp[0], 0.2, "hat", 0.22, 1)

    // --- 3. 4 連続ワープ (低い吸い込み → 高い飛び出し) ---
    AT.warp.forEach((w, i) => {
        const root = ["C", "G", "A", "F"][i], run = [[7, 9, 11], [8, 11, 13], [9, 12, 14], [10, 12, 14]][i]
        at(w - 0.8, () => sound("cryptWhoosh", 0.7, 1.5, BLUE_AT[i]))        // 0.8 秒後にいちばん大きくなる
        at(w, () => {
            low(root, 1, BLUE_AT[i])
            flash("blue" + (i % 2) + "a", COL.white, 0.25)
            burst(BLUE_AT[i], COL.blue, 20, 5, 0.45, 0.4)
        })
        at(w + AT.dwell, () => {
            crystal([1, 1.4983, 1.6818, 1.3348][i], 0.6, ORANGE_AT[i])
            sound("snare", 0.45, 1, ORANGE_AT[i])
            flash("orange" + (i % 2) + "a", COL.white, 0.25)
            burst(ORANGE_AT[i], COL.orange, 36, 10, 0.5, 0.6)
        })
        run.forEach((n, k) => at(w + AT.dwell + k * 0.1, () => note(n, 0.8, ORANGE_AT[i])))
        at(w + 2 * BEAT, () => note(run[0], 0.5, ballAt(S.t)))
        const zoom = (t, k) => at(t, () => { for (const c of ["blue", "orange"]) for (const n of "ab") look(c + (i % 2) + n, null, null, k) })
        if (i > 1) { zoom(w - 0.95, 0.3); zoom(w - 0.8, 0.7); zoom(w - 0.7, 1) }       // 開く
        zoom(w + 0.5, 0.65)                                                           // 閉じる
        zoom(w + 0.6, 0.3)
    })
    at(AT.ghost - 0.1, () => { for (let k = 0; k < 4; k++) cube("beam" + k, 0.9 - 0.14 * k, COL.cyan) })
    drums(AT.warp[0], AT.orbit, 0.4, "bd", 0.6, 1)
    drums(AT.warp[0] + 0.2, AT.orbit, 0.4, "hat", 0.3, 1.1)

    // --- 4. ブラックホール (1/4 周ごとに拍を打つので、公転とともに速くなる) ---
    at(AT.orbit, () => { sound("suspenseRiser", 0.4, 1.122, HOLE); burst(HOLE, COL.gold, 24, 6, 0.5, 0.6) })
    for (let k = 0; k < 12; k++) {
        at(orbitBeat(k), () => {
            sound("bd", 0.7 + 0.025 * k, 1, HOLE)
            low(k < 8 ? "A" : "G", 0.7 + 0.02 * k, HOLE)
            note([5, 7, 9, 12, 5, 7, 9, 12, 6, 8, 11, 13][k], 0.45 + 0.03 * k, orbitAt(S.t))
            if (k % 2) sound("hat", 0.35, 1.2, HOLE)
            burst(orbitAt(S.t), COL.cyan, 8, 4, 0.35, 0.4)
        })
    }
    at(AT.fling - 0.4, () => sound("bigDrumSwish1", 0.8, 1, HOLE))           // 0.4 秒後に打音が来る
    at(AT.fling, () => {
        sound("cryptWhoosh", 0.7, 1.5, HOLE)                                // プリズムに当たる瞬間に最大になる
        low("G", 1, HOLE)
        chord([11, 13], 0.7, HOLE)
        burst(orbitAt(AT.fling), COL.white, 40, 12, 0.5, 0.6)
    })
    for (let i = 0; i < 4; i++) at(AT.fling + 0.2 * i, () => sound("snare", 0.3 + 0.12 * i, 1 + 0.08 * i, PRISM))

    // --- 5. 4 色に分裂して二重リングを駆け抜ける ---
    at(AT.split, () => {
        chord([4, 7, 9, 11], 0.8, PRISM)
        crystal(1, 0.7, PRISM)
        sound("glass1", 0.3, 1.3, PRISM)
        low("C", 1, PRISM)
        sound("bd", 0.9, 1, PRISM)
        look("prism", COL.white, 1)
        ORB_COL.forEach((c) => burst(PRISM, c, 16, 11, 0.5, 0.7))
    })
    at(AT.split + 0.05, () => ORB_COL.forEach((c, j) => cube("beam" + j, 0.45, c)))
    at(AT.split + 0.3, () => look("prism", COL.ice, 0.55))
    const rush = [4, 7, 9, 11, 9, 7, 5, 7, 10, 12, 10, 7, 10, 12, 11, 13]
    rush.forEach((n, i) => at(AT.split + 0.2 + i * 0.1, () => {
        note(n, 0.55, orbAt(i % 4, S.t))
        if (i % 2 === 0) flash("gyro" + (i / 2), COL.white, 0.2)
        else flash("gyro" + (8 + (i - 1) / 2), COL.white, 0.2)
    }))
    at(16.0, () => low("F", 0.9))
    at(AT.dive - 0.4, () => sound("bigDrumSwish2", 0.6, 1))
    at(AT.dive, () => low("G", 0.9))
    ;[4, 6, 8, 11, 13, 11].forEach((n, i) => at(AT.keys - 0.6 + i * 0.1, () => note(n, 0.45 + 0.05 * i, orbAt(i % 4, S.t))))
    for (let i = 0; i < 6; i++) at(AT.keys - 0.6 + i * 0.1, () => sound("snare", 0.2 + 0.08 * i, 1))
    drums(AT.split + 0.4, AT.dive, 0.4, "bd", 0.6, 1)

    // --- 6. 光の鍵盤の自動演奏 (カノン進行の高速アルペジオ) ---
    HOPS.forEach((hops, j) => hops.forEach(([t, n]) => {
        if (t === AT.chord) return
        at(t, () => press(n, j, 0.75))
    }))
    BASS_LINE.forEach((root, i) => {
        const t = AT.keys + i * 2 * BEAT
        // 和音が変わるたびに、上でミ・レ・ド・ソ・ラ・ソ・ラ・レ とクリスタルの旋律が鳴る
        at(t, () => { low(root, 0.95); sound("bd", 0.75, 1); crystal([1.26, 1.122, 1, 0.749, 0.841, 0.749, 0.841, 1.122][i], 0.4) })
        at(t + 0.2, () => sound("hat", 0.3, 1.1))
        at(t + 0.4, () => { sound("snare", 0.4, 1.1); note([0, 4, 5, 2, 3, 0, 3, 4][i], 0.5) })
        at(t + 0.6, () => { sound("hat", 0.3, 1.1); sound("bass", 0.6, ROOT[root]) })
    })
    at(AT.chord, () => {
        FINAL_KEYS.forEach((n, j) => press(n, j, 0.9))
        note(11, 0.6)
        sound("bass", 1, ROOT.C)
        sound("bd", 1, 1)
        sound("glass2", 0.4, 2)
        ORB_COL.forEach((c, j) => burst(landing(j, FINAL_KEYS[j]), c, 20, 8, 0.45, 0.6))
    })
    // 渦を巻きながら駆け上がる
    for (let i = 0; i < 10; i++) at(AT.chord + 0.1 + i * 0.1, () => note(4 + i, 0.4 + 0.04 * i, orbAt(i % 4, S.t)))

    // --- 7. 衛星レーザー → 0.4 秒の無音 → 超新星 ---
    at(AT.beam - 0.1, () => {
        look("beam4", COL.white, 1, 1, [2.2, 34, 2.2])
        look("beam5", COL.cyan, 1, 1, [4.8, 34, 4.8])
    })
    at(AT.beam, () => sound("zapAccent2", 0.7, 2))
    at(AT.merge, () => {                                    // ここから 0.4 秒は音を一切出さない
        look("nova", COL.white, 1, 1.7)
        tint([0, 0, 0.05, 0.2])
        burst(CENTER, COL.white, 50, 9, 0.6, 0.4)
    })
    at(AT.nova, () => {
        sound("cannonFire1", 0.55, 0.9)
        sound("lowDrum1", 0.9, 0.6)
        low("C", 0.8)
        sound("hauntedHorrorImpact", 0.4, 0.7)
        sound("bigDrumSwish1", 0.8, 1)                                      // 0.4 秒後に 2 発目の打音が来る
        look("nova", COL.gold, 1, 2.3)
        look("prism", COL.orange, 1, 1.85)
        ;[1.5, 1.2, 1.9, 1.1].forEach((k, j) => look("orb" + j, null, 1, k))          // オーブは惑星になる
        tint([1, 1, 1, 0.75])
        burst(CENTER, COL.white, 120, 26, 0.9, 1.5)
        burst(CENTER, COL.purple, 90, 18, 0.8, 1.8, "generic_2")
        burst(CENTER, COL.cyan, 90, 22, 0.7, 1.6)
        FIREWORKS.forEach((c, i) => firework(onRing(CENTER, 3.5, i, 0.4), c, true))
        for (const id of players()) {
            const p = call("getPosition", id)
            if (p && dist(p, world(CENTER)) < 60) call("shakePlayerCamera", id, 0.6, 900)
        }
    })
    ;[0.5, 0.28, 0.12, 0].forEach((v, i) => at(AT.nova + 0.1 + i * 0.1, () => tint(v ? [1, 1, 1, v] : null)))
    ;[0.2, 0.4].forEach((d, k) => at(AT.nova + d, () => FIREWORKS.forEach((c, i) => firework(onRing(CENTER, 6 + k * 2, i + k * 0.5, 0.4), c, true))))
    // ファンファーレ: ソソソ / ド (和音) / ソ (和音) → ド (和音)。trumpetFlare は 0.8 秒後に、ちょうどドの和音へ着く
    for (const t of [26.4, 26.6, 26.8]) at(t, () => horns([7, 19], 0.6))
    at(27.2, () => { horns([12, 7, 4], 0.55); low("C", 1); chord([7, 9, 11], 0.6) })
    at(28.0, () => { sound("trumpetFlare", 0.9, 1); low("G", 1); chord([6, 8, 11], 0.6) })
    at(28.8, () => { horns([12, 16, 19], 0.5); low("C", 1); chord([7, 9, 11, 14], 0.7); crystal(1, 0.7) })
    ;[7, 9, 11, 14, 11, 9, 7, 9].forEach((n, i) => at(29.0 + i * 0.2, () => note(n, 0.4)))
    for (const t of [26.4, 26.6, 26.8]) at(t, () => sound("snare", 0.45, 1))
    for (const t of [27.2, 28.0, 28.8]) at(t, () => { sound("bd", 1, 1); sound("bigDrumSwish3", 0.35, 1) })
    at(28.8, () => {
        for (const id of players()) {
            const p = call("getPosition", id)
            if (p && dist(p, world(CENTER)) < 130) call("queueMiddleTextUpper", id, "COSMIC MACHINE COMPLETE!", 4000)
        }
        say(null, "COSMIC MACHINE COMPLETE!", "#ffd23c")
    })
    at(27.6, () => sound("crowdCheer", 0.5, 1))
    for (let i = 0; i < 12; i++) {                          // 銀河のまたたき
        const t = 27.4 + i * 0.4
        at(t, () => {
            firework(onRing(CENTER, 4 + (i * 1.7) % 5, i * 2.1, 0.5), FIREWORKS[i % 6], i % 3 === 0)
            if (i % 3 === 0) sound("firecracker" + (1 + (i / 3) % 4), 0.4, 1)
        })
    }
    for (let i = 0; i < 15; i++) at(30.5 + i * 0.1, () => note(i, 0.3 + 0.03 * i))
    at(AT.goal, () => {
        chord([0, 4, 7, 9, 14], 0.8)
        crystal(1, 0.6)
        low("C", 1)
        burst(CENTER, COL.gold, 60, 14, 0.7, 1.4)
        M.mode = "goal"
        S.goalMs = 0
    })
    return list.sort((a, b) => a.t - b.t)
}

// 鍵盤を踏む: 沈んで光り、その高さの音が鳴る
function press(n, j, volume) {
    const key = M.P["key" + n]
    key.hit = S.t
    note(n, volume, keyAt(n))
    flash("key" + n, ORB_COL[j].map((v) => Math.min(255, v + 90)), 0.25)
    burst(landing(j, n), ORB_COL[j], 6, 5, 0.3, 0.4)
}

// 色・光・倍率・寸法を変える。省略したものは今のまま。flash は一定時間の後に色を元へ戻す
function look(key, color, glow, scale, size) {
    const part = M.P[key]
    if (!part) return
    if (color) part.lookColor = color
    if (typeof glow === "number") part.lookGlow = glow
    if (scale) part.lookScale = scale
    if (size) { part.w = size[0]; part.h = size[1]; part.d = size[2] }
    if (part.id !== null) call("updateMeshEntity", part.id, "Box", boxOpts(part))
}
const cube = (key, size, color) => look(key, color, 1, 1, [size, size, size])
function flash(key, color, sec) {
    const part = M.P[key]
    if (!part) return
    part.flashEnd = S.t + sec
    look(key, color, 1)
}
function endFlashes() {
    for (const part of M.parts) {
        if (part.flashEnd && S.t >= part.flashEnd) {
            part.flashEnd = 0
            look(part.key, part.color, part.glow)
        }
    }
}

// 画面全体の色 (無音の間は暗く、超新星の瞬間は白く)。null で元へ戻す
function tint(color) {
    if (!color) {
        for (const id of M.tinted) if (players().indexOf(id) >= 0) call("setClientOptionToDefault", id, "cameraTint")
        M.tinted = []
        return
    }
    for (const id of players()) {
        const p = call("getPosition", id)
        if (!p || dist(p, world(CENTER)) > 60) continue
        call("setClientOption", id, "cameraTint", color)
        if (M.tinted.indexOf(id) < 0) M.tinted.push(id)
    }
}

// 飛んでいる物の軌跡と、夜空のまたたき
function trails() {
    const t = S.t, n = S.ticks
    if (n % 10 === 0) {
        const lo = world([-STAGE.w / 2 + 1, 1, STAGE.z - 1.5]), hi = world([STAGE.w / 2 - 1, STAGE.h - 1, STAGE.z - 0.5])
        call("playParticleEffect", {
            texture: "glint", blendMode: 1, manualEmitCount: 16, hideDist: 120, pos1: lo, pos2: hi, dir1: [-1, -1, 0], dir2: [1, 1, 0],
            minEmitPower: 0, maxEmitPower: 0.1, minSize: 0.2, maxSize: 0.55, minLifeTime: 1.5, maxLifeTime: 3.5, gravity: [0, 0, 0],
            colorGradients: [{ timeFraction: 0, minColor: [120, 140, 255, 0], maxColor: [255, 255, 255, 0] }, { timeFraction: 0.5, minColor: [160, 180, 255, 1], maxColor: [255, 255, 255, 1] },
                { timeFraction: 1, minColor: [120, 140, 255, 0], maxColor: [255, 255, 255, 0] }],
            velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }, { timeFraction: 1, factor: 1, factor2: 1 }],
        }, null)
    }
    if (M.mode === "ready") return
    if (t >= AT.fire && t < AT.core) burst(laserAt(t).p, hue(laserAt(t).k * 48), 8, 2, 0.45, 0.6)
    else if (ballSeen(t)) burst(ballAt(t), n % 2 ? COL.cyan : COL.blue, 5, 1.5, 0.45, 0.8)
    else if (t >= AT.split && t < AT.merge) { const j = n % 4; burst(orbAt(j, t), ORB_COL[j], 6, 1.2, 0.4, 0.7) }
}

// ============================================================================
//  撮影用カメラ (場面ごとの構図を、なめらかに追いかける)
// ============================================================================
const WIDE = { aim: [0.3, 10.8, 0], off: [0, 3, -29], lag: 0.6 }

function shot(t) {
    if (M.mode === "ready" || t <= 0) return WIDE
    if (t < AT.fire) return { aim: [STAR.x + 1, STAR.y, 0], off: [2, 1, -20], lag: 0.4 }
    if (t < 2.7) return { aim: lerp([STAR.x + 2, STAR.y, 0], laserAt(t).p, 0.25), off: [4, 1, -18], lag: 0.35 }
    if (t < AT.rise) return { aim: [-6, 5, 0], off: [2, 1, -14], lag: 0.3 }
    if (t < AT.warp[0]) return { aim: add3(ballAt(t), [0, 0.8, 0], 1), off: [4, -1.5, -11], lag: 0.2 }
    if (t < AT.orbit - 0.5) return { aim: ballAt(t), off: [0, 1, -16], lag: 0.22 }
    if (t < AT.fling) return { aim: add3(HOLE, [-0.5, 0, 0], 1), off: [-5, 4.5, -12], lag: 0.35 }
    if (t < AT.split) return { aim: ballAt(t), off: [-2, 2, -14], lag: 0.2 }
    if (t < AT.dive + 0.4) return { aim: lerp(CENTER, orbAt(0, t), 0.4), off: [-7, 3, -13], lag: 0.3 }
    if (t < AT.chord) {
        let x = 0
        for (let j = 0; j < 4; j++) x += orbAt(j, t)[0] / 4
        return { aim: [x * 0.7 + 1.8, 3.8, 0], off: [-3, 5, -13], lag: 0.45 }
    }
    if (t < AT.nova) return { aim: CENTER, off: [0, -3, -19], lag: 0.3 }
    const a = (t - AT.nova) * 0.12 - 0.3
    return { aim: CENTER, off: [22 * Math.sin(a), 5, -22 * Math.cos(a)], lag: 0.7 }
}

function moveCamera(dt) {
    const want = shot(S.t), k = 1 - Math.exp(-dt / want.lag)
    S.aim = S.aim ? lerp(S.aim, want.aim, k) : want.aim
    S.off = S.off ? lerp(S.off, want.off, 1 - Math.exp(-dt / 0.6)) : want.off
    const eye = add3(S.aim, S.off, 1)
    eye[1] = Math.max(1.2, eye[1])
    put(M.P.camEye, eye)
    put(M.P.camAim, S.aim)
}

function setView(playerId) {
    const eye = M.P.camEye, aim = M.P.camAim
    if (!M.follow[playerId]) {
        call("setClientOption", playerId, "gameCamera", { mode: "default", blendInMs: 500 })
    } else if (eye && eye.id !== null && aim.id !== null) {
        call("setClientOption", playerId, "gameCamera", {
            mode: "follow", target: eye.id, offset: [0, 0, 0], lookAt: aim.id, fov: 70, blendInMs: 500,
        })
    } else {                                                // 作り直している間は、同じ場所で止めておく
        call("setClientOption", playerId, "gameCamera", {
            mode: "fixed", position: world(add3(WIDE.aim, WIDE.off, 1)), lookAt: world(WIDE.aim), fov: 70, blendInMs: 500,
        })
    }
}

function followLabel(playerId) {
    const part = M.P.btnFollow
    if (!part || part.id === null) return
    call("setOtherEntitySetting", playerId, part.id, "nameTagInfo",
        { content: [{ str: "[FOLLOW CAM: " + (M.follow[playerId] ? "ON" : "OFF") + "]" }] })
}

// ============================================================================
//  メッシュの生成・更新・削除
// ============================================================================
function boxOpts(part) {
    const color = part.lookColor || part.color, glow = part.lookGlow === undefined ? part.glow : part.lookGlow, k = part.lookScale || 1
    return {
        width: part.w * k, height: part.h * k, depth: part.d * k,
        diffuseColor: color, emissiveColor: color.map((v) => Math.round(v * glow)),
        meshOffset: [0, 0, 0], hideDist: CFG.hideDist,
    }
}

// 変わった値だけを送る。消えるときは先に消し、現れるときは先に動かす
function send(part) {
    if (part.id === null) return
    if (part.seen < part.so) sendSeen(part)
    if (Math.abs(part.x - part.sx) + Math.abs(part.y - part.sy) + Math.abs(part.z - part.sz) > 1e-4 || part.sx !== part.sx) {
        call("setPosition", part.id, ...world([part.x, part.y, part.z]))
        part.sx = part.x
        part.sy = part.y
        part.sz = part.z
    }
    if (Math.abs(part.a - part.sa) + Math.abs(part.yaw - part.sw) > 1e-4) {
        call("setEntityRotation", part.id, 0, part.yaw, -part.a)      // z 軸の回転は、ゲーム内では数学の向きと逆
        part.sa = part.a
        part.sw = part.yaw
    }
    if (part.seen > part.so) sendSeen(part)
}
function sendSeen(part) {
    call("setTargetedPlayerSettingForEveryone", part.id, "opacity", part.seen, true)
    part.so = part.seen
}

function poseAll() {
    for (const part of M.parts) if (part.pose) part.pose(S.t)
}

function newRun() {
    S = { t: 0, ticks: 0, next: 0, spin: 0, disk: 0, gyro: 0, goalMs: 0, cursor: 0, aim: null, off: null }
}

function saveIds() {
    const ids = M.parts.filter((p) => p.id !== null).map((p) => p.id)
    call("setLobbyDbValue", DB_KEY, JSON.stringify({ o: CFG.origin, ids }))
}

// 自分の装置を消す
function destroyAll() {
    const had = M.parts.length > 0
    for (const part of M.parts) {
        if (part.id !== null && !tryDelete(part.id)) M.trash.push({ id: part.id, tries: 0 })
        part.id = null
    }
    M.parts = []
    M.P = {}
    M.mode = "none"
    tint(null)
    if (had) call("deleteLobbyDbValue", DB_KEY)     // 起動直後は残しておく。前回の ID を clearMeshes が読むため
}

// 削除に失敗した ID を 0.5 秒おきに 5 回まで再試行する
function retryTrash(ms) {
    if (!M.trash.length) return
    M.trashWait += ms
    if (M.trashWait < 500) return
    M.trashWait = 0
    M.trash = M.trash.filter((t) => !tryDelete(t.id) && ++t.tries < 5)
}

// 前のメッシュをすべて消す: (1) 保存された ID, (2) 中心から半径 80 の中にある 3D メッシュ
function* clearMeshes(centers) {
    M.cleared = 0
    for (const key of [DB_KEY].concat(OLD_DB_KEYS)) {
        const raw = call("getLobbyDbValue", key)
        if (typeof raw !== "string") continue
        let ids = []
        try { ids = JSON.parse(raw).ids || [] } catch (e) { /* 壊れた値は捨てる */ }
        for (const id of ids) {
            if (tryDelete(id)) M.cleared++
            yield
        }
        call("deleteLobbyDbValue", key)
        yield
    }
    const R = CFG.clearRadius, here = new Set(players()), seen = new Set()
    for (const c of centers) {
        // 一度に調べられないときは、小さく区切って調べる
        const all = call("getEntitiesInRect", [c[0] - R, c[1] - R, c[2] - R], [c[0] + R, c[1] + R, c[2] + R])
        yield
        const tiles = Array.isArray(all) ? [all] : []
        if (!tiles.length) {
            for (let x = -R; x < R; x += 40) for (let y = -R; y < R; y += 40) for (let z = -R; z < R; z += 40) {
                const lo = [c[0] + x, c[1] + y, c[2] + z]
                tiles.push(call("getEntitiesInRect", lo, [lo[0] + 40, lo[1] + 40, lo[2] + 40]) || [])
                yield
            }
        }
        for (const list of tiles) for (const id of list) {
            if (here.has(id) || seen.has(id)) continue
            seen.add(id)
            let p = null
            try { p = api.getPosition(id) } catch (e) { /* 位置が分からないものも消す対象にする */ }
            if (!p || dist(p, c) <= R) if (tryDelete(id)) M.cleared++       // メッシュ以外 (動物など) は消えない
            yield
        }
    }
}

// 作る・消す仕事。yield で区切り、処理時間の上限に当たらないよう何 tick かに分けて進める
function* workJob(job) {
    destroyAll()
    M.mode = "building"
    for (const id of Object.keys(M.follow)) setView(id)
    yield
    if (job.clear) yield* clearMeshes(job.clear)
    M.scanned = true
    if (!job.build) {
        M.mode = "none"
        if (job.by) say(job.by, M.cleared + " 個の 3D メッシュを消しました。!cosmic で装置を作れます", "#7dff9a")
        return
    }
    newRun()
    defineParts()
    yield
    poseAll()
    moveCamera(1)
    yield
    let fails = 0
    for (const part of M.parts) {
        let id = call("attemptCreateMeshEntity", "Box", boxOpts(part), part.name)
        while (id === null || id === undefined) {
            if (++fails > 60) {
                destroyAll()
                M.wantStart = false
                say(null, "3D メッシュの上限に達したため、装置を作れませんでした。!reset で周りのメッシュを消してから作り直せます", "#ff6060")
                return
            }
            yield "wait"                    // 次の tick でもう一度試す
            id = call("attemptCreateMeshEntity", "Box", boxOpts(part), part.name)
        }
        part.id = id
        send(part)
        if (part.prompt) {
            call("setTargetedPlayerSettingForEveryone", id, "interactable", true, true)
            call("setTargetedPlayerSettingForEveryone", id, "interactionPrompt", part.prompt, true)
        }
        yield
    }
    saveIds()
    M.mode = "ready"
    yield
    for (const id of Object.keys(M.follow)) { setView(id); followLabel(id) }
    if (job.by && job.note) say(job.by, job.note, "#7dff9a")
    if (M.wantStart) startRun()
}

function begin(job) {
    M.wantBuild = false
    if (!M.scanned && !job.clear) job.clear = [CFG.origin.slice()]     // 最初の 1 回は必ず周りを掃除する
    M.lastJob = job
    M.job = workJob(job)
    M.mode = "building"
}

function stepJob() {
    for (let n = 0; n < 60; n++) {
        if (n && call("isNearInterrupt") === true) return
        let step
        try {
            step = M.job.next()
        } catch (e) {                       // 途中で打ち切られた: 最初からやり直す
            if (++M.restarts > 5) {
                M.job = null
                M.mode = "none"
                M.restarts = 0
                say(null, "装置を作れませんでした: " + e, "#ff6060")
            } else begin(M.lastJob)
            return
        }
        if (step.done) { M.job = null; M.restarts = 0; return }
        if (step.value === "wait") return
    }
}

// ============================================================================
//  操作
// ============================================================================
function startRun() {
    M.wantStart = false
    M.mode = "run"
    sound("uiClick", 0.8, 1.2, [PANEL.x, PANEL.y, PANEL.z])
}

function requestStart(playerId) {
    if (M.mode === "run") { say(playerId, "再生中です。止めるときは [RESET] か !cosmic", "#ffd23c"); return }
    if (M.mode === "ready") { startRun(); return }
    M.wantStart = true                      // 作り終わったら自動で始める
    if (!M.job) begin({ build: true })
}

function requestBuild(playerId) {
    M.wantStart = false
    begin({ build: true, by: playerId, note: "準備ができました。[START] か !start で再生します" })
}

function requestReset(playerId) {
    M.wantStart = false
    begin({ build: true, clear: [CFG.origin.slice()], by: playerId, note: "周りのメッシュを消して、作り直しました。!start で再生します" })
}

function requestClear(playerId) {
    const p = call("getPosition", playerId), centers = [CFG.origin.slice()]
    if (p) centers.push([p[0], p[1], p[2]])
    M.wantStart = false
    begin({ build: false, clear: centers, by: playerId })
}

function moveHere(playerId) {
    const p = call("getPosition", playerId)
    if (!p) return
    // 装置は南 (-z) が正面。人がパネルの 5 ブロック手前に立つように置き、装置の方を向かせる
    CFG.origin = [Math.round(p[0] - PANEL.x), Math.floor(p[1] + 0.01), Math.round(p[2] - PANEL.z + 5)]
    call("setCameraDirection", playerId, [0, 0.25, 1])
    M.wantStart = false
    begin({ build: true, by: playerId, note: "目の前へ移しました。この場所に固定するには、コードの CFG.origin を [" + CFG.origin.join(", ") + "] にしてください" })
}

function toggleSlow() {
    M.slow = !M.slow
    const part = M.P.btnSlow
    if (part) {
        part.color = M.slow ? COL.btnOn : COL.btnBlue
        part.name = slowLabel()
        look("btnSlow", part.color, part.glow)
        if (part.id !== null) call("setTargetedPlayerSettingForEveryone", part.id, "nameTagInfo", { content: [{ str: slowLabel() }] }, true)
    }
    sound("uiClick", 0.8, M.slow ? 0.7 : 1.3, [PANEL.x, PANEL.y, PANEL.z])
    say(null, "スローモーション " + (M.slow ? "ON (" + CFG.slowRate + " 倍速)" : "OFF"), "#ffd23c")
}

function toggleFollow(playerId) {
    if (M.follow[playerId]) delete M.follow[playerId]
    else M.follow[playerId] = true
    setView(playerId)
    followLabel(playerId)
    say(playerId, M.follow[playerId] ? "撮影用カメラ ON。戻すときは !follow" : "撮影用カメラ OFF", "#ffd23c")
}

function report(playerId) {
    const made = M.parts.filter((p) => p.id !== null).length, errors = Object.keys(warned)
    say(playerId, "状態=" + M.mode + " メッシュ=" + made + "/" + M.parts.length + " 時刻=" + (S ? S.t.toFixed(1) : "-")
        + " 基準点=" + CFG.origin.join(",") + " 消去=" + M.cleared + " やり直し=" + M.restarts)
    say(playerId, errors.length ? "失敗: " + errors.map((k) => k + " (" + warned[k] + ")").join(" / ") : "失敗なし")
}

// ============================================================================
//  毎 tick の処理
// ============================================================================
function advance(ms) {
    const rate = (M.mode === "run" || M.mode === "goal") && M.slow ? CFG.slowRate : 1, dt = ms / 1000 * rate, t = S.t
    S.ticks++
    // 飾りの回転。場面に合わせて速くなり、無音の 0.4 秒は完全に止まる
    const frozen = t >= AT.merge && t < AT.nova
    if (!frozen) {
        S.spin += dt * (t > AT.beam && t < AT.nova ? 3 : 1)
        S.disk += dt * (t < AT.orbit ? 1.2 : t < AT.fling ? 1.5 + 2 * (t - AT.orbit) : 1.5)
        S.gyro += dt * (t > AT.fling && t < AT.keys ? 3.2 : 0.9)
    }
    if (M.mode !== "ready") {
        S.t = Math.round((t + dt) * 1000) / 1000
        while (S.next < SCRIPT.length && SCRIPT[S.next].t <= S.t + 0.001) SCRIPT[S.next++].run()
        endFlashes()
    }
    trails()
    poseAll()
    moveCamera(dt)
    // 主役 (先頭の LEAD 個) は毎回送る。処理時間が足りないときは、残りを次の tick へ回す
    const list = M.parts, rest = list.length - LEAD
    for (let i = 0; i < LEAD; i++) send(list[i])
    for (let n = 0; n < rest; n++) {
        if (n % 12 === 11 && call("isNearInterrupt") === true) return
        send(list[LEAD + S.cursor])
        S.cursor = (S.cursor + 1) % rest
    }
}

const SCRIPT = buildScript()

tick = (ms) => {
    try {
        const dt = ms > 0 && ms < 1000 ? ms : 50
        retryTrash(dt)
        if (M.wantBuild && players().length) {
            // 場所の読み込みを待つ。10 秒待っても読み込まれなければ、そのまま作る
            M.waitMs += dt
            if (call("getBlock", ...CFG.origin.map(Math.floor)) !== "Unloaded" || M.waitMs > 10000) begin({ build: true, clear: [CFG.origin.slice()] })
        } else if (M.todo.length) {
            const [action, playerId] = M.todo.shift()
            action(playerId)
        } else if (M.job) {
            stepJob()
        }
        if (M.mode === "ready" || M.mode === "run" || M.mode === "goal") advance(dt)
        if (M.mode === "goal") {
            S.goalMs += dt
            if (S.goalMs >= CFG.autoResetMs) begin({ build: true })
        }
    } catch (e) {
        if (!warned.tick) {
            warned.tick = String(e).slice(0, 120)
            try { console.log(TAG + "tick error: " + e) } catch (e2) { /* 何もしない */ }
        }
    }
}

const BUTTONS = { btnStart: requestStart, btnReset: requestBuild, btnSlow: toggleSlow, btnFollow: toggleFollow }
const COMMANDS = {
    "!start": requestStart, "!cosmic": requestBuild, "!reset": requestReset, "!clearmeshes": requestClear,
    "!here": moveHere, "!slow": toggleSlow, "!follow": toggleFollow, "!debug": report,
}

// 視線の先のボタンを探す (ゲームが相手を教えてくれないときの備え)
function lookedAt(playerId) {
    const info = call("getPlayerFacingInfo", playerId)
    if (!info || !info.camPos || !info.dir) return null
    for (const key in BUTTONS) {
        const part = M.P[key]
        if (!part || part.id === null) continue
        const c = world([part.x, part.y, part.z]), t = (c[2] - info.camPos[2]) / (info.dir[2] || 1e-9)
        if (t <= 0 || t > 9) continue
        if (Math.abs(info.camPos[0] + info.dir[0] * t - c[0]) < part.w / 2 && Math.abs(info.camPos[1] + info.dir[1] * t - c[1]) < part.h / 2) return key
    }
    return null
}

function onPress(playerId, targetEId) {
    // 押しっぱなしや、同じ操作で 2 つのコールバックが来たときは間引く
    const now = call("now") || 0, last = lastClick[playerId]
    if (last !== undefined && now - last < 350) return
    let key = null
    if (targetEId) for (const k in BUTTONS) if (M.P[k] && M.P[k].id === targetEId) key = k
    if (!key) key = lookedAt(playerId)
    if (!key) return
    lastClick[playerId] = now
    M.todo.push([BUTTONS[key], playerId])
}

onPlayerAltAction = (playerId, x, y, z, block, targetEId) => onPress(playerId, targetEId)

onPlayerClick = (playerId, wasAltClick, x, y, z, block, targetEId) => onPress(playerId, targetEId)

onPlayerChat = (playerId, chatMessage) => {
    const text = String(chatMessage).trim().toLowerCase().replace(/^\uff01/, "!")   // 全角の「！」でもよい
    if (!Object.prototype.hasOwnProperty.call(COMMANDS, text)) return
    M.todo.push([COMMANDS[text], playerId])     // 実行は次の tick。ここで長く処理すると打ち切られる
    return false                                // コマンドはチャットに流さない
}

onPlayerJoin = (playerId) => {
    say(playerId, "!start 再生 / !cosmic 初期状態へ / !here 目の前へ移設 / !slow スロー / !follow 撮影用カメラ")
}

onPlayerLeave = (playerId) => {
    delete M.follow[playerId]
    delete lastClick[playerId]
    M.todo = M.todo.filter((item) => item[1] !== playerId)
}

onClose = () => {
    M.wantBuild = false
    M.job = null
    for (const id of Object.keys(M.follow)) { delete M.follow[id]; setView(id) }
    destroyAll()
}
