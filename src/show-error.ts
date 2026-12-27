import { Alert } from "react-native";
import { errorMessage, isSessionEnded } from "./errors";

export function showError(title: string, error: unknown) {
  if (!isSessionEnded(error)) Alert.alert(title, errorMessage(error));
}
