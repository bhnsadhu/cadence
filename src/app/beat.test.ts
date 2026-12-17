import { describe, expect, it } from "vitest";
import { EXAMPLE } from "../engine/example";
import {
  assignDrumSound,
  createBeat,
  forgetSound,
  nameFor,
  positionLabel,
  record,
  setBpm,
  songOf,
  toggleStep,
  undo,
  visibleLanes,
  type History,
} from "./beat";

const beat = () => createBeat(EXAMPLE, { name: "Test", style: "lofi", index: 0, take: null, now: 0 });

describe("beat edits", () => {
  it("toggles a drum step on and off for the current recipe only", () => {
    const b = beat();
    const song = songOf(b);
    const free = [...Array(song.bars * 16).keys()].find(
      (s) => !song.drums.some((d) => d.kind === "snare" && Math.floor(d.step) === s),
    )!;
    const on = toggleStep(b, song, "snare", free);
    expect(songOf(on).drums.some((d) => d.kind === "snare" && d.step === free)).toBe(true);
    expect(on.drumEdits.trap).toBeUndefined();
    const off = toggleStep(on, songOf(on), "snare", free);
    expect(songOf(off).drums.some((d) => d.kind === "snare" && d.step === free)).toBe(false);
  });

  it("clamps tempo and keeps it per recipe", () => {
    const b = setBpm(beat(), 400);
    expect(songOf(b).bpm).toBe(180);
    expect(b.bpm.trap).toBeUndefined();
  });

  it("shows a lane once a sound is assigned and forgets deleted sounds", () => {
    const b = assignDrumSound(beat(), "openhat", "s1");
    expect(visibleLanes(b, songOf(b))).toContain("openhat");
    expect(forgetSound(b, "s1").drumSounds.openhat).toBeUndefined();
  });
});

describe("history", () => {
  it("undoes back to the earlier list", () => {
    let h: History<number[]> = { past: [], present: [1] };
    h = record(h, [1, 2]);
    h = record(h, [1, 2, 3]);
    h = undo(h);
    expect(h.present).toEqual([1, 2]);
    h = undo(undo(h));
    expect(h.present).toEqual([1]);
  });
});

describe("labels", () => {
  it("names beats by time of day without repeats", () => {
    const night = new Date(2026, 0, 1, 23);
    expect(nameFor(night, [])).toBe("Late night idea");
    expect(nameFor(night, ["Late night idea"])).toBe("Late night idea 2");
  });

  it("shows positions as bar.beat.16th", () => {
    expect(positionLabel(0)).toBe("1.1.1");
    expect(positionLabel(21)).toBe("2.2.2");
  });
});
