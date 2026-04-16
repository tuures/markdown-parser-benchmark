import * as commonmark from 'commonmark'
import { parse as ironmarkParse, parseToAst as ironmarkParseToAst } from 'ironmark'
import MarkdownIt from 'markdown-it'
import * as MarkdownWasm from 'markdown-wasm'
import { marked } from 'marked'
import { micromark } from 'micromark'
import { default as snarkdown } from 'snarkdown'
import { htmlRenderer as litemarkupHtmlRenderer } from 'litemarkup/html'
import { parser as litemarkupParser } from 'litemarkup'

export const SUITES = {
  AST: 'AST/token parsing',
  HTML: 'Parsing + HTML rendering',
}

export async function initializeParsers() {
  // AST/token parsing
  const cmReader = new commonmark.Parser()
  const cmWriter = new commonmark.HtmlRenderer()
  const commonmarkParse = md => cmReader.parse(md)
  const commonmarkRender = md => cmWriter.render(cmReader.parse(md))
  const ironmarkAstParse = md => ironmarkParseToAst(md)

  const mdit = new MarkdownIt()
  const markdownItParse = md => mdit.parse(md, {})
  const markdownItRender = md => mdit.render(md)

  const lmParser = litemarkupParser({ markdownMode: true })
  const lmAstParse = md => lmParser(md)

  // Parsing + HTML rendering
  await MarkdownWasm.ready
  const ironmarkHtmlParse = md => ironmarkParse(md)
  const markedParse = md => marked.parse(md)
  const micromarkParse = md => micromark(md)
  const snarkdownParse = md => snarkdown(md)

  const lmHtmlParser = litemarkupParser({ markdownMode: true })
  const lmRenderHtml = litemarkupHtmlRenderer({ allowUnsafeHtml: true })
  const lmHtmlParse = md => lmRenderHtml(lmHtmlParser(md))

  return {
    [SUITES.AST]: {
      commonmark: commonmarkParse,
      'ironmark (rust/wasm)': ironmarkAstParse,
      'markdown-it': markdownItParse,
      litemarkup: lmAstParse,
    },
    [SUITES.HTML]: {
      commonmark: commonmarkRender,
      'ironmark (rust/wasm)': ironmarkHtmlParse,
      'markdown-it': markdownItRender,
      'markdown-wasm (c/wasm)': MarkdownWasm.parse,
      marked: markedParse,
      micromark: micromarkParse,
      snarkdown: snarkdownParse,
      'litemarkup (html)': lmHtmlParse,
    },
  }
}
