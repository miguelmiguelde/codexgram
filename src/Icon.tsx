import { Image } from "expo-image";
import { SymbolView, type SFSymbol } from "expo-symbols";
import { Platform } from "react-native";

const icons = {
  settings: ["gearshape", require("../assets/images/icons/settings.svg")],
  close: ["xmark", require("../assets/images/icons/close.svg")],
  edit: ["pencil", require("../assets/images/icons/edit.svg")],
  logout: [
    "rectangle.portrait.and.arrow.right",
    require("../assets/images/icons/logout.svg"),
  ],
  chevron: ["chevron.right", require("../assets/images/icons/chevron.svg")],
  grid: ["square.grid.3x3", require("../assets/images/icons/grid.svg")],
  bookmark: ["bookmark", require("../assets/images/icons/bookmark.svg")],
  heart: ["heart", require("../assets/images/icons/heart.svg")],
  plus: ["plus", require("../assets/images/icons/plus.svg")],
  pause: ["pause.fill", require("../assets/images/icons/pause.svg")],
  play: ["play.fill", require("../assets/images/icons/play.svg")],
  sound: ["speaker.wave.2.fill", require("../assets/images/icons/sound.svg")],
  muted: ["speaker.slash.fill", require("../assets/images/icons/muted.svg")],
  trash: ["trash", require("../assets/images/icons/trash.svg")],
  eye: ["eye", require("../assets/images/icons/eye.svg")],
  bell: ["bell", require("../assets/images/icons/bell.svg")],
  video: ["play.rectangle", require("../assets/images/icons/video.svg")],
} as const satisfies Record<string, readonly [SFSymbol, unknown]>;

type Props = { name: keyof typeof icons; size: number; color: string };

/**
 * The system's own symbols. On Android these are pictures of them, because
 * `SymbolView` draws text there, which grows with the system's text size and
 * gets cut off.
 */
export function Icon({ name, size, color }: Props) {
  const [symbol, picture] = icons[name];
  return Platform.OS === "ios" ? (
    <SymbolView name={symbol} size={size} tintColor={color} />
  ) : (
    <Image
      source={picture}
      tintColor={color}
      style={{ width: size, height: size }}
    />
  );
}
