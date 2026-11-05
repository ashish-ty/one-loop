import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTheme, initialTheme, savedTheme, saveTheme } from "./theme.js";

const prefers = (dark: boolean) => vi.spyOn(window, "matchMedia").mockReturnValue({ matches: dark } as MediaQueryList);

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.className = "";
  vi.restoreAllMocks();
});

describe("theme", () => {
  it("is Light or Dark, and remembers the choice", () => {
    expect(savedTheme()).toBeNull();
    saveTheme("dark");
    expect(savedTheme()).toBe("dark");
    saveTheme("light");
    expect(savedTheme()).toBe("light");
  });

  it("starts from the system's preference until one is chosen", () => {
    prefers(true);
    expect(initialTheme()).toBe("dark");
    saveTheme("light");
    expect(initialTheme()).toBe("light");
  });

  it("ignores an old System choice and anything else stored", () => {
    window.localStorage.setItem("one-loop-theme", "system");
    prefers(false);
    expect(savedTheme()).toBeNull();
    expect(initialTheme()).toBe("light");
  });

  it("puts the dark class on <html> for Dark and takes it off for Light", () => {
    applyTheme("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    applyTheme("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
