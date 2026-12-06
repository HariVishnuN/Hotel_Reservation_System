import { useState } from 'react';
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useSpring,
  useTransform
} from 'framer-motion';

export function TiltSpotlightCard({
  children,
  className = '',
  style = {},
  as = 'div',
  maxTilt = 5,
  hoverLift = -5,
  ...rest
}) {
  const [hovered, setHovered] = useState(false);

  const normX = useMotionValue(0);
  const normY = useMotionValue(0);
  const spotX = useMotionValue(180);
  const spotY = useMotionValue(120);

  const smoothNormX = useSpring(normX, { stiffness: 260, damping: 24, mass: 0.6 });
  const smoothNormY = useSpring(normY, { stiffness: 260, damping: 24, mass: 0.6 });

  const rotateY = useTransform(smoothNormX, [-0.5, 0.5], [-maxTilt, maxTilt]);
  const rotateX = useTransform(smoothNormY, [-0.5, 0.5], [maxTilt, -maxTilt]);

  const spotlightBg = useMotionTemplate`radial-gradient(380px circle at ${spotX}px ${spotY}px, rgba(204, 251, 241, 0.45), rgba(224, 242, 254, 0.28) 38%, rgba(237, 233, 254, 0.18) 65%, transparent 82%)`;

  const handlePointerMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const relX = e.clientX - rect.left;
    const relY = e.clientY - rect.top;
    spotX.set(relX);
    spotY.set(relY);
    normX.set(relX / rect.width - 0.5);
    normY.set(relY / rect.height - 0.5);
  };

  const handlePointerEnter = () => {
    setHovered(true);
  };

  const handlePointerLeave = () => {
    setHovered(false);
    normX.set(0);
    normY.set(0);
  };

  const MotionTag = as === 'article' ? motion.article : as === 'section' ? motion.section : motion.div;

  return (
    <MotionTag
      {...rest}
      className={`tilt-card-surface ${className}`}
      style={{
        transformPerspective: 1050,
        rotateX,
        rotateY,
        ...style
      }}
      whileHover={{ y: hoverLift }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      onPointerMove={handlePointerMove}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <motion.div
        className="tilt-spotlight-overlay"
        aria-hidden="true"
        animate={{ opacity: hovered ? 1 : 0 }}
        transition={{ duration: 0.22 }}
        style={{ background: spotlightBg }}
      />
      {children}
    </MotionTag>
  );
}
