export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_LAPTOP_ASPECT_RATIO = 16 / 9;

/**
 * Computes the largest centered rectangle inside a surface of size
 * (surfaceWidth x surfaceHeight) that matches targetAspectRatio.
 */
export function computeActiveViewportFrame(
  surfaceWidth: number,
  surfaceHeight: number,
  targetAspectRatio: number,
  paddingPx = 18
): ViewportRect {
  const safeAspect =
    Number.isFinite(targetAspectRatio) && targetAspectRatio > 0.2 && targetAspectRatio < 5
      ? targetAspectRatio
      : DEFAULT_LAPTOP_ASPECT_RATIO;

  const availW = Math.max(100, surfaceWidth - paddingPx * 2);
  const availH = Math.max(100, surfaceHeight - paddingPx * 2);
  const availAspect = availW / availH;

  let width: number;
  let height: number;

  if (availAspect > safeAspect) {
    // Surface is wider than laptop viewport -> pillarbox
    height = availH;
    width = height * safeAspect;
  } else {
    // Surface is taller than laptop viewport -> letterbox
    width = availW;
    height = width / safeAspect;
  }

  return {
    x: (surfaceWidth - width) / 2,
    y: (surfaceHeight - height) / 2,
    width,
    height,
  };
}

export function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * Converts local surface coordinates (px relative to canvas top-left)
 * into normalized (0..1, 0..1) coordinates inside the Active Viewport Frame.
 */
export function surfacePxToFrameNormalized(
  pxX: number,
  pxY: number,
  frame: ViewportRect
): { x: number; y: number; inside: boolean } {
  const rawX = (pxX - frame.x) / Math.max(1, frame.width);
  const rawY = (pxY - frame.y) / Math.max(1, frame.height);
  const inside = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1;
  return {
    x: clamp01(rawX),
    y: clamp01(rawY),
    inside,
  };
}

/**
 * Converts normalized (0..1, 0..1) frame coordinates back to local canvas pixels.
 */
export function frameNormalizedToPx(
  normX: number,
  normY: number,
  frame: ViewportRect
): { x: number; y: number } {
  return {
    x: frame.x + normX * frame.width,
    y: frame.y + normY * frame.height,
  };
}

export function formatAspectRatioLabel(aspectRatio: number): string {
  const presets: Array<{ ratio: number; label: string }> = [
    { ratio: 16 / 9, label: '16:9' },
    { ratio: 16 / 10, label: '16:10' },
    { ratio: 3 / 2, label: '3:2' },
    { ratio: 4 / 3, label: '4:3' },
    { ratio: 21 / 9, label: '21:9' },
    { ratio: 1, label: '1:1' },
  ];

  for (const preset of presets) {
    if (Math.abs(aspectRatio - preset.ratio) < 0.04) {
      return preset.label;
    }
  }
  return `${aspectRatio.toFixed(2)}:1`;
}
