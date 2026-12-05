import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Push is also testable on localhost in dev; browsers treat localhost as secure.
const isLocalhostDev = import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(window.location.hostname);
if ((import.meta.env.PROD || isLocalhostDev) && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.error('Service worker registration failed:', error);
    });
  });
}
