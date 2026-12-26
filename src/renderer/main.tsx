import '@fontsource-variable/archivo/standard.css';
import './styles.css';
import { render } from 'preact';
import type { SpoolApi } from '../shared/types';
import { App } from './App';

declare global {
  interface Window {
    spool: SpoolApi;
  }
}

render(<App />, document.getElementById('root')!);
