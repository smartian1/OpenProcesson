import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { renderAsync } from '@resvg/resvg-js'
import { existsSync } from 'node:fs'
import { graphBounds, routeGraph } from '../public/routing.js'
import { Preview } from '../public/preview.js'

const fontFiles = ['Regular', 'Bold']
  .map(weight => '/usr/share/fonts/opentype/noto/NotoSansCJK-' + weight + '.ttc')
  .filter(path => existsSync(path))

export async function diagramPng(doc: any) {
  // Cap both dimensions before rasterizing, even for widely separated nodes.
  const routes = routeGraph(doc)
  const { w, h } = graphBounds(doc, 30, routes)
  const scale = Math.min(2, 2048 / Math.max(w, h))
  const pixels = { width: Math.ceil(w * scale), height: Math.ceil(h * scale) }
  const svg = renderToStaticMarkup(<Preview doc={doc} pixels={pixels} routes={routes} />)
  const image = await renderAsync(svg, {
    background: doc.canvasColor || '#ffffff',
    font: { defaultFontFamily: 'Noto Sans CJK SC', fontFiles, loadSystemFonts: !fontFiles.length },
    languages: ['zh-CN'],
  })
  return image.asPng()
}
