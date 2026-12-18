import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { LocaleProvider } from './i18n/LocaleProvider';
import './styles.css';

createRoot(document.getElementById('root')!).render(<React.StrictMode><LocaleProvider><BrowserRouter><App /></BrowserRouter></LocaleProvider></React.StrictMode>);
