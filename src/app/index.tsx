import { useSocialAuth } from "@/use-social-auth";
import { Roboto_900Black } from "@expo-google-fonts/roboto/900Black";
import { useFonts } from "expo-font";
import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const providers = {
  Google: require("../../assets/images/auth/google.png"),
  Apple: require("../../assets/images/auth/apple.png"),
};

function showUnavailable(feature: string) {
  Alert.alert(feature, "This feature is unavailable in this preview.");
}

export default function SignInScreen() {
  const { pending, signIn } = useSocialAuth();
  const [fontLoaded] = useFonts({ Roboto_900Black });
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // The artwork was supplied at 2x for a 426-point canvas.
  const scale = Math.min(width / 426, Math.max(height / 923, 0.8), 1.2);
  const ios = Platform.OS === "ios";
  const top = Math.max(ios ? insets.top - 13 : insets.top, 50.5 * scale);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={{
        alignItems: "center",
        paddingTop: top,
        paddingBottom: insets.bottom + 8,
      }}
    >
      <StatusBar style="dark" />
      <View style={{ width: 426 * scale }}>
        <Image
          accessible
          accessibilityLabel="Codexgram"
          source={require("../../assets/images/auth/brand.png")}
          style={{ alignSelf: "center", width: 215 * scale, height: 47 * scale }}
        />
        <Image
          source={require("../../assets/images/auth/collage.png")}
          contentFit="contain"
          style={{
            alignSelf: "center",
            marginTop: Math.max(8, 70.5 * scale - top),
            width: 401 * scale,
            aspectRatio: 802 / 758,
          }}
        />
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={1.22}
          style={{
            paddingHorizontal: 23 * scale,
            paddingTop: 30 * scale,
            paddingBottom: 24 * scale,
            fontSize: 60 * scale,
            lineHeight: 56 * scale,
            includeFontPadding: false,
            ...(fontLoaded
              ? { fontFamily: "Roboto_900Black" }
              : { fontWeight: "900" }),
            color: "black",
          }}
        >
          Share life’s{"\n"}moments
        </Text>
        <View style={{ marginHorizontal: 17 * scale, gap: 15 * scale }}>
          {(["Google", "Apple"] as const).map((provider) => {
            const apple = provider === "Apple";
            return (
              <Pressable
                key={provider}
                testID={apple ? "sign-in-apple" : "sign-in-google"}
                accessibilityRole="button"
                disabled={pending !== null}
                accessibilityState={{ busy: pending === provider }}
                onPress={() => signIn(provider)}
                style={({ pressed }) => [
                  styles.button,
                  apple ? styles.apple : styles.google,
                  {
                    minHeight: Math.max(48, 55 * scale),
                    borderRadius: 17 * scale,
                    gap: (apple ? 21 : 18) * scale,
                    paddingLeft: apple ? 5 * scale : 0,
                    paddingBottom: 2 * scale,
                    opacity: pressed || pending ? 0.7 : 1,
                  },
                ]}
              >
                <Image
                  source={providers[provider]}
                  style={{
                    width: (apple ? 26 : 33) * scale,
                    height: (apple ? 30 : 33) * scale,
                  }}
                />
                <Text
                  style={{
                    color: apple ? "white" : "black",
                    fontWeight: "700",
                    fontSize: 23 * scale,
                    letterSpacing: -1.4 * scale,
                    flexShrink: 1,
                  }}
                >
                  {pending === provider ? "Signing in…" : `Continue with ${provider}`}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text
          style={{
            marginTop: 14 * scale,
            textAlign: "center",
            color: "#777785",
            fontWeight: "500",
            fontSize: 19 * scale,
            letterSpacing: -0.85 * scale,
            lineHeight: 26 * scale,
          }}
        >
          By continuing, you agree to our{"\n"}
          <Text
            accessibilityRole="link"
            style={styles.link}
            onPress={() => showUnavailable("Terms of Service")}
          >
            Terms of Service
          </Text>
          {" and "}
          <Text
            accessibilityRole="link"
            style={styles.link}
            onPress={() => showUnavailable("Privacy Policy")}
          >
            Privacy Policy
          </Text>
          {"."}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: "white" },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center" },
  apple: { backgroundColor: "black" },
  google: { borderWidth: 1.4, borderColor: "#cbccd3" },
  link: { color: "#4935ff", textDecorationLine: "underline" },
});
