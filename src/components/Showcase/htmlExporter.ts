export type ExportViewport = 'desktop' | 'mobile';

export interface ExportViewItem {
  id: string;
  title: string;
  categoryLabel: string;
  outerHtml: string;
}

const VIEWPORT_WIDTH_PX: Record<ExportViewport, number> = {
  desktop: 1040,
  mobile: 390,
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeStyleContent(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function parseLengthToPx(raw: string): number | null {
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(px|rem|em)$/i);
  if (!match) return null;
  const num = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(num)) return null;
  return unit === 'px' ? num : num * 16;
}

/**
 * Evaluates simple responsive width media preludes such as:
 *   "(min-width: 48rem)"
 *   "(width >= 48rem)"
 *   "(max-width: 639px)"
 *   "(width <= 40rem)"
 * Non-width media queries like "print", "(hover: hover)", or compound queries
 * return null so they are preserved untouched.
 */
function evaluateWidthMediaPrelude(prelude: string, targetWidthPx: number): boolean | null {
  const clean = prelude.trim().replace(/\s+/g, ' ');
  if (!clean.startsWith('(') || !clean.endsWith(')')) return null;

  const inner = clean.slice(1, -1).trim();
  if (inner.includes('(') || inner.includes(')')) return null;

  let match = inner.match(/^(min-width|max-width)\s*:\s*([0-9.]+\s*(?:px|rem|em))$/i);
  if (match) {
    const px = parseLengthToPx(match[2]);
    if (px === null) return null;
    return match[1].toLowerCase() === 'min-width' ? targetWidthPx >= px : targetWidthPx <= px;
  }

  match = inner.match(/^width\s*(>=|<=|>|<)\s*([0-9.]+\s*(?:px|rem|em))$/i);
  if (match) {
    const px = parseLengthToPx(match[2]);
    if (px === null) return null;
    const op = match[1];
    if (op === '>=') return targetWidthPx >= px;
    if (op === '<=') return targetWidthPx <= px;
    if (op === '>') return targetWidthPx > px;
    return targetWidthPx < px;
  }

  return null;
}

function findMatchingBrace(input: string, openBraceIdx: number): number {
  let depth = 0;
  let i = openBraceIdx;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '/' && input[i + 1] === '*') {
      const closeComment = input.indexOf('*/', i + 2);
      i = closeComment === -1 ? input.length : closeComment + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < input.length) {
        if (input[i] === '\\') {
          i += 2;
          continue;
        }
        if (input[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return input.length - 1;
}

function readStatementOrPrelude(
  input: string,
  startIdx: number
): { header: string; delimiter: '{' | ';' | ''; endHeaderIdx: number } {
  let i = startIdx;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '/' && input[i + 1] === '*') {
      const closeComment = input.indexOf('*/', i + 2);
      i = closeComment === -1 ? input.length : closeComment + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < input.length) {
        if (input[i] === '\\') {
          i += 2;
          continue;
        }
        if (input[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '{' || ch === ';') {
      return {
        header: input.slice(startIdx, i),
        delimiter: ch,
        endHeaderIdx: i,
      };
    }
    i++;
  }
  return {
    header: input.slice(startIdx),
    delimiter: '',
    endHeaderIdx: input.length,
  };
}

/**
 * Rewrites pure width @media breakpoints so the exported HTML renders 1-to-1 at the
 * chosen showcase viewport width (1040px desktop or 390px mobile) regardless of what
 * screen size opens the exported HTML file.
 */
export function adaptCssForViewport(css: string, viewport: ExportViewport): string {
  const targetWidthPx = VIEWPORT_WIDTH_PX[viewport];

  const walk = (chunk: string): string => {
    let out = '';
    let i = 0;

    while (i < chunk.length) {
      if (chunk[i] === '/' && chunk[i + 1] === '*') {
        const closeComment = chunk.indexOf('*/', i + 2);
        const end = closeComment === -1 ? chunk.length : closeComment + 2;
        out += chunk.slice(i, end);
        i = end;
        continue;
      }

      if (/\s/.test(chunk[i])) {
        out += chunk[i];
        i++;
        continue;
      }

      const { header, delimiter, endHeaderIdx } = readStatementOrPrelude(chunk, i);
      if (delimiter === '') {
        out += header;
        break;
      }

      if (delimiter === ';') {
        out += `${header};`;
        i = endHeaderIdx + 1;
        continue;
      }

      const closeBraceIdx = findMatchingBrace(chunk, endHeaderIdx);
      const body = chunk.slice(endHeaderIdx + 1, closeBraceIdx);
      const trimmedHeader = header.trim();

      if (/^@media(?:\s|\()/i.test(trimmedHeader)) {
        const prelude = trimmedHeader.replace(/^@media\s*/i, '');
        const verdict = evaluateWidthMediaPrelude(prelude, targetWidthPx);
        if (verdict === true) {
          out += walk(body);
        } else if (verdict === false) {
          // Drop media rules inactive at this viewport width
        } else {
          out += `${header}{${walk(body)}}`;
        }
      } else if (/^@(?:layer|supports)(?:\s|\()/i.test(trimmedHeader)) {
        out += `${header}{${walk(body)}}`;
      } else {
        out += chunk.slice(i, closeBraceIdx + 1);
      }

      i = closeBraceIdx + 1;
    }

    return out;
  };

  return walk(css);
}

export async function collectLiveAppCss(): Promise<string> {
  const chunks: string[] = [];
  const styleNodes = Array.from(
    document.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link[rel="stylesheet"]')
  );

  for (const node of styleNodes) {
    if (node.tagName === 'STYLE') {
      const rawText = node.textContent?.trim();
      if (rawText) {
        chunks.push(rawText);
        continue;
      }
      if (node.sheet) {
        try {
          const serialized = Array.from(node.sheet.cssRules)
            .map((rule) => rule.cssText)
            .join('\n');
          if (serialized.trim()) chunks.push(serialized);
        } catch {
          // ignore inaccessible stylesheet
        }
      }
      continue;
    }

    const linkEl = node as HTMLLinkElement;
    if (!linkEl.href) continue;

    let sameOrigin = false;
    try {
      sameOrigin = new URL(linkEl.href, window.location.href).origin === window.location.origin;
    } catch {
      sameOrigin = false;
    }

    if (sameOrigin) {
      try {
        const res = await fetch(linkEl.href);
        if (res.ok) {
          const text = await res.text();
          if (text.trim()) {
            chunks.push(text);
            continue;
          }
        }
      } catch {
        // fall through to CSSOM read
      }
    }

    if (linkEl.sheet) {
      try {
        const serialized = Array.from(linkEl.sheet.cssRules)
          .map((rule) => rule.cssText)
          .join('\n');
        if (serialized.trim()) chunks.push(serialized);
      } catch {
        // cross-origin stylesheet
      }
    }
  }

  return chunks.join('\n\n');
}

function lockExportFrameMarkup(outerHtml: string, viewport: ExportViewport): string {
  const targetWidth = VIEWPORT_WIDTH_PX[viewport];
  const container = document.createElement('div');
  container.innerHTML = outerHtml.trim();
  const root = container.firstElementChild as HTMLElement | null;
  if (!root) return outerHtml;

  // Lock frame dimensions so opening a desktop bundle on mobile (or mobile bundle on desktop)
  // keeps exact 1-to-1 geometry instead of collapsing/stretching.
  root.classList.add('ss-export-frame');
  root.style.width = `${targetWidth}px`;
  root.style.minWidth = `${targetWidth}px`;
  root.style.maxWidth = `${targetWidth}px`;

  // Ensure any settled elements never show an initial hidden animation frame.
  if (root.style.opacity === '0') {
    root.style.opacity = '1';
  }

  return container.innerHTML;
}

export function buildShowcaseHtmlDocument(params: {
  views: ExportViewItem[];
  compiledCss: string;
  viewport: ExportViewport;
  exportedAt?: string;
}): string {
  const { views, compiledCss, viewport, exportedAt = new Date().toLocaleString() } = params;
  const targetWidth = VIEWPORT_WIDTH_PX[viewport];
  const adaptedCss = adaptCssForViewport(compiledCss, viewport);
  const safeAppCss = escapeStyleContent(adaptedCss);

  const sectionsHtml = views
    .map((view, idx) => {
      const lockedHtml = lockExportFrameMarkup(view.outerHtml, viewport);
      return `
    <article class="ss-gallery-card" data-view-id="${escapeHtml(view.id)}">
      <header class="ss-gallery-card-head">
        <div class="ss-gallery-card-meta">
          <span class="ss-gallery-index">${String(idx + 1).padStart(2, '0')}</span>
          <h2 class="ss-gallery-card-title">${escapeHtml(view.title)}</h2>
        </div>
        <span class="ss-gallery-badge">${escapeHtml(view.categoryLabel)}</span>
      </header>
      <div class="ss-gallery-card-body">
        <div class="ss-gallery-stage" data-frame-width="${targetWidth}">
          ${lockedHtml}
        </div>
      </div>
    </article>`;
    })
    .join('\n');

  const viewportLabel = viewport === 'desktop' ? 'Desktop (1040px)' : 'Mobile (390px)';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SocialSurveys UI Gallery &amp; Layout Export (${escapeHtml(viewportLabel)})</title>
  <style id="socialsurveys-app-styles">
${safeAppCss}
  </style>
  <style id="socialsurveys-gallery-shell">
    html, body {
      background-color: #020202 !important;
      color: #ffffff !important;
      margin: 0 !important;
      padding: 0 !important;
      font-family: "Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
    }

    .ss-gallery-page {
      min-height: 100vh;
      background: #020202;
      padding: 24px 16px 56px;
    }

    .ss-gallery-container {
      max-width: 1180px;
      margin: 0 auto;
    }

    .ss-gallery-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 20px;
      margin-bottom: 28px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    }

    .ss-gallery-title {
      margin: 0 0 6px 0;
      font-size: 22px;
      line-height: 1.2;
      font-weight: 800;
      color: #00d4ff;
      letter-spacing: -0.02em;
    }

    .ss-gallery-subtitle {
      margin: 0;
      font-size: 13px;
      color: #9ca3af;
    }

    .ss-gallery-controls {
      display: none;
      align-items: center;
      gap: 8px;
    }

    .ss-gallery-controls.is-ready {
      display: flex;
    }

    .ss-gallery-btn {
      appearance: none;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.06);
      color: #e5e7eb;
      border-radius: 10px;
      padding: 8px 12px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }

    .ss-gallery-btn[aria-pressed="true"] {
      background: #00d4ff;
      color: #000000;
      border-color: #00d4ff;
    }

    .ss-gallery-list {
      display: flex;
      flex-direction: column;
      gap: 32px;
    }

    .ss-gallery-card {
      background: #0a0a10;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 16px;
      overflow: hidden;
    }

    .ss-gallery-card-head {
      background: #0f0f18;
      padding: 14px 20px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
    }

    .ss-gallery-card-meta {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }

    .ss-gallery-index {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #9ca3af;
      font-size: 12px;
      flex-shrink: 0;
    }

    .ss-gallery-card-title {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
      color: #ffffff;
    }

    .ss-gallery-badge {
      font-size: 11px;
      color: #eb008b;
      text-transform: uppercase;
      font-weight: 800;
      letter-spacing: 0.06em;
      flex-shrink: 0;
    }

    .ss-gallery-card-body {
      padding: 20px;
      background: #040408;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
    }

    .ss-gallery-stage {
      width: ${targetWidth}px;
      margin: 0 auto;
    }

    /* Guarantee fixed modals & mobile bottom nav remain strictly contained inside their frame */
    .ss-export-frame .transform-gpu {
      transform: translateZ(0) !important;
      contain: layout style paint;
    }

    /* Fallback glass-card definitions in case runtime stylesheet uses CSS variables */
    .ss-export-frame .glass-card {
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
    }
    .ss-export-frame .glass-card-purple {
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
    }
    .ss-export-frame .glass-card-pink {
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
    }

    @media (max-width: 640px) {
      .ss-gallery-page {
        padding: 16px 10px 40px;
      }
      .ss-gallery-card-body {
        padding: 12px;
      }
    }
  </style>
</head>
<body>
  <div class="ss-gallery-page">
    <div class="ss-gallery-container">
      <header class="ss-gallery-top">
        <div>
          <h1 class="ss-gallery-title">SocialSurveys UI Gallery &amp; Layout Export</h1>
          <p class="ss-gallery-subtitle">
            ${views.length} views &middot; ${escapeHtml(viewportLabel)} &middot; Exported ${escapeHtml(exportedAt)}
          </p>
        </div>
        <div class="ss-gallery-controls" id="ss-scale-controls">
          <button type="button" class="ss-gallery-btn" id="ss-btn-actual" aria-pressed="true">1:1 (${targetWidth}px)</button>
          <button type="button" class="ss-gallery-btn" id="ss-btn-fit" aria-pressed="false">Fit Screen</button>
        </div>
      </header>

      <div class="ss-gallery-list">
        ${sectionsHtml}
      </div>
    </div>
  </div>

  <script>
    (function () {
      var controls = document.getElementById('ss-scale-controls');
      var btnActual = document.getElementById('ss-btn-actual');
      var btnFit = document.getElementById('ss-btn-fit');
      if (!controls || !btnActual || !btnFit) return;

      var stages = Array.prototype.slice.call(document.querySelectorAll('.ss-gallery-stage'));
      var mode = 'actual';

      function applyMode() {
        btnActual.setAttribute('aria-pressed', mode === 'actual' ? 'true' : 'false');
        btnFit.setAttribute('aria-pressed', mode === 'fit' ? 'true' : 'false');

        for (var i = 0; i < stages.length; i++) {
          var stage = stages[i];
          var body = stage.parentElement;
          var frameWidth = parseInt(stage.getAttribute('data-frame-width') || '${targetWidth}', 10);
          stage.style.transform = '';
          stage.style.transformOrigin = '';
          stage.style.height = '';
          stage.style.marginBottom = '';
          if (body) body.style.overflowX = 'auto';

          if (mode === 'fit' && body) {
            var style = window.getComputedStyle(body);
            var padX = parseFloat(style.paddingLeft || '0') + parseFloat(style.paddingRight || '0');
            var available = Math.max(240, body.clientWidth - padX);
            if (available < frameWidth) {
              var scale = available / frameWidth;
              var naturalHeight = stage.scrollHeight;
              stage.style.transformOrigin = 'top left';
              stage.style.transform = 'scale(' + scale.toFixed(4) + ')';
              stage.style.height = Math.ceil(naturalHeight * scale) + 'px';
              stage.style.margin = '0';
              body.style.overflowX = 'hidden';
            } else {
              stage.style.margin = '0 auto';
            }
          } else {
            stage.style.margin = '0 auto';
          }
        }
      }

      controls.classList.add('is-ready');
      btnActual.addEventListener('click', function () {
        mode = 'actual';
        applyMode();
      });
      btnFit.addEventListener('click', function () {
        mode = 'fit';
        applyMode();
      });
      window.addEventListener('resize', function () {
        if (mode === 'fit') applyMode();
      });
    })();
  </script>
</body>
</html>`;
}
