import { isRunningInExpoGo, requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

type Tokens = { getDevicePushTokenAsync: () => Promise<string> };
const tokens =
  Platform.OS === "android" && !isRunningInExpoGo()
    ? requireOptionalNativeModule<Tokens>("ExpoPushTokenManager")
    : null;

/**
 * The package for notifications, or null where they can't arrive: in an app
 * that was built without it, in Expo Go, and on iOS, which isn't set up for
 * them. Loading the package itself would fail in an older build.
 */
export const notifications = tokens
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require("expo-notifications") as typeof import("expo-notifications"))
  : null;

/**
 * Asks Google for this phone's token. The package's own function has everyone
 * wait for the same request, so one that never ends would block all later ones.
 */
export const fetchDeviceToken = () => tokens!.getDevicePushTokenAsync();
