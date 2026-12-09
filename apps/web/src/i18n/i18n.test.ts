import { describe, expect, it } from 'vitest';
import { check, textsIn } from '../../../../scripts/i18n/extract.ts';
import { applyLanguage, setComputer, t, tp, tx } from './index.ts';

describe('Offivelle Bots in your language', () => {
  it('shows English until a language has the words, and fills in names and numbers', () => {
    applyLanguage('en', {});
    expect(t('Talk to {name}', { name: 'Mia' })).toBe('Talk to Mia');
    expect(tp(1, '{n} task', '{n} tasks')).toBe('1 task');
    expect(tp(1200, '{n} task', '{n} tasks')).toBe('1,200 tasks');
    applyLanguage('es', { 'Talk to {name}': 'Hablar con {name}' });
    expect(t('Talk to {name}', { name: 'Mia' })).toBe('Hablar con Mia');
    expect(t('Not translated yet')).toBe('Not translated yet');
  });

  it('uses each language’s own plural forms', () => {
    applyLanguage('ru', {
      '{n} task|{n} tasks': { one: '{n} задача', few: '{n} задачи', many: '{n} задач', other: '{n} задачи' },
    });
    expect(tp(1, '{n} task', '{n} tasks')).toBe('1 задача');
    expect(tp(3, '{n} task', '{n} tasks')).toBe('3 задачи');
    expect(tp(5, '{n} task', '{n} tasks')).toBe('5 задач');
    expect(tp(21, '{n} task', '{n} tasks')).toBe('21 задача');
    applyLanguage('en', {});
    expect(tx('Kept in a list')).toBe('Kept in a list');
  });

  it('finds every text the app shows (and skips the ones built from pieces)', () => {
    const code = [
      "const a = t('Talk to {name}', { name });",
      'const b = tp(count + 1, "{n} task", \'{n} tasks\');',
      "const c = { label: tx('Settings') };",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text with a template in it
      'const d = t(`Plain ${x}`);',
      "const e = format('not this'); const f = item.t('nor this');",
      "const g = t('It\\'s here');",
    ].join('\n');
    expect(textsIn(code).map((x) => x.key)).toEqual([
      'Talk to {name}',
      '{n} task|{n} tasks',
      'Settings',
      "It's here",
    ]);
  });

  it('says "PC" instead of "Mac" when the app runs on Windows or Linux, in every language', () => {
    applyLanguage('en', {});
    setComputer('win32');
    expect(t('Keys stay on this Mac and agents never see them.')).toBe(
      'Keys stay on this PC and agents never see them.',
    );
    expect(tp(2, '{n} file on your Mac', '{n} files on your Mac')).toBe('2 files on your PC');
    // A name that is filled in is left alone, and so is "macOS".
    expect(t('{name} works on this Mac (macOS)', { name: 'Mac' })).toBe('Mac works on this PC (macOS)');
    applyLanguage('de', { 'Keys stay on this Mac.': 'Schlüssel bleiben auf diesem Mac.' });
    expect(t('Keys stay on this Mac.')).toBe('Schlüssel bleiben auf diesem PC.');
    setComputer('linux');
    expect(t('Keys stay on this Mac.')).toBe('Schlüssel bleiben auf diesem PC.');
    setComputer('darwin');
    expect(t('Keys stay on this Mac.')).toBe('Schlüssel bleiben auf diesem Mac.');
    applyLanguage('en', {});
  });

  it('catches translations that lost a {placeholder} or a plural form', () => {
    expect(
      check({
        'Talk to {name}': 'Hablar con {nombre}',
        Hello: '',
        '{n} task|{n} tasks': { one: 'une tâche', other: '{n} tâches' },
        '{n} file in {folder}|{n} files in {folder}': {
          one: '{n} fichier',
          other: '{n} fichiers dans {folder}',
        },
        '{n} step|{n} steps': 'étapes',
        'Saved.': 'Enregistré.',
      }),
    ).toEqual([
      '"Talk to {name}": placeholders name → nombre',
      '"Hello": empty',
      '"{n} file in {folder}|{n} files in {folder}" one: placeholders differ',
      '"{n} step|{n} steps": needs plural forms ({ one, other, … })',
    ]);
  });
});
