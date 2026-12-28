# Codexgram — MVP roadmap

**Status** — Social core connected to Convex. Photo posts, likes, comments, follows, profiles, people search and direct messages use live data. Messages can carry up to 10 photos, which only the two members can open. Either member can delete a message, or one of its photos, for themselves, and its sender for both. Activity is still a placeholder. Group chats are not built.

### Progress notes

- **Setup needed** — Clerk needs a JWT template named `convex` with the claims `aud: "convex"` and `picture: "{{user.image_url}}"`. It exists on the development instance only, and still needs the `picture` claim. The three `CLOUDINARY_*` variables are set and verified on the development deployment. `CLERK_JWT_ISSUER_DOMAIN` is set on the development deployment only.
- **Profiles** — New members confirm their username, display name and picture before anything is visible to others.
- **Comments** — One level of replies, plus editing, matching the built UI instead of the flat list in Phase 6.
- **Explore topics** — Removed because posts have no topic data.
- **Media privacy** — Phones load photos through the backend, which checks the member's sign-in every time, so a copied address opens nothing. Chat photos also require being in that chat, and are never saved to disk. Links handed out by earlier versions work until `moveOldPhotos` is run (see README.md).
- **Web** — The photo endpoints send no CORS headers, because web is outside v1.
- **Not started from Phases 4 to 6** — Video, camera capture, follower and following lists, and the activity screen.

Build a simple mobile app where friends and peers can catch up through photos, short videos, comments, and private conversations. The first beta serves up to 20 regular testers. Success means two people can join, find each other, follow, publish, interact, and exchange messages on real Android devices.

## Release boundaries

- **Platforms** — Build for Android and iOS. Test Android first with Google sign-in and check iOS in the simulator. Keep Apple sign-in in scope, deferring any setup that requires paid membership. TestFlight is deferred.
- **Access** — Distribute to testers initially. Anyone with the app can sign in. There is no invite code or email allowlist. Posts and profiles are visible to all signed-in members except where blocking applies.
- **Budget** — Free tiers only, including distribution. No automatic billing upgrades. Protect ordinary browsing and messaging when media usage approaches a limit.
- **Design** — Modern, minimal, and mobile-first. Use four native tabs in order — Home, Messages, Explore, Profile. Creation opens from Home and Profile.
- **Outside v1** — Web, private accounts, follow requests, Stories, a dedicated Reels feed, live streaming, carousels, reposts, post sharing, AI recommendations, group chats, DM attachments, read receipts, typing indicators, push notifications, and monetization.

## Technical decisions

| Area | Decision | Responsibility |
| --- | --- | --- |
| Mobile | Expo 58.1.5, React Native 0.88.2, React 19.3.0, TypeScript | Shared Android and iOS application |
| Navigation | Expo Router 58.1.2 with native tabs | Routes, screen stacks, and modals |
| Styling | NativeWind | Shared visual system and screen styling |
| Identity | Clerk | Google and Apple sign-in, identity, sessions, and logout |
| Backend | Convex | Authorization, app records, queries, mutations, real-time subscriptions, and cleanup jobs |
| Media | Cloudinary Free | Photo and video storage, processing, thumbnails, and delivery |

The installed versions above were observed during planning. Confirm them again before implementation. Select compatible versions of NativeWind, Clerk, Convex, and media packages after checking current documentation.

The client handles presentation, device permissions, local previews, and pending actions. Convex derives the acting member from Clerk, enforces permissions, and owns the published state. Cloudinary holds the media files. Only the backend can authorize uploads, verify processing, and request deletion. Keep provider secrets out of the mobile bundle.

## Data model

Use stable IDs for relationships, with creation and update times where relevant. The table describes logical records. Confirm indexes against the actual queries before building each feature.

| Record | Core fields and constraints |
| --- | --- |
| Profile | Unique Clerk identity, unique normalized username, required display name, optional avatar reference and bio |
| Follow | Follower and followed profile, unique directed pair, no self-follow |
| Post | Author, media reference, photo or video, optional caption, publication status and time |
| Media | Owner, provider asset ID, type, dimensions, video duration, processing state, upload request ID |
| Like | Member and post, unique pair |
| Comment | Author, post, nonempty text, creation time |
| Conversation | Unique unordered pair of members and latest message reference |
| Message | Conversation, sender, nonempty text, send time, client request ID for duplicate prevention |
| Read position | Conversation, member, last read message, private to that member |
| Activity | Recipient, actor, event type, related record, time and read state |
| Block | Blocking member and blocked member, unique directed pair |
| Report | Reporter, target type and ID, reason, submission time and review status |

## Implementation phases

Work through the phases in order. Check off a task only after verifying its behavior. Record blockers and any changed decisions in this file. Keep work that depends on paid services explicitly deferred.

### Phase 0 — Prepare the project

- [ ] Read AGENTS.md and review existing local changes before editing. Preserve unrelated work.
- [ ] Run the approved Expo skills setup with `npx @expo/agent-cli agents:setup` and read the Expo overview skill.
- [ ] Use `npx @expo/agent-cli docs:search <query>` for relevant SDK APIs. Follow the repository fallback instructions if documentation is missing.
- [ ] Verify the installed versions, native tab support, styling compatibility, authentication redirects, media modules, and development build requirements.
- [ ] Use the Expo agent CLI for package installation, status checks, and skills synchronization as dependencies change.
- [ ] Separate development and beta data and credentials. Document required environment variables without storing secrets in the repo.
- [ ] Verify the baseline app starts and record existing check failures before feature work.

### Phase 1 — Design system and navigation

- [ ] Configure NativeWind and define shared color, typography, spacing, and appearance choices.
- [ ] Build reusable controls, avatars, loading indicators, empty states, and retry messages.
- [ ] Set up the four native tabs, nested screens, composer modal, and comment sheet. Keep routes in `src/app/` and supporting code outside it.
- [ ] Verify safe areas, keyboard behavior, back navigation, readable text scaling, screen reader labels, and touch targets on both platforms.

### Phase 2 — Authentication and onboarding

- [ ] Integrate Clerk and Convex. Create the minimum profile schema and authenticated operations needed for onboarding.
- [ ] Show Google sign-in to signed-out users. Enable Apple only when credentials and an end-to-end test are available.
- [ ] Support cancellation, provider errors, session restoration, protected routes, and logout. Clear user-specific cached content on logout.
- [ ] On first sign-in, show one setup screen. Require a unique username and display name, prefill the name when available, and offer an optional avatar and bio.
- [ ] Resume incomplete setup after interruption. Send completed profiles to Home, including returning users.
- [ ] Verify repeated sign-in creates no duplicate profile and concurrent username claims cannot both succeed.

### Phase 3 — Convex data and authorization

- [ ] Complete the schema and indexes for profile lookup, feeds, relationships, activity, and private conversations.
- [ ] Validate all writes server-side. Enforce ownership, membership, uniqueness, blocking, and mutual-follow rules independently of the UI.
- [ ] Use paginated queries for growing lists and live subscriptions for active views. Avoid loading entire collections on the client.
- [ ] Add duplicate protection for retried operations, rate limits for repeated actions, and consistent errors the client can display.
- [ ] Test signed-out requests, forged ownership, unauthorized conversation access, and duplicate submissions.

### Phase 4 — Profiles and following

- [ ] Show avatar, display name, username, bio, follower and following counts, and a grid of published posts.
- [ ] Let members edit their own profiles. Reuse the media flow from Phase 5 for avatar uploads.
- [ ] Open follower and following lists, other members' profiles, and individual posts.
- [ ] Implement instant follow and unfollow with rollback on failure. Keep counts and button state consistent across screens.
- [ ] Verify self-follow, duplicate follows, and edits to another member's profile are rejected.

### Phase 5 — Media and publishing

- [ ] Verify Cloudinary Free supports the required upload, processing, and restricted delivery behavior. Test access while signed out and after a block. Resolve any privacy gap before real uploads.
- [ ] Place a plus button in the top-right corner of both Home and Profile. Both open the same composer.
- [ ] Support library selection, taking a photo, and recording a video. Request permissions when needed and keep unaffected options available after denial.
- [ ] Allow one photo or one video up to 60 seconds. Validate imported and captured media, provide a preview and optional caption, and explain rejected files.
- [ ] On Share, return to Home immediately. Show progress, processing, and same-session retry. Keep incomplete posts out of published feeds.
- [ ] Authorize uploads in Convex and upload files directly to Cloudinary. Verify ownership and provider metadata before publishing. Repeated completion events must publish only once.
- [ ] Support owner-only deletion. Hide deleted posts immediately, remove dependent likes, comments, and activity, and retry failed media cleanup safely.
- [ ] Test permission denial, canceled selection, oversized files, the 60-second boundary, interrupted uploads, duplicate retries, and orphan cleanup.

### Phase 6 — Home and engagement

- [ ] Show the member's posts and followed accounts' posts newest first.
- [ ] Only when that feed is empty, show labeled recent suggestions with Follow buttons. If no posts exist, suggest accounts. If no other members exist, offer to create the first post.
- [ ] Autoplay only the most visible video, muted. Allow sound on request and pause when offscreen, leaving the tab, or backgrounding the app.
- [ ] Implement like and unlike with immediate feedback and rollback on failure.
- [ ] Open flat comments in a bottom sheet, oldest first. Allow text comments and deletion of one's own comments.
- [ ] Add a Home activity screen for new follows, likes, and comments. Suppress stale links to deleted or inaccessible content.
- [ ] Verify feed ordering, pagination, first-use states, and live changes from another device.

### Phase 7 — Explore

- [ ] Show a newest-first grid of published media with video thumbnails.
- [ ] Search accounts by username or display name. Support loading, no matches, and retry states.
- [ ] Open posts and profiles from results. Exclude blocked accounts and content throughout discovery.

### Phase 8 — Direct messages

- [ ] Show a conversation inbox with latest message previews, unread counts, and a Messages tab badge.
- [ ] Let mutual followers open a single shared one-to-one conversation from a profile.
- [ ] Deliver live text messages with stable ordering, pagination, failed-send indicators, and retry without duplication.
- [ ] Keep read positions private. Clear unread counts when the recipient reads messages.
- [ ] After an unfollow, keep history readable and disable sending for both people. Resume sending when mutual following returns.
- [ ] Recheck permissions on every send. Test simultaneous conversation creation and an unfollow during a pending send.

### Phase 9 — Safety and privacy

- [ ] Support blocking and unblocking. Hide both accounts from one another and stop messaging immediately.
- [ ] Apply blocking to direct lookups, feeds, discovery, interactions, activity, and conversations. Test both directions.
- [ ] Support reporting accounts and content through a private queue for manual owner review. Verify ordinary members cannot read reports.
- [ ] Review rate limits, credentials, media access, and logging. Never log message bodies, tokens, secrets, or personal profile details.
- [ ] Resolve account deletion, retention, and moderation response procedures before broader distribution.

### Phase 10 — Reliability, cost, and performance

- [ ] Optimize long lists, thumbnails, video loading, media caching, and live query lifetimes.
- [ ] Handle slow connections, temporary outages, expired sessions, and failed writes without showing false success.
- [ ] Monitor provider usage, failed uploads, processing delays, failed sends, crashes, and cleanup failures using free tools.
- [ ] Verify current quotas and define warning thresholds using measured beta usage. Disable autoplay near delivery limits, then pause new uploads before exhausting capacity. Explain restrictions in the UI.
- [ ] Exercise quota controls and provider failure paths without incurring charges. Confirm existing content and messages remain available wherever service limits allow.

### Phase 11 — Beta acceptance and delivery

- [ ] Run `npx @expo/agent-cli typecheck` and `npx @expo/agent-cli lint`. Address failures introduced by the implementation.
- [ ] Run Expo agent CLI smoke checks for Android and iOS and inspect their screenshots. Record unavailable environments and untested behavior.
- [ ] Use two real Android accounts to test sign-in, onboarding, discovery, following, publishing, engagement, DMs, unfollowing, blocking, reporting, and logout.
- [ ] Use a third account to verify private conversation isolation. Confirm deleted content disappears across devices and media cleanup completes.
- [ ] Test camera and microphone permissions on physical hardware. Check keyboard, safe areas, accessibility, and video playback on representative screens.
- [ ] Distribute an Android beta through a free channel to up to 20 testers. Monitor usage and failures before expanding.
- [ ] Record the tested build, known limitations, and deferred Apple checks. Keep iOS simulator validation separate from physical-device and TestFlight readiness.

## Assumptions to revisit if needed

- English only, system light and dark appearance, and no fixed launch deadline or required CI/CD pipeline.
- Usernames are editable and case-insensitively unique. Profiles include a post grid and follower lists.
- Blocking removes both follows and hides the conversation. Unblocking does not recreate follows. Ordinary unfollowing leaves history visible.
- The app is online-first. In-session retry is sufficient for v1. Pending uploads need not survive a restart.
- The project owner reviews reports privately. A dedicated staff dashboard is outside the initial beta.

## Open risks and references

| Risk | Decision or check needed |
| --- | --- |
| Apple credentials and distribution | Check [Apple membership requirements](https://developer.apple.com/programs/whats-included/) before enabling Apple sign-in or TestFlight. No paid enrollment is authorized. |
| Video delivery costs | [Cloudinary Free](https://cloudinary.com/pricing) listed 25 monthly credits at planning time. Measure storage, transformations, and playback before setting file-size and usage limits. |
| Media privacy | Verify protected delivery, URL lifetime, cache behavior, and revocation after deletion or blocking. Do not silently switch to public assets. |
| Backend limits | Recheck [Convex Free limits](https://www.convex.dev/pricing) for database use, subscriptions, and egress across environments. |
| SDK compatibility | Verify exact package versions against SDK 58 and test native tabs, NativeWind, camera capture, playback, and authentication redirects together. |
| Beta access | Distribution to testers does not enforce membership. Revisit access controls if the build spreads beyond the intended group. |
| Moderation and retention | Decide who handles reports, how long records are kept, and what happens to shared chat history after account deletion. |
