import { useSSO } from "@clerk/expo";
import { useRef, useState } from "react";
import { Alert } from "react-native";

const strategies = { Google: "oauth_google", Apple: "oauth_apple" } as const;
type Provider = keyof typeof strategies;

export function useSocialAuth() {
  const { startSSOFlow } = useSSO();
  const inFlight = useRef(false);
  const [pending, setPending] = useState<Provider | null>(null);

  async function signIn(provider: Provider) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(provider);
    try {
      const result = await startSSOFlow({ strategy: strategies[provider] });
      if (result.createdSessionId && result.setActive) {
        await result.setActive({ session: result.createdSessionId });
        return;
      }

      const outcome = result.authSessionResult?.type;
      if (outcome === "cancel" || outcome === "dismiss") return;
      if (result.signIn?.status === "needs_second_factor") {
        Alert.alert("Verification required", "This account requires an additional verification step that Codexgram doesn’t support yet.");
      } else if (result.signUp?.status === "missing_requirements") {
        Alert.alert("Sign-up incomplete", "Your provider didn’t supply all the required details. Try another sign-in method.");
      } else {
        Alert.alert("Sign-in incomplete", "Please try again.");
      }
    } catch {
      Alert.alert(`Couldn’t sign in with ${provider}`, "Check your connection and try again.");
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  return { pending, signIn };
}
