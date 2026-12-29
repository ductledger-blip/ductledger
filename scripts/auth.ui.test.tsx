// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { readFileSync } from "node:fs";
import Auth from "../src/Auth";
import {
  forgetDestination,
  readCallback,
  rememberDestination,
} from "../src/googleLogin";

const auth = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  signUp: vi.fn(),
  signInWithOAuth: vi.fn(),
  googleEnabled: vi.fn(async () => false),
  getUser: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
}));
vi.mock("../src/supabase", () => ({
  createAppClient: () => ({ auth }),
  googleEnabled: auth.googleEnabled,
  workspaceUrl: location.origin + "/workspace/",
}));
vi.mock("../src/App", () => ({ default: () => <p>Private workspace</p> }));
const identity = { id: "user-a", email: "team@example.com", user_metadata: {} };
const session = { user: identity, access_token: "mock-token" };
function start(event = "INITIAL_SESSION", active = false) {
  auth.onAuthStateChange.mockImplementation((notify) => {
    notify(event, active ? session : null);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  render(<Auth />);
}
afterEach(() => {
  cleanup();
  forgetDestination();
  history.replaceState(null, "", "/workspace/");
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each(["login", "signup"])(
  "Google %s uses the workspace callback without submitting an email form",
  async (mode) => {
    auth.googleEnabled.mockResolvedValueOnce(true);
    auth.signInWithOAuth.mockResolvedValueOnce({ error: null });
    start();
    if (mode === "signup")
      fireEvent.click(screen.getByText("Create an account"));
    const button = await screen.findByRole("button", {
      name: "Continue with Google",
    });
    fireEvent.click(button);
    await screen.findByText("Opening Google…");
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: location.origin + "/workspace/",
        queryParams: { prompt: "select_account" },
      },
    });
    expect(auth.signUp).not.toHaveBeenCalled();
    fireEvent(
      window,
      Object.assign(new Event("pageshow"), { persisted: true }),
    );
    await screen.findByText("Continue with Google");
  },
);

test("a failed Google redirect leaves the email form available", async () => {
  auth.googleEnabled.mockResolvedValueOnce(true);
  auth.signInWithOAuth.mockRejectedValueOnce(
    new Error("internal provider details"),
  );
  start();
  fireEvent.click(await screen.findByText("Continue with Google"));
  await screen.findByText(/Could not open Google/);
  expect(
    screen.getByRole("button", { name: "Log in" }).hasAttribute("disabled"),
  ).toBe(false);
  expect(screen.queryByText(/internal provider/)).toBeNull();
});

test("email login still works when provider settings are unavailable", async () => {
  auth.googleEnabled.mockRejectedValueOnce(new Error("offline"));
  start();
  expect(await screen.findByLabelText("Email")).toBeTruthy();
  expect(screen.queryByText("Continue with Google")).toBeNull();
});

test("the callback keeps project links in this tab and lets Supabase exchange the code", () => {
  history.replaceState(
    null,
    "",
    "/workspace/?project=p1&revision=r1&item=i1&previous=1&redirect_to=untrusted",
  );
  rememberDestination();
  history.replaceState(null, "", "/workspace/?code=example");
  readCallback();
  expect(location.search).toBe("?code=example&project=p1&revision=r1&item=i1");
  history.replaceState(null, "", "/workspace/?code=another");
  readCallback();
  expect(location.search).toBe("?code=another");
});

test("canceling Google removes provider errors and preserves the checkout destination", () => {
  history.replaceState(null, "", "/workspace/?next=pricing");
  rememberDestination();
  history.replaceState(
    null,
    "",
    "/workspace/?error=access_denied#error_description=private",
  );
  expect(readCallback()).toMatch(/Google sign-in/);
  expect(location.search).toBe("?next=pricing");
  expect(location.hash).toBe("");
  history.replaceState(null, "", "/workspace/#error=expired");
  expect(readCallback()).toMatch(/email link/);
});

test.each([
  ["UK", "GBP"],
  ["AE", "AED"],
])(
  "registration submits %s defaults and the workspace callback",
  async (region, currency) => {
    start();
    auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    fireEvent.click(screen.getByText("Create an account"));
    fireEvent.change(screen.getByLabelText("Region"), {
      target: { value: region },
    });
    expect((screen.getByLabelText("currency") as HTMLSelectElement).value).toBe(
      currency,
    );
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: identity.email },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "example-password" },
    });
    fireEvent.click(screen.getByText("Sign up"));
    await screen.findByText(/Check your email/);
    expect(auth.signUp.mock.calls[0][0].options).toMatchObject({
      data: {
        regionalSettings: {
          currency,
          region,
          units: "metric",
          terminology: "variation",
        },
      },
      emailRedirectTo: location.origin + "/workspace/",
    });
  },
);

test("requesting a reset uses the allowed callback and never opens the app", async () => {
  start();
  auth.resetPasswordForEmail.mockResolvedValue({ error: null });
  fireEvent.click(screen.getByText("Forgot password?"));
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: identity.email },
  });
  fireEvent.click(screen.getByText("Send reset link"));
  await screen.findByText(/check your inbox/);
  expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(identity.email, {
    redirectTo: location.origin + "/workspace/",
  });
  expect(screen.queryByText("Private workspace")).toBeNull();
});

test("a different Auth identity cannot open the local project store", async () => {
  auth.getUser.mockResolvedValue({
    data: { user: { ...identity, id: "user-b" } },
  });
  start("SIGNED_IN", true);
  await screen.findByText(/Connect to the internet/);
  expect(screen.queryByText("Private workspace")).toBeNull();
});

test("a recovery session requires matching passwords before updating", async () => {
  auth.getUser.mockResolvedValue({ data: { user: identity } });
  auth.updateUser.mockResolvedValue({ error: null });
  start("PASSWORD_RECOVERY", true);
  await screen.findByText("Choose a new password");
  fireEvent.change(screen.getByLabelText("New password"), {
    target: { value: "example-password" },
  });
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: "different" },
  });
  fireEvent.click(screen.getByText("Save password"));
  expect(auth.updateUser).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: "example-password" },
  });
  fireEvent.click(screen.getByText("Save password"));
  await screen.findByText("Password updated.");
  expect(auth.updateUser).toHaveBeenCalledOnce();
  await screen.findByText("Private workspace");
});

test("checkout uses a verified account, selected annual price and no Auth tokens", async () => {
  const html = readFileSync("pricing/index.html", "utf8");
  document.body.innerHTML = html.split("<body>")[1].split("</body>")[0];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
  } as any);
  const open = vi.fn();
  vi.stubGlobal("Paddle", { Initialize: vi.fn(), Checkout: { open } });
  const append = vi.spyOn(document.head, "append").mockImplementation(() => {});
  await import("../src/checkout.js");
  const paddleScript = append.mock.calls
    .flat()
    .find((el) => el instanceof HTMLScriptElement) as HTMLScriptElement;
  paddleScript.onload!(new Event("load"));
  fireEvent.click(document.getElementById("annual")!);
  const card = document.querySelector(".cards article") as HTMLElement;
  const trial = card.querySelector("button")!;
  auth.getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { status: 503 },
  });
  fireEvent.click(trial);
  await screen.findByText(/Unable to verify your account/);
  expect(open).not.toHaveBeenCalled();
  auth.getUser.mockResolvedValue({ data: { user: identity } });
  fireEvent.click(trial);
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith({
      items: [{ priceId: card.dataset.annual, quantity: 1 }],
      customData: { supabase_user_id: identity.id },
    }),
  );
});
