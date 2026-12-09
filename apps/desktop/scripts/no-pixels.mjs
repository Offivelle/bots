// Stands in for ndarray-pixels in the desktop app's daemon bundle (scripts/bundle.ts): the real one
// loads sharp, a native image module the app doesn't ship. Nothing in the daemon decodes images.
const unavailable = () => {
  throw new Error('Image decoding is not part of the Offivelle app');
};
export const getPixels = unavailable;
export const savePixels = unavailable;
