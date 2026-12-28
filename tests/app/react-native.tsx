import type { ReactNode } from "react";

/** Stands in for React Native, for `vi.mock`. Shows its views as elements. */
export function reactNative({
  alert,
  os = "ios",
  appState = {
    currentState: "active",
    addEventListener: () => ({ remove: () => {} }),
  },
}: {
  alert: (...args: unknown[]) => void;
  os?: string;
  appState?: object;
}) {
  type Props = { children?: ReactNode; testID?: string };
  const Box = ({ children, testID }: Props) => (
    <div data-testid={testID}>{children}</div>
  );
  return {
    ActivityIndicator: Box,
    KeyboardAvoidingView: Box,
    ScrollView: Box,
    Text: Box,
    View: Box,
    // Only the innermost one handles a tap, as on a phone.
    Pressable: ({
      children,
      testID,
      onPress,
      onLongPress,
      disabled,
    }: Props & {
      onPress?: () => void;
      onLongPress?: () => void;
      disabled?: boolean;
    }) => (
      <div
        data-testid={testID}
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
    }: {
      testID: string;
      value: string;
      onChangeText: (text: string) => void;
    }) => (
      <input
        data-testid={testID}
        value={value}
        onChange={(event) => onChangeText(event.target.value)}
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
    Alert: { alert },
    AppState: appState,
    Keyboard: { dismiss: () => {} },
    Platform: { OS: os },
    StyleSheet: { create: (styles: object) => styles },
    useWindowDimensions: () => ({ width: 400, height: 800 }),
  };
}
