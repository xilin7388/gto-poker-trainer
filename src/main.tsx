import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import './index.css';
import {installAudioUnlockListeners} from './lib/soundEffects';

if (typeof window !== 'undefined') {
  installAudioUnlockListeners();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
