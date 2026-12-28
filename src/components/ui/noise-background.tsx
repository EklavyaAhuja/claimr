"use client";

import React, { useEffect, useRef, useState } from "react";

export interface NoiseBackgroundProps {
  children?: React.ReactNode;
  className?: string;
  containerClassName?: string;
  containerStyle?: React.CSSProperties;
  gradientColors?: string[];
  noiseIntensity?: number;
  speed?: number;
  backdropBlur?: boolean;
  animating?: boolean;
}

const DEFAULT_GRADIENT_COLORS = [
  "rgb(255, 100, 150)",
  "rgb(100, 150, 255)",
  "rgb(255, 200, 100)",
];

const GRADIENT_LAYERS = [
  { colorIdx: 0, opacity: 0.4, multiplier: 1 },
  { colorIdx: 1, opacity: 0.3, multiplier: 0.7 },
  { colorIdx: 2, opacity: 0.25, multiplier: 1.2 },
];

export const NoiseBackground = ({
  children,
  className,
  containerClassName,
  containerStyle,
  gradientColors = DEFAULT_GRADIENT_COLORS,
  noiseIntensity = 0.2,
  speed = 0.1,
  backdropBlur = false,
  animating = true,
}: NoiseBackgroundProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const layerRefs = useRef<Array<HTMLDivElement | null>>([]);
  const topStripRef = useRef<HTMLDivElement>(null);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const isAnimating = animating && !prefersReducedMotion;
  const resolvedColors = [
    gradientColors[0] || DEFAULT_GRADIENT_COLORS[0],
    gradientColors[1] || gradientColors[0] || DEFAULT_GRADIENT_COLORS[1],
    gradientColors[2] || gradientColors[0] || DEFAULT_GRADIENT_COLORS[2],
  ];

  // Store refs so speed/color changes never tear down active rAF loop unnecessarily
  const stateRef = useRef({
    targetX: 0,
    targetY: 0,
    springX: 0,
    springY: 0,
    springVx: 0,
    springVy: 0,
    vx: 0,
    vy: 0,
    lastDirChange: 0,
    initialized: false,
  });

  const colorsRef = useRef(resolvedColors);
  colorsRef.current = resolvedColors;

  const speedRef = useRef(speed);
  useEffect(() => {
    speedRef.current = speed;
    const angle = Math.random() * Math.PI * 2;
    const magnitude = speed * (0.5 + Math.random() * 0.5);
    stateRef.current.vx = Math.cos(angle) * magnitude;
    stateRef.current.vy = Math.sin(angle) * magnitude;
  }, [speed]);

  useEffect(() => {
    const applyVisuals = (sx: number, sy: number, active: boolean) => {
      const colors = colorsRef.current;
      GRADIENT_LAYERS.forEach((layer, idx) => {
        const el = layerRefs.current[idx];
        if (!el) return;
        const cx = sx * layer.multiplier;
        const cy = sy * layer.multiplier;
        el.style.background = `radial-gradient(circle at ${cx.toFixed(1)}px ${cy.toFixed(1)}px, ${colors[layer.colorIdx]} 0%, transparent 50%)`;
      });
      if (topStripRef.current) {
        const topX = active ? sx * 0.1 - 50 : 0;
        topStripRef.current.style.transform = `translate3d(${topX.toFixed(1)}px, 0, 0)`;
      }
    };

    const el = containerRef.current;
    if (!el) return;

    const initRect = el.getBoundingClientRect();
    const st = stateRef.current;
    if (!st.initialized) {
      st.targetX = initRect.width / 2;
      st.targetY = initRect.height / 2;
      st.springX = st.targetX;
      st.springY = st.targetY;
      st.initialized = true;
    }
    applyVisuals(st.springX, st.springY, isAnimating);

    if (!isAnimating) return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (time: number) => {
      const node = containerRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const maxX = Math.max(40, rect.width);
      const maxY = Math.max(40, rect.height);

      // Randomize direction every 1.5–3s (matching source)
      if (time - st.lastDirChange > 1500 + Math.random() * 1500) {
        const angle = Math.random() * Math.PI * 2;
        const magnitude = speedRef.current * (0.5 + Math.random() * 0.5);
        st.vx = Math.cos(angle) * magnitude;
        st.vy = Math.sin(angle) * magnitude;
        st.lastDirChange = time;
      }

      const dtMs = 16; // Matches source velocity scale
      let nx = st.targetX + st.vx * dtMs;
      let ny = st.targetY + st.vy * dtMs;

      const padding = Math.min(20, maxX / 4, maxY / 4);
      if (nx < padding || nx > maxX - padding || ny < padding || ny > maxY - padding) {
        const angle = Math.random() * Math.PI * 2;
        const magnitude = speedRef.current * (0.5 + Math.random() * 0.5);
        st.vx = Math.cos(angle) * magnitude;
        st.vy = Math.sin(angle) * magnitude;
        st.lastDirChange = time;
        nx = Math.max(padding, Math.min(maxX - padding, nx));
        ny = Math.max(padding, Math.min(maxY - padding, ny));
      }

      st.targetX = nx;
      st.targetY = ny;

      // Second-order damped spring matching Motion { stiffness: 100, damping: 30 }
      const dt = Math.min(0.032, Math.max(0.001, (time - lastTs) / 1000));
      lastTs = time;
      const stiffness = 100;
      const damping = 30;
      const ax = stiffness * (st.targetX - st.springX) - damping * st.springVx;
      const ay = stiffness * (st.targetY - st.springY) - damping * st.springVy;
      st.springVx += ax * dt;
      st.springVy += ay * dt;
      st.springX += st.springVx * dt;
      st.springY += st.springVy * dt;

      applyVisuals(st.springX, st.springY, true);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isAnimating]);

  return (
    <div
      ref={containerRef}
      className={containerClassName}
      style={{
        position: "relative",
        overflow: "hidden",
        borderRadius: 16,
        background: "#262626",
        padding: 8,
        backdropFilter: "blur(4px)",
        WebkitBackdropFilter: "blur(4px)",
        boxShadow:
          "inset 0px 1px 0px 0px #0a0a0a, 0px 1px 0px 0px #262626",
        ...containerStyle,
      }}
    >
      {/* Moving radial gradient layers */}
      {GRADIENT_LAYERS.map((layer, idx) => (
        <div
          key={idx}
          ref={(node) => {
            layerRefs.current[idx] = node;
          }}
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            opacity: layer.opacity,
            pointerEvents: "none",
          }}
        />
      ))}

      {/* Top blurred gradient strip */}
      <div
        ref={topStripRef}
        aria-hidden="true"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          height: 4,
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          opacity: 0.8,
          filter: "blur(4px)",
          pointerEvents: "none",
          background: `linear-gradient(to right, ${resolvedColors.join(", ")})`,
        }}
      />

      {/* Optional extra backdrop blur overlay */}
      {backdropBlur && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            backdropFilter: "blur(16px)",
            WebkitBackdropFilter: "blur(16px)",
            pointerEvents: "none",
          }}
        />
      )}

      {/* Static noise texture overlay */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <img
          src="https://assets.aceternity.com/noise.webp"
          alt=""
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            opacity: noiseIntensity,
            mixBlendMode: "overlay",
            display: "block",
          }}
        />
      </div>

      {/* Content */}
      <div
        className={className}
        style={{ position: "relative", zIndex: 10 }}
      >
        {children}
      </div>
    </div>
  );
};
