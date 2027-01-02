import { Alert } from "@/alert";
import { Avatar } from "@/feed/ProfileRow";
import { timeAgo } from "@/feed/time-ago";
import { Icon } from "@/Icon";
import { useMemberPhoto } from "@/photos/MemberPhoto";
import { showError } from "@/show-error";
import { spokenLength } from "@/video/length";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../convex/_generated/api";
import { RoundButton } from "./RoundButton";
import { useServerNow } from "./server-time";
import { StoryLike } from "./StoryLike";
import { StoryProgress } from "./StoryProgress";
import { StoryReply } from "./StoryReply";
import { StoryVideo } from "./StoryVideo";
import { setSoundOff, useSoundOff } from "@/video/sound";
import { StoryViewers } from "./StoryViewers";
import { useIsInView, useScreenReader } from "./use-attention";

type Stories = NonNullable<FunctionReturnType<typeof api.stories.byAuthor>>;

type Props = {
  author: Stories["author"];
  story: Stories["stories"][number];
  index: number;
  count: number;
  isPaused: boolean;
  /** It may be over, so it's out of sight until that's known. */
  isCovered: boolean;
  /** A dialog is open about a reply that lost its story. */
  isRecovering: boolean;
  /** Whether the member can write to its author, which takes both following. */
  canReply: boolean;
  /** What's written about this story and not sent yet. */
  draft: string;
  onDraft: (text: string) => void;
  onReply: (text: string) => void;
  onPause: (isPaused: boolean) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
};

/**
 * One story. Its time only runs while the photo or video is there to be looked
 * at. A video has as much of it as it's long.
 */
export function StoryPage({
  author,
  story,
  index,
  count,
  isPaused,
  isCovered,
  isRecovering,
  canReply,
  draft,
  onDraft,
  onReply,
  onPause,
  onNext,
  onPrevious,
  onClose,
}: Props) {
  const { id, photo: path, video, createdAt, seen: isSeen, views = 0 } = story;
  // Left out for the member's own, and by a backend from before likes.
  const { liked } = story;
  const insets = useSafeAreaInsets();
  const now = useServerNow();
  const photo = useMemberPhoto(path);
  const [isPhotoLoaded, setPhotoLoaded] = useState(false);
  /** Whether the video itself is there. Before that it's its first frame. */
  const [isVideoShown, setVideoShown] = useState(false);
  const [hasVideoFailed, setVideoFailed] = useState(false);
  const isLoaded = video ? isVideoShown : isPhotoLoaded;
  const hasFailed = video ? hasVideoFailed : photo.failed;
  const isSoundOff = useSoundOff();
  const [isHeld, setHeld] = useState(false);
  /** Something of this story's is open above it. */
  const [open, setOpen] = useState<"viewers" | "delete">();
  const [isWriting, setWriting] = useState(false);
  const isInView = useIsInView() && !isCovered && !isRecovering;
  const isReadOut = useScreenReader();
  // While the screen is being read out, a video waits to be started.
  const [isAskedFor, setAskedFor] = useState(false);
  const isStopped = isReadOut ? !video || !isAskedFor : isPaused;
  const isWanted = isInView && !isStopped && !isHeld && !open && !isWriting;
  const isRunning = isLoaded && isWanted;

  const markSeen = useMutation(api.stories.view);
  const sentView = useRef(false);
  const remove = useMutation(api.stories.remove);
  useEffect(() => {
    // It can load, or its turn can come, while the app is in the background. It
    // stays unseen if this fails, and comes up again next time.
    if (!isLoaded || !isInView || isSeen || sentView.current) return;
    sentView.current = true;
    markSeen({ id }).catch(() => {
      sentView.current = false;
    });
  }, [isLoaded, isInView, isSeen, id, markSeen]);

  const isAnnounced = useRef(false);
  const age = timeAgo(createdAt, now);
  const label = `${author.own ? "Your story" : `Story by ${author.username}`}, ${index + 1} of ${count}, ${age}${video ? `, video, ${spokenLength(video.duration)}` : ""}`;
  useEffect(() => {
    if (!isReadOut) isAnnounced.current = false;
    // Once for each story, not as its age changes. But not before that's known,
    // nor while the app is away: by the time it's back, another may be open.
    if (!isReadOut || !isInView || isAnnounced.current) return;
    isAnnounced.current = true;
    AccessibilityInfo.announceForAccessibility(label);
  }, [isReadOut, isInView, label]);

  function askToDelete() {
    setOpen("delete");
    Alert.alert("Delete this story?", "This can’t be undone.", [
      { text: "Cancel", style: "cancel", onPress: () => setOpen(undefined) },
      {
        text: "Delete",
        style: "destructive",
        // The next one takes its place once it's gone.
        onPress: () =>
          remove({ id }).catch((error) => {
            setOpen(undefined);
            showError("Couldn’t delete your story", error);
          }),
      },
    ]);
  }

  const zone = {
    accessibilityRole: "button" as const,
    onPressIn: () => setHeld(true),
    onPressOut: () => setHeld(false),
    // Holding it only pauses. Without this, letting go would count as a tap.
    onLongPress: () => {},
    delayLongPress: 250,
  };
  const bottom = [
    styles.bottom,
    {
      paddingBottom: insets.bottom + 12,
      paddingLeft: insets.left + 12,
      paddingRight: insets.right + 12,
    },
  ];
  const like =
    liked !== undefined &&
    (isLoaded ? (
      <StoryLike id={id} liked={liked} />
    ) : (
      // Keeps its place, so the field doesn't change its size.
      <View pointerEvents="none" style={styles.noLike} />
    ));
  return (
    <View style={{ flex: 1 }}>
      {!photo.failed && !hasVideoFailed && (
        <Image
          testID="story-photo"
          accessible
          accessibilityLabel={label}
          source={photo.source}
          // Not kept on the phone, as it's only there for a day.
          cachePolicy="memory"
          contentFit="contain"
          onLoad={() => setPhotoLoaded(true)}
          onError={photo.onError}
          style={StyleSheet.absoluteFill}
        />
      )}
      {video && !hasVideoFailed && (
        <StoryVideo
          source={video.path}
          index={index}
          count={count}
          isWanted={isWanted}
          onShown={() => setVideoShown(true)}
          onFailed={() => {
            setVideoShown(false);
            setVideoFailed(true);
          }}
          onInterrupted={() => (isReadOut ? setAskedFor(false) : onPause(true))}
          // Nothing moves on by itself while it's being read out.
          onEnd={() => (isReadOut ? setAskedFor(false) : onNext())}
          barStyle={{
            top: insets.top + 8,
            paddingLeft: insets.left + 12,
            paddingRight: insets.right + 12,
          }}
        />
      )}
      <View style={styles.zones}>
        <Pressable
          {...zone}
          testID="story-previous"
          accessibilityLabel="Previous story"
          onPress={onPrevious}
          style={{ flex: 1 }}
        />
        <Pressable
          {...zone}
          testID="story-next"
          accessibilityLabel="Next story"
          onPress={onNext}
          style={{ flex: 2 }}
        />
      </View>
      {isWriting && (
        // A tap next to the field only ends the writing.
        <Pressable
          testID="story-stop-writing"
          accessibilityRole="button"
          accessibilityLabel="Close keyboard"
          onPress={() => Keyboard.dismiss()}
          style={styles.shade}
        />
      )}
      {(hasFailed || !isLoaded) && (
        <View style={styles.center} pointerEvents="box-none">
          {hasFailed ? (
            <>
              <Text style={styles.message}>Couldn’t load this story.</Text>
              <Pressable
                testID="story-retry"
                accessibilityRole="button"
                onPress={() => {
                  if (photo.failed) photo.retry();
                  setVideoFailed(false);
                }}
                style={styles.retry}
              >
                <Text style={styles.retryLabel}>Try again</Text>
              </Pressable>
            </>
          ) : (
            <ActivityIndicator testID="story-loading" color="white" />
          )}
        </View>
      )}
      <View
        pointerEvents="box-none"
        style={[
          styles.top,
          {
            paddingTop: insets.top + 8,
            paddingLeft: insets.left + 12,
            paddingRight: insets.right + 12,
          },
        ]}
      >
        {video ? (
          // Its own are in the same place.
          <View style={styles.noBars} />
        ) : (
          <StoryProgress
            index={index}
            count={count}
            isRunning={isRunning}
            onEnd={onNext}
          />
        )}
        <View style={styles.row} pointerEvents="box-none">
          <Pressable
            testID="story-author"
            accessibilityRole="button"
            accessibilityLabel={`View ${author.username}’s profile`}
            onPress={() =>
              // In its place. iOS would show it as a sheet above this one.
              router.replace({
                pathname: "/profile/[id]",
                params: { id: author.id },
              })
            }
            style={styles.author}
          >
            <Avatar profile={author} size={36} />
            <View style={{ flexShrink: 1 }}>
              <Text numberOfLines={1} style={[styles.name, styles.shadow]}>
                {author.own ? "Your story" : author.username}
              </Text>
              <Text numberOfLines={1} style={[styles.age, styles.shadow]}>
                {age}
              </Text>
            </View>
          </Pressable>
          {video && (
            <RoundButton
              testID="story-sound"
              label={isSoundOff ? "Turn sound on" : "Turn sound off"}
              icon={isSoundOff ? "muted" : "sound"}
              onPress={() => setSoundOff(!isSoundOff)}
            />
          )}
          {(!isReadOut || video) && (
            <RoundButton
              testID="story-pause"
              label={isStopped ? "Play story" : "Pause story"}
              icon={isStopped ? "play" : "pause"}
              onPress={() =>
                isReadOut ? setAskedFor(isStopped) : onPause(!isPaused)
              }
            />
          )}
          <RoundButton
            testID="story-close"
            label="Close story"
            icon="close"
            onPress={onClose}
          />
        </View>
      </View>
      {author.own && (
        <View pointerEvents="box-none" style={bottom}>
          <Pressable
            testID="story-viewers"
            accessibilityRole="button"
            accessibilityLabel={`Seen by ${views}, show who`}
            onPress={() => setOpen("viewers")}
            style={({ pressed }) => [
              styles.viewers,
              pressed && { opacity: 0.7 },
            ]}
          >
            <Icon name="eye" size={20} color="white" />
            <Text numberOfLines={1} style={styles.viewersLabel}>
              Seen by {views}
            </Text>
          </Pressable>
          <RoundButton
            testID="story-delete"
            label="Delete story"
            icon="trash"
            onPress={askToDelete}
          />
        </View>
      )}
      {!author.own && (
        <KeyboardAvoidingView
          // Over the photo, which keeps its size.
          behavior="padding"
          // The keyboard covers the bottom inset, so there's no space for it.
          keyboardVerticalOffset={-insets.bottom}
          pointerEvents="box-none"
          style={styles.raised}
        >
          <View pointerEvents="box-none" style={[bottom, styles.reply]}>
            {canReply || isWriting ? (
              <StoryReply
                username={author.username}
                value={draft}
                isWriting={isWriting}
                isBehindDialog={isRecovering}
                onChange={onDraft}
                onWriting={setWriting}
                onSend={onReply}
              >
                {like}
              </StoryReply>
            ) : (
              like
            )}
          </View>
        </KeyboardAvoidingView>
      )}
      {open === "viewers" && (
        <StoryViewers id={id} onClose={() => setOpen(undefined)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  zones: { ...StyleSheet.absoluteFill, flexDirection: "row" },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: "#0006" },
  raised: { ...StyleSheet.absoluteFill, justifyContent: "flex-end" },
  // The buttons stay at the last line of a longer text.
  reply: { justifyContent: "flex-end", alignItems: "flex-end" },
  noLike: { width: 44, height: 44 },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    padding: 30,
  },
  message: { color: "white", fontSize: 16, textAlign: "center" },
  retry: { minHeight: 44, justifyContent: "center", paddingHorizontal: 16 },
  retryLabel: { color: "#aaa5ff", fontSize: 16, fontWeight: "700" },
  top: { width: "100%", maxWidth: 640, alignSelf: "center", gap: 8 },
  noBars: { height: 3 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  author: {
    flex: 1,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  // Readable on a bright photo.
  shadow: { textShadowColor: "#000c", textShadowRadius: 5 },
  name: { color: "white", fontSize: 16, fontWeight: "700" },
  age: { color: "white", fontSize: 13 },
  bottom: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    marginTop: "auto",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  viewers: {
    flexShrink: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: "#222226bc",
  },
  viewersLabel: {
    flexShrink: 1,
    color: "white",
    fontSize: 15,
    fontWeight: "600",
  },
});
