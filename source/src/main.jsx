ReactDOM.createRoot(document.getElementById('root')).render(<App />);
// After one visit with signal, the app opens without it. Previews and local files cannot do this, so a refusal is ignored.
if (!framed) navigator.serviceWorker?.register('sw.js').catch(() => {});
