import { NativeTabs } from "expo-router/native-tabs";
import { StatusBar } from "expo-status-bar";

export const unstable_settings = { initialRouteName: "home" };

const selected = "#5954ff";
const inactive = "#1c1b29";

export default function FeedTabs() {
  return (
    <>
      <StatusBar style="dark" />
      <NativeTabs
        tintColor={selected}
        iconColor={{ default: inactive, selected }}
        labelStyle={{
          default: { color: inactive },
          selected: { color: selected, fontWeight: "600" },
        }}
        backgroundColor="white"
        indicatorColor="#eeedff"
        labelVisibilityMode="labeled"
        disableTransparentOnScrollEdge
      >
        <NativeTabs.Trigger name="home" testID="tab-home" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: "house", selected: "house.fill" }}
            md="home"
          />
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="messages" testID="tab-messages">
          <NativeTabs.Trigger.Icon
            sf={{ default: "bubble.left", selected: "bubble.left.fill" }}
            md="chat"
          />
          <NativeTabs.Trigger.Label>Messages</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="explore" testID="tab-explore">
          <NativeTabs.Trigger.Icon sf="safari" md="explore" />
          <NativeTabs.Trigger.Label>Explore</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="account" testID="tab-account">
          <NativeTabs.Trigger.Icon
            sf={{ default: "person", selected: "person.fill" }}
            md="person"
          />
          <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </>
  );
}
