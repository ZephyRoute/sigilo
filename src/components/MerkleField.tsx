import { useEffect, useRef } from "react";

// A credential tree drawn as a dot matrix. Every few seconds one eligible leaf proves its way to the root: the path lights
// up, the root answers, and the trail dissolves back into the field. Which leaf it was is the part nobody keeps.
//
// 64 leaves on screen stand for the depth-10 tree on chain; the dimmed leaves are the ineligible ones (minors, another
// nationality, expired). Static under prefers-reduced-motion.

const LEVELS = 7; // 64 leaves
const LEAVES = 1 << (LEVELS - 1);
const CELL = 3; // dot pitch in CSS pixels
const INELIGIBLE = new Set([3, 9, 14, 22, 27, 31, 38, 45, 50, 57, 61]);

type Pulse = { leaf: number; born: number };

const ink = (a: number) => `rgba(242, 239, 233, ${a})`;
const accent = (a: number) => `rgba(228, 139, 108, ${a})`;

export function MerkleField(props: { onVote?: (leaf: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const onVote = useRef(props.onVote);
  onVote.current = props.onVote;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let raf = 0;
    let lastPick = -1;
    const pulses: Pulse[] = [];
    const eligible = Array.from({ length: LEAVES }, (_, i) => i).filter((i) => !INELIGIBLE.has(i));

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = canvas.getBoundingClientRect();
      w = r.width;
      h = r.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    // Node position: level 0 is the root at the top, level LEVELS-1 the leaves at the bottom.
    const pos = (level: number, index: number) => {
      const count = 1 << level;
      const padX = 18;
      const x = padX + ((index + 0.5) / count) * (w - padX * 2);
      const y = 22 + (level / (LEVELS - 1)) * (h - 64);
      return [x, y] as const;
    };
    const snap = (v: number) => Math.round(v / CELL) * CELL;

    // Dotted segment on the dot grid.
    const dots = (x0: number, y0: number, x1: number, y1: number, color: string, size: number) => {
      const steps = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / CELL));
      ctx.fillStyle = color;
      for (let s = 0; s <= steps; s += 2) {
        const t = s / steps;
        ctx.fillRect(snap(x0 + (x1 - x0) * t), snap(y0 + (y1 - y0) * t), size, size);
      }
    };

    const pathOf = (leaf: number) => {
      const out: [number, number][] = [];
      let i = leaf;
      for (let l = LEVELS - 1; l >= 0; l--) {
        out.push([l, i]);
        i >>= 1;
      }
      return out;
    };

    const draw = (now: number) => {
      ctx.clearRect(0, 0, w, h);
      // edges
      for (let l = 1; l < LEVELS; l++) {
        for (let i = 0; i < 1 << l; i++) {
          const [x, y] = pos(l, i);
          const [px, py] = pos(l - 1, i >> 1);
          dots(x, y, px, py, ink(0.1 + 0.04 * (LEVELS - l) / LEVELS), 1.4);
        }
      }
      // nodes
      for (let l = 0; l < LEVELS - 1; l++) {
        for (let i = 0; i < 1 << l; i++) {
          const [x, y] = pos(l, i);
          ctx.fillStyle = ink(l === 0 ? 0.85 : 0.28);
          const s = l === 0 ? 7 : 3;
          ctx.fillRect(snap(x) - s / 2, snap(y) - s / 2, s, s);
        }
      }
      // leaves: eligible solid, ineligible hollow
      for (let i = 0; i < LEAVES; i++) {
        const [x, y] = pos(LEVELS - 1, i);
        if (INELIGIBLE.has(i)) {
          ctx.strokeStyle = ink(0.22);
          ctx.lineWidth = 1;
          ctx.strokeRect(snap(x) - 2.5, snap(y) - 2.5, 5, 5);
        } else {
          ctx.fillStyle = ink(0.55);
          ctx.fillRect(snap(x) - 2.5, snap(y) - 2.5, 5, 5);
        }
      }
      // pulses: climb for 1.1 s, hold, then fade over 1.6 s
      for (const p of pulses) {
        const age = (now - p.born) / 1000;
        const path = pathOf(p.leaf);
        const climb = Math.min(1, age / 1.1) * (path.length - 1);
        const fade = age < 1.6 ? 1 : Math.max(0, 1 - (age - 1.6) / 1.6);
        for (let k = 0; k < path.length - 1; k++) {
          const lit = Math.max(0, Math.min(1, climb - k));
          if (lit <= 0) break;
          const [l0, i0] = path[k];
          const [l1, i1] = path[k + 1];
          const [x0, y0] = pos(l0, i0);
          const [x1, y1] = pos(l1, i1);
          dots(x0, y0, x0 + (x1 - x0) * lit, y0 + (y1 - y0) * lit, accent(0.95 * fade), 2.2);
        }
        if (climb >= path.length - 1) {
          const [rx, ry] = pos(0, 0);
          const r = 7 + Math.min(1, (age - 1.1) * 2) * 10;
          ctx.strokeStyle = accent(0.8 * fade);
          ctx.lineWidth = 1.5;
          ctx.strokeRect(snap(rx) - r / 2, snap(ry) - r / 2, r, r);
        }
      }
      while (pulses.length && now - pulses[0].born > 3400) pulses.shift();
    };

    const loop = (now: number) => {
      const last = pulses[pulses.length - 1];
      if (!last || now - last.born > 2600) {
        let leaf = eligible[Math.floor(Math.random() * eligible.length)];
        if (leaf === lastPick) leaf = eligible[(eligible.indexOf(leaf) + 7) % eligible.length];
        lastPick = leaf;
        pulses.push({ leaf, born: now });
        onVote.current?.(leaf);
      }
      draw(now);
      raf = requestAnimationFrame(loop);
    };

    resize();
    const ro = new ResizeObserver(() => {
      resize();
      if (still) draw(0);
    });
    ro.observe(canvas);
    if (still) {
      draw(0);
    } else {
      // Pause when the hero is off screen.
      const io = new IntersectionObserver(([e]) => {
        cancelAnimationFrame(raf);
        if (e.isIntersecting) raf = requestAnimationFrame(loop);
      });
      io.observe(canvas);
      return () => {
        io.disconnect();
        ro.disconnect();
        cancelAnimationFrame(raf);
      };
    }
    return () => ro.disconnect();
  }, []);

  return <canvas ref={ref} className="field__canvas" aria-hidden="true" />;
}
