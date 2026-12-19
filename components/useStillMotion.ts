"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

/**
 * Returns true only after mount when the user prefers reduced motion. Keeping
 * the server and first client render identical avoids hydration mismatches.
 */
export function useStillMotion(): boolean {
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);
  return mounted && reduce === true;
}
