import type { ReactElement, ReactNode } from "react";
import { MotionConfig, type Transition, type Variants } from "motion/react";

export const SPRING: Transition = { type: "spring", stiffness: 520, damping: 36 };

export const STAGGER: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.04, delayChildren: 0.02 } } };
export const RISE: Variants = { hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] } } };

export function BetaMotion({ children }: { children: ReactNode }): ReactElement {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
