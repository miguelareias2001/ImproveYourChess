import { afterEach, describe, expect, it } from 'vitest';
import { DICTS, num, resolveLang, setLang, t } from '../src/lib/i18n';

describe('i18n', () => {
  afterEach(() => setLang('pt'));

  it('português e inglês têm exatamente as mesmas chaves', () => {
    expect(Object.keys(DICTS.en).sort()).toEqual(Object.keys(DICTS.pt).sort());
  });

  it('nenhum texto vazio e os mesmos parâmetros nas duas línguas', () => {
    const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(DICTS.pt) as (keyof typeof DICTS.pt)[]) {
      expect(DICTS.en[k], k).not.toBe('');
      expect(new Set(params(DICTS.en[k])), k).toEqual(new Set(params(DICTS.pt[k])));
      expect(DICTS.en[k].includes('|'), k).toBe(DICTS.pt[k].includes('|'));
    }
  });

  it('interpola e escolhe o plural pelo n', () => {
    expect(t('app.newGames', { n: 1 })).toBe('1 partida nova');
    expect(t('app.newGames', { n: 3 })).toBe('3 partidas novas');
    expect(t('app.newGames', { n: 0 })).toBe('0 partidas novas');
    expect(t('app.searchingMistakes', { n: 2, total: 10 })).toBe('A procurar erros nas partidas… 2/10');
    setLang('en');
    expect(t('app.newGames', { n: 1 })).toBe('1 new game');
    expect(t('app.newGames', { n: 5 })).toBe('5 new games');
    expect(t('app.jobDone', { label: 'Repertoire' })).toBe('Repertoire: done ✓');
  });

  it("'auto' escolhe pela língua do navegador", () => {
    expect(resolveLang('auto', 'pt-PT')).toBe('pt');
    expect(resolveLang('auto', 'pt-BR')).toBe('pt');
    expect(resolveLang('auto', 'en-US')).toBe('en');
    expect(resolveLang('auto', 'fr')).toBe('en');
    expect(resolveLang('pt', 'en-US')).toBe('pt');
    expect(resolveLang('en', 'pt-PT')).toBe('en');
  });

  it('números no formato da língua ativa', () => {
    expect(num(9.8, { minimumFractionDigits: 1 })).toBe('9,8');
    setLang('en');
    expect(num(9.8, { minimumFractionDigits: 1 })).toBe('9.8');
  });
});
