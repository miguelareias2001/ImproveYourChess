import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// Same Stockfish WASM distribution as the browser, with a sequential UCI queue.
export async function expeditionEngine() {
  const child = spawn(process.execPath, ['node_modules/stockfish/bin/stockfish-19-lite-single.js']);
  let listener = () => {};
  createInterface({ input: child.stdout }).on('line', (line) => listener(line));
  child.stderr.on('data', (s) => process.stderr.write(s));
  const until = (command, done) => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Stockfish timeout')); }, 60000);
    listener = (line) => { const result = done(line); if (result !== undefined) { clearTimeout(timeout); resolve(result); } };
    child.stdin.write(command + '\n');
  });
  await until('uci', (s) => s === 'uciok' ? true : undefined);
  await until('isready', (s) => s === 'readyok' ? true : undefined);
  return {
    async analyse(fen, nodes = 200000) {
      child.stdin.write('position fen ' + fen + '\n');
      let top;
      await until('go nodes ' + nodes, (s) => {
        const m = /score (cp|mate) (-?\d+).* pv (.*)/.exec(s);
        if (m && !/bound/.test(s)) { const v = Number(m[2]); top = { cp: m[1] === 'cp' ? v : v > 0 ? 10000 - v : -10000 - v, pv: m[3].split(' '), ...(m[1] === 'mate' && { mate: v }) }; }
        return s.startsWith('bestmove ') ? true : undefined;
      });
      if (!top) throw new Error('Missing engine line');
      return top;
    },
    close: () => child.kill(),
  };
}
