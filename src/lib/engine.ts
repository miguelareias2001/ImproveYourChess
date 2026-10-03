import { fullFen } from './fen';
import { parseBestMove, parseInfo, type EngineLine } from './uci';

/**
 * Stockfish 19 lite (WebAssembly, um só fio) num Web Worker, servido pelo próprio site em `engine/`.
 * Só é descarregado no primeiro pedido; depois fica na cache do service worker (funciona offline).
 * Os pedidos correm um de cada vez, pela ordem de chegada.
 */

export const engineUrl = (file: string) => new URL(`engine/${file}`, document.baseURI).href;

export interface AnalyseOpts {
  nodes?: number;
  depth?: number;
  multiPv?: number;
}

class Stockfish {
  private worker?: Worker;
  private listener: (msg: string) => void = () => undefined;
  private fail: (e: Error) => void = () => undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private multiPv = 1;

  private send(cmd: string) {
    this.worker!.postMessage(cmd);
  }

  /** Envia `cmd` e espera pela primeira mensagem que `done` aceite. */
  private until<T>(cmd: string, done: (msg: string) => T | undefined): Promise<T> {
    return new Promise((resolve, reject) => {
      this.fail = reject;
      this.listener = (msg) => {
        const r = done(msg);
        if (r !== undefined) resolve(r);
      };
      this.send(cmd);
    });
  }

  private async start() {
    if (this.worker) return;
    this.worker = new Worker(engineUrl('stockfish-19-lite-single.js'));
    this.worker.onmessage = (e) => this.listener(String(e.data));
    // sem rede e sem cache o motor não carrega: falha o pedido e tenta de novo no próximo
    this.worker.onerror = () => {
      this.worker?.terminate();
      this.worker = undefined;
      this.multiPv = 1;
      this.fail(new Error('O Stockfish não carregou.'));
    };
    await this.until('uci', (m) => (m === 'uciok' ? true : undefined));
    await this.until('isready', (m) => (m === 'readyok' ? true : undefined));
  }

  /** Melhores linhas da posição (`multiPv`), do ponto de vista de quem joga. */
  analyse(fen: string, opts: AnalyseOpts): Promise<EngineLine[]> {
    const run = async () => {
      await this.start();
      const multiPv = opts.multiPv ?? 1;
      if (multiPv !== this.multiPv) {
        this.send(`setoption name MultiPV value ${multiPv}`);
        this.multiPv = multiPv;
      }
      this.send(`position fen ${fullFen(fen)}`);
      const lines: EngineLine[] = [];
      const limit = opts.depth ? `depth ${opts.depth}` : `nodes ${opts.nodes ?? 100000}`;
      await this.until(`go ${limit}`, (m) => {
        const info = parseInfo(m);
        if (info) lines[info.n - 1] = info.line;
        return parseBestMove(m) === undefined ? undefined : true;
      });
      // parar a meio de uma profundidade deixa linhas da anterior: o mesmo lance pode aparecer duas vezes
      return lines.filter((l, i) => l && lines.findIndex((x) => x?.pv[0] === l.pv[0]) === i);
    };
    const p = this.chain.then(run);
    this.chain = p.catch(() => undefined);
    return p;
  }
}

let instance: Stockfish | undefined;
export const stockfish = () => (instance ??= new Stockfish());
