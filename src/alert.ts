import {
  Alert as NativeAlert,
  AppState,
  Platform,
  type AlertButton,
  type AlertOptions,
} from "react-native";

type Dialog = {
  title: string;
  message?: string;
  buttons: AlertButton[];
  options?: AlertOptions;
};

/** One showing of a dialog. The same dialog can be shown again. */
type Showing = { dialog: Dialog };

/** The first one is on screen, unless the app isn't. */
let dialogs: Dialog[] = [];
let shown: Showing | undefined;
/** Follows the app leaving the screen, for as long as there are dialogs. */
let watching: { remove: () => void } | undefined;

/**
 * Android drops a dialog that's opened as the app leaves the screen, without a
 * word. We can't tell that from one that's still open, so either is shown again
 * once the app is back. If it was there after all, that replaces it.
 */
function watch() {
  watching ??= AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    shown = undefined;
    showNext();
  });
}

function showNext() {
  const [dialog] = dialogs;
  if (!dialog) {
    watching?.remove();
    watching = undefined;
    return;
  }
  watch();
  // It would be dropped now. `watch` shows it later.
  if (shown || AppState.currentState !== "active") return;
  const showing = { dialog };
  shown = showing;
  const { title, message, buttons, options } = dialog;
  const close = () => {
    dialogs = dialogs.filter((one) => one !== dialog);
    shown = undefined;
  };
  NativeAlert.alert(
    title,
    message,
    buttons.map((button) => ({
      ...button,
      onPress: () => {
        // Replaced, or the member it was for has signed out.
        if (shown !== showing) return;
        close();
        button.onPress?.();
        showNext();
      },
    })),
    {
      ...options,
      onDismiss: () => {
        if (shown !== showing) return;
        // One that has to be answered only closes by itself when Android closes
        // the screen under it, so it's shown again.
        if (options?.cancelable) close();
        else shown = undefined;
        options?.onDismiss?.();
        showNext();
      },
    },
  );
}

/**
 * Use this instead of React Native's. Android has room for one dialog, and a new
 * one would close the one that's open, along with what it offers. Here it waits
 * for its turn. iOS shows them on top of each other by itself.
 */
export const Alert = {
  alert(
    ...args: [
      title: string,
      message?: string,
      buttons?: AlertButton[],
      options?: AlertOptions,
    ]
  ) {
    if (Platform.OS !== "android") return NativeAlert.alert(...args);
    const [title, message, buttons, options] = args;
    dialogs.push({
      title,
      message,
      buttons: buttons?.length ? buttons : [{ text: "OK" }],
      options,
    });
    showNext();
  },
};

/**
 * For when a session ends. What its member was still to be told is dropped. One
 * that's open can't be closed from here, but its buttons do nothing any more,
 * and the next dialog replaces it.
 */
export function forgetAlerts() {
  dialogs = [];
  shown = undefined;
  showNext();
}
