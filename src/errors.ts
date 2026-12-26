import { ConvexError } from "convex/values";
import { Alert } from "react-native";

/** Shows messages written for members, and a generic one for anything else. */
export function errorMessage(error: unknown) {
  return error instanceof ConvexError && typeof error.data === "string"
    ? error.data
    : "Check your connection and try again.";
}

export function showError(title: string, error: unknown) {
  Alert.alert(title, errorMessage(error));
}
