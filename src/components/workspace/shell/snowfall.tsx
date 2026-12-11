'use client';
import {useEffect, useRef} from 'react';
import type {SnowAmount} from '@/lib/helpers/preferences';

type Flake = {x: number; y: number; r: number; speed: number; sway: number; phase: number; alpha: number};
const DENSITY: Record<SnowAmount, {per: number; max: number; speed: number}> = {
  light: {per: 22000, max: 90, speed: .8},
  normal: {per: 11000, max: 190, speed: 1},
  blizzard: {per: 4500, max: 420, speed: 1.6},
};

// Decorative falling snow behind the workspace. Hidden from assistive tech,
// never intercepts clicks, and pauses while the tab is in the background.
export default function Snowfall({amount, color}: {amount: SnowAmount; color: string}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const {per, max, speed} = DENSITY[amount];
    let width = 0, height = 0, frame = 0, last = performance.now();
    let flakes: Flake[] = [];

    const make = (y?: number): Flake => {
      const r = .6 + Math.random() ** 2 * 2.4; // mostly small, a few big ones up close
      return {x: Math.random() * width, y: y ?? Math.random() * height, r, speed: (14 + r * 16) * speed, sway: 6 + Math.random() * 18, phase: Math.random() * Math.PI * 2, alpha: .25 + (r / 3) * .65};
    };
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = width * dpr; canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.min(max, Math.round(width * height / per));
      flakes = flakes.slice(0, count);
      while (flakes.length < count) flakes.push(make());
    };
    const draw = (now: number) => {
      const dt = Math.min(.05, (now - last) / 1000); last = now;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = color;
      for (const f of flakes) {
        f.y += f.speed * dt;
        f.phase += dt * .8;
        const x = f.x + Math.sin(f.phase) * f.sway;
        if (f.y - f.r > height) Object.assign(f, make(-f.r * 2));
        ctx.globalAlpha = f.alpha;
        ctx.beginPath(); ctx.arc(x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    const visibility = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden) { last = performance.now(); frame = requestAnimationFrame(draw); }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    frame = requestAnimationFrame(draw);
    document.addEventListener('visibilitychange', visibility);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); document.removeEventListener('visibilitychange', visibility); };
  }, [amount, color]);

  return <canvas ref={canvasRef} className="wf-snowfall" aria-hidden="true"/>;
}
