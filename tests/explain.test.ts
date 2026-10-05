import { describe, expect, it } from 'vitest';
import { explain } from '../src/lib/explain';
import { START, applyMove } from '../src/lib/fen';

/** Posição depois de uma sequência de lances SAN a partir do início. */
const after = (...sans: string[]) => sans.reduce((fen, san) => applyMove(fen, san)!.toFen, START);

describe('explain', () => {
  it('usa o comentário do PGN quando existe', () => {
    expect(explain(START, 'e2e4', 'Melhor por teste.')).toBe('Melhor por teste.');
  });

  it('roque', () => {
    expect(explain(after('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'), 'e1g1')).toBe('Põe o rei em segurança e liga as torres.');
  });

  it('captura (o quê), com e sem xeque', () => {
    expect(explain(after('e4', 'd5'), 'e4d5')).toBe('Captura o peão.');
    expect(explain(after('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'), 'h5f7')).toBe('Captura o peão com xeque.');
  });

  it('troca de peças', () => {
    expect(explain(after('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'), 'b5c6')).toBe('Troca o bispo pelo cavalo adversário.');
    expect(explain(after('d4', 'd5', 'c4', 'dxc4', 'Qa4+', 'Qd7', 'Qxc4', 'Qa4'), 'c4a4')).toBe('Troca a dama pela dama adversária.');
  });

  it('xeque', () => {
    expect(explain(after('e4', 'e5', 'Nf3', 'd6'), 'f1b5')).toBe('Dá xeque e obriga o rei adversário a reagir.');
  });

  it('fianqueto: lance de peão e lance de bispo', () => {
    expect(explain(after('Nf3', 'd5'), 'g2g3')).toBe('Prepara o fianqueto: o bispo vai para g2.');
    expect(explain(after('d4', 'Nf6', 'c4'), 'b7b6')).toBe('Prepara o fianqueto: o bispo vai para b7.');
    expect(explain(after('Nf3', 'd5', 'g3', 'Nf6'), 'f1g2')).toBe('Fianqueto: o bispo domina a grande diagonal.');
  });

  it('desenvolvimento de peça menor da casa inicial', () => {
    expect(explain(after('e4', 'e5'), 'g1f3')).toBe('Desenvolve o cavalo e aponta ao centro.');
    expect(explain(after('e4', 'e5', 'Nf3', 'Nc6'), 'f1c4')).toBe('Desenvolve o bispo para uma diagonal ativa.');
  });

  it('peão central: ocupar e disputar o centro', () => {
    expect(explain(START, 'e2e4')).toBe('Ocupa o centro com o peão.');
    expect(explain(after('d4', 'd5'), 'c2c4')).toBe('Desafia o peão central do adversário.');
    expect(explain(after('e4'), 'd7d5')).toBe('Desafia o peão central do adversário.');
  });

  it('peão que prepara o desenvolvimento', () => {
    expect(explain(after('e4', 'e5', 'Nf3'), 'd7d6')).toBe('Abre caminho ao bispo.');
  });

  it('nenhuma regra → vazio', () => {
    expect(explain(START, 'h2h3')).toBe('');
    expect(explain(START, 'a2a3')).toBe('');
    expect(explain(after('e4', 'e5', 'Nf3', 'Nc6'), 'f3g1')).toBe('');
    expect(explain(START, 'e2e5')).toBe(''); // ilegal
  });
});
