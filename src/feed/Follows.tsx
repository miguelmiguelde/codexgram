import { usePendingFlags } from "@/use-pending-flags";
import { useMutation } from "convex/react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, type ViewStyle } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { Profile } from "./profiles";

function useFollowState() {
  const save = useMutation(api.follows.set);
  const { pending, set } = usePendingFlags(
    "Couldn’t update this follow",
    (id, following) => save({ profileId: id as Id<"profiles">, following }),
  );
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  return {
    pending,
    // Accounts changed this session stay in suggestions, so a follow can be undone.
    changed,
    set(id: string, following: boolean) {
      setChanged((current) => new Set(current).add(id));
      set(id, following);
    },
  };
}

const FollowsContext = createContext<ReturnType<typeof useFollowState> | null>(
  null,
);

export function FollowsProvider({ children }: { children: ReactNode }) {
  const value = useFollowState();
  return (
    <FollowsContext.Provider value={value}>{children}</FollowsContext.Provider>
  );
}

export function useFollows() {
  const value = useContext(FollowsContext);
  if (!value) throw new Error("Missing FollowsProvider");
  return value;
}

type Props = {
  profile: Pick<Profile, "id" | "username" | "following">;
  large?: boolean;
  style?: ViewStyle;
};

export function FollowButton({ profile, large, style }: Props) {
  const { pending, set } = useFollows();
  const active = pending.get(profile.id) ?? profile.following;
  return (
    <Pressable
      testID={`follow-${profile.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${active ? "Unfollow" : "Follow"} ${profile.username}`}
      accessibilityState={{ selected: active }}
      hitSlop={{ top: 3, bottom: 8 }}
      onPress={() => set(profile.id, !active)}
      style={({ pressed }) => [
        styles.button,
        large && styles.large,
        active && styles.active,
        pressed && { opacity: 0.7 },
        style,
      ]}
    >
      <Text
        style={[
          styles.label,
          large && { fontSize: 16 },
          active && { color: "#5149ee" },
        ]}
      >
        {active ? "Following" : "Follow"}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: 15,
    backgroundColor: "#5954ff",
    minHeight: 24,
    justifyContent: "center",
    alignItems: "center",
  },
  large: { minHeight: 44, borderRadius: 14, alignSelf: "stretch" },
  active: { backgroundColor: "#eeedff" },
  label: { color: "white", fontWeight: "700", fontSize: 11 },
});
