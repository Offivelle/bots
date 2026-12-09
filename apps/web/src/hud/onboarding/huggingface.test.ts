import { describe, expect, it } from 'vitest';
import { clusterModelLink, huggingFaceModel } from './hfModel.ts';

/** A model from Hugging Face, typed or pasted any common way, becomes what Ollama pulls. */
describe('a Hugging Face model address', () => {
  it('takes the page address, hf.co/…, or owner/name, with an optional size', () => {
    expect(huggingFaceModel('https://huggingface.co/unsloth/Qwen3-8B-GGUF')).toBe(
      'hf.co/unsloth/Qwen3-8B-GGUF',
    );
    expect(huggingFaceModel('huggingface.co/unsloth/Qwen3-8B-GGUF/')).toBe('hf.co/unsloth/Qwen3-8B-GGUF');
    expect(huggingFaceModel('hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M')).toBe(
      'hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M',
    );
    expect(huggingFaceModel(' unsloth/Qwen3-8B-GGUF ')).toBe('hf.co/unsloth/Qwen3-8B-GGUF');
    expect(huggingFaceModel('https://huggingface.co/unsloth/Qwen3-8B-GGUF/tree/main')).toBe(
      'hf.co/unsloth/Qwen3-8B-GGUF',
    );
  });

  it('refuses what is not one', () => {
    for (const bad of [
      '',
      'qwen3',
      'https://example.com/a/b',
      'a/b/c',
      'owner/name; rm -rf /',
      `x/${'y'.repeat(90)}`,
    ])
      expect(huggingFaceModel(bad), bad).toBeNull();
  });
});

/** A model for Offivelle Cluster: what its own install takes, "owner/name". */
describe('a model for Offivelle Cluster', () => {
  it('takes the page address, hf.co/… or owner/name', () => {
    expect(clusterModelLink('https://huggingface.co/mlx-community/Qwen3-8B-4bit')).toBe(
      'mlx-community/Qwen3-8B-4bit',
    );
    expect(clusterModelLink('https://huggingface.co/mlx-community/Qwen3-8B-4bit/tree/main')).toBe(
      'mlx-community/Qwen3-8B-4bit',
    );
    expect(clusterModelLink(' hf.co/mlx-community/Qwen3-4B-4bit/ ')).toBe('mlx-community/Qwen3-4B-4bit');
  });

  it('refuses what is not one (an Ollama size tag included)', () => {
    for (const bad of [
      '',
      'qwen3',
      'a/b/c',
      'owner/name:Q4_K_M',
      'owner/name; rm -rf /',
      'https://example.com/a/b',
    ])
      expect(clusterModelLink(bad), bad).toBeNull();
  });
});
