import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { ModeProvider } from './context/ModeContext.jsx';
import { QuranPlayerProvider } from './context/QuranPlayerContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { registerServiceWorker } from './sw-register.js';
import './styles/index.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ToastProvider>
        <ThemeProvider>
          <AuthProvider>
            {/* inside AuthProvider so the Ramadan day uses the profile timezone */}
            <ModeProvider>
              <QuranPlayerProvider>
                <App />
              </QuranPlayerProvider>
            </ModeProvider>
          </AuthProvider>
        </ThemeProvider>
      </ToastProvider>
      {/* Cookieless page-view analytics; same-origin /_vercel/insights in production only */}
      {import.meta.env.PROD && <Analytics />}
    </BrowserRouter>
  </StrictMode>,
);

registerServiceWorker();
