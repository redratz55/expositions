import rehypeKatex from 'rehype-katex';
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';

// KaTeX's MathML output (for screen readers) alongside its HTML.
const MATHML = [
  'math', 'semantics', 'annotation', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'msup', 'msub', 'msubsup',
  'mfrac', 'msqrt', 'mroot', 'mover', 'munder', 'munderover', 'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded', 'mphantom', 'menclose',
];

/**
 * Draft Markdown is untrusted. Raw HTML is dropped (remark-rehype without allowDangerousHtml), and the
 * result is sanitized after KaTeX runs. Only KaTeX's own spans may carry class and inline style.
 */
const schema: SanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), ...MATHML],
  attributes: {
    ...defaultSchema.attributes,
    span: [...(defaultSchema.attributes?.span ?? []), 'className', 'style', 'ariaHidden'],
    math: ['xmlns', 'display'],
    annotation: ['encoding'],
    mo: ['fence', 'stretchy', 'separator', 'lspace', 'rspace', 'minsize', 'maxsize', 'accent', 'mathvariant'],
    mi: ['mathvariant'],
    mspace: ['width'],
    mpadded: ['width', 'height', 'depth', 'lspace', 'voffset'],
    mstyle: ['mathcolor', 'scriptlevel', 'displaystyle', 'mathsize'],
    mtable: ['rowspacing', 'columnspacing', 'columnalign', 'rowalign'],
    mtd: ['columnalign'],
    mover: ['accent'],
    munder: ['accentunder'],
    menclose: ['notation'],
    mfrac: ['linethickness'],
  },
};

/**
 * Turn off CommonMark HTML blocks. A line starting with a tag would otherwise become one raw block
 * that swallows the Markdown and math after it; as inline HTML each tag is dropped on its own.
 */
function remarkNoHtmlBlocks(this: unknown) {
  const data = (this as { data: () => Record<string, unknown[]> }).data();
  (data.micromarkExtensions ??= []).push({ disable: { null: ['htmlFlow'] } });
}

const processor = unified()
  .use(remarkParse)
  .use(remarkNoHtmlBlocks)
  .use(remarkMath)
  .use(remarkRehype)
  .use(rehypeKatex, { throwOnError: false, trust: false, strict: 'ignore' })
  .use(rehypeSanitize, schema)
  .use(rehypeStringify);

export async function renderMarkdown(md: string): Promise<string> {
  return String(await processor.process(md));
}
