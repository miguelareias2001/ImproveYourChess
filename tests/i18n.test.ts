import { afterEach, describe, expect, it } from 'vitest';
import { DICTS, num, resolveLang, san, setLang, t } from '../src/lib/i18n';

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

  it('mostra a notação portuguesa em PT e a inglesa em EN', () => {
    expect(san('Qh4#')).toBe('Dh4#');
    expect(san('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.O-O Rb8 5.Kxh1')).toBe('1.e4 e5 2.Cf3 Cc6 3.Bb5 a6 4.O-O Tb8 5.Rxh1');
    expect(san('exd8=Q+ ...Nbd7 Raxe1')).toBe('exd8=D+ ...Cbd7 Taxe1');
    expect(san('Queen Bishop Reti e4')).toBe('Queen Bishop Reti e4');
    setLang('en');
    expect(san('Qh4#')).toBe('Qh4#');
  });

  it('a notação converte-se uma só vez: t() não mexe nos parâmetros', () => {
    // nome de lição com um lance de rei, passado a outro t(): o rei (R) não pode virar torre (T)
    const name = t('lessons.against', { move: san('5...Kxe7') });
    expect(name).toBe('Contra 5...Rxe7');
    expect(t('lessons.continued', { name })).toBe('Contra 5...Rxe7 (continuação)');
    // parâmetros que não são lances ficam como estão
    expect(t('autosync.userNotFound', { user: 'Ke4', site: 'Chess.com' })).toContain('Ke4');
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
