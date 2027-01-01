# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Get started

1. Install dependencies

   ```bash
   npx @expo/agent-cli install
   ```

2. Put these in the ignored `.env.local` file. The app checks them on launch and shows what's wrong instead of failing later.

   | Variable | Value |
   | --- | --- |
   | `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` | The publishable key of the Codexgram development instance |
   | `EXPO_PUBLIC_CONVEX_URL` | `https://<deployment>.convex.cloud` |
   | `EXPO_PUBLIC_CONVEX_SITE_URL` | `https://<deployment>.convex.site`, the same deployment. Photos load from here. |

   `npx convex dev` writes the two Convex addresses. Everything named `EXPO_PUBLIC_` ends up inside the app, so never put a secret in one.

   Release builds need all three as build-time environment variables, for example in an EAS environment, pointing at the production instances. They must use `https://`.

3. Start the app on the iOS simulator or replace `--ios` with `--android` for an emulator.

   ```bash
   npx @expo/agent-cli dev --ios --port 8082
   ```

## Clerk sign-in

The Google and Apple buttons use Clerk browser SSO. The development instance needs the Native API and both social connections enabled. The registered callbacks are `codexgram://sso-callback` for installed builds and `exp://127.0.0.1:8082/--/sso-callback` or the same URL on port 8081 for local Expo Go. When using another host or port, register its exact callback in the development instance before testing. Keep Expo Go callbacks out of production.

To check a session, sign in, close and reopen the app, and confirm the account screen returns. Sign out and open `/account` again. The sign-in screen should appear.

### Token template

Convex needs a Clerk JWT template named `convex` with these claims:

```json
{ "aud": "convex", "picture": "{{user.image_url}}" }
```

`picture` lets new members choose to use their sign-in picture. The backend reads it only from the signed token. Without the claim, the option doesn't appear and they start with an initial.

## Backend operations

- **Deploy the backend and app together.** Function arguments changed in this version, so an older app can't use the newer backend, or the reverse.
- **Pause uploads.** Set `PHOTO_UPLOADS_PAUSED` to `chat` or `all` in the Convex environment. Existing photos keep working. Remove it to resume.
- **Retire old photo links.** Versions before this one gave phones permanent Cloudinary links to posts and profile pictures. `npx convex run media:moveOldPhotos '{"before": <time in ms>}'` moves those files so the links stop working. Run it once, after everyone has updated. Photos stay visible while it runs. If it stops early or logs `Couldn't move`, run it again with the same time to finish. It changes files in Cloudinary, so export the database first.
- **Roll back.** New state is kept in separate tables, so the previous messaging version (`fab978e`) accepts the current data. That stops being true for photos once `moveOldPhotos` has run. Versions without message photos can't be restored after one has been sent. Versions from before several photos per message show only the first one, and leave the others behind when such a message is deleted. Pause uploads and fix forward instead.
- **Deleted messages.** One that's deleted for everyone, or by both members, is removed at once, and its photo is queued in `mediaDeletions` until Cloudinary confirms. Only IDs, the time and a digest stay, in `deletedMessages`, so a phone that sends it again can't bring it back, and a different message with the same client ID is refused. Messages deleted by one member are listed in `hiddenMessages`. A version from before message deletion ignores that table, so rolling back would show them again. Single photos work the same way: `hiddenPhotos` lists the ones deleted by one member, and `photoEdits` keeps what a message was sent as once a photo is gone for both. A photo's file is only removed when neither member can see it and nothing else uses it.
- **Several photos in one message.** A message holds up to 10, the number in `convex/model/photos.ts`, which the app and the backend share. The first is on the message itself and the others are in `messagePhotos`. A cancelled message has its finished uploads removed at once. If Cloudinary was moving one to its final address at that moment, its file is looked for there two minutes later. `openMoves` lists moves whose outcome was never learned. While there is one, the row in `mediaDeletions` stays and a sweep every half hour looks again, less and less often, down to once a day, until the file turns up and is deleted. The other address is then looked at once more right away, so its row doesn't wait another day. A sweep takes 100 rows at a time and goes on every 10 seconds until none is overdue. `deletionSweeps` holds the next batch, so only one sweep runs at a time. When Cloudinary fails to answer, that's tried again after a minute, up to an hour, however rarely the file is looked for by then. `deletionFailures` counts those times. In rows from before it, errors and looks were counted together and can't be told apart, so after many errors a late file there may only be looked for once a day. New errors are tried again after a minute there too. Cleanups and checks that began before this version noted no moves, so they're treated as open: a photo is only settled without a trace once it's in `trackedMoves`. The same goes for a deletion that's still failing where the photo was first uploaded, when nothing says how its move ended: both places it can have moved to are checked again. This happens by itself, with nothing to run. A few rows that stay are normal. The file of a photo that still exists is never deleted. Uploads nobody sent or cancelled, for example because the app was closed, are removed after a day. Each member can upload 30 photos an hour (`convex/model/limits.ts`), so three full messages. If Android closes the app while photos are being chosen, the message gets back its text and earlier photos from `chat-draft.json` in the app's private cache. That file only exists while the gallery or camera is open, or until the app next recovers it. What the choice is for, and whose it is, is kept both in the secure store and in `chat-choice.json`, because the secure store can report a write that never reached the disk. The file counts if they disagree. Every one of these files is read back after it's written, and the gallery doesn't open over a message that couldn't be kept in full. If another message was begun in that chat in the meantime, the older one is kept apart above the field, with a button to restore it. Two messages are never combined. Recovered messages are stored in `chat-recovered.json` until the chat has them, so they also survive the app being closed again. A new list is written to `chat-recovered-2.json`, and the next one to the first file again, so there's always a complete one. What was kept for the choice itself is only cleared after that, and until then the gallery doesn't open for another. If something that's finished with can't be deleted, its ID is noted in `chat-taken.json` and the secure store, so it isn't recovered again. Recoveries are shown one at a time: the next waits until the chat has the message, or the profile or post editor is closed. A photo from the camera is only recovered if it isn't in `camera-before.json`, which lists the files from before that very choice. Without that list, for example after an update, the member gets the message back and is asked to take the photo again, because the photos on the phone may be another member's. Drafts saved by earlier versions, which went by dates, are checked once: a photo without the `type` that the gallery and camera always give is left out and asked for again. Files this version wrote have `isChecked`. If something that was kept can't be read just then, nothing is recovered or cleared, and it's tried again. The photos Android hands over are kept first, because Android forgets them when the app closes. They go both to that choice's record and to `chat-handed-over.json`, with the account and choice they belong to, for the same reason. Both stay until the list of recovered messages is written and read back. Nothing new opens while one of these is still being written. If Android has photos that can't be read, which isn't the same as a gallery that was closed, that's kept too, and the member is asked to choose them again. The same goes for an answer without photos that doesn't say it was cancelled, and for photos whose files are gone. A photo for a post or profile that was recovered earlier isn't replaced by one that's missing. While it can't be read whose choice was interrupted, nothing is recovered and neither the gallery nor the camera opens, so they can't end up with another choice. If neither place can be written, nor the list of recovered messages, they're only in memory, and nothing is shown until one can. Photos chosen just before are lost if Android closes the app again before that, but the message and its earlier photos aren't. If the camera's photo can't be loaded, that's tried 6 times over about two minutes before the member is asked for it again, or not at all if the file isn't an image. Signing out removes these files, and lists the photos to delete by name in `cleanup-files.json` until that's done.
- **Saving a chat photo.** The arrow in the full-screen viewer adds the open photo to the phone's gallery after asking. A photo sent from this phone is saved from its own file, once the backend has answered for its thumbnail that it's still there, because the file outlives a deletion. Without an answer nothing is saved, and it can be tried again. Any other is requested again from `/chat-photos` with the member's token, so the backend refuses one that was deleted or isn't theirs, and is saved as WebP, up to 1440 pixels wide. It's only in the app's cache (`SavingPhotos`) until the gallery has it. What a closed app left there is deleted at the next launch or sign-out. iOS asks for permission to add photos, not to see them. Android asks only up to version 10. This needs `expo-media-library`, so a development build has to be built again after adding it. In an older one, only saving fails. Holding a photo of several in the chat opens a menu (`ActionMenu`, because Android's own dialog has room for three choices) that saves or deletes that photo or all of them. All of them are saved one after the other, and the time below the message shows how far it is, also after leaving the chat and coming back. What's being saved is kept in one place for every screen (`active-saves.ts`), so a photo is never saved twice at once: a tap on one that's on its way only says so, and saving all of them counts one that's being saved alone. Other photos and messages don't wait. Afterwards the member learns how many were saved and can try only the others again, except those that are no longer available. After three photos in a row without any answer from the server, the rest is left for that next try. Android has room for one dialog, so the app's own `Alert` (`src/alert.ts`) shows them one after the other, and none while the app is in the background. Use that one instead of React Native's.
- **Comment likes.** `commentLikes` has one row for each member who likes a comment, and `commentLikeCounts` how many there are. Both go when the comment or its post is deleted, in batches if there are many. A version from before them ignores both tables, so comments deleted after rolling back to it leave their rows behind. Nothing shows those.
- **Saved posts.** `savedPosts` has one row for each post a member keeps. Only that member can list them or learn that a post is saved, not even its author. They go when the post is deleted, in batches if there are many. Saving stores no photo. The app hides the bookmark, the airplane and the Saved tab while the backend doesn't know them (`saved` on a post, `sharesPosts` in `profiles.me`).
- **Shared posts.** A message that shares a post has a row in `sharedPosts` with the post's ID and nothing else. Its author, photo and caption are read from the post each time, so once that's deleted both sides see "Post unavailable". The message's own text is "Shared a post", which the inbox shows, and so does an app or backend from before shared posts. Such a backend leaves the row behind when it deletes the message. Nothing shows those. Sharing goes through the same `messages.send`, outbox and client IDs as other messages, so the same people can receive it, and a retry arrives once. For as long as the member is signed in and the app is open, the outbox remembers which posts arrived, so the same one goes to each person once. One that fails is listed above the conversations in Messages with the post's photo, author and caption, where it can be discarded, or sent again while both follow each other and the post still exists. Once a post is deleted, the app also drops the author, photo and caption it had for messages that weren't delivered.
- **Stories.** A story is a row in `stories` with a photo, which can be seen for 24 hours by its owner and whoever follows them at that moment. Every query checks that, and so does `/story-photos`, the only place that serves the photo: its ID doesn't work in `/photos`. Phones keep these photos in memory only. When the time is up, or the owner deletes it, the row and the photo go at once (`stories:expire`, scheduled when it's published) and the views in batches. If that run is lost, `stories:sweep` does it, every half hour. Phones are told when each story ends and stop showing it at that moment, or as they come back to the front, even if the server is late (`src/stories/server-time.ts`). They go by the server's clock, from the `Date` of an answer, and count on from there with `performance.now()`, which nobody can set. That stands still while the phone sleeps, so if it disagrees with the phone's clock after being away, the server is asked again, up to every 30 seconds. That time never goes back: a slow or old answer can't bring back a story that ended. Until it answers, the viewer covers the open story and doesn't move on, and Home leaves out those that may be over. "5m ago" on a story and in "Seen by" goes by the same time. The file goes through `mediaDeletions` like any other, and never if something else uses the photo. Each has the `clientId` the phone gave it, so trying again never makes a second one. `deletedStories` keeps that of a deleted story for the rest of its day. `storyViews` has one row for each member who saw it, and `storyViewCounts` how many there are. Only the owner is told. A member can have 30 at a time (`convex/model/photos.ts`), and uploads count towards the same hourly limit as others. Up to 10 photos can be shared at once, fewer if there's less room. Each becomes its own story: the phone uploads three side by side and publishes one after the other, in the order they were chosen (`src/stories/story-queue.ts`). One that fails holds up those after it until the member retries or skips it. Cancelling has `media:abandon` remove the uploads that are finished, and one that was under way goes after a day. A backend from before that keeps them all for a day. The row on Home looks at the 1,000 accounts followed last, and shows up to 200 with stories. The photo's `media` has the purpose "post", so an older backend accepts the data after a rollback. It shows no stories and removes none, and the sweep catches up once this version is back. The app only offers stories if `profiles.me` has `hasStories`.
- **Videos.** A post or story can have a video of up to 60 seconds and 100 MB instead of a photo. The app checks that before it uploads, and the backend again with Cloudinary before the video can be used (`convex/model/videoLimits.ts` has the numbers for both). Its file is in `codexgram/videos/`, and a row in `videos` is what tells its `media` from a photo. `videoPosts` lists the posts for the Videos tab. Cloudinary makes an MP4 and two first frames of it after the upload, and the phone asks `videos.verify` until they're there, for up to 15 minutes. `/videos` and `/story-videos` serve the MP4 in parts, by the same rules as photos. What's cancelled, refused or never published is deleted like a photo. `PHOTO_UPLOADS_PAUSED=all` pauses videos too. The app offers videos once the backend knows them (`hasVideos` in `profiles.me`). A backend from before videos can't serve them or delete their files, so pause and fix forward instead of rolling back after one has been published.
- **Only one video plays.** Whatever wants to play asks `src/video/playback.ts` first. The gallery, a preview and a story each come before the posts behind them, and everything stops while the app is in the background.
- **Interests.** A profile's interests are in `profileInterests`, with no row for a member who has none. The rules are in `convex/model/interests.ts`, which the app and the backend share. An app from before them leaves them as they are when it saves a profile, and this app hides them while the backend doesn't know them.
- **Editing a profile.** The app sends `profiles.update` only the fields the member changed, and the rest keep their latest values, so two phones don't undo each other's changes. `profiles.me` has `savesChanges` when the backend accepts that. An older backend needs the names and the bio every time, so it's sent the latest ones the app has.
- **Photos without a size.** An older photo can be stored without its width, its height or both. A post's `ratio` then has 1 in place of what's missing, and `measured` is false, so the app shows the whole photo in a square. With both stored, any shape is kept, however long. A backend from before `measured` doesn't say, so the app then treats a ratio that could be the pixels of one side the same way.
- **Watch bandwidth.** Photos pass through Convex, which checks who is asking. The story viewer also loads the next one ahead. The full-screen chat viewer also loads the photo on either side of the open one. The free plan includes 1 GB of outgoing data a month. A minute of video is about 12 MB each time it's watched to the end, and phones don't keep it, so about 80 such views use up a month. Phones keep posts and profile pictures until sign-out. Chat photos are only kept in memory and download again after a restart.

## Tests

`npm test` runs the backend and app tests. They need no network, account or device.

## Expo resources

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **src/app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **example** directory and create a blank **src/app** directory where you can start developing.

### Other setup steps

- To set up ESLint for linting, run `npx expo lint`, or follow our guide on ["Using ESLint and Prettier"](https://docs.expo.dev/guides/using-eslint/)
- If you'd like to set up unit testing, follow our guide on ["Unit Testing with Jest"](https://docs.expo.dev/develop/unit-testing/)
- Learn more about the TypeScript setup in this template in our guide on ["Using TypeScript"](https://docs.expo.dev/guides/typescript/)

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
