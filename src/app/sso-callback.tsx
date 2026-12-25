import { useAuth } from "@clerk/expo";
import { Redirect } from "expo-router";

// Clerk processes the callback in the pending browser session.
export default function SsoCallback() {
  const { isSignedIn } = useAuth();
  return <Redirect href={isSignedIn ? "/home" : "/"} />;
}
