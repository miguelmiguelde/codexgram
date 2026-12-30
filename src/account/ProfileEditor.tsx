import { useFeedSession } from "@/feed/FeedSession";
import { useEffect } from "react";
import type { Photo } from "@/photos/picker";
import { EditProfile } from "./EditProfile";

type Props = {
  /** Opened by the member, not by a recovered photo. */
  editing: boolean;
  recovered?: Photo;
  onClose: () => void;
};

/** Edit Profile with the member's own profile in it, over any screen. */
export function ProfileEditor({ editing, recovered, onClose }: Props) {
  const { me, saveProfile, holdRecovery } = useFeedSession();
  // Nothing recovered for a chat may take the member away from the editor.
  useEffect(
    () => (editing ? holdRecovery() : undefined),
    [editing, holdRecovery],
  );
  if (!me || !(editing || recovered)) return null;
  return (
    <EditProfile
      profile={{
        name: me.displayName,
        username: me.username,
        bio: me.bio,
        avatar: me.avatar,
        interests: me.interests,
      }}
      recovered={recovered}
      onClose={onClose}
      onSave={async (value, picture) => {
        await saveProfile(value, picture);
        onClose();
      }}
    />
  );
}
