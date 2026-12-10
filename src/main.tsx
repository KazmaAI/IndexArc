import {StrictMode, Suspense, lazy} from 'react';
import {createRoot} from 'react-dom/client';
// Audit 9.1: the two surfaces are mutually exclusive per window, but static
// imports dragged BOTH into the main chunk (Milkdown/CodeMirror/pdfjs rode
// along with the vault surface). Lazy-load each surface so its heavy deps
// split into route chunks that only the docs window downloads.
const App = lazy(() => import('./App.tsx'));
const DocumentApp = lazy(() => import('./documents/DocumentApp.tsx'));
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeedbackProvider } from './components/feedback/FeedbackProvider';
// Unified EN+AR font, bundled locally — no CDN request (offline / zero-telemetry).
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import { installApiAuth } from './apiAuth';
import { wireFlushOnExit } from './lib/flushOnExit';
import './index.css';

// Same choice as the vault window, applied before the first paint so a light
// vault does not flash a dark file window.
const savedTheme = localStorage.getItem("indexarc-theme") === "light" ? "light" : "dark";
document.documentElement.setAttribute("data-theme", savedTheme);

installApiAuth();
// Quit handshake: flush unsaved notes to the server before the app exits.
wireFlushOnExit();

const Root = new URLSearchParams(window.location.search).get("surface") === "docs" ? DocumentApp : App;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <FeedbackProvider>
        <Suspense fallback={null}>
          <Root />
        </Suspense>
      </FeedbackProvider>
    </ErrorBoundary>
  </StrictMode>,
);
