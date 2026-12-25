# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Get started

1. Install dependencies

   ```bash
   npx @expo/agent-cli install
   ```

2. Set `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` in the ignored `.env.local` file using the Codexgram development instance. The mobile app only needs the publishable key. Never expose a secret key through an `EXPO_PUBLIC_` variable.

3. Start the app on the iOS simulator or replace `--ios` with `--android` for an emulator.

   ```bash
   npx @expo/agent-cli dev --ios --port 8082
   ```

## Clerk sign-in

The Google and Apple buttons use Clerk browser SSO. The development instance needs the Native API and both social connections enabled. The registered callbacks are `codexgram://sso-callback` for installed builds and `exp://127.0.0.1:8082/--/sso-callback` or the same URL on port 8081 for local Expo Go. When using another host or port, register its exact callback in the development instance before testing. Keep Expo Go callbacks out of production.

To check a session, sign in, close and reopen the app, and confirm the account screen returns. Sign out and open `/account` again. The sign-in screen should appear.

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
