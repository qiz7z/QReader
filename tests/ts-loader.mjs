import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

export async function resolve(specifier, context, nextResolve) {
  const url = specifier.startsWith('@/') ? new URL('../src/' + specifier.slice(2), import.meta.url)
    : specifier.startsWith('.') ? new URL(specifier, context.parentURL) : null
  if (url && !/\.[a-z]+$/i.test(url.pathname)) {
    const source = new URL(url.href + '.ts')
    if (existsSync(fileURLToPath(source))) return { url: source.href, shortCircuit: true }
    const index = new URL(url.href + '/index.ts')
    if (existsSync(fileURLToPath(index))) return { url: index.href, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (!url.endsWith('.ts')) return nextLoad(url, context)
  const source = await readFile(new URL(url), 'utf8')
  return {
    format: 'module', shortCircuit: true,
    source: ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText,
  }
}
