/**
 * Import this first (`import '@offivelle/runtime/quiet-windows'`) in a process that starts other
 * programs: on Windows they then start without a console window and stop with their whole
 * family (see windows.ts). It has to run before any other file of the process is loaded, which
 * is why it is a file of its own that acts when imported. On other systems it does nothing.
 */
import { quietWindows } from './windows.ts';

quietWindows();
