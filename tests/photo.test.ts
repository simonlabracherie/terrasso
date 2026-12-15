import { describe, expect, it } from "vitest";
import { fitSize, PHOTO_MAX_SIDE } from "../src/lib/photo";

describe("réduction des photos", () => {
  it("ramène le grand côté à 1280 px en gardant les proportions", () => {
    expect(fitSize(4032, 3024)).toEqual({ w: PHOTO_MAX_SIDE, h: 960 });
    expect(fitSize(3024, 4032)).toEqual({ w: 960, h: PHOTO_MAX_SIDE });
  });
  it("n'agrandit jamais une petite photo", () => {
    expect(fitSize(800, 600)).toEqual({ w: 800, h: 600 });
  });
});
