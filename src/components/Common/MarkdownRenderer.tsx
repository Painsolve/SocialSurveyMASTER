import React from 'react';

interface MarkdownRendererProps {
  content: string;
  className?: string;
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('mailto:')) {
    return true;
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return true;
  }
  return false;
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: `code`, [label](url), ***bolditalic***, **bold**, __bold__, ~~strike~~, *italic*, _italic_
  const tokenRegex =
    /(`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\n]+\*|(?<!\w)_[^_\n]+_(?!\w))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-white/10 border border-white/10 font-mono text-[0.9em] text-[#00d4ff]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        if (isSafeUrl(href)) {
          const external = href.startsWith('http://') || href.startsWith('https://');
          nodes.push(
            <a
              key={key}
              href={href}
              target={external ? '_blank' : undefined}
              rel={external ? 'noopener noreferrer' : undefined}
              className="text-[#00d4ff] underline decoration-[#00d4ff]/50 hover:text-[#00ff88] transition-colors"
            >
              {renderInline(label, `${key}-lbl`)}
            </a>
          );
        } else {
          nodes.push(label);
        }
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('***') && token.endsWith('***')) {
      nodes.push(
        <strong key={key} className="font-bold italic text-white">
          {renderInline(token.slice(3, -3), `${key}-bi`)}
        </strong>
      );
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      nodes.push(
        <strong key={key} className="font-bold text-white">
          {renderInline(token.slice(2, -2), `${key}-b`)}
        </strong>
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={key} className="line-through text-gray-500">
          {renderInline(token.slice(2, -2), `${key}-s`)}
        </del>
      );
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      nodes.push(
        <em key={key} className="italic text-gray-200">
          {renderInline(token.slice(1, -1), `${key}-i`)}
        </em>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

export default function MarkdownRenderer({ content, className = '' }: MarkdownRendererProps) {
  const normalized = (content || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block ```
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="bg-black/60 border border-white/10 rounded-xl p-3 overflow-x-auto font-mono text-[0.72rem] text-[#00d4ff] leading-relaxed"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Horizontal rule --- or ***
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-white/10 my-3" />);
      i += 1;
      continue;
    }

    // Headings # .. ####
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const key = `h-${i}`;
      if (level === 1) {
        blocks.push(
          <h1 key={key} className="text-base font-extrabold uppercase tracking-wider text-white pt-1">
            {renderInline(text, key)}
          </h1>
        );
      } else if (level === 2) {
        blocks.push(
          <h2 key={key} className="text-sm font-extrabold uppercase tracking-wide text-[#00d4ff] pt-2">
            {renderInline(text, key)}
          </h2>
        );
      } else if (level === 3) {
        blocks.push(
          <h3 key={key} className="text-xs font-extrabold uppercase tracking-wide text-[#00ff88] pt-1.5">
            {renderInline(text, key)}
          </h3>
        );
      } else {
        blocks.push(
          <h4 key={key} className="text-xs font-bold text-white pt-1">
            {renderInline(text, key)}
          </h4>
        );
      }
      i += 1;
      continue;
    }

    // Blockquote >
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="border-l-2 border-[#00d4ff]/60 bg-[#00d4ff]/5 pl-3 pr-2 py-2 rounded-r-lg text-gray-300 italic space-y-1"
        >
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx}>{renderInline(ql, `bq-${i}-${qIdx}`)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2; // skip header & separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full text-left border-collapse text-[0.72rem]">
            <thead>
              <tr className="bg-white/5 border-b border-white/10 text-gray-200">
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-3 py-2 font-bold">
                    {renderInline(h, `th-${i}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="hover:bg-white/[0.02]">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-gray-300">
                      {renderInline(r[cIdx] ?? '', `td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Unordered list (- item or * item)
    if (/^\s*[-*]\s+/.test(line)) {
      const items: Array<{ text: string; nested: boolean }> = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const leadingSpaces = lines[i].match(/^(\s*)/)?.[1].length ?? 0;
        items.push({
          text: lines[i].replace(/^\s*[-*]\s+/, ''),
          nested: leadingSpaces >= 2,
        });
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1 text-gray-300">
          {items.map((item, idx) => (
            <li key={idx} className={item.nested ? 'ml-4 list-[circle]' : ''}>
              {renderInline(item.text, `ul-${i}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (1. item)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: Array<{ text: string; nested: boolean }> = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const leadingSpaces = lines[i].match(/^(\s*)/)?.[1].length ?? 0;
        items.push({
          text: lines[i].replace(/^\s*\d+\.\s+/, ''),
          nested: leadingSpaces >= 2,
        });
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1 text-gray-300">
          {items.map((item, idx) => (
            <li key={idx} className={item.nested ? 'ml-4' : ''}>
              {renderInline(item.text, `ol-${i}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Standard paragraph (collect consecutive non-empty plain lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        curTrim.startsWith('```') ||
        curTrim.startsWith('>') ||
        /^(#{1,4})\s+/.test(curTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^\s*[-*]\s+/.test(cur) ||
        /^\s*\d+\.\s+/.test(cur) ||
        (curTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(curTrim);
      i += 1;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-gray-300 leading-relaxed">
        {paraLines.map((pl, pIdx) => (
          <React.Fragment key={pIdx}>
            {pIdx > 0 && ' '}
            {renderInline(pl, `p-${i}-${pIdx}`)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return <div className={`space-y-2.5 text-xs leading-relaxed ${className}`}>{blocks}</div>;
}
