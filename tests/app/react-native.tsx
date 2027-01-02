import { useState, type ReactNode, type Ref } from "react";

const keyboardListeners = new Map<string, Set<() => void>>();
/** What the phone says about its keyboard. */
export const emitKeyboard = (event: string) =>
  keyboardListeners.get(event)?.forEach((listener) => listener());

/** Stands in for React Native, for `vi.mock`. Shows its views as elements. */
export function reactNative({
  alert,
  announce = () => {},
  isReadOut = () => false,
  window = () => ({ width: 400, height: 800, fontScale: 1 }),
  os = "ios",
  platform = { OS: os },
  appState = {
    currentState: "active",
    addEventListener: () => ({ remove: () => {} }),
  },
}: {
  alert: (...args: unknown[]) => void;
  /** What a screen reader is told to say. */
  announce?: (text: string) => void;
  /** Whether there is one. */
  isReadOut?: () => boolean;
  window?: () => { width: number; height: number; fontScale: number };
  os?: string;
  /** Instead of `os`, for one that changes. */
  platform?: { OS: string };
  appState?: object;
}) {
  type Props = {
    children?: ReactNode;
    testID?: string;
    accessibilityElementsHidden?: boolean;
    accessibilityLabel?: string;
  };
  const Box = ({
    children,
    testID,
    accessibilityElementsHidden,
    accessibilityLabel,
  }: Props) => (
    <div
      data-testid={testID}
      aria-label={accessibilityLabel}
      aria-hidden={accessibilityElementsHidden || undefined}
    >
      {children}
    </div>
  );
  /**
   * "modal-back" is Android's Back button. On iOS a closed one is there until
   * "modal-gone" is tapped, which is when it has slid away.
   */
  function Modal({
    children,
    visible = true,
    onRequestClose,
    onDismiss,
  }: Props & {
    visible?: boolean;
    onRequestClose: () => void;
    onDismiss?: () => void;
  }) {
    const [isUp, setUp] = useState(visible);
    if (visible && !isUp) setUp(true);
    if (visible)
      return (
        <div data-testid="modal">
          <div data-testid="modal-back" onClick={onRequestClose} />
          {children}
        </div>
      );
    if (!isUp || platform.OS !== "ios") return null;
    const gone = () => {
      setUp(false);
      onDismiss?.();
    };
    return (
      <div data-testid="modal-gone" onClick={gone}>
        {children}
      </div>
    );
  }
  return {
    ActivityIndicator: Box,
    Modal,
    KeyboardAvoidingView: Box,
    /** Any "scroll" event is one to the end. */
    ScrollView: ({
      children,
      testID,
      onScroll,
    }: Props & { onScroll?: (event: object) => void }) => (
      <div
        data-testid={testID}
        data-kind="scroll"
        onScroll={() =>
          onScroll?.({
            nativeEvent: {
              contentSize: { height: 900 },
              contentOffset: { y: 100 },
              layoutMeasurement: { height: 800 },
            },
          })
        }
      >
        {children}
      </div>
    ),
    Text: ({ numberOfLines, ...props }: Props & { numberOfLines?: number }) => (
      <div data-testid={props.testID} data-lines={numberOfLines}>
        {props.children}
      </div>
    ),
    View: Box,
    // Only the innermost one handles a tap, as on a phone.
    Pressable: ({
      children,
      testID,
      onPress,
      onLongPress,
      onPressIn,
      onPressOut,
      disabled,
      accessibilityLabel,
      accessibilityHint,
      accessibilityState,
    }: Props & {
      onPress?: () => void;
      onLongPress?: () => void;
      onPressIn?: () => void;
      onPressOut?: () => void;
      disabled?: boolean;
      accessibilityHint?: string;
      accessibilityState?: { selected?: boolean };
    }) => (
      <div
        data-testid={testID}
        aria-label={accessibilityLabel}
        aria-description={accessibilityHint}
        aria-selected={accessibilityState?.selected}
        onMouseDown={onPressIn}
        onMouseUp={onPressOut}
        onContextMenu={(event) => {
          if (!onLongPress) return;
          event.stopPropagation();
          onLongPress();
        }}
        onClick={(event) => {
          if (!onPress) return;
          event.stopPropagation();
          if (!disabled) onPress();
        }}
      >
        {children}
      </div>
    ),
    TextInput: ({
      testID,
      value,
      onChangeText,
      onFocus,
      onBlur,
      maxLength,
      accessibilityLabel,
      ref,
    }: {
      ref?: Ref<HTMLInputElement>;
      accessibilityLabel?: string;
      onFocus?: () => void;
      testID: string;
      value: string;
      onChangeText: (text: string) => void;
      onBlur?: () => void;
      maxLength?: number;
    }) => (
      <input
        ref={ref}
        data-testid={testID}
        aria-label={accessibilityLabel}
        value={value}
        // A phone cuts off the rest without a word, also of what's pasted.
        onChange={(event) =>
          onChangeText(event.target.value.slice(0, maxLength))
        }
        onFocus={onFocus}
        onBlur={onBlur}
      />
    ),
    FlatList: ({
      data,
      renderItem,
      keyExtractor,
    }: {
      data: object[];
      renderItem: (row: { item: object; index: number }) => ReactNode;
      keyExtractor: (item: object) => string;
    }) => (
      <div data-testid="chat-history">
        {data.map((item, index) => (
          <div key={keyExtractor(item)}>{renderItem({ item, index })}</div>
        ))}
      </div>
    ),
    AccessibilityInfo: {
      announceForAccessibility: announce,
      isScreenReaderEnabled: async () => isReadOut(),
      addEventListener: () => ({ remove: () => {} }),
    },
    Alert: { alert },
    AppState: appState,
    Keyboard: {
      /** Like the real one, by taking the focus from the field. */
      dismiss: () => (document.activeElement as HTMLElement | null)?.blur(),
      addListener: (event: string, listener: () => void) => {
        const all = keyboardListeners.get(event) ?? new Set();
        keyboardListeners.set(event, all.add(listener));
        return { remove: () => void all.delete(listener) };
      },
    },
    Platform: platform,
    StyleSheet: { create: (styles: object) => styles },
    useWindowDimensions: window,
  };
}
