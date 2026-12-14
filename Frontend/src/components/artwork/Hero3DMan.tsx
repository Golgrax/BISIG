import React from 'react';
import AvatarPosePlayer from './AvatarPosePlayer';

interface Hero3DManProps {
  className?: string;
}

/** Static, performance-friendly Hero formal signer holding the iconic "I Love You" handshape. */
const Hero3DMan: React.FC<Hero3DManProps> = ({ className = '' }) => (
  <AvatarPosePlayer framing="hero" mode="ily-hero" className={className} />
);

export default Hero3DMan;
