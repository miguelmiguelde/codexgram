import { useOutbox } from "@/chat/Outbox";
import { useFeedSession } from "@/feed/FeedSession";
import type { Profile } from "@/feed/profiles";
import { useNotice } from "@/Notice";
import { MemberPhoto } from "@/photos/MemberPhoto";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../convex/_generated/api";
import { storyLifetime } from "../../convex/model/photos";
import { repliedStory } from "./replied-story";
import { RoundButton } from "./RoundButton";
import { useServerTime } from "./server-time";
import { StoryPage } from "./StoryPage";
import { useClockWatch } from "./use-clock-watch";
import { DraftWatch, useReplyDrafts } from "./use-reply-drafts";

type Story = NonNullable<
  FunctionReturnType<typeof api.stories.byAuthor>
>["stories"][number];

/** A backend from before it was told leaves it out. */
const endOf = ({ createdAt, expiresAt = createdAt + storyLifetime }: Story) =>
  expiresAt;

type Place = {
  /** Whose stories, as a position in `people`. */
  person: number;
  /** Unset until their stories are there. */
  story?: { id: string; createdAt: number };
  /** Came back from the next person, so their last story comes first. */
  isBack?: boolean;
  /** Changes when a story starts over. */
  round: number;
};

type Props = {
  /** Whose stories to start with. */
  first: string;
  people: readonly string[];
};

/** Goes through stories one by one, and from one member to the next. */
export function StoryViewer({ first, ...props }: Props) {
  // The row changes its order as stories are seen. This doesn't.
  const [people] = useState(props.people);
  const [start] = useState<Place>({ person: people.indexOf(first), round: 0 });
  const [place, setPlace] = useState(start);
  const [isPaused, setPaused] = useState(false);
  const { me } = useFeedSession();
  const canAsk = !!me?.hasStories;
  const idOf = (person: number) => people.at(person);
  const { person, story: at } = place;
  // Only until one of theirs was shown.
  const isBack = !at && !!place.isBack;
  const data = useQuery(
    api.stories.byAuthor,
    canAsk ? { authorId: idOf(person)! } : "skip",
  );
  const nextPerson = person + 1 < people.length ? idOf(person + 1) : undefined;
  // Asked for early, so there's no wait in between.
  const next = useQuery(
    api.stories.byAuthor,
    canAsk && nextPerson ? { authorId: nextPerson } : "skip",
  );

  // The server can be late to say that one is over.
  const time = useServerTime(
    [...(data?.stories ?? []), ...(next?.stories ?? [])].map(endOf),
  );
  // Until the server's time is sure, one that may be over is kept, but covered.
  const mayBeOn = (one: Story) => endOf(one) > time.earliest;
  // Once it's sure, one can still be in doubt, if the clock was set back after
  // it seemed to be over.
  const isDoubted = (one: Story) =>
    time.isSure && mayBeOn(one) && endOf(one) <= time.latest;
  const isLeft = (one: Story) => mayBeOn(one) && !isDoubted(one);

  const { drafts, write, lose, ...replies } = useReplyDrafts();
  const written = Object.values(drafts);
  const gone =
    data === undefined
      ? []
      : written.filter(
          (draft) =>
            draft.author.id === idOf(person) &&
            !data?.stories.some(
              (one) => one.id === draft.story.id && mayBeOn(one),
            ),
        );
  if (gone.length) lose(gone.map((draft) => draft.story.id));
  // While the member is asked about one, everything stays where it is.
  const isRecovering = replies.isRecovering || gone.length > 0;
  const elsewhere = new Set(
    written.map(({ author }) => author.id).filter((id) => id !== idOf(person)),
  );

  // The open one waits for the server, covered, so it can go on from where it
  // was. Without an answer the others don't wait for it, unless there's a text.
  const isKept = ({ id }: Story) =>
    id === at?.id && (!time.isLost || !!drafts[id]?.text.trim());
  const stories = (data?.stories ?? []).filter(
    (one) => isLeft(one) || (isDoubted(one) && isKept(one)),
  );

  let story = stories.find(({ id }) => id === at?.id);
  // Which one comes first depends on which are over.
  const isWaiting =
    !at &&
    (time.isSure
      ? !stories.length && !time.isLost && !!data?.stories.some(isDoubted)
      : stories.length > 0);
  if (!story && stories.length && !isWaiting && !isRecovering) {
    // The first time, or the one that was open is gone.
    story = at
      ? stories.find(({ createdAt }) => createdAt > at.createdAt)
      : isBack
        ? stories.at(-1)
        : (stories.find(({ seen }) => !seen) ?? stories[0]);
    if (story) {
      const { id, createdAt } = story;
      setPlace({ ...place, story: { id, createdAt } });
    }
  }
  const isCovered = !time.isSure || (!!story && isDoubted(story));
  const index = story ? stories.indexOf(story) : -1;

  const { reply } = useOutbox();
  const notify = useNotice();
  // Given the author, as the compiler takes `data!` in here to mean that it's
  // always there, and reads it while it still loads.
  function writeAbout(author: Profile, one: Story, text: string) {
    write({ story: repliedStory(one), author, text });
  }

  const isClosed = useRef(false);
  function close() {
    if (isClosed.current) return;
    isClosed.current = true;
    if (router.canGoBack()) router.back();
    else router.replace("/home");
  }
  function goTo({ id, createdAt }: Story) {
    setPlace({ person, story: { id, createdAt }, round: 0 });
  }
  function goToPerson(target: number, isBack = false) {
    if (target < 0 || target >= people.length) close();
    else setPlace({ person: target, isBack, round: 0 });
  }
  function goOn() {
    // A video can still report its end.
    if (isRecovering) return;
    const after = stories.at(index + 1);
    if (index + 1 < stories.length && after) goTo(after);
    else goToPerson(person + 1);
  }
  function goBack() {
    if (isRecovering) return;
    if (index > 0) goTo(stories[index - 1]);
    else if (person > 0) goToPerson(person - 1, true);
    // There's nothing before it, so it starts over.
    else setPlace({ ...place, round: place.round + 1 });
  }

  // Nothing's left of theirs: deleted, expired, or no longer to be seen.
  const isOver = data !== undefined && !story && !isWaiting;
  const isUnavailable = (me && !canAsk) || (isOver && place === start);
  const skip = useRef<() => void>(undefined);
  useEffect(() => {
    skip.current = () => goToPerson(person + (isBack ? -1 : 1), isBack);
  });
  useEffect(() => {
    if (isOver && !isUnavailable && !isRecovering) skip.current?.();
  }, [isOver, isUnavailable, isRecovering, person]);

  useClockWatch();

  const following = next?.stories.filter(isLeft);
  const upcoming =
    stories[index + 1] ??
    following?.find(({ seen }) => !seen) ??
    following?.[0];

  return (
    <View
      style={styles.page}
      accessibilityViewIsModal
      onAccessibilityEscape={close}
    >
      <StatusBar style="light" />
      {Array.from(elsewhere, (authorId) => (
        <DraftWatch
          key={authorId}
          authorId={authorId}
          drafts={written.filter(({ author }) => author.id === authorId)}
          onLost={lose}
        />
      ))}
      {story && upcoming && (
        // Loaded ahead, out of sight. For a video it's the first frame.
        <MemberPhoto
          key={upcoming.id}
          source={upcoming.photo}
          cachePolicy="memory"
          style={styles.upcoming}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      )}
      {story && data ? (
        <View
          testID="story"
          style={[styles.story, isCovered && { opacity: 0 }]}
          pointerEvents={isCovered ? "none" : "auto"}
          accessibilityElementsHidden={isCovered}
          importantForAccessibility={isCovered ? "no-hide-descendants" : "auto"}
        >
          <StoryPage
            key={`${story.id} ${place.round}`}
            author={data.author}
            story={story}
            index={index}
            count={stories.length}
            isPaused={isPaused}
            isCovered={isCovered}
            isRecovering={isRecovering}
            canReply={!!data.canReply}
            draft={drafts[story.id]?.text ?? ""}
            onDraft={(text) => writeAbout(data.author, story, text)}
            onReply={(text) => {
              // Before sending, which says so once it has arrived.
              notify("Sending reply…");
              void reply(data.author, repliedStory(story), text);
              writeAbout(data.author, story, "");
            }}
            onPause={setPaused}
            onNext={goOn}
            onPrevious={goBack}
            onClose={close}
          />
        </View>
      ) : null}
      {(!story || isCovered) && (
        <Waiting
          isUnavailable={!!isUnavailable || (isRecovering && !story)}
          onClose={close}
        />
      )}
    </View>
  );
}

function Waiting({
  isUnavailable,
  onClose,
}: {
  isUnavailable: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.waiting}>
      {isUnavailable ? (
        <Text testID="story-unavailable" style={styles.text}>
          This story is no longer available.
        </Text>
      ) : (
        <ActivityIndicator testID="story-loading" color="white" />
      )}
      <View
        style={{
          position: "absolute",
          top: insets.top + 22,
          right: insets.right + 12,
        }}
      >
        <RoundButton
          testID="story-close"
          label="Close story"
          icon="close"
          onPress={onClose}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "black" },
  upcoming: { ...StyleSheet.absoluteFill, opacity: 0 },
  story: { flex: 1 },
  waiting: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  text: { color: "white", fontSize: 16, textAlign: "center", margin: 30 },
});
