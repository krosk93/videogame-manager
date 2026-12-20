import { canonicalPlatformList } from "@vgm/providers";

/** Single source of truth shared with the API/providers (canonical names). */
export const PLATFORMS = canonicalPlatformList();

export const CONDITIONS = ["Nou", "Com nou", "Molt bo", "Bo", "Acceptable"];

export const REGIONS = [
  "PAL ES",
  "PAL EU",
  "PAL UK",
  "PAL FR",
  "PAL DE",
  "PAL IT",
  "PAL AU",
  "NTSC US",
  "NTSC CA",
  "NTSC JP",
  "NTSC KR",
  "US",
  "JP",
  "Asia",
  "World",
];
