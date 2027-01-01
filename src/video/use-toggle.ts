import { useScreenReader } from "@/stories/use-attention";
import { useState } from "react";
import { useReducedMotion } from "react-native-reanimated";

/**
 * Whether a video plays, by itself or because the member said so. It doesn't
 * start by itself for those who asked for less motion, or while the screen is
 * being read out.
 */
export function useToggle() {
  const canStart = [!useReducedMotion(), !useScreenReader()].every(Boolean);
  const [choice, setChoice] = useState<boolean>();
  const [isFailed, setFailed] = useState(false);
  const isPlaying = choice ?? canStart;
  return {
    isPlaying,
    isFailed,
    play() {
      setFailed(false);
      setChoice(true);
    },
    pause: () => setChoice(false),
    fail: () => setFailed(true),
  };
}
