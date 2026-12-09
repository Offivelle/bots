import { describe, expect, it } from 'vitest';
import { signInScript } from './signin-window.ts';

describe('the Claude sign-in window (Windows)', () => {
  it('runs Claude Code’s own sign-in, then says the window can be closed', () => {
    const lines = signInScript(['claude', 'auth', 'login', '--claudeai'], 'Sign in to Claude').split('\r\n');
    expect(lines[0]).toBe('@echo off');
    expect(lines[1]).toBe('title Sign in to Claude');
    expect(lines[2]).toBe('claude auth login --claudeai');
    expect(lines.join('\n')).toContain('You can close this window');
    // It waits for a key, so the last words can be read.
    expect(lines).toContain('pause >nul');
  });

  it('keeps a program in a folder with spaces as one word, and nothing can add a second command', () => {
    const script = signInScript(['C:\\Program Files\\Claude\\claude.exe', 'auth', 'login'], 'A & B | C');
    expect(script).toContain('"C:\\Program Files\\Claude\\claude.exe" auth login');
    expect(script).toContain('title A  B  C');
    const tricky = signInScript(['claude', 'x" & del /q *', '100%'], 'Sign in');
    // The quote that would have ended the word is gone, so "&" stays inside the quotes.
    expect(tricky).toContain('claude "x & del /q *" 100%%');
  });
});
