import React, { forwardRef, useState } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';

export const TiltCard = forwardRef<HTMLDivElement, any>(
  ({ children, className = '', style, ...props }, ref) => {
    const [isHovered, setIsHovered] = useState(false);
    const x = useMotionValue(0);
    const y = useMotionValue(0);

    const mouseXSpring = useSpring(x, { stiffness: 260, damping: 28 });
    const mouseYSpring = useSpring(y, { stiffness: 260, damping: 28 });

    const rotateX = useTransform(mouseYSpring, [-0.5, 0.5], ['7deg', '-7deg']);
    const rotateY = useTransform(mouseXSpring, [-0.5, 0.5], ['-7deg', '7deg']);

    const isTiltDisabled = () =>
      typeof document !== 'undefined' &&
      (document.documentElement.classList.contains('a11y-reduce-motion') ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
        !window.matchMedia?.('(hover: hover)').matches);

    const handleMouseEnter = () => {
      if (!isTiltDisabled()) setIsHovered(true);
    };

    const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (isTiltDisabled()) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      e.currentTarget.style.setProperty('--mx', `${mouseX.toFixed(1)}px`);
      e.currentTarget.style.setProperty('--my', `${mouseY.toFixed(1)}px`);
      x.set(mouseX / rect.width - 0.5);
      y.set(mouseY / rect.height - 0.5);
    };

    const handleMouseLeave = () => {
      setIsHovered(false);
      x.set(0);
      y.set(0);
    };

    const {
      display,
      flexDirection,
      gap,
      alignItems,
      justifyContent,
      textAlign,
      flexWrap,
      ...outerStyle
    } = style || {};

    const innerLayoutStyle: React.CSSProperties = {
      ...(isHovered ? { transform: 'translateZ(20px)' } : {}),
      height: '100%',
      width: '100%',
      ...(display ? { display } : {}),
      ...(flexDirection ? { flexDirection } : {}),
      ...(gap !== undefined ? { gap } : {}),
      ...(alignItems ? { alignItems } : {}),
      ...(justifyContent ? { justifyContent } : {}),
      ...(textAlign ? { textAlign } : {}),
      ...(flexWrap ? { flexWrap } : {}),
    };

    return (
      <div ref={ref} style={isHovered ? { perspective: '1000px', height: '100%' } : { height: '100%' }}>
        <motion.div
          onMouseEnter={handleMouseEnter}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          style={{
            rotateY,
            rotateX,
            ...(isHovered ? { transformStyle: 'preserve-3d' as const } : {}),
            height: '100%',
            ...outerStyle,
          }}
          className={`card bsg-tilt ${className}`.trim()}
          {...props}
        >
          <div style={{ position: 'relative', zIndex: 1, ...innerLayoutStyle }}>{children}</div>
        </motion.div>
      </div>
    );
  },
);

TiltCard.displayName = 'TiltCard';
