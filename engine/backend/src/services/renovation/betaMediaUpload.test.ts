import { describe, expect, it } from "vitest";
import {
  MEDIA_PART_BYTES, MEDIA_VIDEO_MAX_BYTES, mediaPartCount, videoUploadKeyOk, videoUploadRefusal,
} from "./betaMedia";

describe("large video upload rules", () => {
  it("accepts MP4 and MOV up to 500 MB and refuses larger", () => {
    expect(videoUploadRefusal("video/mp4", MEDIA_VIDEO_MAX_BYTES)).toBeNull();
    expect(videoUploadRefusal("video/quicktime", 120 * 1024 * 1024)).toBeNull();
    expect(videoUploadRefusal("video/mp4", MEDIA_VIDEO_MAX_BYTES + 1)?.status).toBe(413);
  });

  it("refuses photos, other types and missing sizes", () => {
    expect(videoUploadRefusal("image/jpeg", 1000)?.status).toBe(415);
    expect(videoUploadRefusal("video/x-msvideo", 1000)?.status).toBe(415);
    expect(videoUploadRefusal("video/mp4", 0)?.status).toBe(400);
    expect(videoUploadRefusal("video/mp4", Number.NaN)?.status).toBe(400);
  });

  it("splits a file into whole parts plus a smaller last part", () => {
    expect(mediaPartCount(1)).toBe(1);
    expect(mediaPartCount(MEDIA_PART_BYTES)).toBe(1);
    expect(mediaPartCount(MEDIA_PART_BYTES + 1)).toBe(2);
    expect(mediaPartCount(MEDIA_VIDEO_MAX_BYTES)).toBe(16);
  });

  it("takes only keys the upload route made for this project", () => {
    expect(videoUploadKeyOk("renovation/7/video-1764000000000-ab12cd34.mp4", 7)).toBe(true);
    expect(videoUploadKeyOk("renovation/8/video-1764000000000-ab12cd34.mp4", 7)).toBe(false);
    expect(videoUploadKeyOk("renovation/7/../8/video-1-ab12cd34.mp4", 7)).toBe(false);
    expect(videoUploadKeyOk("renovation/7/onsite-1-1-ab12cd34.mp4", 7)).toBe(false);
  });
});
