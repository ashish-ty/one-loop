import { afterEach, describe, expect, it } from "vitest";
import { applyTheme, savedTheme, saveTheme } from "./theme.js";

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.className = "";
});

describe("theme", () => {
  it("defaults to System and remembers an explicit choice", () => {
    expect(savedTheme()).toBe("system");
    saveTheme("dark");
    expect(savedTheme()).toBe("dark");
    saveTheme("system");
    expect(window.localStorage.getItem("one-loop-theme")).toBeNull();
  });

  it("puts the dark class on <html> for Dark and takes it off for Light", () => {
    applyTheme("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    applyTheme("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
