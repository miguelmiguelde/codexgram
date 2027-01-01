import { Icon } from "@/Icon";
import { useFeedSession } from "@/feed/FeedSession";
import { useSyncExternalStore } from "react";
import {
  Linking,
  Pressable,
  Text,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { getStatus, refresh, request, watchStatus } from "./device";
import { notifications } from "./native";

type Props = {
  scale: number;
  color: string;
  disabled: boolean;
  style: StyleProp<ViewStyle>;
  labelStyle: StyleProp<TextStyle>;
};

/**
 * Says whether messages are notified. The phone's own settings decide, so this
 * asks for permission or leads there. Even if it's allowed, it only says "On"
 * once the server has the phone. Nothing where there can't be any.
 */
export function NotificationsRow(props: Props) {
  const { me } = useFeedSession();
  return notifications && me?.hasPush ? <Row {...props} /> : null;
}

/** What's shown, and what's read out. */
const states = {
  off: ["Off", "Off"],
  connecting: ["Setting up", "Setting up"],
  on: ["On", "On"],
  // Allowed, but the server doesn't have this phone.
  failed: ["Try again", "Not set up yet. Try again"],
};

function Row({ scale: s, color, disabled, style, labelStyle }: Props) {
  const status = useSyncExternalStore(watchStatus, getStatus);

  async function change() {
    if (status === "failed") return void refresh();
    // Android shows its question only so often, and then refuses at once.
    if (status === "off" && (await request().catch(() => false))) return;
    await Linking.openSettings().catch(() => {});
  }

  const [state, spoken] = status ? states[status] : ["", ""];
  return (
    <Pressable
      testID="settings-notifications"
      accessibilityRole="button"
      accessibilityLabel={`Message notifications${spoken && `, ${spoken}`}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={change}
      style={({ pressed }) => [
        style,
        { opacity: disabled ? 0.45 : pressed ? 0.7 : 1 },
      ]}
    >
      <Icon name="bell" size={23 * s} color={color} />
      <Text style={labelStyle}>Message notifications</Text>
      <Text style={{ fontSize: 16 * s, color: "#606475" }}>{state}</Text>
      <Icon name="chevron" size={18 * s} color="#7b8096" />
    </Pressable>
  );
}
