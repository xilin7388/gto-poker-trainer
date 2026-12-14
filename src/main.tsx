import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import './index.css';
import {registerOfflineServiceWorker} from './lib/offlineManager';
import {installAudioUnlockListeners} from './lib/soundEffects';

if (typeof window !== 'undefined') {
  installAudioUnlockListeners();
  window.addEventListener('load', () => {
    void registerOfflineServiceWorker();
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
