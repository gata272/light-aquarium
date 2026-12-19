import React, { useEffect, useRef, useState } from "react";
import { Glass, SegmentedControl, Button } from "glisse";
import { Fish } from "lucide-react";

// 光の水槽
// 全画面の水中映像。背景は WebGL シェーダー（深度グラデーション・光の筋・
// 砂地のコースティクス）、魚群・水草・泡・粒子は 2D キャンバス。
// なぞると水流と波紋、タップで餌。操作部品だけ Glisse のガラス。

const MODES = [
  { value: "morning", label: "朝" },
  { value: "day", label: "昼" },
  { value: "sunset", label: "夕" },
  { value: "night", label: "夜" }
];

// 色は 0..1 の RGB。朝・昼・夕・夜で滑らかに補間する。
const PALETTES = {
  morning: {
    top: [0.60, 0.84, 0.76], mid: [0.14, 0.50, 0.54], deep: [0.03, 0.22, 0.29],
    sand: [0.58, 0.55, 0.40], ray: [1.00, 0.90, 0.64], rayStrength: 0.50,
    caustic: 0.75, plankton: 0, fishShade: 0.30, plant: [0.05, 0.30, 0.26],
    snow: 0.35
  },
  day: {
    top: [0.42, 0.84, 0.87], mid: [0.04, 0.54, 0.64], deep: [0.01, 0.24, 0.37],
    sand: [0.60, 0.58, 0.42], ray: [0.92, 1.00, 0.96], rayStrength: 0.62,
    caustic: 1.00, plankton: 0, fishShade: 0.38, plant: [0.03, 0.32, 0.27],
    snow: 0.40
  },
  sunset: {
    top: [0.97, 0.70, 0.40], mid: [0.09, 0.40, 0.44], deep: [0.02, 0.15, 0.23],
    sand: [0.60, 0.50, 0.36], ray: [1.00, 0.72, 0.40], rayStrength: 0.72,
    caustic: 0.50, plankton: 0.15, fishShade: 0.55, plant: [0.02, 0.20, 0.19],
    snow: 0.30
  },
  night: {
    top: [0.10, 0.27, 0.44], mid: [0.02, 0.13, 0.25], deep: [0.00, 0.04, 0.10],
    sand: [0.23, 0.28, 0.30], ray: [0.72, 0.84, 1.00], rayStrength: 0.34,
    caustic: 0.16, plankton: 1, fishShade: 0.72, plant: [0.01, 0.10, 0.12],
    snow: 0.22
  }
};

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uDeep;
uniform vec3 uSand;
uniform vec3 uRay;
uniform float uRayStrength;
uniform float uCaustic;
uniform vec3 uTouch;   // xy: 位置(uv), z: 強さ
uniform float uTouchAge;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(11.3, 7.1);
    a *= 0.5;
  }
  return v;
}
// 砂地の光の網目（コースティクス）
float caustics(vec2 uv, float t) {
  vec2 p = mod(uv * 6.28318, 6.28318) - 250.0;
  vec2 i = vec2(p);
  float c = 1.0;
  float inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten),
                           p.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  return pow(abs(c), 8.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  float t = uTime;

  // 深度グラデーション
  vec3 col = mix(uDeep, uMid, smoothstep(0.0, 0.62, uv.y));
  col = mix(col, uTop, smoothstep(0.58, 1.0, uv.y));

  // ゆっくり漂う水中のにごり・明暗
  float murk = fbm(vec2(uv.x * 2.2 + t * 0.008, uv.y * 1.6 - t * 0.005));
  col *= 0.92 + 0.16 * murk;

  // 光の筋（ゴッドレイ）。水面から斜めに落ち、ゆっくり揺れる
  float slant = uv.x * 1.35 + (1.0 - uv.y) * 0.55;
  float sway = sin(t * 0.07 + uv.y * 1.4) * 0.05;
  float beams = fbm(vec2((slant + sway) * 3.4, uv.y * 0.35 - t * 0.012));
  beams = smoothstep(0.48, 0.95, beams);
  float thin = pow(0.5 + 0.5 * sin((slant + sway) * 22.0 + fbm(uv * 3.0 + t * 0.02) * 6.0), 6.0);
  float rayFade = smoothstep(0.05, 0.95, uv.y);
  col += uRay * (beams * 0.60 + thin * 0.20) * rayFade * uRayStrength;

  // 水面のきらめき（上端）
  float surf = smoothstep(0.90, 1.0, uv.y);
  float sparkle = pow(fbm(vec2(uv.x * 26.0 + t * 0.7, uv.y * 60.0 - t * 1.1)), 5.0);
  col += uRay * sparkle * surf * 1.4;
  col += uTop * surf * 0.18;

  // 奥の丘のシルエット
  float hillY = 0.128 + 0.032 * noise(vec2(uv.x * 2.6 + 4.0, 0.0))
              + 0.02 * noise(vec2(uv.x * 7.0, 3.0));
  float hill = smoothstep(hillY + 0.012, hillY - 0.012, uv.y);
  col = mix(col, uDeep * 0.72 + uMid * 0.18, hill * 0.75);

  // 砂地とコースティクス
  float floorY = 0.102 + 0.013 * sin(uv.x * 4.2 + 1.3) + 0.006 * sin(uv.x * 9.0 + 0.5);
  float sandMask = smoothstep(floorY + 0.022, floorY - 0.022, uv.y);
  vec2 cUv = vec2(uv.x * aspect, uv.y) * 2.1;
  float ca = caustics(cUv * 0.85 + vec2(0.0, t * 0.015), t * 0.55);
  vec3 sandCol = uSand * (0.55 + 0.45 * smoothstep(0.0, floorY, uv.y));
  sandCol += uRay * ca * uCaustic * 0.85;
  sandCol *= 0.94 + 0.12 * hash(floor(gl_FragCoord.xy / 2.0));
  col = mix(col, sandCol, sandMask);

  // 指の波紋で光が乱れる
  if (uTouch.z > 0.001) {
    vec2 d = (uv - uTouch.xy) * vec2(aspect, 1.0);
    float dist = length(d);
    float ring = exp(-abs(dist - uTouchAge * 0.35) * 26.0) * exp(-uTouchAge * 2.4);
    col += uRay * ring * uTouch.z * 0.35;
  }

  // ビネットと微かな粒状感
  float vig = smoothstep(1.25, 0.45, length((uv - 0.5) * vec2(aspect, 1.15)));
  col *= 0.72 + 0.28 * vig;
  col += (hash(gl_FragCoord.xy + fract(t)) - 0.5) * 0.012;

  gl_FragColor = vec4(col, 1.0);
}
`;

function lerp(a, b, k) { return a + (b - a) * k; }
function lerpColor(a, b, k) {
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}
function rgba(c, a) {
  return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
}
function rand(a, b) { return a + Math.random() * (b - a); }

export default function App() {
  const [mode, setMode] = useState("day");
  const [hintGone, setHintGone] = useState(false);
  const glRef = useRef(null);
  const canvasRef = useRef(null);
  const simRef = useRef(null);

  useEffect(() => {
    if (simRef.current) simRef.current.target = PALETTES[mode];
  }, [mode]);

  useEffect(() => {
    const glCanvas = glRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const speedScale = reduced ? 0.45 : 1;

    // --- WebGL 背景 ---
    const sim_gl_log = [];
    const gl = glCanvas.getContext("webgl", { antialias: false, alpha: false });
    sim_gl_log.push(gl ? "ctx ok" : "ctx null");
    let prog = null;
    let uni = {};
    if (gl) {
      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) sim_gl_log.push(gl.getShaderInfoLog(s));
        return s;
      };
      prog = gl.createProgram();
      sim_gl_log.push("ctx ok");
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) sim_gl_log.push(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      for (const name of ["uRes", "uTime", "uTop", "uMid", "uDeep", "uSand", "uRay",
        "uRayStrength", "uCaustic", "uTouch", "uTouchAge"]) {
        uni[name] = gl.getUniformLocation(prog, name);
      }
    }

    const sim = {
      palette: JSON.parse(JSON.stringify(PALETTES.day)),
      target: PALETTES.day,
      fish: [], plants: [], rocks: [], bubbles: [], snow: [],
      food: [], ripples: [], plankton: [],
      current: { x: 0, y: 0 },
      touch: { x: 0.5, y: 0.5, strength: 0, age: 9 },
      view: { w: 390, h: 844 },
      time: rand(0, 100)
    };
    simRef.current = sim;

    function seedScene() {
      const { w, h } = sim.view;
      sim.fish = [];
      const school = 30;
      for (let i = 0; i < school; i++) {
        const z = Math.random(); // 0=奥 1=手前
        sim.fish.push({
          x: rand(0, w), y: rand(h * 0.18, h * 0.72),
          vx: rand(-1, 1), vy: rand(-0.3, 0.3),
          z, len: lerp(14, 38, z) * rand(0.85, 1.15),
          phase: rand(0, Math.PI * 2), hue: rand(-0.04, 0.06),
          big: false
        });
      }
      for (let i = 0; i < 3; i++) {
        sim.fish.push({
          x: rand(0, w), y: rand(h * 0.3, h * 0.6),
          vx: (i % 2 ? -1 : 1) * 0.5, vy: 0,
          z: 0.92, len: rand(54, 68), phase: rand(0, 6), hue: 0.02, big: true
        });
      }
      // 水草クラスタ（左右と奥）
      sim.plants = [];
      const clusters = [
        { fx: 0.02, n: 9, tall: 0.42, z: 0.9 }, { fx: 0.10, n: 6, tall: 0.30, z: 0.55 },
        { fx: 0.90, n: 8, tall: 0.38, z: 0.85 }, { fx: 0.99, n: 7, tall: 0.46, z: 0.95 },
        { fx: 0.30, n: 5, tall: 0.20, z: 0.3 }, { fx: 0.68, n: 5, tall: 0.22, z: 0.35 }
      ];
      for (const c of clusters) {
        for (let i = 0; i < c.n; i++) {
          sim.plants.push({
            fx: c.fx + rand(-0.05, 0.05), tall: c.tall * rand(0.65, 1.1),
            z: c.z, lean: rand(-34, 34), phase: rand(0, 6.28), width: rand(4.5, 9)
          });
        }
      }
      sim.rocks = [
        { fx: 0.16, r: 34, z: 0.8 }, { fx: 0.24, r: 20, z: 0.7 },
        { fx: 0.78, r: 42, z: 0.85 }, { fx: 0.88, r: 22, z: 0.75 },
        { fx: 0.52, r: 16, z: 0.45 }
      ].map((r) => ({ ...r, seed: rand(0, 10) }));
      sim.snow = Array.from({ length: 110 }, () => ({
        x: rand(0, w), y: rand(0, h), r: rand(0.6, 2.0),
        vx: rand(-2, 2), vy: rand(2, 7), phase: rand(0, 6.28)
      }));
      sim.plankton = Array.from({ length: 70 }, () => ({
        x: rand(0, w), y: rand(0, h), phase: rand(0, 6.28), r: rand(0.8, 2.2)
      }));
      sim.bubbles = [];
      sim.food = [];
      sim.ripples = [];
    }

    function measure() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const old = sim.view;
      sim.view = { w, h };
      for (const c of [glCanvas, canvas]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        c.style.width = w + "px";
        c.style.height = h + "px";
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (gl) gl.viewport(0, 0, glCanvas.width, glCanvas.height);
      if (sim.fish.length === 0) {
        seedScene();
      } else if (old.w !== w || old.h !== h) {
        // 回転・リサイズでは相対位置を保つ
        const kx = w / old.w, ky = h / old.h;
        for (const f of sim.fish) { f.x *= kx; f.y *= ky; }
        for (const s of sim.snow) { s.x *= kx; s.y *= ky; }
        for (const s of sim.plankton) { s.x *= kx; s.y *= ky; }
      }
    }
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);

    // --- 餌 ---
    sim.feed = (x, y) => {
      for (let i = 0; i < 16; i++) {
        sim.food.push({
          x: x + rand(-26, 26), y: y + rand(-8, 8),
          vx: rand(-4, 4), vy: rand(6, 16), r: rand(1.6, 2.8), life: rand(9, 14)
        });
      }
      sim.ripples.push({ x, y, r: 4, alpha: 0.5 });
    };

    // --- ポインタ: なぞる=水流、タップ=餌 ---
    let pointer = null;
    function onDown(e) {
      try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      pointer = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0, lx: e.clientX, ly: e.clientY };
      sim.touch = { x: e.clientX / sim.view.w, y: 1 - e.clientY / sim.view.h, strength: 1, age: 0 };
    }
    function onMove(e) {
      if (!pointer) return;
      const dx = e.clientX - pointer.lx;
      const dy = e.clientY - pointer.ly;
      pointer.moved += Math.hypot(dx, dy);
      pointer.lx = e.clientX; pointer.ly = e.clientY;
      // 水流として魚と粒子を押す
      sim.current.x += dx * 0.55;
      sim.current.y += dy * 0.55;
      const m = Math.hypot(sim.current.x, sim.current.y);
      if (m > 260) { sim.current.x *= 260 / m; sim.current.y *= 260 / m; }
      sim.touch = { x: e.clientX / sim.view.w, y: 1 - e.clientY / sim.view.h, strength: 1, age: 0 };
      if (Math.random() < 0.5) {
        sim.ripples.push({ x: e.clientX, y: e.clientY, r: 3, alpha: 0.35 });
      }
      if (pointer.moved > 24) setHintGone(true);
    }
    function onUp(e) {
      if (!pointer) return;
      const quick = performance.now() - pointer.t < 350;
      if (pointer.moved < 12 && quick) {
        sim.feed(e.clientX, e.clientY);
        setHintGone(true);
      }
      pointer = null;
    }
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", () => { pointer = null; });

    // --- 描画 ---
    function drawFish(f, pal, t) {
      const { len } = f;
      const angle = Math.atan2(f.vy, f.vx);
      const speed = Math.hypot(f.vx, f.vy);
      const wag = Math.sin(t * (5 + speed * 0.06) * speedScale + f.phase);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(angle);
      if (Math.cos(angle) < 0) ctx.scale(1, -1); // 背を上に保つ
      const L = len, H = len * 0.23;
      // 奥ほど水の色に溶ける
      const bodyBase = lerpColor([0.52, 0.76, 0.76], [0.06, 0.26, 0.32], pal.fishShade);
      const body = lerpColor(pal.mid, bodyBase, 0.25 + f.z * 0.75);
      const belly = lerpColor(body, [0.92, 0.99, 0.96], 0.30);
      const alpha = 0.30 + f.z * 0.58;

      // 尾びれ（しなって揺れる）
      const tailX = -L * 0.46;
      const tailSwing = wag * L * 0.10;
      ctx.beginPath();
      ctx.moveTo(tailX, 0);
      ctx.quadraticCurveTo(tailX - L * 0.16, -H * 0.55 + tailSwing, tailX - L * 0.27, -H * 1.05 + tailSwing * 1.5);
      ctx.quadraticCurveTo(tailX - L * 0.20, tailSwing * 1.2, tailX - L * 0.27, H * 1.05 + tailSwing * 1.5);
      ctx.quadraticCurveTo(tailX - L * 0.16, H * 0.55 + tailSwing, tailX, 0);
      ctx.fillStyle = rgba(body, alpha * 0.75);
      ctx.fill();

      // 体（流線形）
      const grad = ctx.createLinearGradient(0, -H, 0, H);
      grad.addColorStop(0, rgba(lerpColor(body, [0.02, 0.16, 0.20], 0.35), alpha));
      grad.addColorStop(0.45, rgba(body, alpha));
      grad.addColorStop(1, rgba(belly, alpha));
      ctx.beginPath();
      ctx.moveTo(L * 0.52, 0);
      ctx.bezierCurveTo(L * 0.30, -H * 0.95, -L * 0.10, -H * 0.85, tailX, -H * 0.18);
      ctx.quadraticCurveTo(tailX - L * 0.03, 0, tailX, H * 0.18);
      ctx.bezierCurveTo(-L * 0.10, H * 0.85, L * 0.30, H * 0.95, L * 0.52, 0);
      ctx.fillStyle = grad;
      ctx.fill();

      // 背の光の縁
      ctx.beginPath();
      ctx.moveTo(L * 0.50, -H * 0.06);
      ctx.bezierCurveTo(L * 0.28, -H * 0.98, -L * 0.12, -H * 0.88, tailX, -H * 0.20);
      ctx.strokeStyle = rgba(pal.ray, alpha * 0.55);
      ctx.lineWidth = Math.max(1, L * 0.035);
      ctx.stroke();

      // 背びれ・胸びれ
      ctx.beginPath();
      ctx.moveTo(L * 0.02, -H * 0.78);
      ctx.quadraticCurveTo(-L * 0.16, -H * 1.35, -L * 0.30, -H * 0.62);
      ctx.quadraticCurveTo(-L * 0.14, -H * 0.72, L * 0.02, -H * 0.78);
      ctx.fillStyle = rgba(body, alpha * 0.55);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(L * 0.16, H * 0.45);
      ctx.quadraticCurveTo(L * 0.02, H * 1.15 + wag * 2, -L * 0.10, H * 0.55);
      ctx.fillStyle = rgba(belly, alpha * 0.5);
      ctx.fill();

      // 側線のきらめき
      ctx.beginPath();
      ctx.moveTo(L * 0.38, H * 0.05);
      ctx.quadraticCurveTo(0, H * 0.16, tailX + L * 0.04, H * 0.02);
      ctx.strokeStyle = rgba(pal.ray, alpha * 0.30);
      ctx.lineWidth = Math.max(0.7, L * 0.022);
      ctx.stroke();

      // 目
      ctx.beginPath();
      ctx.arc(L * 0.37, -H * 0.20, Math.max(0.9, L * 0.032), 0, 6.283);
      ctx.fillStyle = rgba([0.01, 0.05, 0.07], Math.min(0.9, alpha + 0.15));
      ctx.fill();
      ctx.restore();
    }

    function drawPlant(p, pal, t) {
      const { w, h } = sim.view;
      const x = p.fx * w;
      const baseY = h * 0.962;
      const height = p.tall * h;
      const sway = Math.sin(t * 0.7 * speedScale + p.phase) * 16
        + sim.current.x * 0.10;
      const col = lerpColor(pal.mid, pal.plant, 0.35 + p.z * 0.65);
      const alpha = 0.35 + p.z * 0.6;
      const tipX = x + p.lean + sway;
      const tipY = baseY - height;
      const midX = x + p.lean * 0.4 + sway * 0.35;
      const midY = baseY - height * 0.55;
      const wd = p.width * (0.6 + p.z * 0.7);
      ctx.beginPath();
      ctx.moveTo(x - wd / 2, baseY);
      ctx.quadraticCurveTo(midX - wd * 0.32, midY, tipX, tipY);
      ctx.quadraticCurveTo(midX + wd * 0.32, midY, x + wd / 2, baseY);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, baseY, 0, tipY);
      grad.addColorStop(0, rgba(lerpColor(col, [0, 0.05, 0.05], 0.4), alpha));
      grad.addColorStop(1, rgba(lerpColor(col, pal.ray, 0.18), alpha));
      ctx.fillStyle = grad;
      ctx.fill();
    }

    function drawRock(r, pal) {
      const { w, h } = sim.view;
      const x = r.fx * w;
      const baseY = h * 0.968;
      const col = lerpColor(pal.mid, [0.04, 0.14, 0.16], 0.35 + r.z * 0.6);
      ctx.beginPath();
      const pts = 9;
      for (let i = 0; i <= pts; i++) {
        const a = Math.PI + (i / pts) * Math.PI;
        const rr = r.r * (0.78 + 0.30 * Math.sin(r.seed + i * 2.4));
        const px = x + Math.cos(a) * rr * 1.25;
        const py = baseY + Math.sin(a) * rr * 0.72;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = rgba(col, 0.55 + r.z * 0.45);
      ctx.fill();
      // 上面の光
      ctx.beginPath();
      ctx.ellipse(x - r.r * 0.2, baseY - r.r * 0.55, r.r * 0.75, r.r * 0.20, -0.12, Math.PI, 6.283);
      ctx.strokeStyle = rgba(pal.ray, 0.20 + pal.caustic * 0.18);
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    let raf = 0;
    let last = performance.now();
    let bubbleTimer = 0;

    function frame(now) {
      raf = requestAnimationFrame(frame);
      if (document.hidden) { last = now; return; }
      const rawDt = Math.min(0.25, (now - last) / 1000);
      const dt = Math.min(0.05, rawDt);
      last = now;
      sim.time += dt * speedScale;
      const t = sim.time;
      const { w, h } = sim.view;

      // パレット補間
      const k = 1 - Math.exp(-rawDt * 2.4);
      const pal = sim.palette, tgt = sim.target;
      for (const key of ["top", "mid", "deep", "sand", "ray", "plant"]) {
        pal[key] = lerpColor(pal[key], tgt[key], k);
      }
      for (const key of ["rayStrength", "caustic", "plankton", "fishShade", "snow"]) {
        pal[key] = lerp(pal[key], tgt[key], k);
      }
      sim.touch.age += dt;
      sim.touch.strength *= Math.exp(-dt * 1.4);
      sim.current.x *= Math.exp(-dt * 1.1);
      sim.current.y *= Math.exp(-dt * 1.1);

      // --- WebGL 背景 ---
      ctx.clearRect(0, 0, w, h);
      if (gl && prog) {
        gl.uniform2f(uni.uRes, glCanvas.width, glCanvas.height);
        gl.uniform1f(uni.uTime, t);
        gl.uniform3fv(uni.uTop, pal.top);
        gl.uniform3fv(uni.uMid, pal.mid);
        gl.uniform3fv(uni.uDeep, pal.deep);
        gl.uniform3fv(uni.uSand, pal.sand);
        gl.uniform3fv(uni.uRay, pal.ray);
        gl.uniform1f(uni.uRayStrength, pal.rayStrength);
        gl.uniform1f(uni.uCaustic, pal.caustic);
        gl.uniform3f(uni.uTouch, sim.touch.x, sim.touch.y, sim.touch.strength);
        gl.uniform1f(uni.uTouchAge, sim.touch.age);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, rgba(pal.top, 1));
        g.addColorStop(0.5, rgba(pal.mid, 1));
        g.addColorStop(1, rgba(pal.deep, 1));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      // 奥の水草・岩
      for (const p of sim.plants) if (p.z < 0.6) drawPlant(p, pal, t);
      for (const r of sim.rocks) if (r.z < 0.6) drawRock(r, pal);

      // マリンスノー
      for (const s of sim.snow) {
        s.x += (s.vx + Math.sin(t + s.phase) * 3 + sim.current.x * 0.25) * dt;
        s.y += s.vy * dt * speedScale;
        if (s.y > h + 4) { s.y = -4; s.x = rand(0, w); }
        if (s.x > w + 4) s.x = -4; else if (s.x < -4) s.x = w + 4;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, 6.283);
        ctx.fillStyle = rgba([0.95, 1, 0.98], pal.snow * (0.25 + 0.35 * Math.sin(t * 0.8 + s.phase) ** 2));
        ctx.fill();
      }

      // 夜の発光プランクトン
      if (pal.plankton > 0.02) {
        for (const s of sim.plankton) {
          s.x += Math.sin(t * 0.3 + s.phase) * 4 * dt + sim.current.x * 0.2 * dt;
          s.y += Math.cos(t * 0.24 + s.phase) * 3 * dt;
          const tw = Math.max(0, Math.sin(t * 1.6 + s.phase * 3)) ** 3;
          if (tw < 0.03) continue;
          const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 5);
          g.addColorStop(0, `rgba(140,255,225,${0.75 * tw * pal.plankton})`);
          g.addColorStop(1, "rgba(140,255,225,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r * 5, 0, 6.283);
          ctx.fill();
        }
      }

      // 餌
      sim.food = sim.food.filter((f) => f.life > 0 && f.r > 0.4);
      for (const f of sim.food) {
        f.life -= dt;
        f.x += (f.vx + Math.sin(t * 2 + f.y * 0.05) * 5 + sim.current.x * 0.3) * dt;
        f.y += f.vy * dt;
        if (f.y > h * 0.93) { f.y = h * 0.93; f.vy = 0; }
        ctx.beginPath();
        ctx.arc(f.x, f.y, Math.max(0.1, f.r), 0, 6.283);
        ctx.fillStyle = "rgba(255,214,150,0.9)";
        ctx.fill();
      }
      // 魚群（ボイド）
      const fish = sim.fish;
      for (const f of fish) {
        let cx = 0, cy = 0, ax = 0, ay = 0, sx = 0, sy = 0, n = 0;
        for (const o of fish) {
          if (o === f || o.big !== f.big) continue;
          const dx = o.x - f.x, dy = o.y - f.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 110 * 110) {
            cx += o.x; cy += o.y; ax += o.vx; ay += o.vy; n++;
            if (d2 < 34 * 34 && d2 > 0.01) { sx -= dx / d2 * 900; sy -= dy / d2 * 900; }
          }
        }
        let fx = 0, fy = 0;
        if (n > 0 && !f.big) {
          fx += (cx / n - f.x) * 0.10 + (ax / n - f.vx) * 1.6 + sx * 2.2;
          fy += (cy / n - f.y) * 0.10 + (ay / n - f.vy) * 1.6 + sy * 2.2;
        }
        // 餌へ集まる
        let nearest = null, nd = 1e9;
        for (const fd of sim.food) {
          const d = Math.hypot(fd.x - f.x, fd.y - f.y);
          if (d < nd) { nd = d; nearest = fd; }
        }
        if (nearest && nd < 340) {
          const pull = f.big ? 60 : 150;
          fx += ((nearest.x - f.x) / (nd + 1)) * pull;
          fy += ((nearest.y - f.y) / (nd + 1)) * pull;
          if (nd < f.len * 0.55) nearest.r -= dt * 2.4; // ついばむ
        }
        // 漂いと境界
        fx += Math.sin(t * 0.5 + f.phase) * 6;
        fy += Math.cos(t * 0.4 + f.phase * 1.7) * 2.2;
        const margin = 46;
        if (f.x < margin) fx += (margin - f.x) * 2.4;
        if (f.x > w - margin) fx -= (f.x - (w - margin)) * 2.4;
        if (f.y < h * 0.10) fy += (h * 0.10 - f.y) * 2.4;
        if (f.y > h * 0.86) fy -= (f.y - h * 0.86) * 2.4;
        // 水流
        fx += sim.current.x * (0.5 + f.z * 0.8);
        fy += sim.current.y * (0.5 + f.z * 0.8);

        f.vx += fx * dt;
        f.vy += fy * dt;
        if (!nearest || nd >= 340) f.vy *= Math.exp(-dt * 0.55); // 水平に泳ぐ傾向
        const maxSpeed = (f.big ? 34 : lerp(38, 74, f.z)) * (nearest && nd < 340 ? 1.5 : 1);
        const minSpeed = f.big ? 16 : 22;
        const sp = Math.hypot(f.vx, f.vy) || 0.001;
        const clamped = Math.max(minSpeed, Math.min(maxSpeed * speedScale + 12, sp));
        f.vx = f.vx / sp * clamped;
        f.vy = f.vy / sp * clamped;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
      }
      // 奥から手前へ
      const sorted = [...fish].sort((a, b) => a.z - b.z);
      for (const f of sorted) drawFish(f, pal, t);

      // 手前の水草・岩
      for (const r of sim.rocks) if (r.z >= 0.6) drawRock(r, pal);
      for (const p of sim.plants) if (p.z >= 0.6) drawPlant(p, pal, t);

      // 泡
      bubbleTimer -= dt;
      if (bubbleTimer <= 0) {
        bubbleTimer = rand(0.15, 0.7);
        const src = sim.plants[Math.floor(Math.random() * sim.plants.length)];
        sim.bubbles.push({
          x: src.fx * w + rand(-6, 6), y: h * rand(0.82, 0.97),
          r: rand(1.2, 3.6), vy: rand(26, 52), phase: rand(0, 6.28)
        });
      }
      for (const b of sim.bubbles) {
        b.y -= b.vy * dt;
        b.x += (Math.sin(t * 3 + b.phase) * 9 + sim.current.x * 0.35) * dt;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, 6.283);
        ctx.strokeStyle = rgba([0.92, 1, 0.98], 0.55);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(b.x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.28, 0, 6.283);
        ctx.fillStyle = rgba([1, 1, 1], 0.8);
        ctx.fill();
      }
      sim.bubbles = sim.bubbles.filter((b) => b.y > -8);

      // 波紋
      for (const r of sim.ripples) {
        r.r += 90 * dt;
        r.alpha *= Math.exp(-dt * 2.6);
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, r.r, r.r * 0.62, 0, 0, 6.283);
        ctx.strokeStyle = rgba(pal.ray, r.alpha * 0.7);
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, r.r * 0.62, r.r * 0.38, 0, 0, 6.283);
        ctx.strokeStyle = rgba(pal.ray, r.alpha * 0.45);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      sim.ripples = sim.ripples.filter((r) => r.alpha > 0.02);
    }
    raf = requestAnimationFrame(frame);

    // ヘッドレス検証用フック
    window.__aq = {
      sim, glLog: sim_gl_log,
      feed: () => sim.feed(sim.view.w / 2, sim.view.h * 0.3),
      counts: () => ({
        fish: sim.fish.length, food: sim.food.length,
        bubbles: sim.bubbles.length, ripples: sim.ripples.length
      })
    };

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
    };
  }, []);

  function handleFeed() {
    const sim = simRef.current;
    if (!sim) return;
    sim.feed(sim.view.w * (0.3 + Math.random() * 0.4), sim.view.h * 0.22);
    setHintGone(true);
  }

  return (
    <div className="aq-app">
      <canvas ref={glRef} className="aq-gl" aria-hidden="true" />
      <canvas ref={canvasRef} className="aq-canvas" aria-label="光の水槽。なぞると水流、タップで餌" />
      <header className="aq-head">
        <h1>光の水槽</h1>
        <p className={hintGone ? "aq-hint aq-hint-gone" : "aq-hint"}>
          なぞると水流、タップで餌
        </p>
      </header>
      <div className="aq-bar-wrap">
        <Glass className="aq-bar" aria-label="操作">
          <SegmentedControl
            aria-label="時間帯"
            size="md"
            value={mode}
            onValueChange={setMode}
            items={MODES}
          />
          <Button size="md" onClick={handleFeed} aria-label="餌をあげる">
            <Fish size={18} strokeWidth={1.8} aria-hidden="true" />
            餌
          </Button>
        </Glass>
      </div>
    </div>
  );
}
