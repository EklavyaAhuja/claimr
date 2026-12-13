import React, { useState, useEffect, useRef } from 'react';
import { Text } from 'react-native';

interface AnimatedCountUpProps {
  value: number | string;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  duration?: number;
  style?: any;
  reduceMotion?: boolean;
}

/**
 * Leaf numeric count-up text isolated from parent screens so 60fps easing frames
 * never re-render entire feed/home/vault layouts.
 */
function AnimatedCountUp({
  value,
  prefix = '',
  suffix = '',
  decimals = 0,
  duration = 900,
  style,
  reduceMotion = false,
}: AnimatedCountUpProps) {
  const numTarget =
    typeof value === 'number'
      ? value
      : parseFloat(String(value).replace(/[^0-9.]/g, '')) || 0;

  const [displayNum, setDisplayNum] = useState(() => (reduceMotion ? numTarget : 0));
  const prevTargetRef = useRef(reduceMotion ? numTarget : 0);
  const animFrameRef = useRef<number | null>(null);

  useEffect(() => {
    if (reduceMotion) {
      setDisplayNum(numTarget);
      prevTargetRef.current = numTarget;
      return;
    }

    const startVal = prevTargetRef.current;
    const endVal = numTarget;
    prevTargetRef.current = endVal;

    if (Math.abs(startVal - endVal) < 0.005) {
      setDisplayNum(endVal);
      return;
    }

    const startTime = Date.now();

    const frame = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(1, elapsed / duration);
      const ease = 1 - Math.pow(1 - progress, 3);
      const current = startVal + (endVal - startVal) * ease;
      setDisplayNum(decimals > 0 ? current : Math.round(current));

      if (progress < 1) {
        animFrameRef.current = requestAnimationFrame(frame);
      } else {
        setDisplayNum(endVal);
        animFrameRef.current = null;
      }
    };

    animFrameRef.current = requestAnimationFrame(frame);

    return () => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };
  }, [numTarget, duration, reduceMotion, decimals]);

  const formatted =
    decimals > 0 ? displayNum.toFixed(decimals) : Math.round(displayNum).toLocaleString();

  return (
    <Text style={style}>
      {prefix}
      {formatted}
      {suffix}
    </Text>
  );
}

export default React.memo(AnimatedCountUp);
