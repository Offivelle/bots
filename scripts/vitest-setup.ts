/**
 * Runs before every test file.
 *
 * On Windows only: tests clean up their throwaway folder with `rmSync`, and Windows refuses to
 * delete a file that anything still holds open for a moment longer (a database just closed, a
 * child process on its way out). There the clean-up tries a few times and, if the folder still
 * cannot go, leaves it to the system's own temp clean-up instead of failing a test that already
 * passed.
 *
 * On a Mac with an Apple chip only: the app looks for Offivelle Cluster on this computer, and a
 * developer's Mac may really run one. No test may ask that one, or wait for it, so tests look for
 * it where nothing listens (as the click-through tests do). A test that needs Cluster starts a
 * stand-in and names its address itself.
 */
import fs, { type PathLike, type RmOptions } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

if (process.platform === 'darwin' && process.arch === 'arm64')
  process.env.OFFIVELLE_CLUSTER_URL ??= 'http://127.0.0.1:9';

if (process.platform === 'win32') {
  const rm = fs.rmSync;
  fs.rmSync = ((path: PathLike, options?: RmOptions) => {
    try {
      rm(path, { maxRetries: 8, retryDelay: 120, ...options });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (!options?.recursive || !['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES'].includes(code ?? '')) throw err;
    }
  }) as typeof fs.rmSync;
  syncBuiltinESMExports();
}
