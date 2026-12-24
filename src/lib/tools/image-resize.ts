export interface ResizePreset {
  label: string;
  width: number;
  height: number;
}

export const RESIZE_PRESETS: ResizePreset[] = [
  { label: "Instagram Post (1080×1080)", width: 1080, height: 1080 },
  { label: "Instagram Story (1080×1920)", width: 1080, height: 1920 },
  { label: "Twitter Header (1500×500)", width: 1500, height: 500 },
  { label: "LinkedIn Banner (1584×396)", width: 1584, height: 396 },
  { label: "Passport Photo (600×600)", width: 600, height: 600 },
  { label: "YouTube Thumbnail (1280×720)", width: 1280, height: 720 },
];

export const PERCENTAGE_PRESETS = [25, 50, 75, 150, 200];
