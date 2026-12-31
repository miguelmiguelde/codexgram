import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { AccessibilityInfo, StyleSheet, Text } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** Long enough to read, short enough not to be in the way. */
const duration = 2200;

/** Shows a text for a moment. Null takes away the one that's there. */
type Notify = (text: string | null) => void;

const NoticeContext = createContext<Notify | null>(null);

/** Small confirmations that go away by themselves, one at a time. */
export function NoticeProvider({ children }: { children: ReactNode }) {
  // A new object each time, so that the same text again starts over.
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  const { bottom } = useSafeAreaInsets();
  const notify = useCallback<Notify>(
    (text) => setNotice(text === null ? null : { text }),
    [],
  );
  useEffect(() => {
    if (!notice) return;
    AccessibilityInfo.announceForAccessibility(notice.text);
    const timer = setTimeout(() => setNotice(null), duration);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <NoticeContext.Provider value={notify}>
      {children}
      {notice && (
        <Animated.View
          testID="notice"
          entering={FadeIn.duration(150)}
          exiting={FadeOut.duration(150)}
          // Whatever is behind it stays within reach.
          pointerEvents="none"
          // Above the tab bar and the comment field.
          style={[styles.place, { bottom: bottom + 88 }]}
        >
          <Text style={styles.text}>{notice.text}</Text>
        </Animated.View>
      )}
    </NoticeContext.Provider>
  );
}

export function useNotice() {
  const notify = useContext(NoticeContext);
  if (!notify) throw new Error("Missing NoticeProvider");
  return notify;
}

const styles = StyleSheet.create({
  place: {
    position: "absolute",
    alignSelf: "center",
    maxWidth: "86%",
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 22,
    backgroundColor: "#15141ee6",
  },
  text: {
    color: "white",
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
});
