import React, { useEffect, useRef } from 'react';

export interface ParallaxSlideItem {
  id: string;
  title: string;
  subtitle?: string;
  price?: string;
  image: string;
  badge?: string;
}

interface ParallaxSpeedSliderProps {
  items: ParallaxSlideItem[];
  onCardClick?: (item: ParallaxSlideItem) => void;
  autoSpeed?: number; // px per second
}

// Frame-rate independent damp matching smooothy's damp() utility
const damp = (current: number, target: number, lambda: number, dt: number) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));

/**
 * Seamless infinite auto-scrolling ParallaxSpeedSlider:
 * - Auto-glides continuously (pauses gently on hover/drag)
 * - Uses speedDecay: 0.9 + damp(lspeed, speed, 5, deltaTime)
 * - Drives [data-p] inner poster image with scale(1.22) + clamped ±6% translateX (zero black bars ever!)
 */
export const ParallaxSpeedSlider: React.FC<ParallaxSpeedSliderProps> = ({
  items,
  onCardClick,
  autoSpeed = 54,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pRefs = useRef<Array<HTMLImageElement | null>>([]);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Render two identical halves for seamless infinite looping
  const loopedItems = [...items, ...items];

  const stateRef = useRef({
    scrollX: 0,
    targetX: 0,
    lastScrollX: 0,
    rawSpeed: 0,
    lspeed: 0,
    dragging: false,
    hovering: false,
    pointerId: -1,
    dragStartX: 0,
    dragStartTarget: 0,
    dragMoved: false,
  });

  useEffect(() => {
    const vp = viewportRef.current;
    const track = trackRef.current;
    if (!vp || !track) return;

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const st = stateRef.current;

      const halfWidth = track.scrollWidth * 0.5;

      // Auto-advance smoothly when not hovering or dragging
      if (!reduced && !st.dragging && !st.hovering) {
        st.targetX += autoSpeed * dt;
      }

      // Smoothly chase target offset
      st.scrollX = reduced ? st.targetX : damp(st.scrollX, st.targetX, 7.5, dt);

      // Seamless modulo wrap (preserves delta speed cleanly!)
      if (halfWidth > 0) {
        if (st.scrollX >= halfWidth && st.targetX >= halfWidth) {
          st.scrollX -= halfWidth;
          st.targetX -= halfWidth;
          st.lastScrollX -= halfWidth;
        } else if (st.scrollX < 0 && st.targetX < 0) {
          st.scrollX += halfWidth;
          st.targetX += halfWidth;
          st.lastScrollX += halfWidth;
        }
      }

      const instantDelta = st.scrollX - st.lastScrollX;
      st.lastScrollX = st.scrollX;

      // speedDecay: 0.9 + frame-rate independent damp(lspeed, speed, 5, dt)
      const instantSpeed = instantDelta / Math.max(8, vp.clientWidth * 0.045);
      st.rawSpeed = st.rawSpeed * 0.9 + instantSpeed * 0.1;
      st.lspeed = damp(st.lspeed, st.rawSpeed, 5, dt);

      const displayX = halfWidth > 0 ? ((st.scrollX % halfWidth) + halfWidth) % halfWidth : st.scrollX;
      track.style.transform = `translate3d(${(-displayX).toFixed(2)}px, 0, 0)`;

      const vpRect = vp.getBoundingClientRect();
      const vpCenter = vpRect.left + vpRect.width * 0.5;
      const vpHalf = Math.max(1, vpRect.width * 0.5);

      pRefs.current.forEach((img, i) => {
        const slide = slideRefs.current[i];
        if (!img || !slide) return;
        if (reduced) {
          img.style.transform = 'scale(1.22) translate3d(0%, 0, 0)';
          return;
        }
        const sRect = slide.getBoundingClientRect();
        const sCenter = sRect.left + sRect.width * 0.5;
        const parallaxVal = Math.max(-1.2, Math.min(1.2, (sCenter - vpCenter) / vpHalf));
        const baseOffset = parallaxVal * 2.4;
        const speedOffset = parallaxVal * Math.abs(st.lspeed) * 12;
        const clamped = Math.max(-6, Math.min(6, baseOffset + speedOffset));
        img.style.transform = `scale(1.22) translate3d(${clamped.toFixed(2)}%, 0, 0)`;
      });

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    const onWheel = (e: WheelEvent) => {
      const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!horiz && !e.shiftKey) return;
      const delta = horiz ? e.deltaX : e.deltaY;
      stateRef.current.targetX += delta * 1.15;
    };

    vp.addEventListener('wheel', onWheel, { passive: true });

    return () => {
      vp.removeEventListener('wheel', onWheel);
      window.cancelAnimationFrame(rafId);
    };
  }, [autoSpeed, items.length]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = stateRef.current;
    st.dragging = true;
    st.pointerId = e.pointerId;
    st.dragStartX = e.clientX;
    st.dragStartTarget = st.targetX;
    st.dragMoved = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = stateRef.current;
    if (!st.dragging || e.pointerId !== st.pointerId) return;
    const dx = e.clientX - st.dragStartX;
    if (Math.abs(dx) > 6) st.dragMoved = true;
    st.targetX = st.dragStartTarget - dx * 1.25;
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = stateRef.current;
    if (e.pointerId !== st.pointerId) return;
    st.dragging = false;
    st.pointerId = -1;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch (_) {}
  };

  return (
    <div
      className="clm-pslider-outer"
      onMouseEnter={() => { stateRef.current.hovering = true; }}
      onMouseLeave={() => { stateRef.current.hovering = false; }}
    >
      <div
        ref={viewportRef}
        className="clm-pslider-viewport"
        data-slider
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div ref={trackRef} className="clm-pslider-track">
          {loopedItems.map((item, i) => (
            <div
              key={`${item.id}-${i}`}
              ref={(el) => {
                slideRefs.current[i] = el;
              }}
              className="clm-pslide"
              aria-hidden={i >= items.length}
            >
              <div
                className="clm-pslide-card"
                style={{ cursor: 'grab' }}
              >
                <div className="clm-pslide-frame">
                  <img
                    ref={(el) => {
                      pRefs.current[i] = el;
                    }}
                    data-p
                    src={item.image}
                    alt={item.title}
                    draggable={false}
                    loading="lazy"
                    style={{
                      position: 'absolute',
                      inset: 0,
                      left: 0,
                      top: 0,
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      objectPosition: 'center center',
                      transform: 'scale(1.22)',
                      transformOrigin: 'center center',
                      willChange: 'transform',
                      pointerEvents: 'none',
                      display: 'block',
                    }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
