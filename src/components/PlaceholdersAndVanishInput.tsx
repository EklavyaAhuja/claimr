import React, { useCallback, useEffect, useRef, useState } from 'react';

interface PlaceholdersAndVanishInputProps {
  placeholders: string[];
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSubmit: (val: string) => void;
  maxLength?: number;
  disabled?: boolean;
}

interface Particle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  color: string;
}

export function PlaceholdersAndVanishInput({
  placeholders,
  value,
  onChange,
  onSubmit,
  maxLength = 24,
  disabled = false,
}: PlaceholdersAndVanishInputProps) {
  const [currentPlaceholderIndex, setCurrentPlaceholderIndex] = useState(0);
  const [isFocused, setIsFocused] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [placeholderFade, setPlaceholderFade] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLFormElement | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const animationFrameRef = useRef<number | null>(null);

  // Rotate placeholders every 3.2 seconds with smooth vertical slide
  useEffect(() => {
    if (value || isFocused) return;
    const interval = setInterval(() => {
      setPlaceholderFade(false);
      setTimeout(() => {
        setCurrentPlaceholderIndex((prev) => (prev + 1) % placeholders.length);
        setPlaceholderFade(true);
      }, 250);
    }, 3200);

    return () => clearInterval(interval);
  }, [placeholders.length, value, isFocused]);

  // Clean up canvas animation on unmount
  useEffect(() => {
    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, []);

  const triggerVanishAndSubmit = useCallback(
    (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const cleanVal = (value || '').trim();
      if (!cleanVal || animating) return;

      const canvas = canvasRef.current;
      const input = inputRef.current;
      if (!canvas || !input) {
        onSubmit(cleanVal);
        return;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        onSubmit(cleanVal);
        return;
      }

      setAnimating(true);

      const rect = input.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;

      ctx.scale(dpr, dpr);

      // Match input typography
      const computed = window.getComputedStyle(input);
      const fontSize = computed.fontSize || '15px';
      const fontFamily = computed.fontFamily || "'Plus Jakarta Sans', sans-serif";
      ctx.font = `600 ${fontSize} ${fontFamily}`;
      ctx.fillStyle = computed.color || '#EDEDEB';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';

      // Draw text horizontally centered (with padding offset)
      const textX = (rect.width + 36) / 2;
      const textY = rect.height / 2;
      ctx.fillText(cleanVal, textX, textY);

      // Extract pixel data
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imgData.data;
      const particles: Particle[] = [];

      // Sample every 2nd pixel for dense, high-performance particle disintegration
      const step = 2;
      for (let y = 0; y < canvas.height; y += step) {
        for (let x = 0; x < canvas.width; x += step) {
          const idx = (y * canvas.width + x) * 4;
          const alpha = data[idx + 3];
          if (alpha > 40) {
            particles.push({
              x: x / dpr,
              y: y / dpr,
              r: (Math.random() * 1.6 + 0.8) * 1.1,
              vx: (Math.random() - 0.45) * 2.8,
              vy: -Math.random() * 2.6 - 0.6,
              color: `rgba(${data[idx]}, ${data[idx + 1]}, ${data[idx + 2]}, ${alpha / 255})`,
            });
          }
        }
      }

      particlesRef.current = particles;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      let frameCount = 0;
      const maxFrames = 48; // ~800ms at 60fps

      const drawLoop = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        let aliveCount = 0;

        for (let i = 0; i < particlesRef.current.length; i++) {
          const p = particlesRef.current[i];
          if (p.r > 0.05) {
            aliveCount++;
            p.x += p.vx;
            p.y += p.vy;
            p.r = Math.max(0, p.r - 0.045);

            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        frameCount++;
        if (aliveCount > 0 && frameCount < maxFrames) {
          animationFrameRef.current = requestAnimationFrame(drawLoop);
        } else {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          setAnimating(false);
          onSubmit(cleanVal);
        }
      };

      drawLoop();
    },
    [value, animating, onSubmit]
  );

  return (
    <form
      ref={containerRef}
      onSubmit={triggerVanishAndSubmit}
      className="vanish-form-container"
      style={{
        position: 'relative',
        width: '100%',
        maxWidth: '400px',
        margin: '0 auto',
        display: 'flex',
        alignItems: 'center',
        background: isFocused ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.035)',
        border: isFocused ? '1px solid rgba(255, 255, 255, 0.35)' : '1px solid rgba(255, 255, 255, 0.12)',
        borderRadius: '9999px',
        padding: '6px 8px 6px 18px',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        boxShadow: isFocused
          ? '0 0 0 3px rgba(255, 255, 255, 0.08), 0 10px 30px rgba(0, 0, 0, 0.5)'
          : '0 8px 24px rgba(0, 0, 0, 0.4)',
        transition: 'all 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {/* Canvas Particle Overlay */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          pointerEvents: 'none',
          zIndex: 20,
          borderRadius: '9999px',
        }}
      />

      {/* Rotating Animated Placeholder (Centered) */}
      {!value && !animating && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: '44px',
            right: '44px',
            textAlign: 'center',
            pointerEvents: 'none',
            fontSize: '15px',
            color: 'rgba(255, 255, 255, 0.38)',
            fontFamily: "'Plus Jakarta Sans', -apple-system, sans-serif",
            fontWeight: 400,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            opacity: placeholderFade ? 1 : 0,
            transform: placeholderFade ? 'translateY(0)' : 'translateY(-6px)',
            transition: 'opacity 0.22s ease, transform 0.22s ease',
            userSelect: 'none',
          }}
        >
          {placeholders[currentPlaceholderIndex] || 'Enter your name...'}
        </div>
      )}

      {/* Native Input Field (Centered typing from middle outward) */}
      <input
        ref={inputRef}
        type="text"
        autoFocus
        disabled={disabled || animating}
        value={animating ? '' : value}
        onChange={onChange}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        maxLength={maxLength}
        style={{
          flex: 1,
          width: '100%',
          background: 'transparent',
          border: 'none',
          outline: 'none',
          fontSize: '15px',
          fontWeight: 600,
          color: '#EDEDEB',
          fontFamily: "'Plus Jakarta Sans', -apple-system, sans-serif",
          letterSpacing: '-0.01em',
          textAlign: 'center',
          padding: '8px 0',
          paddingLeft: '36px', // balances the 36px submit button on the right for true geometric center
          position: 'relative',
          zIndex: 10,
        }}
      />

      {/* Sleek Circular Submit Button */}
      <button
        type="submit"
        disabled={!value.trim() || animating || disabled}
        aria-label="Submit name"
        style={{
          width: '36px',
          height: '36px',
          borderRadius: '50%',
          background: value.trim() ? '#EDEDEB' : 'rgba(255, 255, 255, 0.08)',
          color: value.trim() ? '#000000' : 'rgba(255, 255, 255, 0.3)',
          border: 'none',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: value.trim() && !animating ? 'pointer' : 'default',
          flexShrink: 0,
          transition: 'all 0.18s ease',
          transform: value.trim() && !animating ? 'scale(1)' : 'scale(0.92)',
          boxShadow: value.trim() ? '0 2px 10px rgba(255, 255, 255, 0.2)' : 'none',
          position: 'relative',
          zIndex: 15,
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12h14M12 5l7 7-7 7" />
        </svg>
      </button>
    </form>
  );
}

