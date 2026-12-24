// ============================================================================
//  ピタゴラ装置 (Bloxd.io World Code)
//
//  操作   : 正面パネルの [START] [RESET] [SLOW MO] を右クリック
//  コマンド: !pitagora (生成/リセット)  !start (再生)  !slow (0.5倍速の切替)
//
//  座標系 : すべて CFG.origin からの相対座標。x=右, y=上, z=奥 (手前が -z)。
//           装置は z=0 の縦の面に組んであり、回転はすべて z 軸まわり。
//  物理   : 1/120 秒の固定刻み。スローモーションは 1 tick あたりの刻み数を
//           減らすだけなので、何度再生しても同じ軌道になる。
// ============================================================================

const CFG = {
    origin: [0, 10, 0],     // 装置の基準点 (床の高さ・左右中央)。ここだけ変えれば全体が移動する
    autoBuild: true,        // ワールド開始時に自動で装置を生成する
    autoResetMs: 5000,      // ゴールから自動リセットまでの時間
    slowRate: 0.5,          // スローモーションの倍率
    timeoutSec: 60,         // 万一連鎖が止まったときに自動リセットする時間 (装置内時間)
    backdrop: true,         // 動きを見やすくする濃色の背景板
    hideDist: 160,          // この距離まで表示する
    soundDist: 70,          // 効果音が届く距離
    volume: 1,              // 効果音全体の音量 (0 = 無音, 1 = 標準)

    // 表示の補正。見た目が下の説明と違うときだけ変更する
    boxPivot: 0,            // 0 = Box の中心が座標 / 0.5 = Box の底面が座標
    rotSign: 1,             // 坂の傾きが玉の動きと逆に見えるときは -1
}

// ---------------------------------------------------------------- 物理定数
const G = 9.8
const STEP = 1 / 120
const R = 0.28              // 玉の半径
const DEG = Math.PI / 180

// ---------------------------------------------------------------- 配置の定数
const DOMINO = { n: 12, x0: -3.9, gap: 0.75, w: 0.15, h: 1.4, end: 78 * DEG }
const TABLE_Y = 3.5         // ドミノ台の上面
const SEESAW = { x: 6.35, y: 3.867, thick: 0.16, left: 1.15, right: 2.5, seat: 2.2, from: -24 * DEG, to: 16 * DEG }
const LIFT = { x: 11.6, low: 3.6, high: 10.2, w: 1.7, rest: -4 * DEG, tilt: 14 * DEG, sec: 3 }
const HAMMER = { x: 3.4, y: 14.2, len: 3.9, headW: 1.1, headH: 0.5, hold: 68 * DEG }
const GOLD_X = HAMMER.x - HAMMER.headW / 2 - R - 0.02
const GOLD_Y = HAMMER.y - HAMMER.len
const STAIR = { n: 6, x: -0.4, y: 8.5, w: 0.8, drop: 0.4 }
const FLAG = { x: -5.55, y: 5.55, len: 3.4, down: -63 * DEG }  // ゴール前は階段の裏に寝かせておく

const COL = {
    rail: [240, 243, 247], lip: [190, 197, 208], wall: [205, 210, 218], frame: [112, 120, 136],
    red: [255, 45, 45], blue: [45, 125, 255], gold: [255, 200, 30],
    green: [40, 190, 90], stop: [225, 60, 60], gate: [40, 200, 215], slowOff: [95, 105, 125], slowOn: [250, 160, 30],
    dark: [26, 32, 48],
}

const DB_KEY = "pitagora_meshes"
const TAG = "[ピタゴラ装置] "

// ---------------------------------------------------------------- 状態
const M = {
    mode: "none",           // none / building / ready / running / goal
    parts: [],              // 全メッシュの定義と現在の姿勢
    P: {},                  // 名前からパーツを引く表
    extra: [],              // ゴール演出用の一時メッシュ
    trash: [],              // 削除に失敗した ID (再試行する)
    buildIndex: 0,
    buildFails: 0,
    wantBuild: CFG.autoBuild,
    wantStart: false,
    cleaned: false,         // 前回の残りメッシュを掃除したか
    slow: false,
    trashWait: 0,
}
let S = null                // 再生中のシミュレーション状態
const lastClick = {}
const warned = {}

// ============================================================================
//  API 呼び出し (すべてここを通して try / catch で保護する)
// ============================================================================
function call(name, ...args) {
    try {
        return api[name](...args)
    } catch (e) {
        if (!warned[name]) {
            warned[name] = true
            try { console.log(TAG + "API error " + name + ": " + e) } catch (e2) { /* 何もしない */ }
        }
        return undefined
    }
}

function players() {
    return call("getPlayerIds") || []
}

function say(playerId, text, color) {
    if (playerId) call("sendMessage", playerId, TAG + text, { color: color || "#ffffff" })
    else call("broadcastMessage", TAG + text, { color: color || "#ffffff" })
}

function world(x, y, z) {
    return [CFG.origin[0] + x, CFG.origin[1] + y, CFG.origin[2] + z]
}

function sound(name, volume, rate, x, y) {
    const pos = { playerIdOrPos: world(x, y, 0), maxHearDist: CFG.soundDist, refDistance: 14 }
    const v = Math.max(0, Math.min(1, volume * CFG.volume))
    const r = Math.max(0.5, Math.min(4, rate))
    for (const id of players()) call("playSound", id, name, v, r, pos)
}

// ============================================================================
//  数学の補助
// ============================================================================
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t, 0, 1))

// 基準点 (px,py) を中心に角度 a だけ回した局所座標 (lx,ly) へパーツを置く
function placeOn(part, px, py, a, lx, ly, extraAngle) {
    const c = Math.cos(a), s = Math.sin(a)
    part.x = px + lx * c - ly * s
    part.y = py + lx * s + ly * c
    part.a = a + (extraAngle || 0)
}

// ============================================================================
//  パーツ定義 (見た目と当たり判定は同じ数値を使う)
// ============================================================================
function add(key, x, y, z, w, h, d, color, opt) {
    const part = {
        key, x, y, z, w, h, d, color, a: 0, vx: 0, vy: 0, va: 0, cx: x, cy: y,
        id: null, glow: 0.22, name: undefined, prompt: null, sx: NaN, sy: NaN, sa: 0,
    }
    if (opt) Object.assign(part, opt)
    M.parts.push(part)
    M.P[key] = part
    return part
}

// 上面の両端 (x1,y1)-(x2,y2) を指定してレールを作る。
// 地面から見上げても玉が隠れないよう、幅を玉に合わせて細くし、縁は奥側だけに付ける
function addRail(key, x1, y1, x2, y2) {
    const a = Math.atan2(y2 - y1, x2 - x1)
    const len = Math.hypot(x2 - x1, y2 - y1)
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2
    const layer = (k, z, h, d, ly, color) => {
        const part = add(k, 0, 0, z, len, h, d, color, { glow: 0.45 })
        placeOn(part, mx, my, a, 0, ly)
        part.cx = part.x
        part.cy = part.y
        return part
    }
    layer(key, 0, 0.16, 0.48, -0.08, COL.rail)
    layer(key + "Back", 0.3, 0.42, 0.12, 0.05, COL.lip)
}

function addBall(key, x, y, color) {
    // 正方形 2 枚を 45 度ずらして重ね、転がっても上下に揺れない丸に近い形にする
    const side = R * Math.SQRT2
    add(key + "1", x, y, 0, side, side, 0.44, color, { glow: 0.85 })
    add(key + "2", x, y, 0, side, side, 0.4, color, { glow: 0.85, a: Math.PI / 4 })
}

function rainbow(t) {
    // 赤 -> 黄 -> 緑 -> 青 -> 紫
    const f = (n) => {
        const k = (n + t * 9.6) % 12
        return Math.round(255 * (0.56 - 0.44 * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
    }
    return [f(0), f(8), f(4)]
}

function defineParts() {
    M.parts = []
    M.P = {}
    const P = M.P

    // --- 操作パネル (装置の正面) ---
    add("panel", 0, 0.45, -7, 6.2, 0.9, 1.1, COL.dark)
    add("btnStart", -2, 1.15, -7, 1.5, 0.5, 0.8, COL.green, { glow: 0.5, name: "[START]", prompt: "START" })
    add("btnReset", 0, 1.15, -7, 1.5, 0.5, 0.8, COL.stop, { glow: 0.5, name: "[RESET]", prompt: "RESET" })
    add("btnSlow", 2, 1.15, -7, 1.5, 0.5, 0.8, M.slow ? COL.slowOn : COL.slowOff,
        { glow: 0.5, name: slowLabel(), prompt: "SLOW MO" })

    if (CFG.backdrop) add("backdrop", -0.75, 7.75, 1.05, 28.5, 15.5, 0.3, COL.dark, { glow: 0.35 })

    // --- 1. 発射台 ---
    addRail("rampA", -14.2, 12.9, -7.8, 11.5)
    add("startWall", -14.2, 13.25, 0, 0.2, 1.1, 0.6, COL.wall, { glow: 0.45 })
    add("gate", -13.05, 13.1, 0, 0.12, 0.8, 0.5, COL.gate, { glow: 0.5 })

    // --- 2. ジグザグ坂 ---
    add("wallA", -6.75, 11.2, 0, 0.2, 2.4, 0.6, COL.wall, { glow: 0.45 })
    addRail("rampB", -13.1, 7.8, -6.85, 9.2)
    add("wallB", -14.2, 7.6, 0, 0.2, 2.4, 0.6, COL.wall, { glow: 0.45 })
    addRail("rampC", -14.1, 5.7, -6.9, 3.75)

    // --- 3. ドミノ ---
    add("table", -1.13, TABLE_Y - 0.1, 0, 11.16, 0.2, 1, COL.rail, { glow: 0.45 })
    add("tableLeg1", -4.8, 1.65, 0, 0.35, 3.3, 0.8, COL.frame)
    add("tableLeg2", 3.2, 1.65, 0, 0.35, 3.3, 0.8, COL.frame)
    for (let i = 0; i < DOMINO.n; i++) {
        add("dom" + i, DOMINO.x0 + i * DOMINO.gap, TABLE_Y + DOMINO.h / 2, 0,
            DOMINO.w, DOMINO.h, 0.8, rainbow(i / (DOMINO.n - 1)), { glow: 0.45 })
    }

    // --- 4. シーソー ---
    const ss = SEESAW
    add("seesawPost", ss.x, 1.6, 0, 0.4, 3.2, 0.7, COL.frame)
    add("seesawPivot", ss.x, ss.y - 0.42, 0, 0.48, 0.48, 0.7, COL.gold, { a: Math.PI / 4 })
    add("beam", 0, 0, 0, ss.left + ss.right, ss.thick, 0.7, COL.rail)
    add("cupL", 0, 0, 0, 0.08, 0.26, 0.7, COL.lip)
    add("cupR", 0, 0, 0, 0.08, 0.2, 0.7, COL.lip)

    // --- 5. エレベーター ---
    const midY = (LIFT.low + LIFT.high) / 2
    add("liftPost1", LIFT.x - 0.6, midY, 0.7, 0.18, 9.6, 0.18, COL.frame)
    add("liftPost2", LIFT.x + 0.6, midY, 0.7, 0.18, 9.6, 0.18, COL.frame)
    add("liftTop", LIFT.x, midY + 4.9, 0.55, 1.8, 0.25, 0.6, COL.frame)
    add("liftBase", LIFT.x, 1.3, 0, 1.9, 2.6, 1.1, COL.frame)
    add("pan", 0, 0, 0, LIFT.w, 0.16, 0.6, COL.gold, { glow: 0.4 })
    add("panWall", 0, 0, 0, 0.14, 0.8, 0.6, COL.gold, { glow: 0.4 })
    addRail("rampD", 7.45, 9.5, 10.62, 9.95)
    add("bumper", 7.35, 9.85, 0, 0.2, 0.9, 0.6, COL.wall, { glow: 0.45 })
    add("trigger", 8.2, 9.63, 0, 0.6, 0.1, 0.5, COL.stop, { glow: 0.7, a: Math.atan2(0.45, 3.17) })

    // --- 6. 振り子ハンマー ---
    add("hammerBeam", HAMMER.x, HAMMER.y + 0.3, 0.45, 2.6, 0.25, 0.9, COL.frame)
    add("hammerHub", HAMMER.x, HAMMER.y, 0, 0.45, 0.45, 0.6, COL.gold)
    add("hammerArm", 0, 0, 0, 0.16, HAMMER.len, 0.16, COL.lip)
    add("hammerHead", 0, 0, 0, HAMMER.headW, HAMMER.headH, 0.8, [200, 70, 230], { glow: 0.5 })
    add("latch", 0, 0, 0, 0.9, 0.16, 0.5, COL.stop, { glow: 0.5 })
    add("tee", GOLD_X, GOLD_Y - R - 0.26, 0, 0.5, 0.5, 0.5, COL.wall)

    // --- 7. 階段とゴール ---
    for (let i = 0; i < STAIR.n; i++) {
        const extra = i === 0 ? 0.5 : 0      // 1 段目だけ右へ広げて、飛んできた玉を受ける
        add("step" + i, STAIR.x - i * STAIR.w + extra / 2, STAIR.y - i * STAIR.drop - 0.15, 0,
            STAIR.w + extra, 0.3, 0.7, i % 2 ? COL.wall : COL.rail, { glow: 0.45 })
    }
    const lastX = STAIR.x - STAIR.n * STAIR.w + STAIR.w / 2
    const lastY = STAIR.y - STAIR.n * STAIR.drop
    add("landing", lastX - 0.55, lastY - 0.1, 0, 1.3, 0.2, 0.7, COL.rail, { glow: 0.45, a: 4 * DEG })
    add("goalBox", lastX - 1.35, lastY + 0.4, 0, 0.3, 1.3, 0.8, COL.frame)
    add("goalButton", lastX - 1.1, lastY + 0.42, 0, 0.24, 0.8, 0.6, COL.green, { glow: 0.8 })
    add("flagBase", FLAG.x, FLAG.y, 0.62, 0.4, 0.4, 0.4, COL.frame)
    add("flagPole", 0, 0, 0.62, 0.12, FLAG.len, 0.12, COL.rail)
    add("flag1", 0, 0, 0.62, 0.85, 0.95, 0.08, COL.red, { glow: 0.7 })
    add("flag2", 0, 0, 0.62, 0.85, 0.95, 0.07, COL.gold, { glow: 0.7 })

    // --- 玉 ---
    const start = restOn(P.rampA, -2.38)
    addBall("red", start.x, start.y, COL.red)
    addBall("blue", 0, 0, COL.blue)
    addBall("gold", GOLD_X, GOLD_Y, COL.gold)
}

// 斜面の上に玉を置いたときの中心 (lx は斜面に沿った位置)
function restOn(part, lx) {
    const c = Math.cos(part.a), s = Math.sin(part.a)
    const ly = part.h / 2 + R
    return { x: part.x + lx * c - ly * s, y: part.y + lx * s + ly * c }
}

function slowLabel() {
    return "[SLOW MO: " + (M.slow ? "ON" : "OFF") + "]"
}

// ============================================================================
//  可動部の姿勢 (シミュレーション状態 -> パーツ)
// ============================================================================
function setBall(key, b) {
    for (const n of ["1", "2"]) {
        const part = M.P[key + n]
        part.x = b.x
        part.y = b.y
        part.a = b.a + (n === "2" ? Math.PI / 4 : 0)
    }
}

function poseMoving() {
    const P = M.P, ss = SEESAW

    P.gate.y = 13.1 + 0.95 * ease(S.gate)

    for (let i = 0; i < DOMINO.n; i++) {
        // 右下の角を軸に右へ倒れる
        const pivotX = DOMINO.x0 + i * DOMINO.gap + DOMINO.w / 2
        placeOn(P["dom" + i], pivotX, TABLE_Y, -S.dom[i].a, -DOMINO.w / 2, DOMINO.h / 2)
    }

    placeOn(P.beam, ss.x, ss.y, S.beam, (ss.right - ss.left) / 2, 0)
    placeOn(P.cupL, ss.x, ss.y, S.beam, ss.seat - R - 0.05, 0.2)
    placeOn(P.cupR, ss.x, ss.y, S.beam, ss.seat + R + 0.02, 0.17)

    placeOn(P.pan, LIFT.x, S.panY, S.panA, 0, 0)
    placeOn(P.panWall, LIFT.x, S.panY, S.panA, LIFT.w / 2, 0.4)
    for (const part of [P.pan, P.panWall]) {
        part.cx = LIFT.x
        part.cy = S.panY
        part.vy = S.panV
        part.va = S.panW
    }

    const pressed = S.triggered ? 0.07 : 0
    P.trigger.y = 9.63 - pressed

    placeOn(P.hammerArm, HAMMER.x, HAMMER.y, S.ham, 0, -HAMMER.len / 2)
    placeOn(P.hammerHead, HAMMER.x, HAMMER.y, S.ham, 0, -HAMMER.len)
    placeOn(P.latch, HAMMER.x, HAMMER.y, HAMMER.hold, 0.62 * ease(S.latch) - 0.1, -HAMMER.len - HAMMER.headH / 2 - 0.1)

    P.goalButton.x = S.goalX - 0.12 * ease(S.goalPress)

    placeOn(P.flagPole, FLAG.x, FLAG.y, S.flag, 0, FLAG.len / 2)
    const wave = S.goal ? Math.min(1, S.flagT) : 0
    const w1 = S.flag + wave * 0.12 * Math.sin(S.flagT * 7)
    const w2 = S.flag + wave * 0.2 * Math.sin(S.flagT * 7 - 1.1)
    const top = FLAG.len - 0.55
    const ax = FLAG.x - top * Math.sin(S.flag), ay = FLAG.y + top * Math.cos(S.flag)
    const open = ease((S.flagT - 0.15) / 0.35)      // たたんだ布が開く割合
    placeOn(P.flag1, ax, ay, w1, 0.46 * open, 0)
    placeOn(P.flag2, ax + 0.86 * open * Math.cos(w1), ay + 0.86 * open * Math.sin(w1), w2, 0.42 * open, 0)

    setBall("red", S.red)
    setBall("blue", S.blue)
    setBall("gold", S.gold)
}

// ============================================================================
//  シミュレーション
// ============================================================================
function newBall(x, y) {
    return { x, y, a: 0, vx: 0, vy: 0, w: 0, hitAt: -1, rolled: 0, rolls: 0 }
}

function seatOnBeam(b) {
    const p = {}
    placeOn(p, SEESAW.x, SEESAW.y, S.beam, SEESAW.seat, SEESAW.thick / 2 + R)
    b.x = p.x
    b.y = p.y
    b.a = S.beam
}

function initSim() {
    const start = restOn(M.P.rampA, -2.38)
    S = {
        t: 0, acc: 0,
        gate: 0,
        dom: [],
        beam: SEESAW.from, launched: false,
        panY: LIFT.low, panA: LIFT.rest, panV: 0, panW: 0, landedAt: -1, liftHum: 0, liftDone: false,
        triggered: false, triggeredAt: 0, latch: 0,
        ham: HAMMER.hold, hamW: 0, struck: false,
        goal: false, goalPress: 0, goalX: M.P.goalButton.x, flag: FLAG.down, flagW: 0, flagT: 0,
        red: newBall(start.x, start.y), blue: newBall(0, 0), gold: newBall(GOLD_X, GOLD_Y),
        goalMs: 0, showMs: 0, cues: [],
        log: {},            // 各ギミックが動いた時刻 (装置内の秒)
    }
    for (let i = 0; i < DOMINO.n; i++) S.dom.push({ a: 0, w: 0, on: false })
    seatOnBeam(S.blue)
}

// 玉 (円) と 1 枚の箱の衝突。戻り値は当たった強さ (0 = 接触なし)
function hit(b, box, bounce, grip) {
    const c = Math.cos(box.a), s = Math.sin(box.a)
    const dx = b.x - box.x, dy = b.y - box.y
    const lx = dx * c + dy * s, ly = -dx * s + dy * c
    const ex = lx - clamp(lx, -box.w / 2, box.w / 2)
    const ey = ly - clamp(ly, -box.h / 2, box.h / 2)
    const dist = Math.hypot(ex, ey)
    if (dist >= R || dist < 1e-9) return 0

    // 法線の向きへ押し戻す
    const nx = (ex * c - ey * s) / dist, ny = (ex * s + ey * c) / dist
    b.x += nx * (R - dist)
    b.y += ny * (R - dist)

    // 接触点の相対速度 (箱が動いている場合も考慮)
    const rx = b.x - nx * R - box.cx, ry = b.y - ny * R - box.cy
    const ux = b.vx - (box.vx - box.va * ry), uy = b.vy - (box.vy + box.va * rx)
    const vn = ux * nx + uy * ny
    if (vn >= 0) return 0.0001
    const jn = -vn * (1 + (vn < -0.7 ? bounce : 0))
    b.vx += jn * nx
    b.vy += jn * ny

    // 摩擦で滑りを打ち消し、回転に変える (一様な球の転がり)
    const slip = -ux * ny + uy * nx - b.w * R
    const jt = clamp(-slip * 2 / 7, -grip * jn, grip * jn)
    b.vx -= jt * ny
    b.vy += jt * nx
    b.w -= jt * 2.5 / R
    return -vn
}

// 転がる音。一定の距離ごとに鳴らすので、玉が速いほど間隔が詰まり、音も高くなる
function rollSound(b) {
    const speed = Math.abs(b.w) * R
    if (speed < 1.2) return
    b.rolled += speed * STEP
    if (b.rolled < 0.8) return
    b.rolled = 0
    b.rolls++
    sound("step_wood" + (1 + b.rolls % 6), 0.1 + speed * 0.05, 1 + speed * 0.1, b.x, b.y)
}

// soundName に null を渡すと無音 (呼び出し側で鳴らす)
function moveBall(b, boxes, bounce, soundName) {
    b.vy -= G * STEP
    b.x += b.vx * STEP
    b.y += b.vy * STEP
    let strongest = 0, which = null
    for (const box of boxes) {
        const power = hit(b, box, bounce, 0.5)
        if (power > strongest) { strongest = power; which = box }
    }
    if (strongest > 0) {
        // 転がり抵抗
        const drag = 1 - 0.12 * STEP
        b.vx *= drag
        b.vy *= drag
        b.w *= drag
    }
    b.a += b.w * STEP
    if (strongest > 0 && soundName) rollSound(b)
    if (strongest > 1 && S.t - b.hitAt > 0.09) {
        b.hitAt = S.t
        if (soundName) sound(soundName, 0.25 + strongest * 0.1, 0.9 + strongest * 0.08, b.x, b.y)
    }
    return which
}

function mark(name) {
    if (S.log[name] === undefined) S.log[name] = S.t
}

// ドミノ i が次のドミノ (角度 nextA) にもたれかかる限界の角度
function leanLimit(nextA) {
    return nextA + Math.asin(clamp((DOMINO.gap * Math.cos(nextA) - DOMINO.w) / DOMINO.h, -1, 1))
}

// 最後のドミノの先端がシーソーの上面を押すときのシーソーの角度
function beamFromDomino(a) {
    const px = DOMINO.x0 + (DOMINO.n - 1) * DOMINO.gap + DOMINO.w / 2 + DOMINO.h * Math.sin(a)
    const py = TABLE_Y + DOMINO.h * Math.cos(a)
    const dx = px - SEESAW.x, dy = py - SEESAW.y
    return Math.atan2(-dx, dy) - Math.acos(clamp(SEESAW.thick / 2 / Math.hypot(dx, dy), -1, 1))
}

const SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19]  // 長音階 (半音数)

function tipDomino(i, speed) {
    const d = S.dom[i]
    d.on = true
    d.w = speed
    mark("domino" + (i + 1))
    sound("wood1", 0.8, 0.8 * Math.pow(2, SCALE[i % SCALE.length] / 12), DOMINO.x0 + i * DOMINO.gap, TABLE_Y)
}

function stepDominoes() {
    for (let i = DOMINO.n - 1; i >= 0; i--) {
        const d = S.dom[i]
        if (!d.on || d.a >= DOMINO.end) continue
        d.w += 1.5 * G / DOMINO.h * Math.sin(d.a) * STEP
        const next = S.dom[i + 1]
        if (!next && beamFromDomino(d.a) > SEESAW.from) d.w = 1.5   // シーソーの重さを受けて減速
        d.a += d.w * STEP
        if (next) {
            const limit = leanLimit(next.a)
            if (d.a >= limit) {
                if (!next.on) tipDomino(i + 1, Math.max(1.2, d.w * 0.8))
                d.a = limit
                d.w = Math.min(d.w, next.w)
            }
        }
        if (d.a >= DOMINO.end) { d.a = DOMINO.end; d.w = 0 }
    }
}

function stepSeesaw() {
    if (S.launched) return
    const target = clamp(beamFromDomino(S.dom[DOMINO.n - 1].a), SEESAW.from, SEESAW.to)
    if (target > S.beam) {
        if (S.log.seesaw === undefined) sound("wood3", 1, 0.7, SEESAW.x, SEESAW.y)
        mark("seesaw")
        S.beam = target
    }
    seatOnBeam(S.blue)
    if (S.beam >= SEESAW.to - 0.004 || S.dom[DOMINO.n - 1].a >= DOMINO.end) {
        // 受け皿の中央へ届く放物線の初速を求めて打ち出す
        const T = 1.45, b = S.blue
        const tx = LIFT.x - 0.1, ty = LIFT.low + 0.08 + R
        S.launched = true
        b.vx = (tx - b.x) / T
        b.vy = (ty - b.y) / T + 0.5 * G * T
        b.w = -5
        mark("launch")
        sound("bow", 0.9, 0.8, b.x, b.y)
        sound("cryptWhoosh", 0.5, 1.8, b.x, b.y)
    }
}

function stepLift() {
    S.panV = 0
    S.panW = 0
    if (S.landedAt < 0) return
    const t = S.t - S.landedAt - 0.6           // 着地して玉が落ち着いてから上がる
    if (t < 0) return
    mark("lift")
    const y = LIFT.low + (LIFT.high - LIFT.low) * ease(t / LIFT.sec)
    S.panV = (y - S.panY) / STEP
    S.panY = y
    if (t < LIFT.sec) {
        if (S.t - S.liftHum > 0.3) {
            S.liftHum = S.t
            sound("reel", 0.45, 0.8 + 0.8 * t / LIFT.sec, LIFT.x, y)
        }
        return
    }
    if (!S.liftDone) {
        S.liftDone = true
        mark("liftTop")
        sound("rpgMetalLatch", 0.9, 1, LIFT.x, y)
        sound("rpgCreak1", 0.8, 1.2, LIFT.x, y)
    }
    const a = LIFT.rest + (LIFT.tilt - LIFT.rest) * ease((t - LIFT.sec - 0.15) / 0.6)
    S.panW = (a - S.panA) / STEP
    S.panA = a
}

function stepHammer() {
    if (!S.triggered) return
    S.latch = Math.min(1, S.latch + STEP / 0.2)
    if (S.t - S.triggeredAt < 0.2) return
    if (S.log.hammer === undefined) {
        sound("rpgMetalLatch", 0.8, 1.5, HAMMER.x, HAMMER.y)     // 留め具が外れる
        sound("cryptWhoosh", 0.7, 1.1, HAMMER.x, HAMMER.y)
    }
    mark("hammer")
    // 振り子の運動方程式 (打撃後はゆっくり減衰する)
    S.hamW += (-G / HAMMER.len * Math.sin(S.ham) - (S.struck ? 0.35 : 0) * S.hamW) * STEP
    S.ham += S.hamW * STEP
    if (!S.struck && HAMMER.x + HAMMER.len * Math.sin(S.ham) - HAMMER.headW / 2 <= GOLD_X + R) {
        const speed = Math.abs(S.hamW) * HAMMER.len
        S.struck = true
        S.hamW *= 0.62
        S.gold.vx = -speed * 0.47
        S.gold.vy = speed * 0.3
        S.gold.w = -12                       // 逆回転。最初の着地で減速し、1 段ずつ跳ねる速さになる
        mark("strike")
        sound("successfulBowHit", 1, 0.8, GOLD_X, GOLD_Y)
        sound("stone2", 1, 1.3, GOLD_X, GOLD_Y)
    }
}

function stepWorld() {
    const P = M.P
    S.t += STEP
    S.gate = Math.min(1, S.gate + STEP / 0.35)

    // 赤い玉: 発射台 -> ジグザグ坂 -> ドミノ
    const redBoxes = [P.startWall, P.rampA, P.wallA, P.rampB, P.wallB, P.rampC, P.table]
    if (S.gate < 0.6) redBoxes.push(P.gate)
    if (!S.dom[0].on) redBoxes.push(P.dom0)
    const touched = moveBall(S.red, redBoxes, 0.4, "wood2")
    if (touched === P.wallA) mark("wallA")
    if (touched === P.wallB) mark("wallB")
    if (touched === P.dom0 && !S.dom[0].on) tipDomino(0, 1.9)

    stepDominoes()
    stepSeesaw()

    // 青い玉: 放物線 -> リフト -> 上段レール -> スイッチ
    stepLift()
    if (S.launched) {
        const boxes = [P.pan, P.panWall, P.rampD, P.bumper]
        const b = S.blue
        const on = moveBall(b, boxes, 0.22, "step_stone1")
        if (S.landedAt < 0 && (on === P.pan || on === P.panWall)) {
            S.landedAt = S.t
            mark("land")
            sound("rpgMetalPot1", 0.9, 1, b.x, b.y)
        }
        if (!S.triggered && S.liftDone && b.x < P.trigger.x + 0.1 && b.y < 10.3) {
            S.triggered = true
            S.triggeredAt = S.t
            mark("trigger")
            sound("rpgMetalClick", 1, 1, b.x, b.y)
        }
    }

    stepHammer()

    // 金の玉: 打撃 -> 階段 -> ゴールボタン
    if (S.struck) {
        const boxes = [P.landing, P.goalButton]
        for (let i = 0; i < STAIR.n; i++) boxes.push(P["step" + i])
        const on = moveBall(S.gold, boxes, 0.62, null)
        if (S.gold.hitAt === S.t && on !== P.goalButton && !S.goal) {
            // 1 段ごとにドレミファソラシと上がり、ゴールのファンファーレの「ド」へつながる
            const note = SCALE[clamp(Math.round((STAIR.x - S.gold.x) / STAIR.w), 0, 6)]
            sound("harp_pling", 1, Math.pow(2, note / 12 - 1), S.gold.x, S.gold.y)
        }
        if (on && on !== P.goalButton) mark("stairs")
        if (on === P.goalButton && !S.goal) reachGoal()
    }

    if (S.goal) {
        S.goalPress = Math.min(1, S.goalPress + STEP / 0.12)
        S.flagT += STEP
        S.flagW += (-55 * S.flag - 9 * S.flagW) * STEP     // ばねで勢いよく立ち上がる
        S.flag += S.flagW * STEP
    }
    poseMoving()
}

// ============================================================================
//  ゴール演出
// ============================================================================
function reachGoal() {
    S.goal = true
    M.mode = "goal"
    mark("goal")
    // ド ミ ソ ド -> トランペット -> 歓声 (ミリ秒, 音名, 音量, 速さ)。時刻の早い順に並べる
    S.cues = [
        [0, "harp_pling", 1, 1], [0, "rpgMetalClick", 1, 1.2], [140, "harp_pling", 1, 1.26],
        [180, "rpgCloth1", 1, 1], [280, "harp_pling", 1, 1.498], [420, "harp_pling", 1, 2],
        [620, "trumpetFlare", 1, 1], [900, "crowdCheer", 0.8, 1],
        [1700, "rpgCloth2", 0.5, 1], [2600, "rpgCloth3", 0.5, 1], [3500, "rpgCloth4", 0.5, 1],   // 旗のはためき
    ]
    for (const id of players()) {
        call("queueMiddleTextUpper", id, "PITAGORA COMPLETE!", CFG.autoResetMs - 1000)
        call("queueMiddleTextLower", id, "ピタゴラ装置 ゴール！", CFG.autoResetMs - 1000)
    }
    say(null, "ゴール！ 所要 " + S.t.toFixed(1) + " 秒。" + CFG.autoResetMs / 1000 + " 秒後に自動リセットします", "#ffd23c")

    // 紙吹雪 (リセット時に削除する一時メッシュ)
    const id = call("attemptCreateMeshEntity", "ParticleEmitter", {
        texture: "square_particle", width: 5, height: 0.5, depth: 1, emitRate: 60,
        minLifeTime: 1.2, maxLifeTime: 2.2, minEmitPower: 1, maxEmitPower: 3, minSize: 0.1, maxSize: 0.2,
        gravity: [0, -4, 0], dir1: [-1, 0.5, -1], dir2: [1, 1.5, 0], blendMode: 1, hideDist: CFG.hideDist,
        velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
        colorGradients: [{ color: COL.red }, { color: COL.gold }, { color: COL.blue }, { color: COL.green }],
    })
    if (id !== null && id !== undefined) {
        M.extra.push(id)
        call("setPosition", id, ...world(FLAG.x + 1.5, FLAG.y + 4.2, -0.4))
        saveIds()
    }
}

const FIREWORKS = ["red", "yellow", "blue", "lime", "pink", "orange", "cyan", "purple"]

function celebrate(ms) {
    S.goalMs += ms
    while (S.cues.length && S.cues[0][0] <= S.goalMs) {
        const cue = S.cues.shift()
        sound(cue[1], cue[2], cue[3], FLAG.x, FLAG.y)
    }
    S.showMs -= ms
    if (S.showMs <= 0 && S.goalMs < CFG.autoResetMs - 700) {
        S.showMs = 380
        const x = -9 + Math.random() * 18, y = 9 + Math.random() * 6
        const p = world(x, y, -1.5)
        call("playParticleEffect", {
            presetId: FIREWORKS[Math.floor(Math.random() * FIREWORKS.length)] + "FirecrackerLarge",
            pos1: p, pos2: [p[0] + 0.5, p[1] + 0.5, p[2] + 0.5],
        }, null)
        sound("firecracker" + (1 + Math.floor(Math.random() * 4)), 0.6, 0.9 + Math.random() * 0.3, x, y)
    }
}

// ============================================================================
//  メッシュの生成と削除
// ============================================================================
function boxOpts(part) {
    return {
        width: part.w, height: part.h, depth: part.d,
        diffuseColor: part.color,
        emissiveColor: part.color.map((v) => Math.round(v * part.glow)),
        meshOffset: [0, 0, 0],
        hideDist: CFG.hideDist,
    }
}

// 動いたパーツだけ位置と回転を送る
function sendPose(part, force) {
    if (part.id === null) return
    const a = part.a * CFG.rotSign
    const moved = force || Math.abs(part.x - part.sx) > 1e-4 || Math.abs(part.y - part.sy) > 1e-4
    const turned = Math.abs(part.a - part.sa) > 1e-4
    if (moved || (turned && CFG.boxPivot)) {
        const off = part.h * CFG.boxPivot
        call("setPosition", part.id, ...world(part.x + off * Math.sin(part.a), part.y - off * Math.cos(part.a), part.z))
        part.sx = part.x
        part.sy = part.y
    }
    if (turned || (force && part.a !== 0)) {
        call("setEntityRotation", part.id, 0, 0, a)
        part.sa = part.a
    }
}

function removeMesh(id) {
    if (call("deleteMeshEntity", id) !== true) M.trash.push({ id, tries: 0 })
}

function destroyAll() {
    for (const part of M.parts) {
        if (part.id !== null) removeMesh(part.id)
        part.id = null
    }
    for (const id of M.extra) removeMesh(id)
    M.extra = []
    M.parts = []
    M.P = {}
    M.mode = "none"
    S = null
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

// 生成した ID を保存しておき、コードの保存し直しで変数が消えても後から掃除できるようにする
function saveIds() {
    const ids = M.parts.filter((p) => p.id !== null).map((p) => p.id).concat(M.extra)
    call("setLobbyDbValue", DB_KEY, JSON.stringify({ o: CFG.origin, ids }))
}

function cleanLeftovers() {
    M.cleaned = true
    const raw = call("getLobbyDbValue", DB_KEY)
    if (typeof raw !== "string") return
    try {
        const old = JSON.parse(raw)
        for (const id of old.ids) {
            // ID が別の物に使い回されていないよう、装置の範囲内にある物だけ消す
            const p = call("getPosition", id)
            if (p && Math.abs(p[0] - old.o[0]) < 17 && Math.abs(p[1] - old.o[1] - 8) < 11 && Math.abs(p[2] - old.o[2]) < 9) {
                call("deleteMeshEntity", id)
            }
        }
    } catch (e) { /* 壊れた値は捨てる */ }
    call("deleteLobbyDbValue", DB_KEY)
}

function beginBuild() {
    if (!M.cleaned) cleanLeftovers()
    if (M.parts.length) sound("doorClose", 0.8, 1.2, 0, 5)       // リセットの音 (初回の生成では鳴らさない)
    destroyAll()
    defineParts()
    initSim()
    poseMoving()
    M.buildIndex = 0
    M.buildFails = 0
    M.wantBuild = false
    M.mode = "building"
    stepBuild()
}

// 処理時間の上限に近づいたら中断し、続きは次の tick で作る
function stepBuild() {
    while (M.buildIndex < M.parts.length) {
        if (call("isNearInterrupt") === true) return
        const part = M.parts[M.buildIndex]
        const id = call("attemptCreateMeshEntity", "Box", boxOpts(part), part.name)
        if (id === null || id === undefined) {
            if (++M.buildFails > 60) {
                destroyAll()
                M.wantStart = false
                say(null, "メッシュの上限に達したため装置を生成できませんでした。他のメッシュを減らして !pitagora を実行してください", "#ff6060")
            }
            return
        }
        part.id = id
        sendPose(part, true)
        if (part.prompt) {
            call("setTargetedPlayerSettingForEveryone", id, "interactable", true, true)
            call("setTargetedPlayerSettingForEveryone", id, "interactionPrompt", part.prompt, true)
        }
        M.buildIndex++
    }
    M.mode = "ready"
    saveIds()
    if (M.wantStart) startRun()
}

function chunkReady() {
    return call("getBlock", ...CFG.origin.map(Math.floor)) !== "Unloaded"
}

// ============================================================================
//  操作
// ============================================================================
function requestBuild(playerId) {
    M.wantStart = false
    if (!chunkReady()) {
        M.wantBuild = true
        say(playerId, "装置の場所 (" + CFG.origin.join(", ") + ") がまだ読み込まれていません。近づくと生成します", "#ffd23c")
        return
    }
    beginBuild()
    if (M.mode !== "none") say(playerId, "初期位置に戻しました。[START] または !start で開始します", "#7dff9a")
}

function startRun() {
    M.wantStart = false
    M.mode = "running"
    mark("start")
    sound("uiClick", 1, 1, M.P.btnStart.x, 1)
    sound("game_start_countdown_final", 0.7, 1, -13, 13)
    sound("trapdoorOpen", 1, 1.1, -13, 13)                       // ゲートが開く
    say(null, "スタート！", "#7dff9a")
}

function requestStart(playerId) {
    if (M.mode === "running") { say(playerId, "いま動作中です。止めるときは [RESET] を押してください", "#ffd23c"); return }
    if (M.mode === "ready") { startRun(); return }
    if (M.mode === "building") { M.wantStart = true; return }
    requestBuild(playerId)                  // 未生成、またはゴール後: 作り直してから始める
    if (M.mode === "ready") startRun()
    else if (M.mode === "building" || M.wantBuild) M.wantStart = true
}

function toggleSlow() {
    M.slow = !M.slow
    const part = M.P.btnSlow
    if (part) {
        part.color = M.slow ? COL.slowOn : COL.slowOff
        part.name = slowLabel()
        if (part.id !== null) {
            call("updateMeshEntity", part.id, "Box", boxOpts(part))
            call("setTargetedPlayerSettingForEveryone", part.id, "nameTagInfo", { content: [slowLabel()] }, true)
        }
    }
    sound("uiClick", 1, M.slow ? 0.7 : 1.3, 2, 1)
    say(null, "スローモーション " + (M.slow ? "ON (" + CFG.slowRate + " 倍速)" : "OFF"), "#ffd23c")
}

// ============================================================================
//  コールバック
// ============================================================================
tick = (ms) => {
    try {
        const dt = ms > 0 && ms < 1000 ? ms : 50
        retryTrash(dt)

        if (M.wantBuild && players().length && chunkReady()) beginBuild()
        else if (M.mode === "building") stepBuild()

        if (M.mode !== "running" && M.mode !== "goal") return

        S.acc += dt / 1000 * (M.slow ? CFG.slowRate : 1)
        while (S.acc >= STEP - 1e-9) {
            S.acc -= STEP
            stepWorld()
        }
        for (const part of M.parts) sendPose(part, false)

        if (M.mode === "goal") {
            celebrate(dt)
            if (S.goalMs >= CFG.autoResetMs) beginBuild()
        } else if (S.t > CFG.timeoutSec) {
            say(null, "途中で止まったためリセットします", "#ff6060")
            beginBuild()
        }
    } catch (e) {
        if (!warned.tick) {
            warned.tick = true
            call("log", TAG + "tick error: " + e)
        }
    }
}

onPlayerAltAction = (playerId, x, y, z, block, targetEId) => {
    if (targetEId === null || targetEId === undefined) return
    const P = M.P
    if (!P.btnStart) return
    const isStart = targetEId === P.btnStart.id
    const isReset = targetEId === P.btnReset.id
    const isSlow = targetEId === P.btnSlow.id
    if (!isStart && !isReset && !isSlow) return

    // 押しっぱなしで連続して呼ばれるため間引く
    const now = call("now") || 0
    const last = lastClick[playerId]
    lastClick[playerId] = now
    if (last !== undefined && now - last < 350) return

    if (isStart) requestStart(playerId)
    else if (isReset) requestBuild(playerId)
    else toggleSlow()
}

onPlayerChat = (playerId, chatMessage) => {
    const text = String(chatMessage).trim().toLowerCase()
    if (text === "!pitagora") requestBuild(playerId)
    else if (text === "!start") requestStart(playerId)
    else if (text === "!slow") toggleSlow()
    else return
    return false                            // コマンドはチャットに流さない
}

onPlayerJoin = (playerId) => {
    say(playerId, "正面パネルの [START] を右クリック、または !start で開始 / !pitagora でリセット / !slow でスロー切替")
}

onPlayerLeave = (playerId) => {
    delete lastClick[playerId]
}

onClose = () => {
    M.wantBuild = false
    destroyAll()
}
