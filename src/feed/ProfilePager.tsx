import { useLoadUntil } from "@/use-load-until";
import { usePaginatedQuery } from "convex/react";
import { useIsFocused } from "expo-router";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FlatList, View, useWindowDimensions } from "react-native";
import { api } from "../../convex/_generated/api";
import { pagerItems } from "./pager";
import type { Post } from "./posts";

type Props = {
  authorId: string;
  /** The post that was tapped. */
  id: string;
  /** `isSelected` for the one that's open, not those next to it. */
  renderPost: (
    id: string,
    post: Post | undefined,
    isSelected: boolean,
  ) => ReactNode;
};

/** Swipes between one member's posts, following the open one by its ID. */
export function ProfilePager({ authorId, id, renderPost }: Props) {
  const posts = usePaginatedQuery(
    api.posts.byAuthor,
    { authorId },
    { initialNumItems: 30 },
  );
  const { width } = useWindowDimensions();
  const focused = useIsFocused();
  const list = useRef<FlatList>(null);
  const [selected, setSelected] = useState(id);
  const [last, setLast] = useState<number>();

  const position = posts.results.findIndex((post) => post.id === selected);
  if (position >= 0 && position !== last) setLast(position);
  useLoadUntil(posts, position < 0 && last === undefined, 30);

  const items = pagerItems<Post>(posts.results, selected, last);
  const index = items.findIndex((item) => item.id === selected);

  // Posts added or deleted before this one move it. Stay on it.
  const shown = useRef(index);
  useLayoutEffect(() => {
    if (shown.current === index) return;
    shown.current = index;
    list.current?.scrollToOffset({ offset: index * width, animated: false });
  }, [index, width]);

  return (
    <FlatList
      // A new width needs new offsets.
      key={width}
      ref={list}
      testID="profile-pager"
      data={items}
      horizontal
      pagingEnabled
      directionalLockEnabled
      bounces={false}
      showsHorizontalScrollIndicator={false}
      scrollEnabled={focused}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      initialScrollIndex={index}
      initialNumToRender={1}
      windowSize={3}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      getItemLayout={(_, i) => ({ length: width, offset: i * width, index: i })}
      keyExtractor={(item) => item.id}
      onMomentumScrollEnd={({ nativeEvent }) => {
        const next = Math.round(nativeEvent.contentOffset.x / width);
        if (!items[next]) return;
        shown.current = next;
        setSelected(items[next].id);
      }}
      onEndReached={() => {
        if (posts.status === "CanLoadMore") posts.loadMore(30);
      }}
      renderItem={({ item }) => (
        <View style={{ width }}>
          {renderPost(
            item.id,
            "author" in item ? item : undefined,
            item.id === selected,
          )}
        </View>
      )}
    />
  );
}
