export type Point = { x: number; y: number };

// How a face image is pinned onto the tracked face. The mask is placed by a similarity
// transform that maps its two declared eye-points onto the user's two real eyes, so the
// holes always land on the eyes regardless of where they sit in the artwork.
export type Anchor = {
  eyeL: Point; // left eye-hole in the artwork, as fractions of the image (0..1)
  eyeR: Point; // right eye-hole in the artwork, as fractions of the image (0..1)
  nose: Point; // nose point in the artwork (anchors the lower face so it tracks turns)
  scale: number; // optional size multiplier (1 = eyes matched exactly)
  offsetY: number; // optional vertical nudge, as a fraction of eye distance
};

export type Face = {
  id: string;
  title: string;
  imageUrl: string;
  story: string;
  artist: string;
  credit: string;
  anchor: Anchor;
};

export type Series = {
  id: string;
  name: string;
  description: string;
  faces: Face[];
};

export type Theme = {
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  textColor: string;
  siteTitle: string;
  welcomeText: string;
};

export type Catalog = {
  theme: Theme;
  series: Series[];
};
