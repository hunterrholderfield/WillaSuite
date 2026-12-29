import { expect, it, vi } from "vitest";
import { get, set } from "../src/state/store";
import { shuttle, togglePlay } from "../src/state/transport";

// The player needs a sound card. Here only the speed that is asked for matters.
vi.mock("../src/engine/player", () => ({
  openSource: () => null,
  play: (speed: number) => set({ shuttle: speed }),
}));

const press = (direction: -1 | 0 | 1) => {
  shuttle(direction);
  return get().shuttle;
};

it("doubles the speed in one direction up to 8, turns around, and stops", () => {
  expect([1, 1, 1, 1, 1].map(() => press(1))).toEqual([1, 2, 4, 8, 8]);
  expect([press(-1), press(-1)]).toEqual([-1, -2]);
  expect(press(1)).toBe(1);
  expect(press(0)).toBe(0);
});

it("starts and stops from any speed", () => {
  togglePlay();
  expect(get().shuttle).toBe(1);
  press(1);
  togglePlay();
  expect(get().shuttle).toBe(0);
});
