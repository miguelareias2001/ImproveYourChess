import { render } from 'preact';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { App } from './app';
import { registerSW } from 'virtual:pwa-register';

registerSW({ immediate: true });
if (navigator.storage?.persist) navigator.storage.persist().catch(() => undefined);

render(<App />, document.getElementById('app')!);
