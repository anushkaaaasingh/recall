import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// jsdom doesn't implement scrolling; the matched-passage view calls it.
Element.prototype.scrollIntoView = function scrollIntoView() {
  /* no-op in tests */
};
