import { Author } from "@/explore/Author";
import { useContacts } from "@/chat/use-contacts";
import { router } from "expo-router";
import { ActivityIndicator, FlatList, StyleSheet, Text } from "react-native";

export default function NewMessage() {
  const people = useContacts();
  if (!people)
    return <ActivityIndicator color="#0a74ff" style={styles.page} />;
  return (
    <FlatList
      style={styles.page}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 32 }}
      data={people}
      keyExtractor={(person) => person.id}
      renderItem={({ item }) => (
        <Author
          testID={`contact-${item.id}`}
          profile={item}
          label={`Message ${item.username}`}
          // Back from the chat goes to Messages, not here.
          onSelect={({ id }) =>
            router.replace({ pathname: "/chat/[id]", params: { id } })
          }
        />
      )}
      ListEmptyComponent={
        <Text style={styles.empty}>
          No one to message yet. People appear here once you both follow each
          other.
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "white" },
  empty: {
    fontSize: 16,
    lineHeight: 22,
    color: "#606475",
    textAlign: "center",
    margin: 24,
  },
});
