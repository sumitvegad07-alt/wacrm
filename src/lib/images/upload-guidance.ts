/**
 * The one place that says what shape and size a picture should be.
 *
 * WHY THIS EXISTS. Nothing in the app ever told an admin what to upload. The
 * founder uploaded a 3:4 portrait product photo (the "ONE PRO" atta-maker
 * artwork, 1092×1456) and the Android app showed it with its whole top banner
 * missing, because the phone's product viewer was a fixed landscape box filled
 * with a centre-crop. The viewer no longer crops, but a picture still looks
 * best when it is the shape the tiles and avatars are, and the admin can only
 * do that if we say so — on every upload box, not just the product one.
 *
 * THE RULE: SQUARE. A square is the only shape that survives every place a
 * picture is shown — square tiles in the web forms and tables, round avatars,
 * 48px list thumbnails on the phone, and the full-width product viewer. Any
 * other shape still works and is never cut off; it just shows small blank bars
 * beside it.
 *
 * Keep the numbers here in step with `downscaleImage` (longest edge 1600px)
 * and the storage buckets' 5 MB ceiling.
 */

/** Pictures of a thing: products, catalogue items, anything shown large. */
export const IMAGE_HINT_PRODUCT =
  'Best results: a square picture, 1000 × 1000 px (1:1). JPG, PNG or WebP, under 5 MB. ' +
  'Other shapes are fine too — nothing is cut off, they just show small blank side bars.';

/** Pictures of a person or a brand: profile photos, company logos. */
export const IMAGE_HINT_PHOTO =
  'Best results: a square picture, 512 × 512 px (1:1), with the face or logo in the middle. ' +
  'JPG, PNG or WebP, under 5 MB.';

/** Proofs and receipts, where the whole page matters more than its shape. */
export const IMAGE_HINT_PROOF =
  'A clear photo or scan. JPG, PNG or WebP, under 5 MB. Large photos are shrunk automatically.';

/** Shown on an upload box that gave no hint of its own. */
export const IMAGE_HINT_DEFAULT = IMAGE_HINT_PRODUCT;
