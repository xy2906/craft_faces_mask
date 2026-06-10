import type { GestureState } from "./gestures";

// Turns raw per-frame poses into clean, debounced semantic EVENTS, and isolates all
// the cross-frame timing state so screen transitions can reset it in one place.
//
// Scaling: to add a new action, add a pose to GestureState and one line in update().

export type GestureEvents = {
  slide: number; // -1 prev / 0 none / +1 next  (from point + horizontal slide)
  select: boolean; // cross fingers   -> choose
  wear: boolean; // open palm over face -> put mask on
  capture: boolean; // thumbs-up      -> photo
  backToGallery: boolean; // fist      -> jump to gallery
  back: boolean; // gun sign           -> undo one step
  wave: number; // -1 prev / 0 none / +1 next  (from open palm + horizontal sweep)
};

const SLIDE_STEP = 55; // px of finger travel per face
const WAVE_STEP = 90;  // px of palm travel per mask change (larger = fewer accidents)
const DEBOUNCE = 3; // frames a pose must persist before it fires
const COOLDOWN_MS = 800; // min gap between repeat fires of the same pose

const noEvents = (): GestureEvents => ({
  slide: 0,
  select: false,
  wear: false,
  capture: false,
  backToGallery: false,
  back: false,
  wave: 0,
});

export class GestureMachine {
  private activeFrames: Record<string, number> = {};
  private lastFired: Record<string, number> = {};
  private lockUntil = 0;
  private slideAnchorX: number | null = null;
  private slideCooldown = 0;
  private waveAnchorX: number | null = null;
  private wavePrevX: number | null = null;   // for velocity tracking
  private waveArmed = true;                  // false after firing; re-arms when hand slows
  private waveSettleFrames = 0;             // frames of low-velocity counted toward re-arm
  private waveLockedUntil = 0;              // hard lockout immediately after firing

  // Call on EVERY screen transition: clears transient state and briefly ignores input
  // so a gesture held over from the previous screen can't immediately fire.
  reset(lockMs = 500) {
    this.activeFrames = {};
    this.lastFired = {};
    this.slideAnchorX = null;
    this.slideCooldown = 0;
    this.waveAnchorX = null;
    this.wavePrevX = null;
    this.waveArmed = true;
    this.waveSettleFrames = 0;
    this.waveLockedUntil = 0;
    this.lockUntil = performance.now() + lockMs;
  }

  private edge(name: string, active: boolean, now: number): boolean {
    if (now < this.lockUntil) {
      this.activeFrames[name] = 0;
      return false;
    }
    if (!active) {
      this.activeFrames[name] = 0;
      return false;
    }
    this.activeFrames[name] = (this.activeFrames[name] || 0) + 1;
    if (
      this.activeFrames[name] === DEBOUNCE &&
      now - (this.lastFired[name] || 0) > COOLDOWN_MS
    ) {
      this.lastFired[name] = now;
      return true;
    }
    return false;
  }

  private slideStep(
    pointing: boolean,
    pointerX: number | null,
    now: number
  ): number {
    if (now < this.lockUntil || !pointing || pointerX == null) {
      this.slideAnchorX = pointerX;
      return 0;
    }
    if (this.slideAnchorX == null) {
      this.slideAnchorX = pointerX;
      return 0;
    }
    if (this.slideCooldown > 0) {
      this.slideCooldown -= 1;
      return 0;
    }
    const dx = pointerX - this.slideAnchorX;
    if (dx <= -SLIDE_STEP) {
      this.slideAnchorX = pointerX;
      this.slideCooldown = 4;
      return 1; // slide left -> next face
    }
    if (dx >= SLIDE_STEP) {
      this.slideAnchorX = pointerX;
      this.slideCooldown = 4;
      return -1; // slide right -> previous face
    }
    return 0;
  }

  // Detects a side-to-side palm sweep when the hand is open — used to cycle masks.
  //
  // Uses velocity to re-arm: after a wave fires the detector is DISARMED and only
  // re-arms once the palm has been moving slowly (<12 px/frame) for 5 consecutive
  // frames — i.e. the hand has actually stopped after the wave.  This is the only
  // reliable way to prevent the return stroke from triggering a second change.
  private static readonly WAVE_STILL_PX = 12;   // px/frame = "nearly still"
  private static readonly WAVE_SETTLE_N = 5;    // frames of stillness required to re-arm
  private waveSlide(openPalm: boolean, palmX: number | null, now: number): number {
    // Palm not visible or gesture lock active → full reset.
    if (now < this.lockUntil || !openPalm || palmX == null) {
      this.waveAnchorX = null;
      this.wavePrevX = null;
      this.waveArmed = true;
      this.waveSettleFrames = 0;
      return 0;
    }

    const velocity = this.wavePrevX !== null ? Math.abs(palmX - this.wavePrevX) : 0;
    this.wavePrevX = palmX;

    // ── DISARMED: wait for the hand to slow down before accepting the next wave ──
    if (!this.waveArmed) {
      if (now < this.waveLockedUntil) {
        // Hard lockout right after firing — ignore everything, keep anchor fresh.
        this.waveAnchorX = palmX;
        return 0;
      }
      if (velocity <= GestureMachine.WAVE_STILL_PX) {
        this.waveSettleFrames++;
        if (this.waveSettleFrames >= GestureMachine.WAVE_SETTLE_N) {
          // Hand has stopped → re-arm from current position.
          this.waveArmed = true;
          this.waveSettleFrames = 0;
          this.waveAnchorX = palmX;
        }
      } else {
        this.waveSettleFrames = 0;
        this.waveAnchorX = palmX; // keep anchor fresh while still in motion
      }
      return 0;
    }

    // ── ARMED: watch for a deliberate horizontal sweep ──
    if (this.waveAnchorX == null) {
      this.waveAnchorX = palmX;
      return 0;
    }
    const dx = palmX - this.waveAnchorX;
    if (dx <= -WAVE_STEP) {
      this.waveAnchorX = palmX;
      this.waveArmed = false;
      this.waveLockedUntil = now + 350; // 350 ms hard lockout right after fire
      this.waveSettleFrames = 0;
      return 1;  // wave left → next mask
    }
    if (dx >= WAVE_STEP) {
      this.waveAnchorX = palmX;
      this.waveArmed = false;
      this.waveLockedUntil = now + 350;
      this.waveSettleFrames = 0;
      return -1; // wave right → prev mask
    }
    return 0;
  }

  update(
    g: GestureState,
    palmOverFace: boolean,
    pointerX: number | null,
    palmX: number | null,
    now: number = performance.now()
  ): GestureEvents {
    const e = noEvents();
    e.slide = this.slideStep(g.pointing, pointerX, now);
    e.wave = this.waveSlide(g.openPalm, palmX, now);
    e.select = this.edge("select", g.crossFingers, now);
    e.wear = this.edge("wear", g.openPalm && palmOverFace, now);
    e.capture = this.edge("capture", g.thumbsUp, now);
    e.backToGallery = this.edge("fist", g.fist, now);
    e.back = this.edge("gun", g.gunSign, now);
    return e;
  }
}
