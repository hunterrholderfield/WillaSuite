import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { NumberField, ToastProvider, useToast } from "./index";

afterEach(cleanup);

function Field({ onChange }: { onChange: (value: number) => void }) {
  const [value, setValue] = useState(10);
  return (
    <NumberField
      label="Width"
      value={value}
      min={0}
      max={100}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

test("a number field clamps, steps, and ignores text that is not a number", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<Field onChange={onChange} />);
  const input = screen.getByRole("spinbutton", { name: "Width" }) as HTMLInputElement;

  await user.clear(input);
  await user.type(input, "250{Enter}");
  expect(onChange).toHaveBeenLastCalledWith(100);
  await user.type(input, "{ArrowDown}");
  expect(onChange).toHaveBeenLastCalledWith(99);

  await user.clear(input);
  await user.type(input, "wide{Enter}");
  expect(input.value).toBe("99");
  expect(onChange).toHaveBeenCalledTimes(2);
});

function Trigger() {
  const show = useToast();
  return (
    <button type="button" onClick={() => show("It broke", "error")}>
      Go
    </button>
  );
}

test("errors stay on screen until dismissed", async () => {
  const user = userEvent.setup();
  render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  );
  await user.click(screen.getByText("Go"));
  await user.click(screen.getByText("Go"));
  expect(screen.getAllByText("It broke")).toHaveLength(1);
  await user.click(screen.getByText("Dismiss"));
  expect(screen.queryByText("It broke")).toBeNull();
});
