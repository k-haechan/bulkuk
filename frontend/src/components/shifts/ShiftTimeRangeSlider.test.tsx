// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MinuteRange } from "@/lib/shifts/time-range";
import { ShiftTimeRangeSlider } from "./ShiftTimeRangeSlider";

afterEach(cleanup);

function Harness({
  initial,
  onChange,
}: {
  initial: MinuteRange;
  onChange?: (next: MinuteRange) => void;
}) {
  const [range, setRange] = useState(initial);
  return (
    <ShiftTimeRangeSlider
      label="근무 시간"
      startLabel="출근 예정 시각"
      endLabel="퇴근 예정 시각"
      value={range}
      onChange={(next) => {
        setRange(next);
        onChange?.(next);
      }}
    />
  );
}

function thumbs() {
  return {
    start: screen.getByLabelText("출근 예정 시각") as HTMLInputElement,
    end: screen.getByLabelText("퇴근 예정 시각") as HTMLInputElement,
  };
}

describe("ShiftTimeRangeSlider (M1-B05, Issue #80)", () => {
  it("구간과 근무 길이를 글자로 보여 주고 자정을 넘기면 `익일`을 붙인다", () => {
    render(<Harness initial={{ startMin: 1020, endMin: 1500 }} />);

    expect(screen.getByText("17:00 ~ 익일 01:00")).toBeTruthy();
    expect(screen.getByText("8시간")).toBeTruthy();
  });

  it("손잡이마다 읽어 줄 시각을 단다", () => {
    render(<Harness initial={{ startMin: 1020, endMin: 1500 }} />);
    const { start, end } = thumbs();

    expect(start.getAttribute("aria-valuetext")).toBe("17:00");
    expect(end.getAttribute("aria-valuetext")).toBe("익일 01:00");
  });

  it("퇴근 손잡이를 끌면 30분 단위로 맞춰 알린다", () => {
    const onChange = vi.fn();
    render(<Harness initial={{ startMin: 1020, endMin: 1380 }} onChange={onChange} />);

    fireEvent.change(thumbs().end, { target: { value: "1493" } });

    expect(onChange).toHaveBeenLastCalledWith({ startMin: 1020, endMin: 1500 });
    expect(screen.getByText("17:00 ~ 익일 01:00")).toBeTruthy();
  });

  it("출근 손잡이는 퇴근 30분 전에서 멈춘다", () => {
    const onChange = vi.fn();
    render(<Harness initial={{ startMin: 1020, endMin: 1380 }} onChange={onChange} />);

    fireEvent.change(thumbs().start, { target: { value: "1700" } });

    expect(onChange).toHaveBeenLastCalledWith({ startMin: 1350, endMin: 1380 });
  });

  it("방향키는 30분씩 움직인다", () => {
    const onChange = vi.fn();
    render(<Harness initial={{ startMin: 1020, endMin: 1380 }} onChange={onChange} />);
    const { start, end } = thumbs();

    fireEvent.keyDown(start, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith({ startMin: 990, endMin: 1380 });

    fireEvent.keyDown(end, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith({ startMin: 990, endMin: 1410 });
  });

  it("30분 단위가 아닌 기존 값은 손대지 않으면 그대로 보여 준다", () => {
    const onChange = vi.fn();
    render(<Harness initial={{ startMin: 960, endMin: 1510 }} onChange={onChange} />);

    expect(screen.getByText("16:00 ~ 익일 01:10")).toBeTruthy();
    expect(screen.getByText("9시간 10분")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("기본 축은 12시부터 익일 06시까지이고 눈금을 3시간마다 적는다", () => {
    render(<Harness initial={{ startMin: 1020, endMin: 1380 }} />);
    const { start, end } = thumbs();

    expect(start.min).toBe("720");
    expect(end.max).toBe("1800");
    expect(
      screen.getByTestId("shift-time-ticks").textContent,
    ).toBe("12151821000306");
  });

  it("축 밖의 기존 일정은 축을 넓혀 담는다", () => {
    render(<Harness initial={{ startMin: 600, endMin: 1380 }} />);

    expect(thumbs().start.min).toBe("600");
  });
});
