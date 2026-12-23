import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const appEnv = (process.env.VITE_APP_ENV ?? env.VITE_APP_ENV ?? 'local').trim().toLowerCase();
  const appTarget = (process.env.VITE_APP_TARGET ?? env.VITE_APP_TARGET ?? 'all').trim().toLowerCase();
  const allowIndexing = appEnv === 'live' && appTarget !== 'admin';

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'socialsurveys-robots-policy',
        transformIndexHtml(html) {
          if (allowIndexing) return html;
          return html.replace(
            '</head>',
            '    <meta name="robots" content="noindex, nofollow, noarchive" />\n  </head>'
          );
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'robots.txt',
            source: allowIndexing ? 'User-agent: *\nAllow: /\n' : 'User-agent: *\nDisallow: /\n',
          });
        },
      },
    ],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
