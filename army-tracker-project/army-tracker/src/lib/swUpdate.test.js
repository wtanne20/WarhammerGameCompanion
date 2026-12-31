import { describe, it, expect, beforeEach, vi } from "vitest";
import { setupSwUpdates, onUpdateReady, isUpdateReady, __resetForTests } from "./swUpdate.js";

function makeEnv({ visibility = "visible" } = {}) {
  const handlers = {};
  let t = 0;
  const env = {
    document: {
      visibilityState: visibility,
      addEventListener: (type, fn) => { (handlers[type] ||= []).push(fn); },
    },
    window: { setInterval: vi.fn() },
    navigator: { onLine: true },
    now: () => t,
    reload: vi.fn(),
  };
  return {
    env,
    advance: (ms) => { t += ms; },
    fire: (type) => (handlers[type] || []).forEach((fn) => fn()),
  };
}

function fakeRegister() {
  const reg = {};
  const registerSW = (opts) => { reg.opts = opts; };
  return { reg, registerSW };
}

describe("swUpdate", () => {
  beforeEach(() => __resetForTests());

  it("reloads straight away when a new version lands right after page load", () => {
    const { env } = makeEnv();
    const { reg, registerSW } = fakeRegister();
    setupSwUpdates(registerSW, env);
    reg.opts.onNeedReload();
    expect(env.reload).toHaveBeenCalledTimes(1);
  });

  it("mid-session: shows the banner instead of reloading, then reloads once the tab is hidden", () => {
    const h = makeEnv();
    const { reg, registerSW } = fakeRegister();
    const seen = vi.fn();
    onUpdateReady(seen);
    setupSwUpdates(registerSW, h.env);
    h.advance(60_000);
    reg.opts.onNeedReload();
    expect(h.env.reload).not.toHaveBeenCalled();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(isUpdateReady()).toBe(true);

    h.env.document.visibilityState = "hidden";
    h.fire("visibilitychange");
    h.fire("visibilitychange");
    expect(h.env.reload).toHaveBeenCalledTimes(1);
  });

  it("the banner's reload works while the tab stays visible", () => {
    const h = makeEnv();
    const { reg, registerSW } = fakeRegister();
    const api = setupSwUpdates(registerSW, h.env);
    h.advance(60_000);
    reg.opts.onNeedReload();
    api.reloadNow();
    expect(h.env.reload).toHaveBeenCalledTimes(1);
  });

  it("late subscribers still hear about an update that already arrived", () => {
    const h = makeEnv();
    const { reg, registerSW } = fakeRegister();
    setupSwUpdates(registerSW, h.env);
    h.advance(60_000);
    reg.opts.onNeedReload();
    const seen = vi.fn();
    onUpdateReady(seen);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("re-checks for a new version when the tab comes back into view, and hourly", () => {
    const h = makeEnv();
    const { reg, registerSW } = fakeRegister();
    setupSwUpdates(registerSW, h.env);
    const registration = { update: vi.fn(() => Promise.resolve()) };
    reg.opts.onRegisteredSW("sw.js", registration);
    expect(h.env.window.setInterval).toHaveBeenCalledWith(expect.any(Function), 60 * 60 * 1000);
    h.fire("visibilitychange");
    expect(registration.update).toHaveBeenCalledTimes(1);
    h.env.navigator.onLine = false;
    h.env.window.setInterval.mock.calls[0][0]();
    expect(registration.update).toHaveBeenCalledTimes(1);
  });
});
