import { Avatar } from "@/feed/ProfileRow";
import { showError } from "@/show-error";
import { useAuth } from "@clerk/expo";
import { useMutation, useQuery } from "convex/react";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../convex/_generated/api";
import { suggestUsername, usernameProblem } from "./names";

type Props = {
  /** Suggestions from the sign-in provider. Nothing is public until saved. */
  username?: string | null;
  displayName?: string | null;
  picture?: string;
};

export function SetUpProfile({ picture, ...suggested }: Props) {
  const { signOut } = useAuth();
  const { top, bottom } = useSafeAreaInsets();
  const create = useMutation(api.profiles.create);
  const [draft, setDraft] = useState(() => suggestUsername(suggested.username));
  const [name, setName] = useState((suggested.displayName ?? "").slice(0, 32));
  // Off until they choose it, because it makes their picture public.
  const [usePicture, setUsePicture] = useState(false);
  const [busy, setBusy] = useState(false);
  const username = draft.trim().replace(/^@/, "");
  const malformed = usernameProblem(username);
  const available = useQuery(
    api.profiles.usernameAvailable,
    malformed ? "skip" : { username },
  );
  const problem = usernameProblem(username, available);
  const displayName = name.trim();
  const valid = !!displayName && !problem && !!available && !busy;

  async function save() {
    setBusy(true);
    try {
      // This screen goes away once the new profile loads.
      await create({ username, displayName, usePicture });
    } catch (error) {
      showError("Couldn’t create your profile", error);
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[StyleSheet.absoluteFill, styles.page]}
    >
      <StatusBar style="dark" />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          { paddingTop: top + 40, paddingBottom: bottom + 24 },
        ]}
      >
        <Text accessibilityRole="header" style={styles.title}>
          Set up your profile
        </Text>
        <Text style={styles.detail}>
          Everyone on Codexgram can see this. Check it before you continue. You
          can change it later.
        </Text>
        <View style={{ alignSelf: "center", marginVertical: 12 }}>
          <Avatar
            key={String(usePicture)}
            profile={{
              username: username || "?",
              avatar: usePicture ? picture : undefined,
            }}
            size={112}
          />
        </View>
        {picture && (
          <View style={styles.toggle}>
            <Text style={styles.label}>Use my sign-in picture</Text>
            <Switch
              testID="setup-picture"
              accessibilityLabel="Use my sign-in picture"
              disabled={busy}
              value={usePicture}
              onValueChange={setUsePicture}
              trackColor={{ true: accent }}
            />
          </View>
        )}
        <Text style={styles.label}>Username</Text>
        <TextInput
          testID="setup-username"
          accessibilityLabel="Username"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          maxLength={32}
          value={draft}
          onChangeText={setDraft}
          style={styles.input}
        />
        <Text
          accessibilityLiveRegion="polite"
          style={[
            styles.hint,
            problem ? styles.problem : available && styles.available,
          ]}
        >
          {problem || (available ? "Available" : "Checking…")}
        </Text>
        <Text style={styles.label}>Display name</Text>
        <TextInput
          testID="setup-name"
          accessibilityLabel="Display name"
          autoCapitalize="words"
          autoCorrect={false}
          editable={!busy}
          maxLength={32}
          value={name}
          onChangeText={setName}
          style={styles.input}
        />
        <Text style={[styles.hint, !displayName && styles.problem]}>
          {displayName
            ? "The name people see on your profile."
            : "Enter a display name."}
        </Text>
        <Pressable
          testID="setup-save"
          accessibilityRole="button"
          disabled={!valid}
          onPress={save}
          style={[styles.save, !valid && { opacity: 0.45 }]}
        >
          <Text style={styles.saveLabel}>
            {busy ? "Creating…" : "Create profile"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          disabled={busy}
          onPress={() => signOut().catch(() => {})}
          style={{ alignSelf: "center", marginTop: 14 }}
        >
          <Text style={styles.link}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const accent = "#4e53f5";

const styles = StyleSheet.create({
  page: { backgroundColor: "white" },
  content: {
    width: "100%",
    maxWidth: 500,
    alignSelf: "center",
    paddingHorizontal: 20,
    gap: 8,
  },
  title: { fontSize: 26, fontWeight: "800", color: "#11111e" },
  detail: { fontSize: 16, lineHeight: 22, color: "#525770" },
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  label: { fontSize: 17, fontWeight: "700", color: "#11111e" },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: "#d4d8e3",
    borderRadius: 13,
    backgroundColor: "#f7f8fa",
    paddingHorizontal: 16,
    fontSize: 18,
    color: "#11111e",
  },
  hint: { fontSize: 14, color: "#525770", marginBottom: 10 },
  problem: { color: "#bb203b" },
  available: { color: "#008a25" },
  save: {
    minHeight: 50,
    marginTop: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    backgroundColor: "#4b50ef",
  },
  saveLabel: { fontSize: 18, fontWeight: "700", color: "white" },
  link: { fontSize: 16, fontWeight: "600", color: "#5149ee" },
});
