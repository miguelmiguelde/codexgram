// @vitest-environment happy-dom
import { act } from "react";
// @ts-expect-error The app itself has no use for its types.
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { phone, resetPhone } from "./phone";

const ana = "a0a0a0a0a0a0a0a0a0";
const ben = "b0b0b0b0b0b0b0b0b0";
const day = 24 * 60 * 60 * 1000;

type Listener = (value: never) => void;
/** Android's side of notifications, and what the member set there. */
const os = vi.hoisted(() => ({
  granted: true,
  /** What the member answers when asked. */
  answer: true,
  channels: new Map<string, { importance: number }>(),
  device: "fcm-1",
  asked: 0,
  deleted: 0,
  /** Whether the package gives Expo new tokens by itself, also after a restart. */
  automatic: false,
  /** Whether asking for Expo's token turns that on, whatever it's asked with. */
  insists: false,
  /** What happened, in order. */
  log: [] as string[],
  /** Replaces what a step does, such as to fail or to hang. */
  steps: {} as Record<string, (() => Promise<unknown>) | undefined>,
  tray: [] as { request: { identifier: string; content: { data: unknown } } }[],
  response: null as object | null,
  handler: undefined as
    | { handleNotification: (one: object) => Promise<{ shouldShowBanner: boolean; shouldShowList: boolean; shouldPlaySound: boolean }> }
    | undefined,
  onToken: new Set<Listener>(),
  onState: new Set<Listener>(),
  state: "active",
  redraw: () => {},
  hasPackage: true,
}));
vi.mock("@/notifications/native", () => {
  const package_ = {
    AndroidImportance: { NONE: 2, HIGH: 6 },
    AndroidNotificationVisibility: { PRIVATE: 2 },
    setNotificationHandler: (handler: typeof os.handler) =>
      void (os.handler = handler),
    setNotificationChannelAsync: vi.fn(
      async (id: string, channel: { importance: number }) => {
        await os.steps.channel?.();
        // Android keeps what the member changed.
        if (!os.channels.has(id)) os.channels.set(id, channel);
      },
    ),
    getNotificationChannelAsync: async (id: string) => {
      await os.steps.lookup?.();
      return os.channels.get(id) ?? null;
    },
    getPermissionsAsync: async () => {
      await os.steps.permissions?.();
      return { granted: os.granted };
    },
    requestPermissionsAsync: async () => {
      os.asked++;
      os.granted = os.answer;
    },
    setAutoServerRegistrationEnabledAsync: async (isOn: boolean) => {
      await os.steps.automatic?.();
      os.automatic = isOn;
    },
    getExpoPushTokenAsync: vi.fn(
      async ({
        devicePushToken,
        baseUrl,
      }: {
        devicePushToken: { data: string };
        baseUrl?: string;
      }) => {
        await os.steps.expo?.();
        // As the real one does, last of all.
        if (!baseUrl || os.insists) os.automatic = true;
        return { data: `ExponentPushToken[${devicePushToken.data}]` };
      },
    ),
    unregisterForNotificationsAsync: async () => {
      os.log.push("leave");
      await os.steps.leave?.();
      os.deleted++;
    },
    dismissAllNotificationsAsync: async () => {
      os.log.push("empty tray");
      await os.steps.tray?.();
      os.tray = [];
    },
    getPresentedNotificationsAsync: async () => os.tray,
    dismissNotificationAsync: async (identifier: string) =>
      void (os.tray = os.tray.filter(
        (one) => one.request.identifier !== identifier,
      )),
    addPushTokenListener: (listener: Listener) => {
      os.onToken.add(listener);
      return { remove: () => void os.onToken.delete(listener) };
    },
    useLastNotificationResponse: () => os.response,
    clearLastNotificationResponse: () => void (os.response = null),
  };
  return {
    get notifications() {
      return os.hasPackage ? package_ : null;
    },
    fetchDeviceToken: async () => {
      os.log.push("token");
      await os.steps.token?.();
      const token = { type: "android", data: os.device };
      // As the real one does.
      for (const listener of os.onToken) listener(token as never);
      return token.data;
    },
  };
});
const openSettings = vi.fn(async () => {});
vi.mock("react-native", async () => ({
  ...(await import("./react-native")).reactNative({
    alert: () => {},
    os: "android",
    appState: {
      get currentState() {
        return os.state;
      },
      addEventListener: (_: string, listener: Listener) => {
        os.onState.add(listener);
        return { remove: () => void os.onState.delete(listener) };
      },
    },
  }),
  Linking: { openSettings: () => openSettings() },
}));
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("@/config", () => ({ config: { convexUrl: "https://test" } }));
let path = "/home";
const navigate = vi.hoisted(() => vi.fn());
vi.mock("expo-router", () => ({
  usePathname: () => path,
  router: { navigate },
}));
type Sent = {
  token: string;
  secret: string;
  generation: number;
  retired: string[];
};
const register = vi.fn(async (_: Sent) => true);
vi.mock("convex/react", () => ({ useMutation: () => register }));
let me: { id: string; hasPush?: true } | undefined;
vi.mock("@/feed/FeedSession", () => ({ useFeedSession: () => ({ me }) }));
let session = { userId: "u-ana", signal: new AbortController().signal };
vi.mock("@/session/ConvexSession", () => ({ useSessionState: () => session }));

let root: { render: (node: unknown) => void; unmount: () => void };
let device: typeof import("@/notifications/device");
let Push: typeof import("@/notifications/PushNotifications").PushNotifications;
let Row: typeof import("@/notifications/NotificationsRow").NotificationsRow;
/** What the server was asked to forget, and whether it can be reached. */
let forgotten: string[] = [];
let isOnline = true;

/** Loading every module again stands for a restart of the app. */
async function restart() {
  vi.resetModules();
  os.onToken.clear();
  os.onState.clear();
  device = await import("@/notifications/device");
  Push = (await import("@/notifications/PushNotifications")).PushNotifications;
  Row = (await import("@/notifications/NotificationsRow")).NotificationsRow;
}
const settle = () => act(async () => void (await new Promise((yes) => setTimeout(yes, 15))));
const draw = async () => {
  await act(async () => root.render(<Push />));
  await settle();
};
const comeBack = async () => {
  os.state = "active";
  for (const listener of [...os.onState]) listener("active" as never);
  await settle();
};
const notice = (chat: unknown, to: unknown = ana, identifier = "n1") => ({
  request: { identifier, content: { data: { chat, to } } },
});
const shows = async (one: object) =>
  (await os.handler!.handleNotification(one)).shouldShowBanner;

beforeEach(async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  resetPhone();
  Object.assign(os, {
    granted: true,
    answer: true,
    device: "fcm-1",
    asked: 0,
    deleted: 0,
    automatic: false,
    insists: false,
    log: [],
    steps: {},
    tray: [],
    response: null,
    state: "active",
    hasPackage: true,
  });
  os.channels.clear();
  // Not the first launch, when it isn't known who was here before.
  phone.secure.set("push-device", '{"old":[]}');
  path = "/home";
  me = { id: ana, hasPush: true };
  session = { userId: "u-ana", signal: new AbortController().signal };
  forgotten = [];
  isOnline = true;
  register.mockReset().mockResolvedValue(true);
  navigate.mockReset();
  openSettings.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://test/api/mutation");
    os.log.push("forget");
    await os.steps.server?.();
    if (!isOnline) throw new Error("offline");
    const { path, args } = JSON.parse(init.body as string);
    expect(path).toBe("push:forget");
    forgotten.push(args.secret);
    return Response.json({ status: "success" });
  });
  root = createRoot(document.createElement("div"));
  await restart();
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("registering this phone", () => {
  test("happens once, though Android repeats the token", async () => {
    await draw();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0][0].token).toBe("ExponentPushToken[fcm-1]");
    await comeBack();
    expect(register).toHaveBeenCalledTimes(1);
  });

  test("the channel keeps what's in it off the lock screen", async () => {
    await draw();
    expect(os.channels.get("messages")).toMatchObject({
      lockscreenVisibility: 2,
      importance: 6,
    });
  });

  test("again after a day, a restart or a new token, as the same phone", async () => {
    await draw();
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + day + 1);
    await comeBack();
    expect(register).toHaveBeenCalledTimes(2);
    now.mockRestore();
    await restart();
    await draw();
    expect(register).toHaveBeenCalledTimes(3);
    os.device = "fcm-2";
    for (const listener of [...os.onToken])
      listener({ type: "android", data: "fcm-2" } as never);
    await settle();
    expect(register).toHaveBeenCalledTimes(4);
    expect(register.mock.calls[3][0].token).toBe("ExponentPushToken[fcm-2]");
    expect(new Set(register.mock.calls.map(([{ secret }]) => secret)).size).toBe(1);
    // Counted across restarts, so the server knows which is the latest.
    expect(register.mock.calls.map(([{ generation }]) => generation)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  test("a secret that the server ended is replaced, as the member is still here", async () => {
    register.mockResolvedValueOnce(false);
    // Without Android repeating the token, which would also try again.
    os.steps.token = async () => os.onToken.clear();
    await draw();
    const [[first], [second]] = register.mock.calls;
    expect(second.secret).not.toBe(first.secret);
    expect(second.generation).toBe(1);
    // In case the server still has the phone under it.
    expect(second.retired).toEqual([first.secret]);
    expect(device.getStatus()).toBe("on");
  });

  test("a server that refuses every secret isn't asked forever", async () => {
    register.mockResolvedValue(false);
    await draw();
    // Android's repeated token gives it one more attempt.
    expect(register.mock.calls.length).toBeLessThanOrEqual(4);
    expect(device.getStatus()).toBe("failed");
  });

  test("a failure is tried again when the app comes back", async () => {
    register.mockRejectedValueOnce(new Error("offline"));
    await draw();
    await comeBack();
    expect(register).toHaveBeenCalledTimes(2);
  });

  test.each([
    ["a backend from before notifications", () => void (me = { id: ana })],
    ["an older app without the package", () => void (os.hasPackage = false)],
    ["a member without a profile yet", () => void (me = undefined)],
  ])("%s: nothing is asked or sent", async (_, change) => {
    change();
    path = "/messages";
    await draw();
    await device.endOthers(null);
    expect(register).not.toHaveBeenCalled();
    expect(os.asked).toBe(0);
    expect(forgotten).toEqual([]);
  });
});

describe("the phone's settings", () => {
  test("Android asks on a screen about messages, once", async () => {
    os.granted = os.answer = false;
    await draw();
    expect(os.asked).toBe(0);
    path = "/messages";
    await draw();
    expect(os.asked).toBe(1);
    expect(register).not.toHaveBeenCalled();
    await restart();
    path = `/chat/${ben}`;
    await draw();
    expect(os.asked).toBe(1);
  });

  test("allowing it registers the phone right away", async () => {
    os.granted = false;
    path = "/messages";
    await draw();
    expect(register).toHaveBeenCalledTimes(1);
    expect(device.getStatus()).toBe("on");
  });

  test.each([
    ["turned off", () => void (os.granted = false)],
    [
      "turned off for messages",
      () => void os.channels.set("messages", { importance: 2 }),
    ],
  ])("once %s, the server forgets the phone until it's on again", async (_, off) => {
    await draw();
    const { secret } = register.mock.calls[0][0];
    off();
    await comeBack();
    expect(forgotten).toEqual([secret]);
    os.granted = true;
    os.channels.clear();
    await comeBack();
    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.calls[1][0].secret).not.toBe(secret);
  });

  describe("the row in Settings", () => {
    /** As in the app, next to what registers the phone. */
    const row = async () => {
      const page = document.createElement("div");
      root = createRoot(page);
      await act(async () =>
        root.render(
          <>
            <Push />
            <Row scale={1} color="" disabled={false} style={{}} labelStyle={{}} />
          </>,
        ),
      );
      await settle();
      return {
        page,
        async tap() {
          act(() =>
            (page.querySelector("[data-testid=settings-notifications]") as HTMLElement).click(),
          );
          await settle();
        },
      };
    };

    test("opens the phone's settings if it's on", async () => {
      const { page, tap } = await row();
      expect(page.textContent).toContain("On");
      await tap();
      expect(openSettings).toHaveBeenCalledTimes(1);
      expect(os.asked).toBe(0);
    });

    test("asks if it's off, and leads there only if that's refused", async () => {
      os.granted = os.answer = false;
      const { page, tap } = await row();
      expect(page.textContent).toContain("Off");
      await tap();
      expect(openSettings).toHaveBeenCalledTimes(1);
      os.answer = true;
      await tap();
      expect(openSettings).toHaveBeenCalledTimes(1);
      // Without leaving the app first.
      expect(register).toHaveBeenCalledTimes(1);
      expect(page.textContent).toContain("On");
    });

    test("isn't on before the server has the phone", async () => {
      let answer!: (isIn: boolean) => void;
      register.mockReturnValueOnce(new Promise((yes) => (answer = yes)));
      const { page } = await row();
      expect(page.textContent).toContain("Setting up");
      answer(true);
      await settle();
      expect(page.textContent).toContain("On");
    });

    test("says if that failed though it's allowed, and tries again", async () => {
      register.mockRejectedValue(new Error("offline"));
      const { page, tap } = await row();
      expect(page.textContent).toContain("Try again");
      expect(page.textContent).not.toContain("On");
      register.mockResolvedValue(true);
      await tap();
      expect(page.textContent).toContain("On");
      expect(openSettings).not.toHaveBeenCalled();
      expect(os.asked).toBe(0);
    });

    test("stays on if only the daily repetition fails", async () => {
      const { page } = await row();
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + day + 1);
      register.mockRejectedValue(new Error("offline"));
      await comeBack();
      expect(register.mock.calls.length).toBeGreaterThan(1);
      expect(page.textContent).toContain("On");
    });

    test("turns off with the phone's settings", async () => {
      const { page } = await row();
      os.granted = false;
      await comeBack();
      expect(page.textContent).toContain("Off");
    });

    test("isn't there in an older app or with an older backend", async () => {
      me = { id: ana };
      expect((await row()).page.textContent).toBe("");
      me = { id: ana, hasPush: true };
      os.hasPackage = false;
      expect((await row()).page.textContent).toBe("");
    });
  });
});

describe("signing out", () => {
  test("the server and Google forget the phone, and the tray is emptied", async () => {
    await draw();
    os.tray = [notice(ben)];
    os.response = { notification: notice(ben) };
    await device.endOthers(null);
    expect(forgotten).toEqual([register.mock.calls[0][0].secret]);
    expect(os).toMatchObject({ deleted: 1, tray: [], response: null });
    await device.endOthers(null);
    expect(forgotten).toHaveLength(1);
  });

  test("without a connection it's finished at a later launch", async () => {
    await draw();
    const { secret } = register.mock.calls[0][0];
    isOnline = false;
    await device.endOthers(null);
    expect(os.deleted).toBe(1);
    isOnline = true;
    await restart();
    await device.endOthers(null);
    expect(forgotten).toEqual([secret]);
    await device.endOthers(null);
    expect(forgotten).toEqual([secret]);
  });

  test("or once the next member is signed in, who has their own secret", async () => {
    await draw();
    const { secret } = register.mock.calls[0][0];
    isOnline = false;
    await device.endOthers(null);
    isOnline = true;
    session = { userId: "u-ben", signal: new AbortController().signal };
    me = { id: ben, hasPush: true };
    await draw();
    expect(forgotten).toEqual([secret]);
    expect(register.mock.calls.at(-1)![0].secret).not.toBe(secret);
  });

  test("another member who signed in meanwhile replaces the last one", async () => {
    await draw();
    const { secret } = register.mock.calls[0][0];
    await restart();
    session = { userId: "u-ben", signal: new AbortController().signal };
    me = { id: ben, hasPush: true };
    await draw();
    expect(forgotten).toEqual([secret]);
  });

  test("it doesn't wait for a registration that never gets its answer", async () => {
    const ending = new AbortController();
    session = { userId: "u-ana", signal: ending.signal };
    register.mockReturnValueOnce(new Promise(() => {}));
    await draw();
    ending.abort();
    await device.endOthers(null);
    // It may have arrived, so the server has to forget it all the same.
    expect(forgotten).toEqual([register.mock.calls[0][0].secret]);
  });

  test("a phone that can't keep the secret isn't registered", async () => {
    phone.fails = (what, name) => what === "write" && name === "push-device";
    await draw();
    expect(register).not.toHaveBeenCalled();
  });
});

describe("switching accounts", () => {
  const switchTo = (name: "ana" | "ben") => {
    session = { userId: `u-${name}`, signal: new AbortController().signal };
    me = { id: name === "ana" ? ana : ben, hasPush: true };
  };
  const keptNow = () => JSON.parse(phone.secure.get("push-device")!);
  const never = () => new Promise(() => {});
  /** Ana's registration, and then Ben signs in after a restart. */
  async function anaThenBen() {
    await draw();
    const { secret } = register.mock.calls[0][0];
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    await restart();
    os.tray = [notice(ben)];
    os.log = [];
    register.mockClear();
    switchTo("ben");
    return secret;
  }

  test("the last member's end is saved and done before there's a new token", async () => {
    const secret = await anaThenBen();
    let saved: unknown;
    os.steps.tray = async () => void (saved = keptNow());
    await draw();
    expect(saved).toMatchObject({ old: [secret], tray: true, google: true });
    expect(saved).not.toHaveProperty("secret");
    expect(os.tray).toEqual([]);
    // The first three don't depend on each other.
    expect(os.log.slice(0, 3).sort()).toEqual(["empty tray", "forget", "leave"]);
    expect(os.log.slice(3)).toEqual(["token"]);
    expect(register).toHaveBeenCalledTimes(1);
  });

  test("it's finished although the new token can't be had", async () => {
    const secret = await anaThenBen();
    os.steps.token = () => Promise.reject(new Error("offline"));
    await draw();
    expect(register).not.toHaveBeenCalled();
    expect(forgotten).toEqual([secret]);
    expect(os).toMatchObject({ tray: [], deleted: 1 });
    expect(keptNow()).toMatchObject({ old: [], tray: false, google: false });
  });

  test("what couldn't be done is tried again, though registering keeps failing", async () => {
    const secret = await anaThenBen();
    isOnline = false;
    const fail = () => Promise.reject(new Error("no"));
    os.steps = { token: fail, tray: fail, leave: fail };
    await draw();
    expect(keptNow()).toMatchObject({ old: [secret], tray: true, google: true });
    isOnline = true;
    os.steps = { token: fail };
    await comeBack();
    expect(register).not.toHaveBeenCalled();
    expect(forgotten).toEqual([secret]);
    expect(os).toMatchObject({ tray: [], deleted: 1 });
    expect(keptNow()).toMatchObject({ old: [], tray: false, google: false });
  });

  test("the server ends the last secret with the new one, if it wasn't told", async () => {
    const secret = await anaThenBen();
    isOnline = false;
    await draw();
    expect(register.mock.calls[0][0].retired).toEqual([secret]);
    expect(keptNow().old).toEqual([]);
  });

  test("Google is left again if the server has neither ended nor moved the last one's", async () => {
    const secret = await anaThenBen();
    isOnline = false;
    register.mockRejectedValue(new Error("offline"));
    await draw();
    // Expo knew the new token, so Ana's messages would come here.
    expect(os.log.filter((step) => step === "leave")).toHaveLength(2);
    expect(os.log.at(-1)).toBe("leave");
    expect(keptNow()).toMatchObject({ google: true });
    expect(keptNow().old).toContain(secret);
  });

  test("the tray is also emptied if that can't be saved, and nothing is registered", async () => {
    await anaThenBen();
    phone.fails = (what, name) => what === "write" && name === "push-device";
    await draw();
    expect(os).toMatchObject({ tray: [], deleted: 1 });
    expect(register).not.toHaveBeenCalled();
  });

  test("a new member without a profile yet still ends the last one's", async () => {
    const secret = await anaThenBen();
    isOnline = false;
    await device.endOthers("u-ben");
    expect(os).toMatchObject({ tray: [], deleted: 1 });
    expect(forgotten).toEqual([]);
    isOnline = true;
    await device.endOthers("u-ben");
    expect(forgotten).toEqual([secret]);
  });

  test("the same member's registration is left alone", async () => {
    await draw();
    os.tray = [notice(ben)];
    os.response = { notification: notice(ben) };
    await device.endOthers("u-ana");
    expect(forgotten).toEqual([]);
    expect(os.tray).toHaveLength(1);
    expect(os.response).not.toBeNull();
    expect(os.deleted).toBe(0);
  });

  describe("with a connection that hangs", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());
    const pass = (ms: number) =>
      act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const drawNow = () => act(async () => root.render(<Push />));

    test("signing out doesn't hold up the next member", async () => {
      await drawNow();
      await pass(10);
      const { secret } = register.mock.calls[0][0];
      os.steps = { server: never };
      void device.endOthers(null);
      switchTo("ben");
      await drawNow();
      await pass(9_000);
      expect(register).toHaveBeenCalledTimes(1);
      // Once for signing out, and once more before registering.
      await pass(12_000);
      expect(register).toHaveBeenCalledTimes(2);
      expect(register.mock.calls[1][0].retired).toEqual([secret]);
    });

    test.each(["token", "expo"])(
      "a %s that never comes is given up, and tried again",
      async (step) => {
        os.steps = { [step]: never };
        await drawNow();
        await pass(45_000);
        expect(device.getStatus()).toBe("failed");
        os.steps = {};
        await comeBackNow();
        expect(register).toHaveBeenCalledTimes(1);
        expect(device.getStatus()).toBe("on");
      },
    );

    test("a registration that's confirmed late counts after all", async () => {
      let answer!: (isIn: boolean) => void;
      register.mockImplementation(() => new Promise((yes) => (answer = yes)));
      await drawNow();
      await pass(45_000);
      expect(device.getStatus()).toBe("failed");
      answer(true);
      await pass(10);
      expect(device.getStatus()).toBe("on");
    });

    test("a removal that's stuck doesn't keep the next member out", async () => {
      await drawNow();
      await pass(10);
      os.steps = { leave: never };
      void device.endOthers(null);
      switchTo("ben");
      await drawNow();
      await pass(25_000);
      expect(register).toHaveBeenCalledTimes(2);
      expect(device.getStatus()).toBe("on");
    });

    test("and if it gets through after all, the phone is registered anew", async () => {
      await drawNow();
      await pass(10);
      let finish!: () => void;
      os.steps = { leave: () => new Promise<void>((yes) => (finish = yes)) };
      void device.endOthers(null);
      switchTo("ben");
      await drawNow();
      await pass(9_999);
      // The one from signing out. Ben's own attempt is stuck too.
      const finishFirst = finish;
      await pass(15_000);
      expect(register).toHaveBeenCalledTimes(2);
      os.steps = {};
      os.device = "fcm-2";
      finishFirst();
      await pass(100);
      expect(register).toHaveBeenCalledTimes(3);
      expect(register.mock.calls[2][0]).toMatchObject({
        token: "ExponentPushToken[fcm-2]",
        secret: register.mock.calls[1][0].secret,
        generation: 2,
      });
      expect(device.getStatus()).toBe("on");
    });

    test.each(["Expo", "the server"])(
      "also if that's while %s is being told of the new token",
      async (who) => {
        await drawNow();
        await pass(10);
        let finish!: () => void;
        os.steps = { leave: () => new Promise<void>((yes) => (finish = yes)) };
        void device.endOthers(null);
        switchTo("ben");
        await drawNow();
        await pass(9_999);
        const finishFirst = finish;
        let answer!: () => void;
        const wait = new Promise<void>((yes) => (answer = yes));
        if (who === "Expo") os.steps.expo = () => wait;
        else register.mockReturnValueOnce(wait.then(() => true));
        await pass(15_000);
        expect(register).toHaveBeenCalledTimes(who === "Expo" ? 1 : 2);
        expect(device.getStatus()).toBe("connecting");
        finishFirst();
        await pass(10);
        // Only the token that was just ended is registered so far.
        os.steps = {};
        os.device = "fcm-2";
        answer();
        await pass(100);
        expect(register).toHaveBeenCalledTimes(3);
        expect(register.mock.calls[2][0].token).toBe("ExponentPushToken[fcm-2]");
        expect(device.getStatus()).toBe("on");
      },
    );

    test("a token that's fetched too late is asked for again, not used", async () => {
      let finish!: () => void;
      os.steps = { token: () => new Promise<void>((yes) => (finish = yes)) };
      await drawNow();
      await pass(21_000);
      expect(device.getStatus()).toBe("failed");
      os.steps = {};
      finish();
      await pass(100);
      expect(register).toHaveBeenCalledTimes(1);
      expect(device.getStatus()).toBe("on");
      // One from before the phone was left, which Google reports only now.
      for (const listener of [...os.onToken])
        listener({ type: "android", data: "fcm-0" } as never);
      await pass(100);
      expect(register).toHaveBeenCalledTimes(1);
      expect(device.getStatus()).toBe("on");
    });

    test("the last member's request to Expo that gets through late is made up for", async () => {
      const ending = new AbortController();
      session = { userId: "u-ana", signal: ending.signal };
      let finish!: () => void;
      os.steps = { expo: () => new Promise<void>((yes) => (finish = yes)) };
      await drawNow();
      await pass(10);
      ending.abort();
      void device.endOthers(null);
      os.steps = {};
      switchTo("ben");
      await drawNow();
      await pass(100);
      expect(register).toHaveBeenCalledTimes(1);
      finish();
      await pass(100);
      expect(register).toHaveBeenCalledTimes(2);
      expect(register.mock.calls[1][0].generation).toBe(2);
      expect(device.getStatus()).toBe("on");
    });

    const comeBackNow = async () => {
      for (const listener of [...os.onState]) listener("active" as never);
      await pass(100);
    };
  });
});

describe("after a restart with a store that", () => {
  const spare = "push-device-2";
  const keptIn = (name: string) => JSON.parse(phone.secure.get(name)!);
  const unreadable = (...names: string[]) =>
    void (phone.fails = (what, name) => what === "read" && names.includes(name));
  /** Ana is registered, and then the app starts again for someone. */
  async function restartAs(name: "ana" | "ben" | null) {
    await draw();
    const { secret } = register.mock.calls[0][0];
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    await restart();
    register.mockClear();
    os.tray = [notice(ben)];
    os.log = [];
    session = { userId: `u-${name}`, signal: new AbortController().signal };
    me = name ? { id: name === "ana" ? ana : ben, hasPush: true } : undefined;
    return secret;
  }

  test.each(["ben", null] as const)(
    "can't be read at all, nothing of before is left for %s, or registered",
    async (name) => {
      const secret = await restartAs(name);
      unreadable("push-device", spare);
      await device.endOthers(name && `u-${name}`);
      expect(os).toMatchObject({ tray: [], deleted: 1, automatic: false });
      if (name) await draw();
      expect(register).not.toHaveBeenCalled();
      expect(keptIn("push-device").secret).toBe(secret);
      expect(phone.secure.has(spare)).toBe(false);
      // And once it can be, that's finished.
      phone.fails = undefined;
      await device.endOthers(name && `u-${name}`);
      expect(forgotten).toEqual([secret]);
    },
  );

  test("can't read what's there, the next member starts anew beside it", async () => {
    const secret = await restartAs("ben");
    unreadable("push-device");
    await draw();
    expect(os).toMatchObject({ tray: [], deleted: 1 });
    expect(os.log.indexOf("leave")).toBeLessThan(os.log.indexOf("token"));
    expect(register).toHaveBeenCalledTimes(1);
    expect(device.getStatus()).toBe("on");
    const mine = register.mock.calls[0][0].secret;
    expect(keptIn("push-device").secret).toBe(secret);
    expect(keptIn(spare)).toMatchObject({ userId: "u-ben", secret: mine });
    // Readable again: Ana's is ended, and Ben's goes on.
    phone.fails = undefined;
    await restart();
    await draw();
    expect(forgotten).toEqual([secret]);
    expect(phone.secure.has(spare)).toBe(false);
    expect(keptIn("push-device")).toMatchObject({
      userId: "u-ben",
      secret: mine,
      old: [],
    });
    expect(register.mock.calls[1][0]).toMatchObject({
      secret: mine,
      generation: 2,
    });
  });

  describe("can't read the spare record", () => {
    const secretOf = (name: string) => `secret-of-${name}`.padEnd(36, "0");
    /** Ana's record, and a later one of Ben's beside it. */
    async function both(name: "ana" | "ben" | null) {
      await restartAs(name);
      forgotten = [];
      const ofAna = {
        userId: "u-ana",
        secret: secretOf("ana"),
        generation: 4,
        old: [secretOf("older")],
        at: 1,
      };
      const ofBen = {
        userId: "u-ben",
        secret: secretOf("ben"),
        generation: 7,
        old: [],
        at: 2,
      };
      phone.secure.set("push-device", JSON.stringify(ofAna));
      phone.secure.set(spare, JSON.stringify(ofBen));
      return ofBen;
    }
    const failLeaving = () =>
      void (os.steps.leave = () => Promise.reject(new Error("offline")));

    test("signing out ends what can be read, though Google can't be left", async () => {
      const ofBen = await both(null);
      unreadable(spare);
      failLeaving();
      await device.endOthers(null);
      expect([...forgotten].sort()).toEqual(
        [secretOf("ana"), secretOf("older")].sort(),
      );
      expect(os).toMatchObject({ tray: [], deleted: 0 });
      expect(keptIn(spare)).toEqual(ofBen);
      expect(keptIn("push-device")).toMatchObject({ old: [], google: true });
      expect(keptIn("push-device")).not.toHaveProperty("secret");
      // Nothing is asked of the server twice, and Google is tried again.
      os.steps = {};
      await device.endOthers(null);
      expect(forgotten).toHaveLength(2);
      expect(os.deleted).toBe(1);
      // Once it can be read, that's ended too.
      phone.fails = undefined;
      await device.endOthers(null);
      expect(forgotten.slice(2)).toEqual([secretOf("ben")]);
      expect(phone.secure.has(spare)).toBe(false);
    });

    test("the next member ends the last one's, and goes on with their own later", async () => {
      const ofBen = await both("ben");
      unreadable(spare);
      failLeaving();
      await draw();
      expect([...forgotten].sort()).toEqual(
        [secretOf("ana"), secretOf("older")].sort(),
      );
      // It isn't known yet that Ben has one.
      expect(register).not.toHaveBeenCalled();
      expect(device.getStatus()).toBe("failed");
      expect(keptIn(spare)).toEqual(ofBen);
      phone.fails = undefined;
      os.steps = {};
      await comeBack();
      expect(os.deleted).toBe(1);
      expect(forgotten).not.toContain(secretOf("ben"));
      expect(register.mock.calls.at(-1)![0]).toMatchObject({
        secret: secretOf("ben"),
        generation: 8,
      });
      expect(device.getStatus()).toBe("on");
    });

    test("the secret of who is signed in now isn't ended, only older ones", async () => {
      await both("ana");
      unreadable(spare);
      await device.endOthers("u-ana");
      expect(forgotten).toEqual([secretOf("older")]);
      expect(keptIn("push-device")).toMatchObject({
        userId: "u-ana",
        secret: secretOf("ana"),
        generation: 4,
        at: 1,
      });
    });

    test("what the server couldn't be told is kept, and told later", async () => {
      await both(null);
      unreadable(spare);
      failLeaving();
      isOnline = false;
      await device.endOthers(null);
      expect(keptIn("push-device").old).toEqual([
        secretOf("older"),
        secretOf("ana"),
      ]);
      isOnline = true;
      await restart();
      await device.endOthers(null);
      expect([...forgotten].sort()).toEqual(
        [secretOf("ana"), secretOf("older")].sort(),
      );
    });

    test("it's also told if nothing can be saved", async () => {
      await both(null);
      phone.fails = (what, name) =>
        what === "write" || (what === "read" && name === spare);
      failLeaving();
      await device.endOthers(null);
      await device.endOthers(null);
      expect(forgotten).toContain(secretOf("ana"));
      expect(keptIn("push-device").secret).toBe(secretOf("ana"));
      phone.fails = undefined;
      await device.endOthers(null);
      expect(forgotten).toContain(secretOf("ben"));
    });

    test("the other way round, the spare one is ended and the main one kept", async () => {
      await both(null);
      unreadable("push-device");
      failLeaving();
      const before = phone.secure.get("push-device");
      await device.endOthers(null);
      expect(forgotten).toEqual([secretOf("ben")]);
      expect(phone.secure.get("push-device")).toBe(before);
      expect(keptIn(spare)).toMatchObject({ old: [], google: true });
      phone.fails = undefined;
      os.steps = {};
      await device.endOthers(null);
      expect(forgotten).toContain(secretOf("ana"));
      expect(os.deleted).toBe(1);
    });

    describe("as it's stuck", () => {
      beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
      afterEach(() => void vi.useRealTimers());

      test.each([null, "ben"] as const)(
        "the server is told all the same, with Google stuck too (%s)",
        async (name) => {
          const ofBen = await both(name);
          phone.reading = (name) =>
            name === spare ? new Promise(() => {}) : undefined;
          os.steps.leave = () => new Promise(() => {});
          const done = device.endOthers(name && `u-${name}`);
          await vi.advanceTimersByTimeAsync(30_000);
          await done;
          expect([...forgotten].sort()).toEqual(
            [secretOf("ana"), secretOf("older")].sort(),
          );
          expect(keptIn(spare)).toEqual(ofBen);
        },
      );

      test("what's saved of that too late doesn't replace the newest", async () => {
        await both("ben");
        unreadable(spare);
        let finish!: () => void;
        phone.storing = () => {
          phone.storing = undefined;
          return new Promise((yes) => (finish = yes));
        };
        const done = device.endOthers("u-ben");
        await vi.advanceTimersByTimeAsync(6_000);
        await done;
        phone.fails = undefined;
        await device.endOthers("u-ben");
        const newest = keptIn("push-device");
        expect(newest).toMatchObject({ userId: "u-ben", secret: secretOf("ben") });
        finish();
        await vi.advanceTimersByTimeAsync(100);
        expect(keptIn("push-device")).toEqual(newest);
      });

      test("a late token while it isn't clear who is here ends no current secret", async () => {
        await both("ana");
        phone.secure.delete(spare);
        phone.secure.set(
          "push-device",
          JSON.stringify({ userId: "u-ana", secret: secretOf("ana"), old: [] }),
        );
        let finish!: () => void;
        os.steps.expo = () => new Promise<void>((yes) => (finish = yes));
        await act(async () => root.render(<Push />));
        await act(async () => void (await vi.advanceTimersByTimeAsync(21_000)));
        // Such as while the profile is loaded again.
        me = undefined;
        await act(async () => root.render(<Push />));
        unreadable(spare);
        finish();
        await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
        expect(forgotten).toEqual([]);
        expect(keptIn("push-device").secret).toBe(secretOf("ana"));
      });
    });
  });

  test("lost it, as Android can without saying so, is treated the same", async () => {
    await restartAs("ben");
    phone.secure.delete("push-device");
    await draw();
    expect(os).toMatchObject({ tray: [], deleted: 1 });
    expect(os.log.indexOf("leave")).toBeLessThan(os.log.indexOf("token"));
    expect(register).toHaveBeenCalledTimes(1);
    expect(keptIn("push-device")).toMatchObject({
      google: false,
      unknown: false,
    });
  });

  test("lost it: Google is left again if the server doesn't move the phone", async () => {
    await restartAs("ben");
    phone.secure.delete("push-device");
    register.mockRejectedValue(new Error("offline"));
    await draw();
    // Expo knew the new token, and the server may still have Ana's.
    expect(os.log.at(-1)).toBe("leave");
    expect(os.log.filter((step) => step === "leave")).toHaveLength(2);
    expect(keptIn("push-device")).toMatchObject({ google: true, unknown: true });
    expect(device.getStatus()).toBe("failed");
    register.mockResolvedValue(true);
    await comeBack();
    expect(device.getStatus()).toBe("on");
  });

  test("fails for a moment doesn't disturb who's registered in this run", async () => {
    await draw();
    os.tray = [notice(ben)];
    unreadable("push-device", spare);
    await device.endOthers("u-ana");
    await comeBack();
    expect(os).toMatchObject({ deleted: 0 });
    expect(os.tray).toHaveLength(1);
    expect(device.getStatus()).toBe("on");
  });

  test("can't be written again leaves both, and uses the newer", async () => {
    const secret = await restartAs("ben");
    unreadable("push-device");
    await draw();
    const mine = register.mock.calls[0][0].secret;
    phone.fails = (what) => what === "delete";
    await restart();
    await draw();
    await restart();
    await draw();
    expect(new Set(register.mock.calls.map(([one]) => one.secret))).toEqual(
      new Set([mine]),
    );
    expect(register.mock.calls.at(-1)![0].generation).toBe(3);
    expect(forgotten).toContain(secret);
    expect(forgotten).not.toContain(mine);
  });
});

describe("turned off without a connection", () => {
  /** Ana turns them off while neither the server nor Google can be told. */
  async function turnOff() {
    await draw();
    const { secret } = register.mock.calls[0][0];
    os.tray = [notice(ben)];
    os.granted = false;
    isOnline = false;
    os.steps.leave = () => Promise.reject(new Error("offline"));
    await comeBack();
    expect(forgotten).toEqual([]);
    expect(JSON.parse(phone.secure.get("push-device")!)).toMatchObject({
      userId: "u-ana",
      old: [secret],
      google: true,
    });
    // They're hers, and she's still here.
    expect(os.tray).toHaveLength(1);
    return secret;
  }
  const reconnect = () => {
    isOnline = true;
    os.steps = {};
  };

  test.each([false, true])(
    "signing out still ends everything (restarted: %s)",
    async (isRestarted) => {
      const secret = await turnOff();
      if (isRestarted) await restart();
      await device.endOthers(null);
      expect(os.tray).toEqual([]);
      expect(os.deleted).toBe(0);
      await restart();
      reconnect();
      await device.endOthers(null);
      expect(os.deleted).toBe(1);
      expect(forgotten).toEqual([secret]);
      await device.endOthers(null);
      expect(os.deleted).toBe(1);
      expect(forgotten).toEqual([secret]);
    },
  );

  test.each([false, true])(
    "and so does the next member signing in (has them on: %s)",
    async (granted) => {
      const secret = await turnOff();
      await restart();
      session = { userId: "u-ben", signal: new AbortController().signal };
      me = { id: ben, hasPush: true };
      os.granted = granted;
      register.mockClear().mockRejectedValue(new Error("offline"));
      await draw();
      expect(os.tray).toEqual([]);
      // Nothing is lost while it can't be done.
      expect(JSON.parse(phone.secure.get("push-device")!)).toMatchObject({
        old: [secret],
        google: true,
      });
      reconnect();
      register.mockResolvedValue(true);
      os.log = [];
      await comeBack();
      expect(forgotten).toContain(secret);
      expect(os.deleted).toBe(1);
      if (granted) expect(os.log.indexOf("leave")).toBeLessThan(os.log.indexOf("token"));
      expect(device.getStatus()).toBe(granted ? "on" : "off");
    },
  );

  test("turning them on again starts anew for the same member", async () => {
    const secret = await turnOff();
    reconnect();
    os.granted = true;
    await comeBack();
    expect(forgotten).toEqual([secret]);
    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.calls[1][0].secret).not.toBe(secret);
    expect(device.getStatus()).toBe("on");
  });
});

describe("steps that are stuck or late", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const never = () => new Promise<void>(() => {});
  const pass = (ms: number) =>
    act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const drawNow = async () => {
    await act(async () => root.render(<Push />));
    await pass(20);
  };
  const comeBackNow = async (ms = 100) => {
    for (const listener of [...os.onState]) listener("active" as never);
    await pass(ms);
  };
  const onDisk = (name = "push-device") => JSON.parse(phone.secure.get(name)!);
  let ending: AbortController;
  const signIn = (name: "ana" | "ben") => {
    ending = new AbortController();
    session = { userId: `u-${name}`, signal: ending.signal };
    me = { id: name === "ana" ? ana : ben, hasPush: true };
  };
  /** As the app does, with nothing mounted that's for members. */
  const signOut = async () => {
    ending.abort();
    me = undefined;
    await act(async () => root.render(<Push />));
    void device.endOthers(null);
  };
  /** Something that's done once `finish` is called. */
  function later() {
    let finish!: () => void;
    const done = new Promise<void>((yes) => (finish = yes));
    return { finish, step: () => done };
  }
  beforeEach(() => signIn("ana"));

  describe("a token that Expo gives late", () => {
    /** Ana's registration waits for Expo when she leaves, or gives up. */
    async function waiting() {
      os.insists = true;
      const expo = later();
      os.steps.expo = expo.step;
      await drawNow();
      os.steps = {};
      return expo.finish;
    }

    test("is asked for so that the package gives no others", async () => {
      await drawNow();
      const { notifications } = await import("@/notifications/native");
      expect(notifications!.getExpoPushTokenAsync).toHaveBeenLastCalledWith(
        expect.objectContaining({ baseUrl: "https://exp.host/--/api/v2/" }),
      );
    });

    test.each([0, 25_000])(
      "turns nothing on again after signing out (%s ms later)",
      async (ms) => {
        const finish = await waiting();
        await pass(ms);
        await signOut();
        await pass(100);
        const { deleted } = os;
        finish();
        await pass(100);
        expect(os.automatic).toBe(false);
        // Expo may have been told of a token that works.
        expect(os.deleted).toBeGreaterThan(deleted);
        expect(register).not.toHaveBeenCalled();
        expect(onDisk()).toMatchObject({ google: false, automatic: false });
      },
    );

    test("nor for the next member, who stays registered", async () => {
      const finish = await waiting();
      await signOut();
      signIn("ben");
      await drawNow();
      expect(register).toHaveBeenCalledTimes(1);
      const { deleted } = os;
      finish();
      await pass(100);
      expect(os).toMatchObject({ automatic: false, deleted });
      expect(register).toHaveBeenCalledTimes(2);
      expect(device.getStatus()).toBe("on");
    });

    test("nor for a member who turned them off meanwhile", async () => {
      const finish = await waiting();
      await pass(25_000);
      os.granted = false;
      await comeBackNow();
      finish();
      await pass(100);
      expect(os.automatic).toBe(false);
      expect(register).not.toHaveBeenCalled();
      expect(device.getStatus()).toBe("off");
    });

    test("and if that can't be undone at once, it's tried again, also after a restart", async () => {
      const finish = await waiting();
      await signOut();
      await pass(100);
      os.steps.automatic = never;
      finish();
      await pass(30_000);
      expect(os.automatic).toBe(true);
      expect(onDisk()).toMatchObject({ automatic: true });
      os.steps = {};
      await restart();
      void device.endOthers(null);
      await pass(100);
      expect(os.automatic).toBe(false);
    });
  });

  describe("forever", () => {
    const stuck: [string, () => void][] = [
      ...["channel", "permissions", "lookup", "tray", "leave", "automatic"].map(
        (step): [string, () => void] => [
          step,
          () => void (os.steps[step] = never),
        ],
      ),
      ["saving", () => void (phone.storing = never)],
      ["reading", () => void (phone.reading = never)],
      [
        "everything",
        () => {
          for (const step of ["channel", "permissions", "lookup", "tray", "leave", "automatic", "token", "expo"])
            os.steps[step] = never;
          phone.storing = phone.reading = never;
        },
      ],
    ];
    const unstick = () => {
      os.steps = {};
      phone.storing = phone.reading = undefined;
    };

    test.each(stuck)("%s: the server still forgets who left", async (_, stick) => {
      await drawNow();
      const { secret } = register.mock.calls[0][0];
      stick();
      await signOut();
      await pass(40_000);
      expect(forgotten).toContain(secret);
    });

    test.each(stuck)("%s: the next member is registered in the end", async (_, stick) => {
      await drawNow();
      os.tray = [notice(ben)];
      const { secret } = register.mock.calls[0][0];
      stick();
      await signOut();
      signIn("ben");
      await drawNow();
      await pass(120_000);
      // Never "on" without being so, and never still trying.
      expect(device.getStatus()).toBe(
        register.mock.calls.length > 1 ? "on" : "failed",
      );
      unstick();
      await comeBackNow();
      void device.endOthers("u-ben");
      await pass(100);
      expect(device.getStatus()).toBe("on");
      const last = register.mock.calls.at(-1)![0];
      expect(last.secret).not.toBe(secret);
      expect(os).toMatchObject({ tray: [], automatic: false });
      expect(onDisk()).toMatchObject({
        userId: "u-ben",
        secret: last.secret,
        old: [],
        google: false,
        tray: false,
      });
    });

    test.each(["channel", "permissions", "lookup"])(
      "%s: the last member is ended, and nobody registered without an answer",
      async (step) => {
        await drawNow();
        const { secret } = register.mock.calls[0][0];
        await act(async () => root.unmount());
        root = createRoot(document.createElement("div"));
        await restart();
        signIn("ben");
        os.steps[step] = never;
        await drawNow();
        await pass(10_000);
        expect(forgotten).toEqual([secret]);
        expect(os.deleted).toBe(1);
        expect(register).toHaveBeenCalledTimes(1);
        expect(device.getStatus()).toBe("failed");
      },
    );

    test("saving: what's done isn't done again, and is saved once that works", async () => {
      await drawNow();
      const { secret } = register.mock.calls[0][0];
      phone.storing = never;
      ending.abort();
      void device.endOthers("u-ben");
      await pass(20_000);
      void device.endOthers("u-ben");
      await pass(20_000);
      expect(forgotten).toEqual([secret]);
      expect(onDisk().secret).toBe(secret);
      phone.storing = undefined;
      void device.endOthers("u-ben");
      await pass(100);
      expect(forgotten).toEqual([secret]);
      expect(onDisk()).toMatchObject({ old: [], google: false });
      expect(onDisk()).not.toHaveProperty("secret");
    });

    test("saving: nobody is registered whose secret would be lost", async () => {
      phone.storing = never;
      await drawNow();
      await pass(60_000);
      expect(register).not.toHaveBeenCalled();
      expect(device.getStatus()).toBe("failed");
    });

    test("saving that the question was asked doesn't hold up registering", async () => {
      os.granted = false;
      path = "/messages";
      phone.storing = (name) => (name === "push-asked" ? never() : undefined);
      await drawNow();
      await pass(6_000);
      expect(register).toHaveBeenCalledTimes(1);
      expect(device.getStatus()).toBe("on");
    });

    test("reading, right after a restart: nothing of before is left", async () => {
      await drawNow();
      const { secret } = register.mock.calls[0][0];
      await act(async () => root.unmount());
      root = createRoot(document.createElement("div"));
      await restart();
      os.tray = [notice(ben)];
      phone.reading = never;
      void device.endOthers(null);
      await pass(20_000);
      expect(os).toMatchObject({ tray: [], deleted: 1 });
      phone.reading = undefined;
      void device.endOthers(null);
      await pass(100);
      expect(forgotten).toEqual([secret]);
    });
  });

  describe("a record that's saved late", () => {
    /** Ana leaves, and the first record of that hangs, unlike the next. */
    async function leaveWithLateRecord() {
      await drawNow();
      const first = later();
      phone.storing = () => {
        phone.storing = undefined;
        return first.step();
      };
      await signOut();
      await pass(10_000);
      expect(onDisk()).toMatchObject({ old: [], google: false });
      return first.finish;
    }

    test("doesn't replace the newest", async () => {
      const finish = await leaveWithLateRecord();
      const before = onDisk();
      finish();
      await pass(100);
      expect(onDisk()).toEqual(before);
    });

    test("nor the next member's", async () => {
      const finish = await leaveWithLateRecord();
      signIn("ben");
      await drawNow();
      const { secret } = register.mock.calls.at(-1)![0];
      finish();
      await pass(100);
      expect(onDisk()).toMatchObject({ userId: "u-ben", secret, old: [] });
      expect(device.getStatus()).toBe("on");
    });

    test("a slow store isn't written to forever", async () => {
      let writes = 0;
      phone.storing = () => {
        writes++;
        return new Promise((yes) => setTimeout(yes, 6_000));
      };
      await drawNow();
      await pass(60_000);
      const before = writes;
      await pass(600_000);
      expect(writes).toBe(before);
    });
  });

  describe("a token that Google ends late", () => {
    /** Ben is registered, while Ana's end still hangs. */
    async function benWithAnasEndPending() {
      await drawNow();
      const leave = later();
      // Also the package's own registration can't be turned off.
      os.steps.automatic = () => Promise.reject(new Error("no"));
      os.steps.leave = leave.step;
      await signOut();
      signIn("ben");
      await drawNow();
      await pass(40_000);
      expect(device.getStatus()).toBe("on");
      expect(register).toHaveBeenCalledTimes(2);
      os.device = "fcm-2";
      return leave.finish;
    }

    test("is replaced, though nothing else worked", async () => {
      const finish = await benWithAnasEndPending();
      os.steps.leave = undefined;
      finish();
      await pass(100);
      expect(register).toHaveBeenCalledTimes(3);
      expect(register.mock.calls[2][0]).toMatchObject({
        token: "ExponentPushToken[fcm-2]",
        secret: register.mock.calls[1][0].secret,
      });
      expect(device.getStatus()).toBe("on");
    });

    test("Settings doesn't say it's on until then", async () => {
      const finish = await benWithAnasEndPending();
      const token = later();
      os.steps = { token: token.step };
      finish();
      await pass(100);
      expect(device.getStatus()).toBe("connecting");
      await pass(20_000);
      expect(device.getStatus()).toBe("failed");
      os.steps = {};
      await comeBackNow();
      expect(device.getStatus()).toBe("on");
      expect(register.mock.calls.at(-1)![0].token).toBe(
        "ExponentPushToken[fcm-2]",
      );
    });

    test("nor while something else is still being waited for", async () => {
      const finish = await benWithAnasEndPending();
      os.steps = { channel: never };
      await comeBackNow();
      expect(device.getStatus()).toBe("on");
      finish();
      await pass(10);
      expect(device.getStatus()).toBe("connecting");
    });

    test("registers nobody if nobody is here any more", async () => {
      const finish = await benWithAnasEndPending();
      os.steps = {};
      await signOut();
      await pass(100);
      register.mockClear();
      finish();
      await pass(1_000);
      expect(register).not.toHaveBeenCalled();
      expect(onDisk()).toMatchObject({ google: false, automatic: false });
    });
  });
});

describe("the package's own registration", () => {
  test("is off once the phone is registered, and after signing out", async () => {
    await draw();
    expect(os.automatic).toBe(false);
    os.automatic = true;
    await device.endOthers(null);
    expect(os).toMatchObject({ automatic: false, deleted: 1 });
  });

  test("the phone is left even if that can't be turned off, and it's tried again", async () => {
    await draw();
    os.automatic = true;
    os.steps.automatic = () => Promise.reject(new Error("no"));
    await device.endOthers(null);
    expect(os).toMatchObject({ automatic: true, deleted: 1 });
    os.steps = {};
    await device.endOthers(null);
    expect(os.automatic).toBe(false);
  });
});

describe("while the app is open", () => {
  test("nothing shows before it's known who is signed in, or after", async () => {
    expect(await shows(notice(ben))).toBe(false);
    await draw();
    expect(await shows(notice(ben))).toBe(true);
    expect(await shows({ request: { identifier: "x", content: {} } })).toBe(false);
    me = undefined;
    await draw();
    expect(await shows(notice(ben))).toBe(false);
  });

  test("nothing shows for the chat on the screen, and others do", async () => {
    path = `/chat/${ben}`;
    await draw();
    expect(await os.handler!.handleNotification(notice(ben))).toMatchObject({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
    });
    expect(await shows(notice("c0c0c0c0c0c0c0c0c0"))).toBe(true);
    os.state = "background";
    expect(await shows(notice(ben))).toBe(true);
    os.state = "active";
    path = "/messages";
    await draw();
    expect(await shows(notice(ben))).toBe(true);
  });

  test("nothing shows that was for another member", async () => {
    await draw();
    expect(await shows(notice(ben, "d0d0d0d0d0d0d0d0d0"))).toBe(false);
  });

  test("opening a chat removes what's in the tray about it", async () => {
    os.tray = [
      notice(ben, ana, "n1"),
      // How Android names one that it showed while the app was closed.
      notice(undefined, undefined, `expo-notifications://foreign_notifications?tag=chat-${ben}&id=0`),
      notice("c0c0c0c0c0c0c0c0c0", ana, "n3"),
    ];
    path = `/chat/${ben}`;
    await draw();
    expect(os.tray.map((one) => one.request.identifier)).toEqual(["n3"]);
  });
});

describe("tapping a notification", () => {
  const chat = { pathname: "/chat/[id]", params: { id: ben } };

  test("opens its chat, once", async () => {
    await draw();
    os.response = { notification: notice(ben) };
    await draw();
    await draw();
    expect(navigate.mock.calls).toEqual([[chat]]);
  });

  test("also if that started the app, as soon as the member is known", async () => {
    os.response = { notification: notice(ben) };
    me = undefined;
    await draw();
    expect(navigate).not.toHaveBeenCalled();
    expect(os.response).not.toBeNull();
    me = { id: ana, hasPush: true };
    await draw();
    expect(navigate.mock.calls).toEqual([[chat]]);
  });

  test.each([
    ["for another member", notice(ben, "d0d0d0d0d0d0d0d0d0")],
    ["that names no chat", notice("../settings")],
    ["without any data", { request: { identifier: "x", content: {} } }],
  ])("does nothing with one %s", async (_, notification) => {
    os.response = { notification };
    await draw();
    expect(navigate).not.toHaveBeenCalled();
    expect(os.response).toBeNull();
  });
});
