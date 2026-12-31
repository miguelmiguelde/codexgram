import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, AppState } from "react-native";

/** Whether the member can be looking at this screen. */
export function useIsInView() {
  const isFocused = useIsFocused();
  const [isActive, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    return () => subscription.remove();
  }, []);
  return isFocused && isActive;
}

/** Whether the screen is being read out. Nothing should move on by itself then. */
export function useScreenReader() {
  const [isOn, setOn] = useState(false);
  useEffect(() => {
    let current = true;
    AccessibilityInfo.isScreenReaderEnabled().then(
      (value) => current && setOn(value),
      () => {},
    );
    const subscription = AccessibilityInfo.addEventListener(
      "screenReaderChanged",
      setOn,
    );
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return isOn;
}
