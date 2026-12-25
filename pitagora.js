// ============================================================================
//  ピタゴラ装置 (Bloxd.io World Code)
//
//  操作   : 正面パネルの [START] [RESET] [SLOW MO] を右クリック
//  コマンド: !pitagora (生成/リセット)  !start (再生)  !slow (0.5倍速の切替)
//
//  座標系 : すべて CFG.origin からの相対座標。x=右, y=上, z=奥 (手前が -z)。
//           装置は z=0 の縦の面に組んであり、回転はすべて z 軸まわり。
//  物理   : 質量・慣性モーメント・摩擦・反発を持つ剛体の 2D シミュレーション。
//           1/120 秒の固定刻み。スローモーションは 1 tick あたりの刻み数を
//           減らすだけなので、何度再生しても同じ軌道になる。
// ============================================================================

const CFG = {
    origin: [0, 10, 0],     // 装置の基準点 (床の高さ)。装置は x -22 から +13、y 0 から 22 の範囲に建つ。ここだけ変えれば全体が移動する
    autoBuild: true,        // ワールド開始時に自動で装置を生成する
    autoResetMs: 5000,      // ゴールから自動リセットまでの時間
    slowRate: 0.5,          // スローモーションの倍率
    timeoutSec: 120,        // 万一連鎖が止まったときに自動リセットする時間 (装置内時間)
    backdrop: true,         // 動きを見やすくする濃色の背景板
    hideDist: 160,          // この距離まで表示する
    soundDist: 70,          // 効果音が届く距離
    volume: 1,              // 効果音全体の音量 (0 = 無音, 1 = 標準)

    // 表示の補正。見た目が下の説明と違うときだけ変更する
    boxPivot: 0,            // 0 = Box の中心が座標 / 0.5 = Box の底面が座標
    rotSign: -1,            // Bloxd の z 軸の回転は数学の向きと逆なので -1 (ゲーム画面で確認済み)
}

// ---------------------------------------------------------------- 物理定数
const G = 9.8
const STEP = 1 / 120
const R = 0.28              // 玉の半径
const DEG = Math.PI / 180

// ---------------------------------------------------------------- 配置の定数
const GATE = { x: -20.05, y: 20.33 }
const START = -5.97         // 赤い玉の初期位置 (最初の坂の中央から、坂に沿った距離)
const WHEEL = { x: 9.2, y: 12.8, len: 1.5 }     // 青い玉が落ちてきて回す羽根車
// 吊り下げチャイム [吊り元 x, 吊り元 y, 長さ, 音の高さ(半音)]。玉が下をくぐると押されて揺れる
const CHIMES = [[-15, 21.5, 2, 0], [-12.5, 21, 1.75, 4], [-10, 20.5, 1.5, 7]]
// シーソー橋。軸を少し左へ寄せてあり、玉が乗っていないときは自重で右下がりに戻る
const BRIDGE = { x: -17.1, y: 15.5, len: 4.6, shift: 0.15, mass: 0.6, from: -4 * DEG, to: 12 * DEG }
const GATEWHEEL = { x: -12, y: 9.55, len: 1.5 }     // 転がる玉が押して回す回転ゲート
const TRAMP = { x: -20.4, y: 4.7, len: 2.4, a: -26 * DEG }
// 羽根つきベルトコンベア (x1,y1)-(x2,y2)。speed は 1 秒に進む距離
const BELT = { x1: -4.85, y1: 15.8, x2: 8, y2: 16.8, speed: 3, n: 4, h: 0.3 }
const PANEL = { x: -4.5, z: -13 }
const DOMINO = { n: 14, x0: -5.4, gap: 0.75, w: 0.15, h: 1.4, mass: 1 }
const TABLE_Y = 3.5         // ドミノ台の上面
// への字のシーソー。角度は右腕の向きで、左腕はそこから bend だけ起きている (ドミノにほぼ真上から叩かれる角度)
const SEESAW = { x: 6.5, y: 3.65, thick: 0.16, left: 1.15, right: 2.5, seat: 2.2, bend: 20 * DEG, from: -36 * DEG, to: -20 * DEG }
const LIFT = { x: 11.6, low: 3.6, high: 19.6, w: 1.7, rest: -4 * DEG, tilt: 14 * DEG, sec: 5 }
const HAMMER = { x: 3.4, y: 14.2, len: 3.9, headW: 1.1, headH: 0.5, hold: 68 * DEG }
const GOLD_X = HAMMER.x - HAMMER.headW / 2 - R - 0.02
const GOLD_Y = HAMMER.y - HAMMER.len
const KICKER = { x: GOLD_X - 0.35, len: 1.6, rise: 0.26 }
const STAIR = { n: 6, x: 0, y: 8.5, w: 0.8, drop: 0.4 }
// 質量 (ドミノ 1 枚 = 1)
const MASS = { red: 1.2, blue: 0.055, gold: 4.5, beam: 0.1, cup: 0.01, arm: 0.3, head: 2 }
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
// 地面から見上げても玉が隠れないよう、幅を玉に合わせて細くする
function addRail(key, x1, y1, x2, y2, color) {
    const a = Math.atan2(y2 - y1, x2 - x1)
    const part = add(key, 0, 0, 0, Math.hypot(x2 - x1, y2 - y1), 0.16, 0.48, color || COL.rail, { glow: 0.45 })
    placeOn(part, (x1 + x2) / 2, (y1 + y2) / 2, a, 0, -0.08)
    part.cx = part.x
    part.cy = part.y
    return part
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
    add("panel", PANEL.x, 0.45, PANEL.z, 6.2, 0.9, 1.1, COL.dark)
    add("btnStart", PANEL.x - 2, 1.15, PANEL.z, 1.5, 0.5, 0.8, COL.green, { glow: 0.5, name: "[START]", prompt: "START" })
    add("btnReset", PANEL.x, 1.15, PANEL.z, 1.5, 0.5, 0.8, COL.stop, { glow: 0.5, name: "[RESET]", prompt: "RESET" })
    add("btnSlow", PANEL.x + 2, 1.15, PANEL.z, 1.5, 0.5, 0.8, M.slow ? COL.slowOn : COL.slowOff,
        { glow: 0.5, name: slowLabel(), prompt: "SLOW MO" })

    if (CFG.backdrop) add("backdrop", -4.55, 11.2, 1.05, 35.7, 22.4, 0.3, COL.dark, { glow: 0.35 })

    // --- 1. 発射台 ---
    addRail("rampA0", -21.2, 20, -7.8, 18.6)
    add("startWall", -21.2, 20.35, 0, 0.2, 1.1, 0.6, COL.wall, { glow: 0.45 })
    add("gate", GATE.x, GATE.y, 0, 0.12, 0.8, 0.5, COL.gate, { glow: 0.5 })

    // --- 2. ジグザグ坂 (左端と右端の壁で折り返しながら 5 段下る) ---
    add("wallA0", -6.75, 18.3, 0, 0.2, 2.4, 0.6, COL.wall, { glow: 0.45 })
    addRail("rampB0", -14.6, 15.48, -6.85, 16.3)
    add("wallB0", -21.2, 14.4, 0, 0.2, 2.9, 0.6, COL.wall, { glow: 0.45 })
    addRail("rampA", -21.2, 12.9, -7.8, 11.5)
    add("wallA", -6.75, 11.2, 0, 0.2, 2.4, 0.6, COL.wall, { glow: 0.45 })
    addRail("rampB", -17.3, 8.1, -6.85, 9.2)
    addRail("rampC", -18, 5.8, -6.25, 4.35)

    // --- 坂の途中の仕掛け ---
    CHIMES.forEach((c, i) => add("chime" + i, 0, 0, 0, 0.14, c[2], 0.4, [COL.gold, COL.green, COL.blue][i], { glow: 0.5 }))
    add("bridge", 0, 0, 0, BRIDGE.len, 0.16, 0.6, COL.gold, { glow: 0.4 })
    add("bridgePivot", BRIDGE.x, BRIDGE.y - 0.36, 0, 0.4, 0.4, 0.6, COL.frame, { a: Math.PI / 4 })
    add("turn1", 0, 0, 0, GATEWHEEL.len, 0.14, 0.6, COL.blue, { glow: 0.5 })
    add("turn2", 0, 0, 0, GATEWHEEL.len, 0.14, 0.58, COL.red, { glow: 0.5 })
    add("turnHub", GATEWHEEL.x, GATEWHEEL.y, 0.1, 0.3, 0.3, 1, COL.frame)
    add("trampoline", TRAMP.x, TRAMP.y, 0, TRAMP.len, 0.2, 0.7, COL.green, { glow: 0.7, a: TRAMP.a })

    // --- 3. ドミノ ---
    add("table", -1.7, TABLE_Y - 0.1, 0, 12.6, 0.2, 1, COL.rail, { glow: 0.45 })
    add("tableStop", -7.9, TABLE_Y + 0.25, 0, 0.2, 0.5, 0.6, COL.wall, { glow: 0.45 })
    add("toe", DOMINO.x0 + (DOMINO.n - 1) * DOMINO.gap + DOMINO.w / 2 + 0.04, TABLE_Y + 0.025, 0, 0.06, 0.05, 0.9, COL.frame)   // 最後のドミノの足止め
    add("tableLeg1", -6.3, 1.65, 0, 0.35, 3.3, 0.8, COL.frame)
    add("tableLeg2", 3.2, 1.65, 0, 0.35, 3.3, 0.8, COL.frame)
    for (let i = 0; i < DOMINO.n; i++) {
        add("dom" + i, DOMINO.x0 + i * DOMINO.gap, TABLE_Y + DOMINO.h / 2, 0,
            DOMINO.w, DOMINO.h, 0.8, rainbow(i / (DOMINO.n - 1)), { glow: 0.45 })
    }

    // --- 4. シーソー ---
    const ss = SEESAW
    add("seesawPost", ss.x, 1.6, 0, 0.4, 3.2, 0.7, COL.frame)
    add("seesawPivot", ss.x, ss.y - 0.42, 0, 0.48, 0.48, 0.7, COL.gold, { a: Math.PI / 4 })
    add("beamL", 0, 0, 0, ss.left, ss.thick, 0.7, COL.rail)
    add("beam", 0, 0, 0, ss.right, ss.thick, 0.7, COL.rail)
    add("cupL", 0, 0, 0, 0.08, 0.26, 0.7, COL.lip)
    add("cupR", 0, 0, 0, 0.08, 0.2, 0.7, COL.lip)

    // --- 5. エレベーター ---
    const midY = (LIFT.low + LIFT.high) / 2
    add("liftPost1", LIFT.x - 0.6, midY, 0.7, 0.18, 19, 0.18, COL.frame)
    add("liftPost2", LIFT.x + 0.6, midY, 0.7, 0.18, 19, 0.18, COL.frame)
    add("liftTop", LIFT.x, midY + 9.6, 0.55, 1.8, 0.25, 0.6, COL.frame)
    add("liftBase", LIFT.x, 1.3, 0, 1.9, 2.6, 1.1, COL.frame)
    add("pan", 0, 0, 0, LIFT.w, 0.16, 0.6, COL.gold, { glow: 0.4 })
    add("panWall", 0, 0, 0, 0.14, 0.8, 0.6, COL.gold, { glow: 0.4 })

    // 青い玉の空中コース: 長い坂 -> 羽根つきベルトで上る -> 縦穴を落ちて羽根車を回す -> スイッチのある坂
    addRail("rampE", -4.2, 17.9, 10.62, 19.35)
    add("wallE", -5.35, 17.2, 0, 0.2, 3.2, 0.6, COL.wall, { glow: 0.45 })
    addRail("belt", BELT.x1, BELT.y1, BELT.x2, BELT.y2, COL.frame)
    for (let i = 0; i < BELT.n; i++) add("fin" + i, 0, 0, 0, 0.12, BELT.h, 0.56, COL.slowOn, { glow: 0.6 })
    add("chute", 10.35, 13.4, 0, 0.2, 7.2, 0.6, COL.wall, { glow: 0.45 })
    add("wheel1", 0, 0, 0, WHEEL.len, 0.14, 0.6, COL.green, { glow: 0.5 })
    add("wheel2", 0, 0, 0, WHEEL.len, 0.14, 0.58, COL.slowOn, { glow: 0.5 })
    add("wheelHub", WHEEL.x, WHEEL.y, 0.1, 0.3, 0.3, 1, COL.frame)
    addRail("rampD", 7.45, 9.5, 10.25, 9.9)
    add("bumper", 7.35, 10.2, 0, 0.2, 1.6, 0.6, COL.wall, { glow: 0.45 })
    add("trigger", 8.2, 9.63, 0, 0.6, 0.1, 0.5, COL.stop, { glow: 0.7, a: Math.atan2(0.4, 2.8) })

    // --- 6. 振り子ハンマー ---
    add("hammerBeam", HAMMER.x, HAMMER.y + 0.3, 0.45, 2.6, 0.25, 0.9, COL.frame)
    add("hammerHub", HAMMER.x, HAMMER.y, 0, 0.45, 0.45, 0.6, COL.gold)
    add("hammerArm", 0, 0, 0, 0.16, HAMMER.len, 0.16, COL.lip)
    add("hammerHead", 0, 0, 0, HAMMER.headW, HAMMER.headH, 0.8, [200, 70, 230], { glow: 0.5 })
    add("latch", 0, 0, 0, 0.9, 0.16, 0.5, COL.stop, { glow: 0.5 })
    // 金の玉の台。平らな所で待ち、打たれると短い上り坂で減速して階段へ飛び出す
    addRail("tee", KICKER.x, GOLD_Y - R, GOLD_X + 0.3, GOLD_Y - R)
    addRail("kicker", KICKER.x - KICKER.len, GOLD_Y - R + KICKER.rise, KICKER.x, GOLD_Y - R)

    // --- 7. 階段とゴール ---
    for (let i = 0; i < STAIR.n; i++) {
        const extra = i === 0 ? 0.5 : 0      // 1 段目だけ右へ広げて、飛んできた玉を受ける
        add("step" + i, STAIR.x - i * STAIR.w + extra / 2, STAIR.y - i * STAIR.drop - 0.15, 0,
            STAIR.w + extra, 0.3, 0.7, i % 2 ? COL.wall : COL.rail, { glow: 0.45 })
    }
    const lastX = STAIR.x - STAIR.n * STAIR.w + STAIR.w / 2
    const lastY = STAIR.y - STAIR.n * STAIR.drop
    add("landing", lastX - 0.55, lastY - 0.1, 0, 1.3, 0.2, 0.7, COL.rail, { glow: 0.45, a: 4 * DEG })
    add("goalBox", lastX - 1.35, lastY + 0.75, 0, 0.3, 2, 0.8, COL.frame)
    add("goalButton", lastX - 1.1, lastY + 0.42, 0, 0.24, 0.8, 0.6, COL.green, { glow: 0.8 })
    add("flagBase", FLAG.x, FLAG.y, 0.62, 0.4, 0.4, 0.4, COL.frame)
    add("flagPole", 0, 0, 0.62, 0.12, FLAG.len, 0.12, COL.rail)
    add("flag1", 0, 0, 0.62, 0.85, 0.95, 0.08, COL.red, { glow: 0.7 })
    add("flag2", 0, 0, 0.62, 0.85, 0.95, 0.07, COL.gold, { glow: 0.7 })

    // --- 玉 ---
    const start = restOn(P.rampA0, START)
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
    const P = M.P
    P.gate.y = GATE.y + 0.95 * ease(S.gate)
    P.trigger.y = 9.63 - (S.triggered ? 0.07 : 0)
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
}

// ============================================================================
//  剛体物理 (2D)
//
//  動く物はすべて質量と慣性モーメントを持つ剛体で、力は接触点の力積だけで伝わる。
//  速度を直接書き換える演出は無い。外から動かすのはモーター扱いのゲートとリフトだけ。
// ============================================================================
function newBody(name, x, y, mass, inertia, opt) {
    const b = {
        name, x, y, a: 0, vx: 0, vy: 0, w: 0,
        im: mass > 0 ? 1 / mass : 0, ii: inertia > 0 ? 1 / inertia : 0,
        mass, r: 0,
        boxes: [],                      // この剛体に固定された箱 { part, lx, ly, la }
        awake: false, quiet: 0,         // 静止している物は起こされるまで計算しない
        hinge: false, tx: 0, ty: 0,     // hinge: (x, y) を軸に回る。tx, ty = 質量 x 重心までの距離
        min: -Infinity, max: Infinity,
        hit: 0, hitPart: null, hitAt: -1, rolled: 0, rolls: 0, touching: false,
    }
    return Object.assign(b, opt)
}

function ballBody(name, x, y, mass) {
    return newBody(name, x, y, mass, 0.4 * mass * R * R, { r: R })
}

// 軸で回る剛体。pieces = [パーツ, 質量, 局所 x, 局所 y, 局所の角度 (省略時 0)]
function hingeBody(name, x, y, angle, pieces, opt) {
    let inertia = 0, mass = 0, tx = 0, ty = 0
    const boxes = []
    for (const [part, m, lx, ly, la] of pieces) {
        inertia += m * ((part.w * part.w + part.h * part.h) / 12 + lx * lx + ly * ly)
        mass += m
        tx += m * lx
        ty += m * ly
        boxes.push({ part, lx, ly, la: la || 0 })
    }
    const b = newBody(name, x, y, mass, inertia, { hinge: true, drag: 0.15, a: angle, tx, ty, boxes })
    b.im = 0
    return Object.assign(b, opt)
}

function sync(b) {
    if (b.r) setBall(b.name, b)
    for (const s of b.boxes) placeOn(s.part, b.x, b.y, b.a, s.lx, s.ly, s.la)
}

// 箱と玉の接触。法線は箱から玉へ向く
function touchBall(box, ball, out) {
    const c = Math.cos(box.a), s = Math.sin(box.a)
    const dx = ball.x - box.x, dy = ball.y - box.y
    const lx = dx * c + dy * s, ly = -dx * s + dy * c
    const ex = lx - clamp(lx, -box.w / 2, box.w / 2)
    const ey = ly - clamp(ly, -box.h / 2, box.h / 2)
    const dist = Math.hypot(ex, ey)
    if (dist >= R || dist < 1e-9) return
    const nx = (ex * c - ey * s) / dist, ny = (ex * s + ey * c) / dist
    out.push(nx, ny, ball.x - nx * dist, ball.y - ny * dist, R - dist)
}

// 箱どうしの接触 (分離軸で最も浅い面を選び、相手の辺を切り取って最大 2 点)。法線は A から B へ向く
function touchBox(A, B, out) {
    const ca = Math.cos(A.a), sa = Math.sin(A.a), cb = Math.cos(B.a), sb = Math.sin(B.a)
    const dx = B.x - A.x, dy = B.y - A.y
    const c = Math.abs(ca * cb + sa * sb), s = Math.abs(ca * sb - sa * cb)
    const ah = A.w / 2, av = A.h / 2, bh = B.w / 2, bv = B.h / 2
    const d = [dx * ca + dy * sa, -dx * sa + dy * ca, -(dx * cb + dy * sb), -(-dx * sb + dy * cb)]
    const gap = [
        Math.abs(d[0]) - ah - (bh * c + bv * s), Math.abs(d[1]) - av - (bh * s + bv * c),
        Math.abs(d[2]) - bh - (ah * c + av * s), Math.abs(d[3]) - bv - (ah * s + av * c),
    ]
    let k = 0
    for (let i = 0; i < 4; i++) {
        if (gap[i] > 0) return
        if (gap[i] > gap[k] + 0.002) k = i
    }
    // 基準の箱 P の面と、相手の箱 Q の辺
    const flip = k > 1, P = flip ? B : A, Q = flip ? A : B
    const pc = flip ? cb : ca, ps = flip ? sb : sa, qc = flip ? ca : cb, qs = flip ? sa : sb
    const sign = d[k] < 0 ? -1 : 1, onX = k % 2 === 0
    const nx = (onX ? pc : -ps) * sign, ny = (onX ? ps : pc) * sign
    const reach = onX ? P.w / 2 : P.h / 2, side = onX ? P.h / 2 : P.w / 2
    const qx = nx * qc + ny * qs, qy = -nx * qs + ny * qc
    const hw = Q.w / 2, hh = Q.h / 2
    const ends = Math.abs(qx) > Math.abs(qy)
        ? [[qx > 0 ? -hw : hw, -hh], [qx > 0 ? -hw : hw, hh]]
        : [[-hw, qy > 0 ? -hh : hh], [hw, qy > 0 ? -hh : hh]]
    const pts = ends.map(([x, y]) => {
        const wx = Q.x + x * qc - y * qs - P.x, wy = Q.y + x * qs + y * qc - P.y
        return [wx * -ny + wy * nx, wx * nx + wy * ny - reach]   // [面に沿った位置, 面からの距離]
    })
    const [p, q] = pts
    for (const [e, o] of [[p, q], [q, p]]) {
        let [t, h] = e
        const lim = clamp(t, -side, side)
        if (lim !== t) {
            if (Math.abs(o[0] - t) < 1e-9) continue
            const f = (lim - t) / (o[0] - t)
            if (f < 0 || f > 1) continue
            h += (o[1] - h) * f
            t = lim
        }
        if (h > 0) continue
        const f = flip ? -1 : 1
        out.push(nx * f, ny * f, P.x - ny * t + nx * (reach + h), P.y + nx * t + ny * (reach + h), -h)
    }
}

const ITER = 10
const buf = []

function moving(b) {
    return b.awake || b.vx !== 0 || b.vy !== 0 || b.w !== 0
}

function wake(b) {
    if (b.awake || (!b.im && !b.ii)) return
    b.awake = true
    b.quiet = 0
    onWake(b)
}

// 接触点での B から見た A の相対速度
function relVel(c) {
    const { A, B } = c
    c.ux = B.vx - B.w * c.by - A.vx + A.w * c.ay
    c.uy = B.vy + B.w * c.bx - A.vy - A.w * c.ax
}

function push(c, jx, jy) {
    const { A, B } = c
    A.vx -= jx * c.ima
    A.vy -= jy * c.ima
    A.w -= (c.ax * jy - c.ay * jx) * c.iia
    B.vx += jx * c.imb
    B.vy += jy * c.imb
    B.w += (c.bx * jy - c.by * jx) * c.iib
}

function findContacts() {
    const list = []
    for (const pair of S.pairs) {
        const { A, B, box, other } = pair
        if (!moving(A) && !moving(B)) continue
        const o = other || B
        const reach = pair.reach, dx = o.x - box.x, dy = o.y - box.y
        if (dx * dx + dy * dy > reach * reach) continue
        buf.length = 0
        if (other) touchBox(box, other, buf)
        else touchBall(box, B, buf)
        for (let i = 0; i < buf.length; i += 5) {
            const nx = buf[i], ny = buf[i + 1], px = buf[i + 2], py = buf[i + 3]
            const c = {
                A, B, nx, ny, pen: buf[i + 4], mu: pair.mu, jn: 0, jt: 0, want: 0,
                ax: px - A.x, ay: py - A.y, bx: px - B.x, by: py - B.y,
                ima: 0, iia: 0, imb: 0, iib: 0, ux: 0, uy: 0,
            }
            relVel(c)
            const vn = c.ux * nx + c.uy * ny
            // 休止中の物は、動いている物に触れられたら必ず起こす (起こさないと動かない壁として働いてしまう)
            const struck = vn < -0.02
            if (struck || (A.awake && !A.quiet)) wake(B)
            if (struck || (B.awake && !B.quiet)) wake(A)
            if (B.r) {
                B.touching = true
                if (-vn > B.hit) { B.hit = -vn; B.hitPart = box }
                if (!B.hitPart) B.hitPart = box
            }
            if (vn < -0.5) c.want = -vn * pair.e
            if (A.awake) { c.ima = A.im; c.iia = A.ii }
            if (B.awake) { c.imb = B.im; c.iib = B.ii }
            const an = c.ax * ny - c.ay * nx, bn = c.bx * ny - c.by * nx
            const at = c.ax * nx + c.ay * ny, bt = c.bx * nx + c.by * ny
            const m = c.ima + c.imb
            const kn = m + an * an * c.iia + bn * bn * c.iib
            if (!(kn > 0)) continue
            c.kn = 1 / kn
            c.kt = 1 / (m + at * at * c.iia + bt * bt * c.iib)
            list.push(c)
        }
    }
    return list
}

function stepBodies() {
    for (const b of S.bodies) {
        b.hit = 0
        b.hitPart = null
        b.touching = false
        if (!b.awake) continue
        if (b.hinge) {
            // 軸まわりの重力トルクと、軸受けのわずかな摩擦
            b.w -= G * (b.tx * Math.cos(b.a) - b.ty * Math.sin(b.a)) * b.ii * STEP
            b.w *= 1 - b.drag * STEP
        } else {
            b.vy -= G * STEP
        }
    }
    const contacts = findContacts()
    for (let k = 0; k < ITER; k++) {
        for (const c of contacts) {
            // 摩擦 (クーロン摩擦: 押す力 x 摩擦係数 が上限)
            relVel(c)
            const jt = clamp(c.jt - (-c.ux * c.ny + c.uy * c.nx) * c.kt, -c.mu * c.jn, c.mu * c.jn)
            push(c, -c.ny * (jt - c.jt), c.nx * (jt - c.jt))
            c.jt = jt
            // 押し合い (引っ張る力は出ない)
            relVel(c)
            const jn = Math.max(0, c.jn - (c.ux * c.nx + c.uy * c.ny - c.want) * c.kn)
            push(c, c.nx * (jn - c.jn), c.ny * (jn - c.jn))
            c.jn = jn
        }
        for (const b of S.hinges) {
            if ((b.a <= b.min && b.w < 0) || (b.a >= b.max && b.w > 0)) b.w = 0     // 止め具
        }
    }
    for (const b of S.bodies) {
        if (!b.awake) continue
        if (b.r && b.touching) b.w -= clamp(b.w, -0.35 * STEP, 0.35 * STEP)          // 転がり抵抗
        if (!b.hinge) {
            b.x += b.vx * STEP
            b.y += b.vy * STEP
        }
        b.a = clamp(b.a + b.w * STEP, b.min, b.max)
    }
    // 丸め誤差でできためり込みを、速度に影響を与えずに位置だけ戻す
    for (const c of contacts) {
        const p = 0.2 * Math.max(0, c.pen - 0.004) * c.kn
        if (!p) continue
        const { A, B } = c, x = p * c.nx, y = p * c.ny
        A.x -= x * c.ima
        A.y -= y * c.ima
        A.a = clamp(A.a - (c.ax * y - c.ay * x) * c.iia, A.min, A.max)
        B.x += x * c.imb
        B.y += y * c.imb
        B.a = clamp(B.a + (c.bx * y - c.by * x) * c.iib, B.min, B.max)
    }
    for (const b of S.bodies) {
        if (!b.awake) continue
        sync(b)
        const slow = b.vx * b.vx + b.vy * b.vy < 0.0009 && Math.abs(b.w) < 0.06
        b.quiet = slow ? b.quiet + STEP : 0
        if (b.quiet > 0.5 && !b.free) {
            b.awake = false
            b.vx = b.vy = b.w = 0
        }
    }
}

// ============================================================================
//  シミュレーション
// ============================================================================
function initSim() {
    const P = M.P, ss = SEESAW
    const start = restOn(P.rampA0, START)
    S = {
        t: 0, acc: 0, gate: 0, latch: 0,
        bodies: [], hinges: [], pairs: [],
        landedAt: -1, liftHum: 0, beltHum: 0, liftDone: false, triggered: false, triggeredAt: 0,
        goal: false, goalPress: 0, goalX: P.goalButton.x, flag: FLAG.down, flagW: 0, flagT: 0,
        goalMs: 0, showMs: 0, cues: [],
        log: {},            // 各ギミックが動いた時刻 (装置内の秒)
    }

    // --- 剛体 ---
    const ground = newBody("ground", 0, 0, 0, 0)
    S.red = ballBody("red", start.x, start.y, MASS.red)
    S.red.awake = true
    S.dom = []
    for (let i = 0; i < DOMINO.n; i++) {
        const part = P["dom" + i], m = DOMINO.mass
        S.dom.push(newBody("dom" + i, part.x, part.y, m, m * (part.w * part.w + part.h * part.h) / 12,
            { index: i, boxes: [{ part, lx: 0, ly: 0 }] }))
    }
    S.beam = hingeBody("beam", ss.x, ss.y, ss.from, [
        [P.beamL, MASS.beam * ss.left / ss.right, -ss.left / 2 * Math.cos(ss.bend), -ss.left / 2 * Math.sin(ss.bend), ss.bend],
        [P.beam, MASS.beam, ss.right / 2, 0],
        [P.cupL, MASS.cup, ss.seat - R - 0.05, 0.2],
        [P.cupR, MASS.cup, ss.seat + R + 0.05, 0.17],
    ], { min: ss.from, max: ss.to })
    const seat = {}
    placeOn(seat, ss.x, ss.y, ss.from, ss.seat, ss.thick / 2 + R)
    S.blue = ballBody("blue", seat.x, seat.y, MASS.blue)
    S.pan = newBody("pan", LIFT.x, LIFT.low, 0, 0,
        { a: LIFT.rest, boxes: [{ part: P.pan, lx: 0, ly: 0 }, { part: P.panWall, lx: LIFT.w / 2, ly: 0.4 }] })
    S.ham = hingeBody("hammer", HAMMER.x, HAMMER.y, HAMMER.hold, [
        [P.hammerArm, MASS.arm, 0, -HAMMER.len / 2], [P.hammerHead, MASS.head, 0, -HAMMER.len],
    ], { free: true })
    S.wheel = hingeBody("wheel", WHEEL.x, WHEEL.y, 20 * DEG, [
        [P.wheel1, 0.04, 0, 0], [P.wheel2, 0.04, 0, 0, 90 * DEG],
    ], { drag: 0.6 })
    S.chimes = CHIMES.map(([x, y, len, note], i) =>
        hingeBody("chime" + i, x, y, 0, [[P["chime" + i], 0.12, 0, -len / 2]], { drag: 0.5, free: true, note }))
    S.bridge = hingeBody("bridge", BRIDGE.x, BRIDGE.y, BRIDGE.from,
        [[P.bridge, BRIDGE.mass, BRIDGE.shift, 0]], { min: BRIDGE.from, max: BRIDGE.to, drag: 0.5 })
    S.turn = hingeBody("turn", GATEWHEEL.x, GATEWHEEL.y, 45 * DEG, [
        [P.turn1, 0.04, 0, 0], [P.turn2, 0.04, 0, 0, 90 * DEG],
    ], { drag: 0.6 })
    S.fins = []
    for (let i = 0; i < BELT.n; i++) S.fins.push(newBody("fin" + i, 0, 0, 0, 0, { boxes: [{ part: P["fin" + i], lx: 0, ly: 0 }] }))
    S.belt = newBody("belt", 0, 0, 0, 0, {
        vx: BELT.speed * Math.cos(P.belt.a), vy: BELT.speed * Math.sin(P.belt.a),      // ベルト表面の速度
    })
    stepBelt()
    S.gold = ballBody("gold", GOLD_X, GOLD_Y, MASS.gold)
    S.bodies = [S.red, ...S.chimes, S.bridge, S.turn, ...S.dom, S.beam, S.blue, S.wheel, S.ham, S.gold]
    S.hinges = [...S.chimes, S.bridge, S.turn, S.beam, S.wheel, S.ham]
    for (const b of [...S.bodies, S.pan]) sync(b)

    // --- ぶつかり合う組 (反発係数 e, 摩擦係数 mu) ---
    const size = (p) => Math.hypot(p.w, p.h) / 2
    const withBall = (ball, body, keys, e, mu) => {
        for (const k of keys) S.pairs.push({ A: body, B: ball, box: P[k], other: null, e, mu, reach: size(P[k]) + R })
    }
    const withBox = (A, ka, B, kb, e, mu) =>
        S.pairs.push({ A, B, box: P[ka], other: P[kb], e, mu, reach: size(P[ka]) + size(P[kb]) })

    withBall(S.red, ground, ["startWall", "rampA0", "wallA0", "rampB0", "wallB0", "rampA", "wallA", "rampB", "rampC", "table", "tableStop"], 0.4, 0.5)
    withBall(S.red, ground, ["gate"], 0, 0)
    withBall(S.red, ground, ["trampoline"], 0.85, 0.5)
    for (const c of S.chimes) withBall(S.red, c, [c.name], 0.2, 0.1)
    withBall(S.red, S.bridge, ["bridge"], 0.1, 0.5)
    withBall(S.red, S.turn, ["turn1", "turn2"], 0.1, 0.1)
    for (let i = 0; i < 4; i++) withBall(S.red, S.dom[i], ["dom" + i], 0.3, 0.3)
    for (let i = 0; i < DOMINO.n; i++) {
        withBox(ground, "table", S.dom[i], "dom" + i, 0, 0.7)
        if (i) withBox(S.dom[i - 1], "dom" + (i - 1), S.dom[i], "dom" + i, 0.05, 0.15)
    }
    withBox(ground, "toe", S.dom[DOMINO.n - 1], "dom" + (DOMINO.n - 1), 0, 0.7)
    withBox(S.dom[DOMINO.n - 1], "dom" + (DOMINO.n - 1), S.beam, "beamL", 0, 0.15)
    withBall(S.blue, S.beam, ["beam", "cupL", "cupR"], 0, 0.4)
    withBall(S.blue, S.pan, ["pan", "panWall"], 0.2, 0.5)
    withBall(S.blue, ground, ["rampE", "wallE", "chute", "rampD", "bumper"], 0.25, 0.5)
    withBall(S.blue, S.belt, ["belt"], 0.1, 0.5)
    for (const f of S.fins) withBall(S.blue, f, [f.name], 0, 0.1)
    withBall(S.blue, S.wheel, ["wheel1", "wheel2"], 0.2, 0.3)
    withBall(S.gold, S.ham, ["hammerHead"], 0.4, 0.2)
    const stairs = []
    for (let i = 0; i < STAIR.n; i++) stairs.push("step" + i)
    withBall(S.gold, ground, ["tee", "kicker", ...stairs, "landing", "goalButton", "goalBox"], 0.62, 0.5)
}

function mark(name) {
    if (S.log[name] === undefined) S.log[name] = S.t
}

const SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19]  // 長音階 (半音数)

// 静止していた剛体が、ぶつかられて動き出した瞬間
function onWake(b) {
    if (b.index !== undefined && S.log["domino" + (b.index + 1)] === undefined) {
        mark("domino" + (b.index + 1))
        sound("wood1", 0.8, 0.8 * Math.pow(2, SCALE[b.index % SCALE.length] / 12), b.x, TABLE_Y)
    } else if (b === S.beam) {
        mark("seesaw")
        sound("wood3", 1, 0.7, b.x, b.y)
    } else if (b.note !== undefined) {
        mark(b.name)
        sound("harp_pling", 1, Math.pow(2, b.note / 12), b.x, b.y)
    } else if (b === S.bridge) {
        mark("bridge")
        sound("rpgCreak1", 0.9, 0.9, b.x, b.y)
    } else if (b === S.turn) {
        mark("turn")
        sound("rpgMetalLatch", 0.8, 1.3, b.x, b.y)
    } else if (b === S.wheel) {
        mark("wheel")
        sound("rpgCreak1", 0.9, 1.5, b.x, b.y)
        sound("wood3", 0.9, 1.3, b.x, b.y)
    } else if (b === S.gold && S.log.strike === undefined) {
        mark("strike")
        sound("successfulBowHit", 1, 0.8, b.x, b.y)
        sound("stone2", 1, 1.3, b.x, b.y)
    }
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

// 玉がぶつかった強さに応じた音。soundName が null なら鳴らさない。強く当たったとき true
function ballSound(b, soundName) {
    if (b.touching) rollSound(b)
    if (b.hit < 1 || S.t - b.hitAt < 0.09) return false
    b.hitAt = S.t
    if (soundName) sound(soundName, 0.25 + b.hit * 0.1, 0.9 + b.hit * 0.08, b.x, b.y)
    return true
}

// リフトはモーターで動く。玉は台との接触だけで運ばれる
function stepLift() {
    const pan = S.pan
    pan.vy = 0
    pan.w = 0
    if (S.landedAt < 0) return
    const t = S.t - S.landedAt - 0.9           // 玉が落ち着いてから上がる
    if (t < 0) return
    mark("lift")
    const y = LIFT.low + (LIFT.high - LIFT.low) * ease(t / LIFT.sec)
    pan.vy = (y - pan.y) / STEP
    pan.y = y
    if (t < LIFT.sec) {
        if (S.t - S.liftHum > 0.3) {
            S.liftHum = S.t
            sound("reel", 0.45, 0.8 + 0.8 * t / LIFT.sec, LIFT.x, y)
        }
    } else {
        if (!S.liftDone) {
            S.liftDone = true
            mark("liftTop")
            sound("rpgMetalLatch", 0.9, 1, LIFT.x, y)
            sound("rpgCreak1", 0.8, 1.2, LIFT.x, y)
        }
        const a = LIFT.rest + (LIFT.tilt - LIFT.rest) * ease((t - LIFT.sec - 0.15) / 0.6)
        pan.w = (a - pan.a) / STEP
        pan.a = a
    }
    sync(pan)
}

// 羽根つきベルト。羽根はモーターで一定の速さでベルトを 1 周し、玉は羽根に押されて坂を上る
function stepBelt() {
    const { a, w: len } = M.P.belt
    const off = 0.08 + BELT.h / 2, arc = Math.PI * off, loop = 2 * (len + arc)
    S.fins.forEach((f, i) => {
        const s = S.t * BELT.speed + i * loop / BELT.n
        const laps = Math.floor(s / loop)
        let d = s - laps * loop, x, turn
        if (d < len) { x = d - len / 2; turn = 0 }                                      // 上側を右へ
        else if ((d -= len) < arc) { x = len / 2; turn = d / off }                      // 右端で折り返す
        else if ((d -= arc) < len) { x = len / 2 - d; turn = Math.PI }                  // 下側を左へ戻る
        else { x = -len / 2; turn = Math.PI + (d - len) / off }
        const ox = f.x, oy = f.y, oa = f.a
        placeOn(f, M.P.belt.x, M.P.belt.y, a, x + off * Math.sin(turn), off * Math.cos(turn))
        f.a = a - turn - laps * 2 * Math.PI
        if (S.t > 0) {
            f.vx = (f.x - ox) / STEP
            f.vy = (f.y - oy) / STEP
            f.w = (f.a - oa) / STEP
        }
        sync(f)
    })
}

function stepWorld() {
    const P = M.P, red = S.red, blue = S.blue, gold = S.gold
    S.t += STEP
    S.gate = Math.min(1, S.gate + STEP / 0.35)
    stepLift()
    stepBelt()
    stepBodies()

    // 赤い玉
    if (ballSound(red, red.hitPart === P.trampoline ? null : "wood2") && red.hitPart === P.trampoline) {
        mark("trampoline")
        sound("bow", 1, 0.6, red.x, red.y)
        sound("harp_pling", 1, 0.75, red.x, red.y)
    }
    for (const k of ["wallA0", "wallB0", "wallA"]) if (red.hitPart === P[k]) mark(k)

    // 青い玉
    ballSound(blue, "step_stone1")
    if (blue.hitPart === P.wallE) mark("wallE")
    if (blue.hitPart === P.belt) {
        mark("belt")
        if (S.t - S.beltHum > 0.3) {
            S.beltHum = S.t
            sound("reel", 0.4, 1, blue.x, blue.y)
        }
    }
    if (S.log.launch === undefined && blue.awake && !blue.touching) {
        mark("launch")
        sound("bow", 0.9, 0.8, blue.x, blue.y)
        sound("cryptWhoosh", 0.5, 1.8, blue.x, blue.y)
    }
    if (S.landedAt < 0 && (blue.hitPart === P.pan || blue.hitPart === P.panWall)) {
        S.landedAt = S.t
        mark("land")
        sound("rpgMetalPot1", 0.9, 1, blue.x, blue.y)
    }
    if (!S.triggered && S.liftDone && blue.hitPart === P.rampD && blue.x < P.trigger.x + 0.1) {
        S.triggered = true
        S.triggeredAt = S.t
        mark("trigger")
        sound("rpgMetalClick", 1, 1, blue.x, blue.y)
    }

    // スイッチを踏むと留め具が抜け、ハンマーは自重だけで振れる
    if (S.triggered) {
        S.latch = Math.min(1, S.latch + STEP / 0.2)
        if (S.latch >= 1 && !S.ham.awake) {
            S.ham.awake = true
            mark("hammer")
            sound("rpgMetalLatch", 0.8, 1.5, HAMMER.x, HAMMER.y)
            sound("cryptWhoosh", 0.7, 1.1, HAMMER.x, HAMMER.y)
        }
    }

    // 金の玉
    const goldHit = ballSound(gold, null)
    const part = gold.hitPart
    if (part && !S.goal && S.log.strike !== undefined) {
        if (part === P.goalButton) reachGoal()
        else if (goldHit && (part === P.landing || part.key.slice(0, 4) === "step")) {
            // 1 段ごとにドレミファソラシと上がり、ゴールのファンファーレの「ド」へつながる
            mark("stairs")
            const note = SCALE[part === P.landing ? 6 : Number(part.key.slice(4))]
            sound("harp_pling", 1, Math.pow(2, note / 12 - 1), gold.x, gold.y)
        }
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
        const x = -17 + Math.random() * 25, y = 11 + Math.random() * 9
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
            if (p && Math.abs(p[0] - old.o[0] + 4.5) < 20 && Math.abs(p[1] - old.o[1] - 11) < 14 && Math.abs(p[2] - old.o[2]) < 16) {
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
    sound("game_start_countdown_final", 0.7, 1, GATE.x, GATE.y)
    sound("trapdoorOpen", 1, 1.1, GATE.x, GATE.y)                       // ゲートが開く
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
    sound("uiClick", 1, M.slow ? 0.7 : 1.3, PANEL.x + 2, 1)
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
            // 処理時間の上限で計算が途中で打ち切られると姿勢が壊れるため、手前で止めて続きは次の tick で行う
            if (call("isNearInterrupt") === true) { S.acc = Math.min(S.acc, 0.1); break }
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
