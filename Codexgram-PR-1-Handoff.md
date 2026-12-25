# Codexgram — Agent Handoff

## Current state

- **Repository** — `miguelmiguelde/codexgram`
- **Branch** — `auth-ui-design`
- **Pull request** — [#1](https://github.com/miguelmiguelde/codexgram/pull/1)
- **Status at pause** — Changes are saved locally, uncommitted and unpushed. The PR remains unmerged.
- **Phase** — UI-first, using mock data and session-local state. No backend implementation.
- **Last instruction** — The user paused work and requested a handoff only. Wait for authorization to resume code changes.

## Completed CodeRabbit fixes

| Finding | Implementation |
|---|---|
| Following count | Shared follow state updates the Profile count when following and unfollowing. |
| Outgoing chat avatar | Uses the current session user's avatar instead of Alex's hardcoded image. |
| Explore profile merging | Preserves existing posts and profile details when merging following metadata. |
| Comment menu positioning | Measures available overlay height and menu dimensions, then clamps placement above the keyboard. |
| Published post synchronization | One publication operation supplies Home, Explore and Profile with the same post ID. The Profile count updates automatically. |
| Hide Post | Removes posts from Home only, preserving Explore and Profile visibility. |
| Viewer identity | Shares session identity across Profile, own comments, chat and published posts. |
| Inverted chat alignment | Uses `flex-start` to anchor short conversations above the composer. |

Additional review feedback was addressed with local-preview messaging in Chat and session-specific wording in Edit Profile.

## Modified files

All ten files contain uncommitted changes.

```text
src/account/EditProfile.tsx
src/account/gallery.ts
src/app/(tabs)/account.tsx
src/app/(tabs)/explore.tsx
src/app/(tabs)/home.tsx
src/app/chat.tsx
src/app/post/[id].tsx
src/explore/discovery.ts
src/feed/CommentRow.tsx
src/feed/FeedSession.tsx
```

## Tests already run

| Test | iOS | Android |
|---|---|---|
| Follow/unfollow count 389 → 390 → 389 | Passed | Passed |
| Outgoing avatar | Passed | Pending |
| Comment menu with keyboard open | Passed | Passed |
| Edit action from menu | Passed | Passed |
| Publish from Profile | Pending | Passed |
| Published post visible across all three screens | Pending | Passed |
| Shared like state on published post | Pending | Passed |
| Hide Post preserves Profile and Explore | Pending | Passed |

- **TypeScript** passed before the final username fallback adjustment.
- **Lint** passed before the final username fallback adjustment.
- **Git diff whitespace check** passed.
- **Explore metadata merge regression test** passed, including case-insensitive usernames, preservation of Maya's two posts and metadata-only profiles.

## Unfinished work and known issues

- The second iOS XCTest run was interrupted at the user's request. Treat its results as unverified.
- Publishing from Home and Explore still needs complete device verification.
- Android outgoing chat avatar verification remains unfinished.
- Verify the lowest visible reply's menu on iOS with the keyboard open.
- Verify profile edits propagate consistently across chat, comments and published posts.
- Signed-in users without a Clerk username now fall back to a sanitized first name. Review this behavior against the intended mock identity.
- Review the new local-preview wording for consistency with the existing design.
- Android testing used a temporary mock-authenticated fixture with a simulated image picker. The interrupted second iOS test also used that fixture.
- Expo Go smoke checks have previously been inconclusive because the project includes development-client dependencies.

## Exact next steps when work resumes

1. Review the existing changes before editing anything.

   ```bash
   git status -sb
   git diff --stat
   git diff
   ```

2. Re-read CodeRabbit's five inline findings and additional review summary on [PR #1](https://github.com/miguelmiguelde/codexgram/pull/1).

3. Resume the interrupted device tests. Check whether Metro ports `8082` and `8097` are still active before restarting anything. The following temporary resources were outside the repository and may need to be recreated.

   ```text
   /tmp/CGMediaTests/
   /tmp/reviewfixture
   /tmp/cg-likes.Flfr3O/
   /tmp/pr-discovery.cjs
   /tmp/cg-sdk/env.sh
   /tmp/cgreal.sh
   ```

4. Publish separately from Home, Explore and Profile on both platforms. Confirm each of the following.

   - Identical post IDs across all three screens.
   - Correct post count increments.
   - Shared likes and comments.
   - Working Post Details and media viewer.
   - Hide Post affects Home only.

5. Complete chat avatar, profile identity and keyboard menu regression testing.

6. Run final validation from the project root. The discovery test requires the temporary script listed above.

   ```bash
   npx @expo/agent-cli typecheck
   npx @expo/agent-cli lint
   node /tmp/pr-discovery.cjs
   git diff --check
   npx @expo/agent-cli smoke --ios
   npx @expo/agent-cli smoke --android
   ```

7. Review the final diff and report any remaining limitations.

## Defer until backend integration

- Persistent follows, posts, likes and comments.
- Real message delivery and conversation persistence.
- Server-enforced username uniqueness.
- Durable profile updates and avatar uploads.
- Cross-device synchronization and authorization.

## Scope and design constraints

Keep the existing typography, colors, spacing, navigation and mock data. Follow `AGENTS.md`, consult Expo SDK documentation before modifying native APIs, and avoid unrelated features. Do not commit, push or merge without explicit authorization.
