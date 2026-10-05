import { render } from 'preact';
import './style.css';
import { App } from './app';
import { dropEngineCaches } from './lib/engine';

dropEngineCaches(true).catch(() => undefined);
if (navigator.storage?.persist) navigator.storage.persist().catch(() => undefined);

render(<App />, document.getElementById('app')!);
