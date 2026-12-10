import React, { forwardRef } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';

export const TiltCard = forwardRef<HTMLDivElement, any>(
  ({ children, className = '', style, ...props }, ref) => {
    const x = useMotionValue(0);
    const y = useMotionValue(0);

    const mouseXSpring = useSpring(x, { stiffness: 260, damping: 28 });
    const mouseYSpring = useSpring(y, { stiffness: 260, damping: 28 });

    const rotateX = useTransform(mouseYSpring, [-0.5, 0.5], ['7deg', '-7deg']);
    const rotateY = useTransform(mouseXSpring, [-0.5, 0.5], ['-7deg', '7deg']);

    const isReducedMotion = () =>
      typeof document !== 'undefined' &&
      (document.documentElement.classList.contains('a11y-reduce-motion') ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (isReducedMotion()) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      x.set(mouseX / rect.width - 0.5);
      y.set(mouseY / rect.height - 0.5);
    };

    const handleMouseLeave = () => {
      x.set(0);
      y.set(0);
    };

    return (
      <div ref={ref} style={{ perspective: '1000px', height: '100%' }}>
        <motion.div
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          style={{ rotateY, rotateX, transformStyle: 'preserve-3d', ...style }}
          className={`card ${className}`.trim()}
          {...props}
        >
          <div style={{ transform: 'translateZ(20px)', height: '100%' }}>{children}</div>
        </motion.div>
      </div>
    );
  },
);

TiltCard.displayName = 'TiltCard';
