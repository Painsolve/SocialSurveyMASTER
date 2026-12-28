import fs from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const appEnv = (process.env.VITE_APP_ENV ?? env.VITE_APP_ENV ?? 'local').trim().toLowerCase();
  const appTarget = (process.env.VITE_APP_TARGET ?? env.VITE_APP_TARGET ?? 'all').trim().toLowerCase();
  const isTest = appEnv === 'test';
  const isAdmin = appTarget === 'admin';
  const isLanding = appTarget === 'landing';
  const isInstallable = !isLanding;
  const allowIndexing = appEnv === 'live' && !isAdmin;

  const baseAppName = isAdmin ? 'SS - Admin' : 'SocialSurveys';
  const pwaName = isTest ? `(T)${baseAppName}` : baseAppName;
  const pageTitle = isAdmin
    ? pwaName
    : `${pwaName} — Earn Rewards, Compete & Connect`;
  const appDescription = isAdmin
    ? isTest
      ? 'SocialSurveys test staff administration console.'
      : 'SocialSurveys staff administration console.'
    : 'Complete verified surveys to earn rewards, compete for prizes in skill-based Arena games, unlock level perks, and connect with the community.';

  const manifestJson = JSON.stringify(
    {
      id: '/',
      name: pwaName,
      short_name: pwaName,
      description: appDescription,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#020202',
      theme_color: '#eb008b',
      icons: [
        {
          src: '/pwa-192x192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    },
    null,
    2
  ) + '\n';

  let outDir = path.resolve(__dirname, 'dist');

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'socialsurveys-robots-and-pwa-policy',
        configResolved(config) {
          outDir = path.resolve(config.root, config.build.outDir);
        },
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const urlPath = (req.url ?? '').split('?')[0];
            if (urlPath === '/manifest.json') {
              if (!isInstallable) {
                res.statusCode = 404;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ ok: false, error: 'PWA manifest disabled for landing target.' }));
                return;
              }
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(manifestJson);
              return;
            }
            if (urlPath === '/sw.js' && !isInstallable) {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'text/plain; charset=utf-8');
              res.end('Service worker disabled for landing target.');
              return;
            }
            return next();
          });
        },
        transformIndexHtml(html) {
          const escapedTitle = escapeHtmlAttr(pageTitle);
          const escapedName = escapeHtmlAttr(pwaName);
          const escapedDesc = escapeHtmlAttr(appDescription);

          let out = html
            .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapedTitle}</title>`)
            .replace(
              /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
              `<meta name="description" content="${escapedDesc}" />`
            )
            .replace(
              /<meta\s+property="og:site_name"\s+content="[^"]*"\s*\/>/,
              `<meta property="og:site_name" content="${escapedName}" />`
            )
            .replace(
              /<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/,
              `<meta property="og:title" content="${escapedTitle}" />`
            )
            .replace(
              /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/,
              `<meta property="og:description" content="${escapedDesc}" />`
            )
            .replace(
              /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/>/,
              `<meta name="twitter:title" content="${escapedTitle}" />`
            )
            .replace(
              /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/>/,
              `<meta name="twitter:description" content="${escapedDesc}" />`
            );

          const headAdditions: string[] = [];
          if (!allowIndexing) {
            headAdditions.push('    <meta name="robots" content="noindex, nofollow, noarchive" />');
          }
          if (isInstallable) {
            headAdditions.push(
              '    <link rel="manifest" href="/manifest.json" />',
              '    <meta name="mobile-web-app-capable" content="yes" />',
              '    <meta name="apple-mobile-web-app-capable" content="yes" />',
              '    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
              `    <meta name="apple-mobile-web-app-title" content="${escapedName}" />`
            );
          }

          if (headAdditions.length > 0) {
            out = out.replace('</head>', `${headAdditions.join('\n')}\n  </head>`);
          }

          const swScript = isInstallable
            ? `    <script>\n      if ('serviceWorker' in navigator) {\n        window.addEventListener('load', () => {\n          navigator.serviceWorker.register('/sw.js').then(reg => {\n            console.log('SW registered:', reg);\n          }).catch(err => {\n            console.log('SW registration failed:', err);\n          });\n        });\n      }\n    </script>\n`
            : `    <script>\n      if ('serviceWorker' in navigator) {\n        navigator.serviceWorker.getRegistrations().then(regs => {\n          regs.forEach(reg => reg.unregister());\n        }).catch(() => {});\n      }\n      if ('caches' in window) {\n        caches.keys().then(keys => {\n          keys.filter(key => key.startsWith('social-surveys-')).forEach(key => caches.delete(key));\n        }).catch(() => {});\n      }\n    </script>\n`;

          out = out.replace('</body>', `${swScript}  </body>`);
          return out;
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'robots.txt',
            source: allowIndexing ? 'User-agent: *\nAllow: /\n' : 'User-agent: *\nDisallow: /\n',
          });
          if (isInstallable) {
            this.emitFile({
              type: 'asset',
              fileName: 'manifest.json',
              source: manifestJson,
            });
          }
        },
        closeBundle() {
          if (!isInstallable) {
            for (const file of ['manifest.json', 'sw.js']) {
              const targetPath = path.join(outDir, file);
              if (fs.existsSync(targetPath)) {
                fs.rmSync(targetPath, { force: true });
              }
            }
          }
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
