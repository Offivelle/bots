import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const PLUGINS = [remarkGfm];

export default function MarkdownRendered({ children }: { children: string }) {
  return <ReactMarkdown remarkPlugins={PLUGINS}>{children}</ReactMarkdown>;
}
