"use client";

import { useEffect, useRef, useState } from "react";

import { isChristmas } from "@/lib/seasonal";

/**
 * Christmas snow over the home page, and the snow it leaves behind.
 *
 * Flakes fall at three depths at once: far ones small, dim and slow, near ones
 * large, soft and quick, so the air in front of the page reads as deep. The
 * ones in the middle band - level with the page itself - land on the top edge
 * of whatever they meet first (cards, buttons, anything marked `data-snow`)
 * and stay there: each edge keeps a strip of heights, a landing flake adds a
 * small mound to it, and the mound slumps into its neighbours past the angle
 * of repose, so the snow settles into soft drifts that round off at the
 * corners. Each drift is drawn as a lit mound - bright crown, blue-grey flank,
 * a darker line where it meets the surface and a faint shadow below - and is
 * pinned to its element, so it scrolls, moves and resizes with it.
 *
 * Flakes move on the CPU (a few hundred, cheap); the drawing is one draw call
 * for the flakes and one for every drift. Under reduced motion nothing falls:
 * the drifts are already there, still. three.js loads inside the effect, and
 * outside the season (`lib/seasonal.ts`) nothing loads at all.
 */

/** What snow settles on. */
const LEDGES = '[data-slot="card"], [data-slot="button"], [data-snow]';

const COL = 4; // px between height samples along an edge
const REPOSE = 0.9; // steepest step between neighbouring samples, in px
const MAX_VERTS = 150_000;

/** A landing flake's mound, centre outwards (in samples). */
const MOUND = [1, 0.92, 0.76, 0.56, 0.36, 0.19, 0.08];

type Ledge = { heights: Float32Array; cap: number };

const PALETTES = {
  dark: {
    core: 0xffffff,
    rim: 0xdce7ff,
    crown: 0xffffff,
    flank: 0xb8c9e6,
    foot: 0x7f95bb,
    shadow: 0.35,
    outline: 0,
    flake: 0.9,
  },
  light: {
    core: 0xe6eef9,
    rim: 0x7890b8,
    crown: 0xffffff,
    flank: 0xc9d6ea,
    foot: 0x8197bc,
    shadow: 0.18,
    outline: 0.45,
    flake: 1,
  },
};

const FLAKE_VERTEX = /* glsl */ `
  attribute vec3 aLook; // size, alpha, blur
  uniform float uPixelRatio;
  varying float vAlpha;
  varying float vBlur;
  void main() {
    vAlpha = aLook.y;
    vBlur = aLook.z;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aLook.x * uPixelRatio;
  }
`;

const FLAKE_FRAGMENT = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uRim;
  uniform float uStrength;
  varying float vAlpha;
  varying float vBlur;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, mix(0.22, 0.0, vBlur), d);
    if (a < 0.01) discard;
    vec3 color = mix(uCore, uRim, smoothstep(0.05, 0.45, d));
    gl_FragColor = vec4(color, a * vAlpha * uStrength);
  }
`;

const PILE_VERTEX = /* glsl */ `
  attribute vec4 aColor;
  varying vec4 vColor;
  void main() {
    vColor = aColor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PILE_FRAGMENT = /* glsl */ `
  varying vec4 vColor;
  void main() { gl_FragColor = vColor; }
`;

export function Snowfall() {
  const [on, setOn] = useState(false);
  // The date is the visitor's, so it is only known in the browser.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setOn(isChristmas()), []);
  return on ? <SnowCanvas /> : null;
}

function SnowCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false;
    let cleanup = () => {};

    import("three").then((THREE) => {
      if (disposed) return;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
      const small = window.matchMedia("(max-width: 1023px)");
      const count = small.matches ? 170 : 420;

      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
      } catch {
        return; // No WebGL: the page is whole without the snow.
      }
      const dpr = Math.min(window.devicePixelRatio, 2);
      renderer.setPixelRatio(dpr);

      const scene = new THREE.Scene();
      // Screen pixels, y down the page as negative y.
      const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -10, 10);
      let W = 1;
      let H = 1;

      // ---- Flakes ---------------------------------------------------------
      const fx = new Float32Array(count);
      const fy = new Float32Array(count);
      const fd = new Float32Array(count); // depth: 0 far, 1 near
      const fp = new Float32Array(count); // sway phase
      const flakePos = new Float32Array(count * 3);
      const flakeLook = new Float32Array(count * 3);

      const spawn = (i: number, anywhere: boolean) => {
        fx[i] = Math.random() * W;
        fy[i] = anywhere ? Math.random() * H : -10 - Math.random() * 60;
        // More far flakes than near ones, as in real air.
        fd[i] = Math.pow(Math.random(), 1.4);
        fp[i] = Math.random() * Math.PI * 2;
        const d = fd[i];
        flakeLook[i * 3] = 2 + d * d * 9;
        flakeLook[i * 3 + 1] = 0.35 + d * 0.6;
        flakeLook[i * 3 + 2] = d > 0.86 ? 1 : 0;
      };

      const flakeGeo = new THREE.BufferGeometry();
      const flakePosAttr = new THREE.BufferAttribute(flakePos, 3).setUsage(THREE.DynamicDrawUsage);
      flakeGeo.setAttribute("position", flakePosAttr);
      const flakeLookAttr = new THREE.BufferAttribute(flakeLook, 3).setUsage(THREE.DynamicDrawUsage);
      flakeGeo.setAttribute("aLook", flakeLookAttr);
      flakeGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      const flakeMat = new THREE.ShaderMaterial({
        vertexShader: FLAKE_VERTEX,
        fragmentShader: FLAKE_FRAGMENT,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        uniforms: {
          uPixelRatio: { value: dpr },
          uCore: { value: new THREE.Color() },
          uRim: { value: new THREE.Color() },
          uStrength: { value: 1 },
        },
      });
      const flakes = new THREE.Points(flakeGeo, flakeMat);
      flakes.renderOrder = 1;
      scene.add(flakes);

      // ---- Drifts ---------------------------------------------------------
      const pilePos = new Float32Array(MAX_VERTS * 3);
      const pileCol = new Float32Array(MAX_VERTS * 4);
      const pileGeo = new THREE.BufferGeometry();
      const pilePosAttr = new THREE.BufferAttribute(pilePos, 3).setUsage(THREE.DynamicDrawUsage);
      const pileColAttr = new THREE.BufferAttribute(pileCol, 4).setUsage(THREE.DynamicDrawUsage);
      pileGeo.setAttribute("position", pilePosAttr);
      pileGeo.setAttribute("aColor", pileColAttr);
      pileGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      const pileMat = new THREE.ShaderMaterial({
        vertexShader: PILE_VERTEX,
        fragmentShader: PILE_FRAGMENT,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      scene.add(new THREE.Mesh(pileGeo, pileMat));

      const crown = new THREE.Color();
      const flank = new THREE.Color();
      const foot = new THREE.Color();
      let shadowStrength = 0.3;
      let outlineStrength = 0;

      const ledges = new Map<Element, Ledge>();
      let elements: Element[] = [];
      const scan = () => {
        const root = document.getElementById("content") ?? document.body;
        elements = Array.from(root.querySelectorAll(LEDGES));
      };

      const ledgeFor = (el: Element, width: number): Ledge => {
        const cols = Math.max(2, Math.ceil(width / COL) + 1);
        let ledge = ledges.get(el);
        if (!ledge || ledge.heights.length !== cols) {
          const heights = new Float32Array(cols);
          // A resized element keeps its snow, stretched to the new width.
          if (ledge) {
            const old = ledge.heights;
            for (let i = 0; i < cols; i++) heights[i] = old[Math.round((i / (cols - 1)) * (old.length - 1))];
          }
          // Small things hold a thin line of snow; wide ones a real drift.
          ledge = { heights, cap: Math.min(16, Math.max(5, width * 0.045)) };
          ledges.set(el, ledge);
        }
        return ledge;
      };

      /** The most snow a sample can hold: full along the edge, none at the corners. */
      const capAt = (ledge: Ledge, i: number) => {
        const n = ledge.heights.length;
        const fromEnd = Math.min(i, n - 1 - i) * COL;
        return ledge.cap * Math.sqrt(Math.min(1, fromEnd / 16));
      };

      const deposit = (ledge: Ledge, at: number, amount: number) => {
        const h = ledge.heights;
        const n = h.length;
        for (let k = -MOUND.length + 1; k < MOUND.length; k++) {
          const j = at + k;
          if (j < 0 || j >= n) continue;
          h[j] = Math.min(capAt(ledge, j), h[j] + amount * MOUND[Math.abs(k)]);
        }
        // Slump: anything steeper than the angle of repose slides downhill.
        const lo = Math.max(0, at - 24);
        const hi = Math.min(n - 1, at + 24);
        for (let pass = 0; pass < 6; pass++) {
          for (let j = lo; j < hi; j++) {
            const diff = h[j] - h[j + 1];
            if (Math.abs(diff) <= REPOSE) continue;
            const move = (Math.abs(diff) - REPOSE) / 2;
            const from = diff > 0 ? j : j + 1;
            const to = diff > 0 ? j + 1 : j;
            const room = capAt(ledge, to) - h[to];
            const moved = Math.min(move, Math.max(0, room));
            h[from] -= moved;
            h[to] += moved;
          }
        }
      };

      type Visible = { ledge: Ledge; left: number; top: number; width: number };
      let visible: Visible[] = [];
      const measureLedges = () => {
        visible = [];
        for (const el of elements) {
          const r = el.getBoundingClientRect();
          if (r.width < 24 || r.height < 12 || r.bottom < 0 || r.top > H || r.top < -40) continue;
          visible.push({ ledge: ledgeFor(el, r.width), left: r.left, top: r.top, width: r.width });
        }
      };

      let pileVerts = 0;
      const put = (x: number, y: number, c: InstanceType<typeof THREE.Color>, a: number) => {
        const p = pileVerts * 3;
        pilePos[p] = x;
        pilePos[p + 1] = -y;
        pilePos[p + 2] = 0;
        const q = pileVerts * 4;
        pileCol[q] = c.r;
        pileCol[q + 1] = c.g;
        pileCol[q + 2] = c.b;
        pileCol[q + 3] = a;
        pileVerts++;
      };
      const lit = new THREE.Color();
      const mid = new THREE.Color();
      const litB = new THREE.Color();
      const midB = new THREE.Color();
      const shade = (out: InstanceType<typeof THREE.Color>, h: Float32Array, i: number) => {
        // Light from the upper left: flanks facing it brighten, the others fall into blue.
        const slope = (h[Math.min(h.length - 1, i + 1)] - h[Math.max(0, i - 1)]) / (2 * COL);
        const nx = -slope;
        const len = Math.hypot(nx, 1);
        const lambert = Math.max(0, (nx * -0.45 + 1 * 0.89) / len);
        out.copy(flank).lerp(crown, Math.min(1, 0.35 + lambert * 0.75));
      };

      const buildPiles = () => {
        pileVerts = 0;
        for (const { ledge, left, top, width } of visible) {
          const h = ledge.heights;
          const n = h.length;
          for (let i = 0; i < n - 1; i++) {
            const a = h[i];
            const b = h[i + 1];
            if (a < 0.15 && b < 0.15) continue;
            if (pileVerts + 24 > MAX_VERTS) return;
            const xa = left + Math.min(width, i * COL);
            const xb = left + Math.min(width, (i + 1) * COL);
            shade(lit, h, i);
            shade(litB, h, i + 1);
            mid.copy(lit).lerp(flank, 0.55);
            midB.copy(litB).lerp(flank, 0.55);
            const base = top + 1;
            // Crown to flank, flank to foot: a rounded front face.
            const ma = top - a * 0.45;
            const mb = top - b * 0.45;
            put(xa, top - a, lit, 1); put(xb, top - b, litB, 1); put(xa, ma, mid, 1);
            put(xa, ma, mid, 1); put(xb, top - b, litB, 1); put(xb, mb, midB, 1);
            put(xa, ma, mid, 1); put(xb, mb, midB, 1); put(xa, base, foot, 1);
            put(xa, base, foot, 1); put(xb, mb, midB, 1); put(xb, base, foot, 1);
            // On a light page white snow needs a fine line to stand on its ground.
            if (outlineStrength > 0) {
              put(xa, top - a - 1.2, foot, 0); put(xb, top - b - 1.2, foot, 0); put(xa, top - a, foot, outlineStrength);
              put(xa, top - a, foot, outlineStrength); put(xb, top - b - 1.2, foot, 0); put(xb, top - b, foot, outlineStrength);
            }
            // A soft shadow the drift casts on the surface under its lip.
            const sa = base + 1 + a * 0.35;
            const sb = base + 1 + b * 0.35;
            put(xa, base, foot, shadowStrength); put(xb, base, foot, shadowStrength); put(xa, sa, foot, 0);
            put(xa, sa, foot, 0); put(xb, base, foot, shadowStrength); put(xb, sb, foot, 0);
          }
        }
      };

      const flushPiles = () => {
        pileGeo.setDrawRange(0, pileVerts);
        pilePosAttr.clearUpdateRanges();
        pilePosAttr.addUpdateRange(0, pileVerts * 3);
        pilePosAttr.needsUpdate = true;
        pileColAttr.clearUpdateRanges();
        pileColAttr.addUpdateRange(0, pileVerts * 4);
        pileColAttr.needsUpdate = true;
      };

      const writeFlakes = () => {
        for (let i = 0; i < count; i++) {
          flakePos[i * 3] = fx[i];
          flakePos[i * 3 + 1] = -fy[i];
        }
        flakePosAttr.needsUpdate = true;
        // Respawned flakes take a new depth, so a new size too.
        flakeLookAttr.needsUpdate = true;
      };

      const render = () => renderer.render(scene, camera);

      const applyTheme = () => {
        const dark = document.documentElement.classList.contains("dark");
        const p = dark ? PALETTES.dark : PALETTES.light;
        flakeMat.uniforms.uCore.value.set(p.core);
        flakeMat.uniforms.uRim.value.set(p.rim);
        flakeMat.uniforms.uStrength.value = p.flake;
        crown.set(p.crown);
        flank.set(p.flank);
        foot.set(p.foot);
        shadowStrength = p.shadow;
        outlineStrength = p.outline;
        measureLedges();
        buildPiles();
        flushPiles();
        render();
      };

      const measure = () => {
        W = window.innerWidth;
        H = window.innerHeight;
        renderer.setSize(W, H, false);
        camera.right = W;
        camera.bottom = -H;
        camera.updateProjectionMatrix();
        render();
      };

      measure();
      for (let i = 0; i < count; i++) spawn(i, true);
      scan();
      if (reduced.matches) {
        // Nothing falls, but the snow has already settled.
        measureLedges();
        for (const { ledge } of visible) {
          for (let i = 0; i < ledge.heights.length; i++) ledge.heights[i] = capAt(ledge, i) * 0.7;
        }
      }
      writeFlakes();
      applyTheme();
      const rescan = window.setInterval(scan, 1200);
      window.addEventListener("resize", measure);
      const themeWatch = new MutationObserver(applyTheme);
      themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

      /** Snow settles: small bumps even out over time, the drift keeps its mass. */
      let settledAt = 0;
      const settle = () => {
        for (const { ledge } of visible) {
          const h = ledge.heights;
          let prev = h[0];
          for (let j = 1; j < h.length - 1; j++) {
            const cur = h[j];
            h[j] = Math.min(capAt(ledge, j), cur * 0.6 + (prev + h[j + 1]) * 0.2);
            prev = cur;
          }
        }
      };

      let last = performance.now();
      let lastScroll = window.scrollY;
      let wind = 0;
      let frame = 0;
      const tick = (now: number) => {
        frame = requestAnimationFrame(tick);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const t = now / 1000;
        const scroll = window.scrollY;
        const scrolled = scroll - lastScroll;
        lastScroll = scroll;
        // A slow gust that comes and goes.
        wind = Math.sin(t * 0.13) * 14 + Math.sin(t * 0.37) * 6;

        measureLedges();
        for (let i = 0; i < count; i++) {
          const d = fd[i];
          const y0 = fy[i];
          const speed = 26 + d * 70;
          fx[i] += (Math.sin(t * (0.6 + d * 0.5) + fp[i]) * (10 + d * 18) + wind * (0.4 + d)) * dt;
          // Air near the page moves with it a little when it scrolls.
          fy[i] += speed * dt - scrolled * d * 0.5;
          const y1 = fy[i];

          if (fx[i] < -20) fx[i] += W + 40;
          else if (fx[i] > W + 20) fx[i] -= W + 40;
          if (y1 > H + 20) { spawn(i, false); continue; }
          if (y1 < -80) { fy[i] = H + 10; continue; }

          // Only flakes level with the page land; nearer and farther ones pass by.
          if (d < 0.22 || d > 0.86 || y1 <= y0) continue;
          for (const v of visible) {
            const x = fx[i] - v.left;
            if (x < 0 || x > v.width) continue;
            const at = Math.round(x / COL);
            const surface = v.top - v.ledge.heights[at];
            if (y0 < surface && y1 >= surface) {
              deposit(v.ledge, at, 1.8 + d * 2.4);
              spawn(i, false);
              break;
            }
          }
        }
        if (t - settledAt > 0.4) {
          settle();
          settledAt = t;
        }
        writeFlakes();
        buildPiles();
        flushPiles();
        render();
      };

      const start = () => {
        cancelAnimationFrame(frame);
        if (reduced.matches) {
          flakes.visible = false;
          window.addEventListener("scroll", applyTheme, { passive: true });
          applyTheme();
        } else if (document.visibilityState === "visible") {
          flakes.visible = true;
          window.removeEventListener("scroll", applyTheme);
          last = performance.now();
          lastScroll = window.scrollY;
          frame = requestAnimationFrame(tick);
        }
      };
      document.addEventListener("visibilitychange", start);
      reduced.addEventListener("change", start);
      start();
      canvas.dataset.ready = "";

      cleanup = () => {
        cancelAnimationFrame(frame);
        window.clearInterval(rescan);
        document.removeEventListener("visibilitychange", start);
        reduced.removeEventListener("change", start);
        window.removeEventListener("resize", measure);
        window.removeEventListener("scroll", applyTheme);
        themeWatch.disconnect();
        flakeGeo.dispose();
        flakeMat.dispose();
        pileGeo.dispose();
        pileMat.dispose();
        renderer.dispose();
      };
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-40 h-svh w-full opacity-0 transition-opacity duration-1000 ease-house data-[ready]:opacity-100"
    />
  );
}
