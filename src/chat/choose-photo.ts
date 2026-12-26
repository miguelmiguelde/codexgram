import * as ImagePicker from "expo-image-picker";
import { Alert, Linking } from "react-native";

const options: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.9,
};

export async function pickPhoto() {
  try {
    const { assets } = await ImagePicker.launchImageLibraryAsync(options);
    return assets?.[0];
  } catch {
    Alert.alert("Couldn’t open your photos", "Please try again.");
  }
}

export async function takePhoto() {
  try {
    const { granted, canAskAgain } =
      await ImagePicker.requestCameraPermissionsAsync();
    if (granted) {
      const { assets } = await ImagePicker.launchCameraAsync(options);
      return assets?.[0];
    }
    // Declining the system prompt just now needs no second alert.
    if (!canAskAgain)
      Alert.alert(
        "Camera access is off",
        "Turn it on in Settings to take photos, or choose one from your gallery.",
        [
          { text: "Not now", style: "cancel" },
          { text: "Open Settings", onPress: () => Linking.openSettings() },
        ],
      );
  } catch {
    Alert.alert(
      "Couldn’t open the camera",
      "You can still choose a photo from your gallery.",
    );
  }
}
