// Per-hand gesture classification on top of MediaPipe's 21-point hand model.
// Each pose is defined by WHICH fingers are extended, so poses don't overlap.

export type Landmark = { x: number; y: number; z: number };

const TIP = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };
const PIP = { index: 6, middle: 10, ring: 14, pinky: 18 };
const INDEX_MCP = 5;

export type GestureState = {
  pointing: boolean; // index out, thumb tucked  -> browse/slide
  crossFingers: boolean; // index+middle crossed  -> choose
  openPalm: boolean; // all four fingers out     -> wear
  thumbsUp: boolean; // thumb up, rest curled    -> photo
  fist: boolean; // everything curled            -> back to gallery
  gunSign: boolean; // index + thumb out         -> back one step
};

export const emptyGesture = (): GestureState => ({
  pointing: false,
  crossFingers: false,
  openPalm: false,
  thumbsUp: false,
  fist: false,
  gunSign: false,
});

// MediaPipe normalizes x by frame width and y by frame height; on a 16:9 camera that
// squashes vertical distances. Rescale y so distance comparisons are isotropic.
let aspectY = 1;
export function setHandAspect(heightOverWidth: number) {
  aspectY = heightOverWidth;
}

function dist(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, (a.y - b.y) * aspectY);
}

function extended(lm: Landmark[], tip: number, pip: number): boolean {
  return lm[tip].y < lm[pip].y;
}

export function detectGesture(lm: Landmark[]): GestureState {
  if (!lm || lm.length < 21) return emptyGesture();

  const indexExt = extended(lm, TIP.index, PIP.index);
  const middleExt = extended(lm, TIP.middle, PIP.middle);
  const ringExt = extended(lm, TIP.ring, PIP.ring);
  const pinkyExt = extended(lm, TIP.pinky, PIP.pinky);

  const handScale = dist(lm[0], lm[9]) || 1e-4;

  // Thumb "out" = thumb tip abducted away from the index knuckle (gun/L-shape).
  // When the thumb is tucked across the palm this is small.
  const thumbOut = dist(lm[TIP.thumb], lm[INDEX_MCP]) / handScale > 0.7;
  // Thumb pointing clearly up above the index tip (thumbs-up).
  const thumbUp = lm[TIP.thumb].y < lm[TIP.index].y - (handScale * 0.25) / aspectY;

  const onlyIndex = indexExt && !middleExt && !ringExt && !pinkyExt;
  const allCurled = !indexExt && !middleExt && !ringExt && !pinkyExt;

  // Point: index out, thumb tucked in.
  const pointing = onlyIndex && !thumbOut;

  // Gun: index out AND thumb out (L-shape), other fingers curled.
  const gunSign = onlyIndex && thumbOut;

  // Cross fingers: index + middle out, ring + pinky curled, and the two tips are
  // close together / overlapping (a normal "peace" sign keeps them spread apart).
  const tipGap = dist(lm[TIP.index], lm[TIP.middle]) / handScale;
  const crossFingers = indexExt && middleExt && !ringExt && !pinkyExt && tipGap < 0.28;

  // Open palm: all four fingers extended.
  const openPalm = indexExt && middleExt && ringExt && pinkyExt;

  // Thumbs-up: all fingers curled, thumb clearly up.
  const thumbsUp = allCurled && thumbUp;

  // Fist: all fingers curled and the thumb is NOT up (it's tucked/across the palm).
  const fist = allCurled && !thumbUp;

  return { pointing, crossFingers, openPalm, thumbsUp, fist, gunSign };
}
