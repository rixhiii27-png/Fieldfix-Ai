import React, { useLayoutEffect, useMemo, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

export type DepthMotionVariant = 'emerge' | 'tilt-rise' | 'sequential' | 'editorial-reveal';

interface ScrollDepthHeadlineProps {
  lines: string[];
  variant?: DepthMotionVariant;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
  align?: 'left' | 'center';
  /** Words highlighted in Warm Taupe #A9927D */
  taupeWords?: string[];
  /** Words highlighted in Burgundy Highlight #D96B7D */
  burgundyWords?: string[];
  /** Backward-compatible aliases mapped to Warm Taupe & Burgundy Highlight */
  cyanWords?: string[];
  amberWords?: string[];
}

export const ScrollDepthHeadline: React.FC<ScrollDepthHeadlineProps> = React.memo(
  ({
    lines,
    variant = 'emerge',
    as = 'h2',
    className = '',
    align = 'left',
    taupeWords = [],
    burgundyWords = [],
    cyanWords = [],
    amberWords = [],
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const linesKey = lines.join('|');

    const taupeSet = useMemo(
      () => new Set([...taupeWords, ...cyanWords].map((w) => w.toLowerCase())),
      [taupeWords.join('|'), cyanWords.join('|')]
    );
    const burgundySet = useMemo(
      () => new Set([...burgundyWords, ...amberWords].map((w) => w.toLowerCase())),
      [burgundyWords.join('|'), amberWords.join('|')]
    );

    useLayoutEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (prefersReduced) return;

      const words = Array.from(el.querySelectorAll<HTMLElement>('[data-depth-word]'));
      if (words.length === 0) return;

      const isMobile = window.innerWidth < 768;

      const ctx = gsap.context(() => {
        if (isMobile) {
          gsap.fromTo(
            words,
            { opacity: 0, y: 16, scale: 0.98 },
            {
              opacity: 1,
              y: 0,
              scale: 1,
              duration: 0.42,
              stagger: variant === 'sequential' ? 0.1 : 0.03,
              ease: 'power3.out',
              force3D: true,
              clearProps: 'transform',
              scrollTrigger: {
                trigger: el,
                start: 'top 92%',
                once: true,
              },
            }
          );
          return;
        }

        const fromVars: gsap.TweenVars =
          variant === 'emerge'
            ? { opacity: 0, y: 28, z: -70, rotateX: 16, scale: 0.96 }
            : variant === 'tilt-rise'
              ? { opacity: 0, y: 32, z: -60, rotateX: -14, scale: 0.97 }
              : variant === 'sequential'
                ? { opacity: 0, y: 20, z: -65, scale: 0.94 }
                : { opacity: 0, y: 18, z: -40, rotateX: 10 };

        gsap.fromTo(words, fromVars, {
          opacity: 1,
          y: 0,
          z: 0,
          rotateX: 0,
          scale: 1,
          duration: variant === 'sequential' ? 0.48 : 0.52,
          stagger: variant === 'sequential' ? 0.12 : 0.04,
          ease: 'power3.out',
          force3D: true,
          clearProps: 'transform',
          scrollTrigger: {
            trigger: el,
            start: 'top 88%',
            once: true,
          },
        });
      }, el);

      const refreshTimer = window.setTimeout(() => {
        ScrollTrigger.refresh();
      }, 150);

      return () => {
        window.clearTimeout(refreshTimer);
        ctx.revert();
      };
    }, [variant, linesKey]);

    const Tag = as;

    return (
      <div ref={containerRef} className="perspective-[1100px]">
        <Tag
          className={`[transform-style:preserve-3d] font-display font-bold tracking-[-0.025em] leading-[1.06] ${
            align === 'center' ? 'text-center' : 'text-left'
          } ${className}`}
        >
          {lines.map((line, lineIdx) => {
            const lineWords = line.split(' ');
            return (
              <span key={lineIdx} className="block">
                {lineWords.map((word, wordIdx) => {
                  const clean = word.replace(/[.,!?]/g, '').toLowerCase();
                  const colorClass = burgundySet.has(clean)
                    ? 'text-[#D96B7D]'
                    : taupeSet.has(clean)
                      ? 'text-[#A9927D]'
                      : 'text-[#F2F4F3]';
                  return (
                    <span
                      key={`${lineIdx}-${wordIdx}`}
                      data-depth-word
                      className={`inline-block origin-[50%_80%] backface-hidden mr-[0.24em] last:mr-0 ${colorClass}`}
                    >
                      {word}
                    </span>
                  );
                })}
              </span>
            );
          })}
        </Tag>
      </div>
    );
  }
);

ScrollDepthHeadline.displayName = 'ScrollDepthHeadline';
