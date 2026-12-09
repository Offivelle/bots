/**
 * A model from Hugging Face, the way Ollama takes it: "hf.co/<owner>/<repo>[:<tag>]". Accepts the
 * page address, "hf.co/…" or just "owner/repo". Null when it isn't one.
 */
export function huggingFaceModel(input: string): string | null {
  const s = input
    .trim()
    .replace(/^https?:\/\/(www\.)?(huggingface\.co|hf\.co)\//i, '')
    .replace(/^(huggingface\.co|hf\.co)\//i, '')
    .replace(/\/(tree|blob|resolve)\/.*$/, '')
    .replace(/\/+$/, '');
  if (!/^[\w.-]+\/[\w.-]+(:[\w.-]+)?$/.test(s)) return null;
  const id = `hf.co/${s}`;
  return id.length <= 80 ? id : null;
}

/**
 * A model for Offivelle Cluster, the way it takes one: "<owner>/<repo>" (MLX models, most from
 * mlx-community). Accepts the page address, "hf.co/…" or just "owner/repo". Null when it isn't one.
 */
export function clusterModelLink(input: string): string | null {
  const s = input
    .trim()
    .replace(/^https?:\/\/(www\.)?(huggingface\.co|hf\.co)\//i, '')
    .replace(/^(huggingface\.co|hf\.co)\//i, '')
    .replace(/\/(tree|blob|resolve)\/.*$/, '')
    .replace(/\/+$/, '');
  return /^[\w.-]+\/[\w.-]+$/.test(s) && s.length <= 120 ? s : null;
}
