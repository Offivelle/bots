/**
 * A file's path as an agent's folder sees it: `src/app.ts` instead of the whole way from the
 * root of the disk. Understands the two ways the same folder gets written differently:
 * macOS's `/private/var` and `/private/tmp` (the real places behind `/var` and `/tmp`), and
 * Windows paths with backslashes and capital or small letters anywhere (Windows itself does not
 * tell `C:\Users\Dana` from `c:\users\dana`).
 * A path outside the folder comes back unchanged.
 */
export function relativeTo(path: string, folder: string | undefined): string {
  if (!folder) return path;
  const same = (p: string) =>
    p
      .replace(/\\/g, '/')
      .replace(/^\/private(?=\/(?:var|tmp)\/)/, '')
      .replace(/^([A-Za-z]):/, (_m, drive: string) => `${drive.toLowerCase()}:`);
  const file = same(path);
  const base = same(folder).replace(/\/+$/, '');
  // On Windows the letters' case does not matter; what comes back keeps the file's own spelling.
  const windows = /^[a-z]:\//.test(base);
  const inside = windows
    ? file.toLowerCase().startsWith(`${base.toLowerCase()}/`)
    : file.startsWith(`${base}/`);
  return inside ? file.slice(base.length + 1) : path;
}
