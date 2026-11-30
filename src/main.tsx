import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { SettingsWindowApp } from './components/SettingsWindowApp';
import './styles.css';

const isSettingsWindow = window.location.hash === '#settings';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isSettingsWindow ? <SettingsWindowApp /> : <App />}
  </React.StrictMode>,
);
