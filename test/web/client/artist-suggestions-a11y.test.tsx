// Accessibility of every state the Artist suggestions add: axe, one h1. (Icons and words are
// checked for the same states in screen-states.test.tsx.)
import { act, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { SUGGESTION_STATES } from "./fixtures/suggestion-states";

async function open(state: () => Promise<unknown>): Promise<void> {
  await state();
  // Let effects that run after the first paint (focus, titles, announcements) settle.
  await act(async () => {
    await Promise.resolve();
  });
}

describe("Artist suggestion states", () => {
  it.each(SUGGESTION_STATES)("AC-27: %s has no axe violations", async (_name, state) => {
    await open(state);
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it.each(SUGGESTION_STATES)("AC-27: %s has exactly one h1", async (_name, state) => {
    await open(state);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});
